import { strictEqual } from "node:assert/strict";
import { getBridgeStatus, start, stop } from "./plugin.ts";
import type { PluginServices } from "./plugin.ts";

function blockedPoll(options?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) =>
    options?.signal?.addEventListener(
      "abort",
      () => reject(options.signal?.reason),
      { once: true },
    )
  );
}

async function within<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) =>
        timer = setTimeout(
          () => reject(new Error("Synthetic bridge did not progress")),
          3_000,
        )
      ),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

Deno.test("transient polling failure keeps outbound journal observation alive", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-poll-recovery-" });
  const failure = Promise.withResolvers<void>();
  const delivered = Promise.withResolvers<void>();
  let polling = 0;
  let eligible = false;
  let claimed = false;
  let sends = 0;
  const services: PluginServices = {
    statePath: root,
    externalConversations: {
      recordTelegramDm: () => Promise.resolve({ status: "ignored" }),
      claimTelegramDmDelivery: () => {
        if (!eligible || claimed) return Promise.resolve(null);
        claimed = true;
        return Promise.resolve({
          sequence: 1,
          chatId: "456",
          content: "Public reply",
        });
      },
      maySendTelegramDmDelivery: () => Promise.resolve(true),
      finishTelegramDmDelivery: (_sequence, state) => {
        if (state === "sent") delivered.resolve();
        return Promise.resolve();
      },
    },
    psychopompDevelopment: {
      participation: "observe-only",
      token: "123:synthetic",
      outbound: true,
      pollRetryMs: 1,
      request: (url, options) => {
        if (String(url).endsWith("/sendMessage")) {
          sends++;
          return Promise.resolve(
            Response.json({ ok: true, result: { message_id: 9 } }),
          );
        }
        polling++;
        if (polling === 1) {
          return Promise.reject(new Error("synthetic connection reset"));
        }
        return blockedPoll(options);
      },
      reportFailure: () => failure.resolve(),
    },
  };
  try {
    start(services);
    await within(failure.promise);
    strictEqual(getBridgeStatus().polling, "reconnecting");
    strictEqual(getBridgeStatus().outbound, "running");
    eligible = true;
    await within(delivered.promise);
    strictEqual(sends, 1);
    await stop();
    start(services);
    await new Promise((resolve) => setTimeout(resolve, 300));
    strictEqual(sends, 1);
  } finally {
    await stop();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("outbound observer retries an unclaimed row after a transient host error", async () => {
  const root = await Deno.makeTempDir({
    prefix: "psychopomp-observer-recovery-",
  });
  const failure = Promise.withResolvers<void>();
  const delivered = Promise.withResolvers<void>();
  let claims = 0;
  let sends = 0;
  const services: PluginServices = {
    statePath: root,
    externalConversations: {
      recordTelegramDm: () => Promise.resolve({ status: "ignored" }),
      claimTelegramDmDelivery: () => {
        claims++;
        if (claims === 1) {
          return Promise.reject(new Error("synthetic SQLite busy"));
        }
        return Promise.resolve(
          claims === 2
            ? { sequence: 2, chatId: "456", content: "Pending reply" }
            : null,
        );
      },
      maySendTelegramDmDelivery: () => Promise.resolve(true),
      finishTelegramDmDelivery: (_sequence, state) => {
        if (state === "sent") delivered.resolve();
        return Promise.resolve();
      },
    },
    psychopompDevelopment: {
      participation: "observe-only",
      token: "123:synthetic",
      outbound: true,
      pollRetryMs: 1,
      request: (url, options) => {
        if (String(url).endsWith("/sendMessage")) {
          sends++;
          return Promise.resolve(
            Response.json({ ok: true, result: { message_id: 10 } }),
          );
        }
        return blockedPoll(options);
      },
      reportFailure: () => failure.resolve(),
    },
  };
  try {
    start(services);
    await within(failure.promise);
    strictEqual(getBridgeStatus().outbound, "reconnecting");
    await within(delivered.promise);
    strictEqual(sends, 1);
    await within((async () => {
      while (getBridgeStatus().outbound !== "running") {
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    })());
    strictEqual(getBridgeStatus().outbound, "running");
  } finally {
    await stop();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("competing Telegram poller stops both workers without a send", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-poll-conflict-" });
  const failure = Promise.withResolvers<void>();
  let sends = 0;
  try {
    start({
      statePath: root,
      externalConversations: {
        recordTelegramDm: () => Promise.resolve({ status: "ignored" }),
        claimTelegramDmDelivery: () => Promise.resolve(null),
        maySendTelegramDmDelivery: () => Promise.resolve(true),
        finishTelegramDmDelivery: () => Promise.resolve(),
      },
      psychopompDevelopment: {
        participation: "observe-only",
        token: "123:synthetic",
        outbound: true,
        request: (url) => {
          if (String(url).endsWith("/sendMessage")) sends++;
          return Promise.resolve(
            Response.json(
              { ok: false, error_code: 409 },
              { status: 409 },
            ),
          );
        },
        reportFailure: () => failure.resolve(),
      },
    });
    await within(failure.promise);
    strictEqual(getBridgeStatus().polling, "stopped");
    strictEqual(getBridgeStatus().outbound, "stopped");
    strictEqual(sends, 0);
  } finally {
    await stop();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("start is single-worker and stop allows one clean replacement", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-worker-restart-" });
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  let polls = 0;
  const services: PluginServices = {
    statePath: root,
    externalConversations: {
      recordTelegramDm: () => Promise.resolve({ status: "ignored" }),
    },
    psychopompDevelopment: {
      participation: "observe-only",
      token: "123:synthetic",
      request: (_url, options) => {
        polls++;
        if (polls === 1) first.resolve();
        if (polls === 2) second.resolve();
        return blockedPoll(options);
      },
      reportFailure: () => {},
    },
  };
  try {
    start(services);
    start(services);
    await within(first.promise);
    strictEqual(polls, 1);
    await stop();
    start(services);
    await within(second.promise);
    strictEqual(polls, 2);
  } finally {
    await stop();
    await Deno.remove(root, { recursive: true });
  }
});
