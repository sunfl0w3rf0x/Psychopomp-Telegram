/** Room approval admits participants; a separate blocklist excludes senders. */
import { strictEqual, throws } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name: "approved room admits new humans and bots, isolates blocks and modes",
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
    const root = await Deno.makeTempDir({ prefix: "psychopomp-room-policy-" });
    const path = join(root, "host.db");
    let db = new DBClient(path);
    const key = { botId: "101", chatId: "-500", topicId: "1" };
    const other = { ...key, topicId: "2" };
    const selection = {
      authorizationModel: "room-blocklist-v2" as const,
      chatType: "supergroup" as const,
      title: "Synthetic room",
      blockedHumanIds: [] as string[],
      blockedBotIds: [] as string[],
    };
    const input = (
      topicId: string,
      messageId: string,
      senderId: string,
      senderKind: "human" | "bot",
    ) => ({
      botId: "101",
      chatId: "-500",
      topicId,
      chatType: "supergroup" as const,
      messageId,
      senderId,
      senderKind,
      senderName: `Synthetic ${senderId}`,
      senderIsBot: senderKind === "bot",
      sentAt: 1_700_000_000,
      text: `Message ${messageId}`,
      directAddress: true,
    });
    try {
      let service = createExternalConversationService(db);
      strictEqual(
        (await service.recordTelegramGroup(input("1", "1", "42", "human")))
          .status,
        "ignored",
      );
      const first = await service.enableTelegramGroup(key, selection);
      await service.enableTelegramGroup(other, selection);
      strictEqual(
        (await service.recordTelegramGroup(input("1", "2", "42", "human")))
          .status,
        "recorded",
      );
      strictEqual(
        (await service.recordTelegramGroup(input("1", "3", "777", "human")))
          .status,
        "recorded",
      );
      strictEqual(
        (await service.recordTelegramGroup(input("1", "4", "202", "bot")))
          .status,
        "recorded",
      );
      strictEqual(await service.runDueTelegramGroupTurn("101"), "idle");
      await service.setTelegramGroupTurnPolicy(key, {
        mode: "mention-reply",
        paused: false,
        botReplies: false,
        debounceMs: 0,
        maxWaitMs: 0,
        botCooldownMs: 0,
        botBudget: 1,
      });
      strictEqual(
        (await service.recordTelegramGroup(input("1", "5", "303", "bot")))
          .status,
        "recorded",
      );
      strictEqual(db.claimDueTelegramGroupTurn("101", Date.now()), null);
      await service.enableTelegramGroup(key, {
        ...selection,
        blockedHumanIds: ["42"],
        blockedBotIds: ["202"],
      });
      strictEqual(
        (await service.recordTelegramGroup(input("1", "6", "42", "human")))
          .status,
        "ignored",
      );
      strictEqual(
        (await service.recordTelegramGroup(input("1", "7", "202", "bot")))
          .status,
        "ignored",
      );
      strictEqual(
        (await service.recordTelegramGroup(input("2", "8", "42", "human")))
          .status,
        "recorded",
      );
      strictEqual(db.getMessages(first.conversationId).length, 4);
      db.close();
      db = new DBClient(path);
      service = createExternalConversationService(db);
      strictEqual(
        db.listTelegramGroupBindings("101").find((row: { topicId: string }) =>
          row.topicId === "1"
        )?.blockedSenders.length,
        2,
      );
      strictEqual(
        (await service.recordTelegramGroup(input("1", "9", "42", "human")))
          .status,
        "ignored",
      );
      strictEqual(
        (await service.recordTelegramGroup(input("1", "10", "888", "human")))
          .status,
        "recorded",
      );
      const claim = db.claimDueTelegramGroupTurn("101", Date.now());
      if (!claim) throw new Error("Expected a claimed synthetic group turn");
      db.enableTelegramGroup(key, {
        ...selection,
        blockedHumanIds: ["42", "888"],
        blockedBotIds: ["202"],
      });
      strictEqual(db.mayRunTelegramGroupTurn(claim), false);
      db.enableTelegramDm({ botId: "101", chatId: "42" });
      strictEqual(
        (await service.recordTelegramDm({
          botId: "101",
          chatId: "42",
          messageId: "11",
          senderId: "42",
          senderName: "Synthetic",
          senderIsBot: false,
          sentAt: 1_700_000_000,
          text: "DM remains authorized",
        })).status,
        "recorded",
      );
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name: "legacy enabled group is disabled until explicit room-wide reapproval",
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
    const root = await Deno.makeTempDir({ prefix: "psychopomp-room-migrate-" });
    const path = join(root, "host.db");
    let db = new DBClient(path);
    const key = { botId: "101", chatId: "-500", topicId: "1" };
    const selection = {
      authorizationModel: "room-blocklist-v2" as const,
      chatType: "supergroup" as const,
      title: "Synthetic legacy room",
      blockedHumanIds: [],
      blockedBotIds: [],
    };
    try {
      const original = db.enableTelegramGroup(key, selection);
      db.getRawDb().prepare(`INSERT INTO external_group_participants
        (platform, account_id, chat_id, topic_id, sender_id, sender_kind)
        VALUES ('telegram', '101', '-500', '1', '42', 'human')`).run();
      db.getRawDb().exec(
        "ALTER TABLE external_conversation_bindings DROP COLUMN group_policy_version",
      );
      db.getRawDb().exec(
        "ALTER TABLE external_group_participants DROP COLUMN blocked",
      );
      db.close();
      db = new DBClient(path);
      strictEqual(db.getTelegramGroupBinding(key)?.enabled, false);
      strictEqual(db.getTelegramGroupBinding(key)?.needsReapproval, true);
      strictEqual(
        db.getTelegramGroupBinding(key)?.conversationId,
        original.conversationId,
      );
      throws(() => db.setTelegramGroupEnabled(key, true), /Reapprove/);
      throws(
        () =>
          db.enableTelegramGroup(key, {
            chatType: "supergroup",
            title: "Old plugin request",
            humanIds: ["42"],
            botIds: [],
          }),
        /Invalid Telegram group approval/,
      );
      throws(() => db.enableTelegramGroup(key, selection), /Reapprove/);
      strictEqual(
        db.getRawDb().prepare(
          `SELECT blocked FROM external_group_participants WHERE sender_id = '42'`,
        ).get()?.blocked,
        0,
      );
      db.enableTelegramGroup(key, {
        ...selection,
        acknowledgeAudienceChange: true,
      });
      strictEqual(db.getTelegramGroupBinding(key)?.enabled, true);
      strictEqual(db.getTelegramGroupBinding(key)?.needsReapproval, false);
      const service = createExternalConversationService(db);
      strictEqual(
        (await service.recordTelegramGroup({
          ...key,
          chatType: "supergroup",
          messageId: "12",
          senderId: "777",
          senderName: "New member",
          senderKind: "human",
          senderIsBot: false,
          sentAt: 1_700_000_000,
          text: "New member enters",
        })).status,
        "recorded",
      );
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
