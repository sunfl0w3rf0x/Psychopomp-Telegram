import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { filePollingProgress } from "./progress.ts";
import { type OutboundHost, syncOutgoingOnce } from "./outbound.ts";
import { createTelegramTransport, splitTelegramText } from "./telegram.ts";

function update(id: number) {
  return {
    update_id: id,
    message: {
      chat: { id: 456, type: "private" },
      message_id: id,
      from: { id: 456, first_name: "Synthetic", is_bot: false },
      date: 1_700_000_000,
      text: `Input ${id}`,
    },
  };
}

Deno.test("polling checkpoint survives restart and ignores replayed updates", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-progress-" });
  const progress = filePollingProgress(root);
  const seen: number[] = [];
  const offsets: Array<number | undefined> = [];
  let batch = [update(1)];
  const request: typeof fetch = (_url, options) => {
    const body = JSON.parse(String(options?.body));
    offsets.push(body.offset);
    return Promise.resolve(Response.json({ ok: true, result: batch }));
  };
  try {
    let controller = new AbortController();
    const transport = createTelegramTransport("123:synthetic", request);
    await transport.poll(
      (message) => {
        seen.push(message.updateId);
        controller.abort();
        return Promise.resolve();
      },
      controller.signal,
      progress,
    );
    strictEqual(await progress.load("123"), 2);
    controller = new AbortController();
    batch = [update(1), update(2)];
    await transport.poll(
      (message) => {
        seen.push(message.updateId);
        controller.abort();
        return Promise.resolve();
      },
      controller.signal,
      progress,
    );
    deepStrictEqual(seen, [1, 2]);
    deepStrictEqual(offsets, [undefined, 2]);
    strictEqual(await progress.load("123"), 3);
    strictEqual(await progress.load("999"), undefined);
    const persisted = await Deno.readTextFile(`${root}/polling-progress.json`);
    strictEqual(persisted.includes("synthetic"), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("failed progress save leaves an update replayable", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-progress-fail-" });
  const progress = filePollingProgress(root);
  let handled = 0;
  const request: typeof fetch = () =>
    Promise.resolve(Response.json({ ok: true, result: [update(7)] }));
  const transport = createTelegramTransport("123:synthetic", request);
  try {
    let failed = false;
    try {
      await transport.poll(
        () => {
          handled++;
          return Promise.resolve();
        },
        new AbortController().signal,
        {
          load: progress.load,
          save: () => Promise.reject(new Error("synthetic disk failure")),
        },
      );
    } catch (error) {
      failed = error instanceof Error &&
        error.message === "synthetic disk failure";
    }
    strictEqual(failed, true);
    strictEqual(await progress.load("123"), undefined);
    const controller = new AbortController();
    await transport.poll(
      () => {
        handled++;
        controller.abort();
        return Promise.resolve();
      },
      controller.signal,
      progress,
    );
    strictEqual(handled, 2);
    strictEqual(await progress.load("123"), 8);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("outbound text is split without loss and paced between sends", async () => {
  const sent: string[] = [];
  const waits: number[] = [];
  let clock = 0;
  const request: typeof fetch = (_url, options) => {
    const body = JSON.parse(String(options?.body));
    sent.push(body.text);
    strictEqual(body.chat_id, "456");
    return Promise.resolve(
      Response.json({ ok: true, result: { message_id: sent.length } }),
    );
  };
  const transport = createTelegramTransport("123:synthetic", request, {
    now: () => clock,
    sleep: (ms) => {
      waits.push(ms);
      clock += ms;
      return Promise.resolve();
    },
  });
  const text = "a".repeat(4095) + "🦋" + "b".repeat(200);
  await transport.sendDmText("456", text, new AbortController().signal);
  await transport.sendDmText("456", "Follow-up", new AbortController().signal);
  deepStrictEqual(sent, [...splitTelegramText(text), "Follow-up"]);
  strictEqual(sent.slice(0, 2).join(""), text);
  strictEqual(sent.every((part) => part.length <= 4096), true);
  deepStrictEqual(waits, [1100, 1100]);
});

Deno.test("a failed later chunk marks the whole delivery uncertain", async () => {
  let sends = 0;
  let claimed = false;
  const finished: string[] = [];
  const transport = createTelegramTransport("123:synthetic", () => {
    sends++;
    return Promise.resolve(
      sends === 1
        ? Response.json({ ok: true, result: { message_id: 1 } })
        : new Response("failed", { status: 500 }),
    );
  }, { sendIntervalMs: 0 });
  const host: OutboundHost = {
    claimTelegramDmDelivery: () => {
      if (claimed) return Promise.resolve(null);
      claimed = true;
      return Promise.resolve({
        sequence: 1,
        chatId: "456",
        content: "x".repeat(5000),
      });
    },
    maySendTelegramDmDelivery: () => Promise.resolve(true),
    finishTelegramDmDelivery: (_sequence, state) => {
      finished.push(state);
      return Promise.resolve();
    },
  };
  strictEqual(
    await syncOutgoingOnce(
      host,
      "123",
      (chatId, text) =>
        transport.sendDmText(chatId, text, new AbortController().signal),
    ),
    "uncertain",
  );
  strictEqual(
    await syncOutgoingOnce(
      host,
      "123",
      (chatId, text) =>
        transport.sendDmText(chatId, text, new AbortController().signal),
    ),
    "idle",
  );
  deepStrictEqual(finished, ["uncertain"]);
  strictEqual(sends, 2);
});

Deno.test("Telegram's explicit rejection is failed, while a rejected later part is uncertain", async () => {
  const outcomes: Array<{ state: string; reason?: string }> = [];
  let sequence = 0;
  const host: OutboundHost = {
    claimTelegramDmDelivery: () =>
      Promise.resolve(
        ++sequence <= 2
          ? {
            sequence,
            chatId: "456",
            content: sequence === 1 ? "One part" : "x".repeat(5000),
          }
          : null,
      ),
    maySendTelegramDmDelivery: () => Promise.resolve(true),
    finishTelegramDmDelivery: (_sequence, state, reason) => {
      outcomes.push({ state, reason });
      return Promise.resolve();
    },
  };
  let requests = 0;
  const telegram = createTelegramTransport(
    "123:synthetic",
    () => {
      requests++;
      return Promise.resolve(
        requests === 2
          ? Response.json({ ok: true, result: { message_id: 1 } })
          : Response.json(
            { ok: false, error_code: 403 },
            { status: 403 },
          ),
      );
    },
    { sendIntervalMs: 0 },
  );
  const send = (chatId: string, text: string) =>
    telegram.sendDmText(chatId, text, new AbortController().signal);
  strictEqual(await syncOutgoingOnce(host, "123", send), "failed");
  strictEqual(await syncOutgoingOnce(host, "123", send), "uncertain");
  strictEqual(await syncOutgoingOnce(host, "123", send), "idle");
  deepStrictEqual(outcomes.map((row) => row.state), ["failed", "uncertain"]);
  strictEqual(outcomes[0].reason, "Telegram sendMessage returned HTTP 403");
  strictEqual(
    outcomes[1].reason,
    "Telegram reply may have been partly delivered",
  );
});
