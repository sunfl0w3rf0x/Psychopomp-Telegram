import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PrivateDmPolicy } from "./private-dm-policy.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import type { PluginServices } from "./plugin.ts";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");
const key = { botId: "101", chatId: "202" };
const input = (messageId: string) => ({
  ...key,
  messageId,
  senderId: key.chatId,
  senderName: "Synthetic",
  senderIsBot: false,
  sentAt: 1_700_000_000,
  text: `Synthetic ${messageId}`,
});

Deno.test({
  name:
    "uncertain deferred DM survives newer inputs and owner recovery resumes one reply",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(
      pathToFileURL(join(source!, "packages/psycheros/src/db/client.ts")).href
    );
    const { createExternalConversationService } = await import(
      pathToFileURL(
        join(
          source!,
          "packages/psycheros/src/plugins/external-conversations.ts",
        ),
      ).href
    );
    const root = await Deno.makeTempDir({ prefix: "private-turn-recovery-" });
    const db = new DBClient(join(root, "host.db"));
    let generations = 0;
    try {
      const host = createExternalConversationService(db, {
        runTurn: async (conversationId: string) => {
          generations++;
          db.addMessage(
            conversationId,
            { role: "assistant", content: "One coalesced synthetic reply" },
            undefined,
            true,
          );
        },
      });
      const conversation = db.createConversation("Synthetic");
      db.enableTelegramDm(key, { existingConversationId: conversation.id });
      db.setTelegramDmParticipation(key, "active");
      const policy = new PrivateDmPolicy(root, () => 1_800_000_000_000);
      await host.recordTelegramDm(input("301"));
      strictEqual(
        await policy.admit(key.botId, key.chatId, conversation.id, "301"),
        "run",
      );
      strictEqual(db.claimTelegramDmTurn(key, "301").state, "running");
      const originalHostMessageId = db.getMessages(conversation.id).find(
        (m: { role: string }) => m.role === "user",
      )!.id;
      db.addMessage(
        conversation.id,
        {
          role: "assistant",
          content: "Original committed output",
          metadata: {
            telegramDmTurnInputMessageId: originalHostMessageId,
            telegramTurnSnapshotLastUserMessageId: originalHostMessageId,
          },
        },
        undefined,
        true,
      );
      const firstOutput = db.claimTelegramDmDelivery(key.botId)!;
      db.finishTelegramDmDelivery(firstOutput.sequence, "sent");
      await policy.finish(key.botId, key.chatId, "301", "uncertain");
      for (let n = 302; n <= 307; n++) {
        await host.recordTelegramDm(input(String(n)));
        strictEqual(
          await policy.admit(key.botId, key.chatId, conversation.id, String(n)),
          "deferred",
        );
      }
      const restarted = new PrivateDmPolicy(root, () => 1_800_000_000_000);
      strictEqual(
        (await restarted.status(key.botId)).deferred[0].state,
        "uncertain",
      );
      strictEqual(
        await restarted.runDue(
          key.botId,
          host,
          async () => true,
          async () => true,
        ),
        "idle",
      );
      strictEqual(generations, 0);
      // Simulate power loss after the host transaction, before plugin JSON write.
      deepStrictEqual(
        await host.reconcileTelegramDmInterruptedTurn(
          key,
          "301",
          "307",
          conversation.id,
        ),
        { reconciled: true, coalesced: 5 },
      );
      strictEqual(
        (await restarted.status(key.botId)).deferred[0].state,
        "uncertain",
      );
      const resumed = new PrivateDmPolicy(root, () => 1_800_000_000_000);
      deepStrictEqual(
        await resumed.recoverInterrupted(
          key.botId,
          key.chatId,
          conversation.id,
          "301",
          "307",
          host,
        ),
        { reconciled: false, coalesced: 0, pending: true },
      );
      strictEqual(
        (await resumed.status(key.botId)).deferred[0].state,
        "pending",
      );
      strictEqual(
        await resumed.runDue(
          key.botId,
          host,
          async () => true,
          async () => true,
        ),
        "ran",
      );
      strictEqual(generations, 1);
      strictEqual(db.getTelegramDmTurnState(key, "307"), "completed");
      strictEqual(db.getTelegramDmResetStatus(key)?.unclaimedInputs, 0);
      strictEqual((await resumed.status(key.botId)).deferred.length, 0);
      deepStrictEqual(
        await resumed.recoverInterrupted(
          key.botId,
          key.chatId,
          conversation.id,
          "301",
          "307",
          host,
        ),
        { reconciled: false, coalesced: 0, pending: false },
      );
      strictEqual(
        await resumed.runDue(
          key.botId,
          host,
          async () => true,
          async () => true,
        ),
        "idle",
      );
      strictEqual(generations, 1);
      strictEqual(
        db.getMessages(conversation.id).filter(
          (m: { role: string }) => m.role === "user",
        ).length,
        7,
      );
      const secondOutput = db.claimTelegramDmDelivery(key.botId)!;
      db.finishTelegramDmDelivery(secondOutput.sequence, "sent");
      strictEqual(db.getTelegramDmResetStatus(key)?.runningTurns, 0);
      strictEqual(db.getTelegramDmResetStatus(key)?.unsentOutputs, 0);
      const rotated = db.rotateTelegramDmContext(
        key,
        conversation.id,
        "11111111-1111-4111-8111-111111111111",
        "Fresh synthetic chat",
      );
      strictEqual(rotated.created, true);
      strictEqual(db.getMessages(conversation.id).length >= 9, true);
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test("owner private turn route requires explicit review and scoped binding", async () => {
  const root = await Deno.makeTempDir({ prefix: "private-turn-route-" });
  let calls = 0;
  let hostState = "running";
  const host = {
    listTelegramDmSettings: async () => ({
      bindings: [{
        ...key,
        conversationId: "conv",
        enabled: true,
        participation: "active",
      }],
      conversations: [],
    }),
    getTelegramDmTurnReview: async () => ({
      conversationId: "conv",
      state: hostState,
      canClose: true,
    }),
    reconcileTelegramDmInterruptedTurn: async () => {
      calls++;
      hostState = "superseded";
      return {
        reconciled: true,
        coalesced: 0,
      };
    },
  } as unknown as PluginServices["externalConversations"];
  const services: PluginServices = {
    statePath: root,
    readSecrets: async () => ({ [TOKEN_KEY]: "101:synthetic" }),
    externalConversations: host,
  };
  const route = createSettingsRoutes(async () => {}, () => undefined)
    .find((r) => r.path === "/reconcile-dm-turn")!;
  const call = (chatId: string, reviewed: boolean, headers = {}) =>
    route.handler(
      new Request("http://localhost/reconcile-dm-turn", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          chatId,
          expectedConversationId: "conv",
          messageId: "301",
          latestMessageId: "301",
          reviewed,
        }),
      }),
      services,
    );
  try {
    const policy = new PrivateDmPolicy(root);
    strictEqual(
      await policy.admit(key.botId, key.chatId, "conv", "301"),
      "run",
    );
    await policy.finish(key.botId, key.chatId, "301", "uncertain");
    strictEqual(
      (await call("202", true, { "Sec-Fetch-Site": "cross-site" })).status,
      403,
    );
    strictEqual((await call("202", false)).status, 400);
    strictEqual((await call("999", true)).status, 409);
    strictEqual(calls, 0);
    strictEqual((await call("202", true)).status, 200);
    strictEqual((await policy.status(key.botId)).deferred.length, 0);
    strictEqual((await call("202", true)).status, 200);
    strictEqual(calls, 1);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
