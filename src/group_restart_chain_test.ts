/** Restart checkpoints while two independent synthetic group installations converse. */
import { strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name:
    "pending and claimed turns recover conservatively during a two-installation chain",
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
    const root = await Deno.makeTempDir({
      prefix: "psychopomp-chain-restart-",
    });
    const pathA = join(root, "a.db");
    const pathB = join(root, "b.db");
    let dbA = new DBClient(pathA);
    let dbB = new DBClient(pathB);
    let now = 100_000;
    const turnsA: string[] = [];
    const turnsB: string[] = [];
    const key = (botId: string) => ({ botId, chatId: "-500", topicId: "1" });
    const service = (side: "A" | "B") => {
      const db = side === "A" ? dbA : dbB;
      const seen = side === "A" ? turnsA : turnsB;
      return createExternalConversationService(db, {
        now: () => now,
        runTurn(
          conversationId: string,
          _messageId: string,
          content: string,
          allowed: () => boolean,
        ) {
          strictEqual(allowed(), true);
          seen.push(content);
          db.addMessage(
            conversationId,
            {
              role: "assistant",
              content: `${side} public ${seen.length}`,
            },
            undefined,
            true,
          );
          return Promise.resolve();
        },
      });
    };
    const message = (
      botId: string,
      messageId: string,
      senderId: string,
      text: string,
    ) => ({
      ...key(botId),
      chatType: "supergroup" as const,
      messageId,
      senderId,
      senderName: senderId === "42" ? "Synthetic human" : "Synthetic peer",
      senderIsBot: senderId !== "42",
      senderKind: senderId === "42" ? "human" as const : "bot" as const,
      sentAt: 1_700_000_000,
      text,
      directAddress: senderId === "42",
    });
    try {
      let a = service("A");
      let b = service("B");
      const bindingA = await a.enableTelegramGroup(key("101"), {
        chatType: "supergroup",
        title: "Synthetic A",
        authorizationModel: "room-blocklist-v2",
        blockedHumanIds: [],
        blockedBotIds: [],
      });
      await b.enableTelegramGroup(key("202"), {
        chatType: "supergroup",
        title: "Synthetic B",
        authorizationModel: "room-blocklist-v2",
        blockedHumanIds: [],
        blockedBotIds: [],
      });
      for (const [candidate, botId] of [[a, "101"], [b, "202"]] as const) {
        await candidate.setTelegramGroupTurnPolicy(key(botId), {
          mode: "active",
          paused: false,
          botReplies: true,
          debounceMs: 0,
          maxWaitMs: 0,
          botCooldownMs: 0,
          botBudget: 1,
        });
      }
      strictEqual(
        (await a.recordTelegramGroup(message(
          "101",
          "7",
          "42",
          "Human starts",
        ))).status,
        "recorded",
      );
      strictEqual(await a.runDueTelegramGroupTurn("101", now), "completed");
      strictEqual(
        (await b.recordTelegramGroup(message(
          "202",
          "100",
          "101",
          "A public 1",
        ))).status,
        "recorded",
      );
      strictEqual(
        (await b.recordTelegramGroup(message(
          "202",
          "8",
          "42",
          "Human interrupts",
        ))).status,
        "recorded",
      );
      dbB.close();
      dbB = new DBClient(pathB);
      b = service("B");
      strictEqual(await b.runDueTelegramGroupTurn("202", now), "completed");
      strictEqual(turnsB.join("|"), "Human interrupts");
      strictEqual(
        (await b.recordTelegramGroup(message(
          "202",
          "100",
          "101",
          "A public 1",
        ))).status,
        "duplicate",
      );
      strictEqual(
        (await a.recordTelegramGroup(message(
          "101",
          "101",
          "202",
          "B public 1",
        ))).status,
        "recorded",
      );
      const claim = dbA.claimDueTelegramGroupTurn("101", now);
      if (!claim) throw new Error("Expected an in-flight synthetic bot turn");
      dbA.close();
      dbA = new DBClient(pathA);
      a = service("A");
      strictEqual(await a.runDueTelegramGroupTurn("101", now), "idle");
      strictEqual(turnsA.length, 1);
      strictEqual(
        dbA.getMessages(bindingA.conversationId)
          .filter((row: { role: string }) => row.role === "assistant").length,
        1,
      );
      now++;
      strictEqual(
        (await a.recordTelegramGroup(message(
          "101",
          "9",
          "42",
          "Human resumes",
        ))).status,
        "recorded",
      );
      strictEqual(await a.runDueTelegramGroupTurn("101", now), "completed");
      strictEqual(turnsA.join("|"), "Human starts|Human resumes");
      strictEqual(await a.runDueTelegramGroupTurn("101", now), "idle");
    } finally {
      dbA.close();
      dbB.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
