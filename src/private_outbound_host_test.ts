import { strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const upstream = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name: "host journals neutral probe and one destination assistant DM atomically",
  ignore: !upstream,
  async fn() {
    const { DBClient } = await import(pathToFileURL(join(upstream!,
      "packages/psycheros/src/db/client.ts")).href);
    const { createExternalConversationService } = await import(pathToFileURL(
      join(upstream!, "packages/psycheros/src/plugins/external-conversations.ts")
    ).href);
    const root = await Deno.makeTempDir({ prefix: "psychopomp-outbound-host-" });
    const db = new DBClient(join(root, "psycheros.db").replaceAll("\\", "/"));
    try {
      const source = db.createConversation("Source conversation");
      const probe = db.queueTelegramContactProbe({ botId: "101",
        expectedChatId: "222", username: "@target_bot",
        sourceConversationId: source.id, toolCallId: "tool-probe-1" });
      strictEqual(db.queueTelegramContactProbe({ botId: "101",
        expectedChatId: "222", username: "@target_bot",
        sourceConversationId: source.id, toolCallId: "tool-probe-1" }).sequence,
        probe.sequence);
      const claimedProbe = db.claimTelegramDmDelivery("101")!;
      strictEqual(claimedProbe.sequence, probe.sequence);
      strictEqual(claimedProbe.chatId, "222");
      strictEqual(claimedProbe.probeUsername, "@target_bot");
      strictEqual(db.maySendTelegramDmDelivery("101", probe.sequence), true);
      db.recordTelegramDmPart("101", probe.sequence, 0, "91", "222");
      db.finishTelegramDmDelivery(probe.sequence, "sent");
      strictEqual(db.listTelegramContactProbeReceipts("101")[0].acceptedChatId,
        "222");
      strictEqual(db.getMessages(source.id).filter((m: { role: string }) =>
        m.role === "assistant").length, 0);

      const key = { botId: "101", chatId: "222" };
      db.enableTelegramDm(key);
      db.setTelegramDmParticipation(key, "active");
      const service = createExternalConversationService(db,
        { runTurn: async () => {} });
      strictEqual(await service.getTelegramDmTurnState({ ...key,
        messageId: "80" }), "missing");
      await service.recordTelegramDm({ ...key, messageId: "80",
        senderId: "222", senderName: "Synthetic peer", senderIsBot: true,
        sentAt: 1_800_000_000, text: "A normal recorded input" });
      strictEqual((await service.requestTelegramDmTurn({ ...key,
        messageId: "80" })).state, "completed");
      strictEqual(await service.getTelegramDmTurnState({ ...key,
        messageId: "80" }), "completed");
      const first = db.queueTelegramDmToolMessage({ botId: "101", chatId: "222",
        toolCallId: "tool-send-1", content: "Actual public message" });
      const replay = db.queueTelegramDmToolMessage({ botId: "101", chatId: "222",
        toolCallId: "tool-send-1", content: "Actual public message" });
      strictEqual(first.sequence, replay.sequence);
      strictEqual(first.messageId, replay.messageId);
      strictEqual(db.getMessages(first.conversationId).filter((m: {
        role: string; content: string }) => m.role === "assistant" &&
        m.content === "Actual public message").length, 1);
      strictEqual(db.getMessages(first.conversationId).find((m: {
        id: string }) => m.id === first.messageId)?.metadata
        ?.telegramVoluntary, true);
      const claimed = db.claimTelegramDmDelivery("101")!;
      strictEqual(claimed.sequence, first.sequence);
      strictEqual(claimed.probeUsername, undefined);
      db.recordTelegramDmPart("101", first.sequence, 0, "92", "222");
      db.finishTelegramDmDelivery(first.sequence, "sent");
      strictEqual(db.claimTelegramDmDelivery("101"), null);

      const other = { botId: "101", chatId: "333" };
      db.enableTelegramDm(other);
      db.setTelegramDmParticipation(other, "active");
      const limited = db.queueTelegramDmToolMessage({ botId: "101",
        chatId: "222", toolCallId: "tool-limited", content: "Limited peer" });
      const primary = db.queueTelegramDmToolMessage({ botId: "101",
        chatId: "333", toolCallId: "tool-primary", content: "Primary human" });
      strictEqual(db.peekTelegramDmDelivery("101")?.sequence, limited.sequence);
      strictEqual(db.peekTelegramDmDelivery("101", ["222"])?.sequence,
        primary.sequence);
      strictEqual(db.claimTelegramDmDelivery("101", primary.sequence)?.sequence,
        primary.sequence);
      db.finishTelegramDmDelivery(primary.sequence, "sent");
      strictEqual(db.claimTelegramDmDelivery("101", limited.sequence)?.sequence,
        limited.sequence);
      db.finishTelegramDmDelivery(limited.sequence, "sent");

      const pending = db.queueTelegramDmToolMessage({ botId: "101",
        chatId: "222", toolCallId: "tool-send-2", content: "Revoked output" });
      strictEqual(db.claimTelegramDmDelivery("101")?.sequence,
        pending.sequence);
      db.setTelegramDmEnabled(key, false);
      strictEqual(db.maySendTelegramDmDelivery("101", pending.sequence), false);
      const held = db.queueTelegramContactProbe({ botId: "101",
        expectedChatId: "333", username: "@another_bot",
        sourceConversationId: source.id, toolCallId: "tool-probe-uncertain" });
      strictEqual(db.claimTelegramDmDelivery("101")?.sequence, held.sequence);
      db.finishTelegramDmDelivery(held.sequence, "uncertain", "Timeout");
      strictEqual(db.claimTelegramDmDelivery("101"), null);
      strictEqual(db.listTelegramContactProbeActivity("101").find((p: {
        sequence: number }) => p.sequence === held.sequence)?.state,
        "uncertain");
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
