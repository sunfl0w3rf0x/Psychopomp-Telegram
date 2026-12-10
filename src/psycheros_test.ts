import { deepStrictEqual } from "node:assert/strict";
import { createDmHandler } from "./bridge.ts";
import {
  createPsycherosHost,
  type PsycherosExternalConversationService,
} from "./psycheros.ts";
import type { TelegramText } from "./telegram.ts";

const message: TelegramText = {
  updateId: 12,
  botId: "123",
  chatId: "4000000000123",
  messageId: "7",
  senderId: "4000000000123",
  senderName: "Test Sender",
  senderIsBot: false,
  sentAt: 1700000000,
  text: "I am here",
};

Deno.test("bridge sends only Telegram DM fields to the host recording capability", async () => {
  const calls: unknown[] = [];
  const turns: unknown[] = [];
  const service: PsycherosExternalConversationService = {
    requestTelegramDmTurn(key) {
      turns.push(key);
      return Promise.resolve({ state: "ignored" });
    },
    recordTelegramDm(input) {
      calls.push(input);
      return Promise.resolve({
        status: calls.length === 1 ? "recorded" : "duplicate",
        conversationId: "bound",
        messageId: "stored",
      });
    },
  };
  const handle = createDmHandler(createPsycherosHost(service));
  await handle(message);
  await handle({ ...message, updateId: 13, senderName: "Changed Name" });
  deepStrictEqual(calls, [
    {
      botId: "123",
      chatId: "4000000000123",
      messageId: "7",
      senderId: "4000000000123",
      senderName: "Test Sender",
      senderIsBot: false,
      sentAt: 1700000000,
      text: "I am here",
      replyToMessageId: undefined,
    },
    {
      botId: "123",
      chatId: "4000000000123",
      messageId: "7",
      senderId: "4000000000123",
      senderName: "Changed Name",
      senderIsBot: false,
      sentAt: 1700000000,
      text: "I am here",
      replyToMessageId: undefined,
    },
  ]);
  deepStrictEqual(turns, [
    { botId: "123", chatId: "4000000000123", messageId: "7" },
    { botId: "123", chatId: "4000000000123", messageId: "7" },
  ]);
});
