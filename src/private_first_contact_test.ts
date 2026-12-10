import { strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { privateContacts } from "./private-contacts.ts";
import { createIncomingHandler } from "./plugin.ts";
import { syncOutgoingOnce } from "./outbound.ts";
import { sendTelegramDmTool, setSendDmRuntime } from "./send-dm-tool.ts";
import type { TelegramText } from "./telegram.ts";

const upstream = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name: "two isolated hosts complete first contact with separate histories and one send",
  ignore: !upstream,
  async fn() {
    const { DBClient } = await import(pathToFileURL(join(upstream!,
      "packages/psycheros/src/db/client.ts")).href);
    const { createExternalConversationService } = await import(pathToFileURL(
      join(upstream!, "packages/psycheros/src/plugins/external-conversations.ts")
    ).href);
    const root = await Deno.makeTempDir({ prefix: "psychopomp-two-private-" });
    const aDb = new DBClient(join(root, "a.db").replaceAll("\\", "/"));
    const bDb = new DBClient(join(root, "b.db").replaceAll("\\", "/"));
    const aPath = join(root, "a-state");
    const bPath = join(root, "b-state");
    const aContacts = privateContacts(aPath);
    const bContacts = privateContacts(bPath);
    try {
      const source = aDb.createConversation("A local source");
      const aHost = createExternalConversationService(aDb, {
        runTurn: async () => {}, // A may intentionally remain silent.
      });
      const bHost = createExternalConversationService(bDb, {
        runTurn: async (conversationId: string, _id: string, _content: string,
          allowed: () => boolean) => {
          if (allowed()) bDb.addMessage(conversationId,
            { role: "assistant", content: "B ordinary reply" }, undefined, true);
        },
      });
      const room = { chatId: "-100777", topicId: "" };
      const groupSelection = { chatType: "supergroup" as const,
        title: "Synthetic shared group",
        authorizationModel: "room-blocklist-v2" as const,
        blockedHumanIds: [], blockedBotIds: [] };
      const aGroup = await aHost.enableTelegramGroup(
        { botId: "101", ...room }, groupSelection);
      const bGroup = await bHost.enableTelegramGroup(
        { botId: "202", ...room }, groupSelection);
      const groupMessage = { ...room, chatType: "supergroup" as const,
        messageId: "7", senderId: "42", senderName: "Synthetic member",
        senderIsBot: false, senderKind: "human" as const,
        sentAt: 1_800_000_000, text: "Separate group activity" };
      await aHost.recordTelegramGroup({ botId: "101", ...groupMessage });
      await bHost.recordTelegramGroup({ botId: "202", ...groupMessage });
      strictEqual(aDb.getMessages(aGroup.conversationId).length, 1);
      strictEqual(bDb.getMessages(bGroup.conversationId).length, 1);
      await aContacts.addOutbound("101", "202", "@recipient_bot", "B bot");
      const controller = new AbortController();
      setSendDmRuntime({ botId: "101", statePath: aPath, signal: controller.signal,
        service: aHost });
      const toolResult = await sendTelegramDmTool.execute({
        recipient_id: "202", text: "A original public hello",
      }, { toolCallId: "tool-a-to-b", conversationId: source.id });
      strictEqual(toolResult.isError, undefined);
      strictEqual(toolResult.content.includes("held"), true);
      strictEqual(aDb.getMessages(source.id).filter((m: { role: string }) =>
        m.role === "assistant").length, 0);
      let probeSends = 0;
      strictEqual(await syncOutgoingOnce(aHost, "101",
        async (chatId, text, _topic, item) => {
          probeSends++;
          strictEqual(chatId, "202");
          strictEqual(item?.probeUsername, "@recipient_bot");
          strictEqual(text.includes("no companion message"), true);
          await aHost.recordTelegramDmPart("101", item!.sequence, 0, "11", "202");
        }), "sent");
      strictEqual(probeSends, 1);
      strictEqual((await bContacts.list("202")).knocks.length, 0);
      await aContacts.reconcileProbes("101", aHost);
      strictEqual((await aContacts.list("101")).contacts[0].verified, true);
      const aBinding = aDb.getTelegramDmBinding({ botId: "101", chatId: "202" })!;
      strictEqual(aDb.getMessages(aBinding.conversationId).filter((m: {
        role: string; content: string }) => m.role === "assistant" &&
        m.content === "A original public hello").length, 1);

      const receiveB = createIncomingHandler({ statePath: bPath,
        externalConversations: bHost }, "202");
      let actualSends = 0;
      strictEqual(await syncOutgoingOnce(aHost, "101",
        async (chatId, text, _topic, item) => {
          actualSends++;
          strictEqual(chatId, "202");
          strictEqual(item?.probeUsername, undefined);
          await aHost.recordTelegramDmPart("101", item!.sequence, 0, "12", "202");
          await receiveB({ updateId: 1, botId: "202", chatId: "101",
            senderId: "101", senderName: "A bot", senderIsBot: true,
            sentAt: 1_800_000_000, messageId: "12", text });
        }), "sent");
      strictEqual(actualSends, 1);
      strictEqual((await bContacts.list("202")).knocks.length, 1);
      strictEqual(bDb.listTelegramDmBindings().length, 0);
      await bContacts.approve("202", "101", bHost);
      const bBinding = bDb.getTelegramDmBinding({ botId: "202", chatId: "101" })!;
      const bMessages = bDb.getMessages(bBinding.conversationId);
      strictEqual(bMessages.filter((m: { role: string; content: string }) =>
        m.role === "user" && m.content === "A original public hello").length, 1);
      strictEqual(bMessages.filter((m: { role: string; content: string }) =>
        m.role === "assistant" && m.content === "B ordinary reply").length, 1);

      const receiveA = createIncomingHandler({ statePath: aPath,
        externalConversations: aHost }, "101");
      let replies = 0;
      strictEqual(await syncOutgoingOnce(bHost, "202",
        async (_chatId, text, _topic, item) => {
          replies++;
          await bHost.recordTelegramDmPart("202", item!.sequence, 0, "13", "101");
          const reply: TelegramText = { updateId: 2, botId: "101",
            chatId: "202", senderId: "202", senderName: "B bot",
            senderIsBot: true, sentAt: 1_800_000_001,
            messageId: "13", text };
          await receiveA(reply);
          await receiveA({ ...reply, updateId: 3 }); // Telegram replay.
        }), "sent");
      strictEqual(replies, 1);
      strictEqual(aDb.getMessages(aBinding.conversationId).filter((m: {
        role: string; content: string }) => m.role === "user" &&
        m.content === "B ordinary reply").length, 1);
      strictEqual(await syncOutgoingOnce(aHost, "101", async () =>
        { throw new Error("unexpected send"); }), "idle");
      strictEqual(aDb.getMessages(aGroup.conversationId).length, 1);
      strictEqual(bDb.getMessages(bGroup.conversationId).length, 1);
      strictEqual(aDb.getTelegramGroupBinding(
        { botId: "101", ...room })?.conversationId, aGroup.conversationId);
      strictEqual(bDb.getTelegramGroupBinding(
        { botId: "202", ...room })?.conversationId, bGroup.conversationId);
    } finally {
      setSendDmRuntime();
      aDb.close(); bDb.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
