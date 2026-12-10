import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { listDiscoveredDms } from "./discovery.ts";
import { type PluginServices, start, stop } from "./plugin.ts";
import { filePollingProgress } from "./progress.ts";
import { TOKEN_KEY } from "./settings-routes.ts";

function update(id: number) {
  return {
    update_id: id,
    message: {
      chat: { type: "private", id: 456 },
      message_id: id,
      from: { id: 456, first_name: "Synthetic", is_bot: false },
      date: 1_700_000_000,
      text: `Synthetic ${id}`,
    },
  };
}

Deno.test("configured startup discovers, records and resumes from durable progress", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-production-" });
  const statePath = join(root, "plugin-state");
  const offsets: Array<number | undefined> = [];
  const recorded: string[] = [];
  const failures: unknown[] = [];
  let batch = [update(1)];
  let firstPoll = Promise.withResolvers<void>();
  let polls = 0;
  const request: typeof fetch = (_url, options) => {
    if (String(_url).endsWith("/sendMessage")) {
      throw new Error("Unexpected outbound send");
    }
    offsets.push(JSON.parse(String(options?.body)).offset);
    polls++;
    if (polls === 1) {
      return Promise.resolve(Response.json({ ok: true, result: batch }));
    }
    firstPoll.resolve();
    return new Promise((_resolve, reject) =>
      options?.signal?.addEventListener(
        "abort",
        () => reject(options.signal?.reason),
        { once: true },
      )
    );
  };
  const services: PluginServices = {
    statePath,
    env: { get: (name) => name === TOKEN_KEY ? "123:synthetic" : undefined },
    externalConversations: {
      recordTelegramDm(input) {
        recorded.push(input.messageId);
        return Promise.resolve({
          status: "recorded",
          conversationId: "web",
          messageId: input.messageId,
        });
      },
      requestTelegramDmTurn: () => Promise.resolve({ state: "ignored" }),
      claimTelegramDmDelivery: () => Promise.resolve(null),
      maySendTelegramDmDelivery: () => Promise.resolve(false),
      finishTelegramDmDelivery: () => Promise.resolve(),
    },
    psychopompDevelopment: {
      participation: "observe-only",
      request,
      outbound: true,
      reportFailure: (error) => {
        failures.push(error);
      },
    },
  };
  try {
    start(services);
    await firstPoll.promise;
    await stop();
    strictEqual(await filePollingProgress(statePath).load("123"), 2);
    strictEqual((await listDiscoveredDms(statePath))[0].chatId, "456");
    batch = [update(1), update(2)];
    polls = 0;
    firstPoll = Promise.withResolvers<void>();
    start(services);
    await firstPoll.promise;
    await stop();
    deepStrictEqual(offsets, [undefined, 2, 2, 3]);
    deepStrictEqual(recorded, ["1", "2"]);
    strictEqual(await filePollingProgress(statePath).load("123"), 3);
    deepStrictEqual(failures, []);
  } finally {
    await stop();
    await Deno.remove(root, { recursive: true });
  }
});
