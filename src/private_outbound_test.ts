import { strictEqual } from "node:assert/strict";
import { PrivateContacts, privateContacts } from "./private-contacts.ts";
import { sendTelegramDmTool, setSendDmRuntime } from "./send-dm-tool.ts";
import { createTelegramTransport, CONTACT_PROBE_TEXT,
  TelegramApiError } from "./telegram.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";

function outboundHost() {
  const probes: Array<{ toolCallId: string; username: string }> = [];
  const messages: Array<{ toolCallId: string; chatId: string; content: string }> = [];
  const receipts: Array<{ sequence: number; toolCallId: string;
    expectedChatId: string; acceptedChatId: string;
    telegramMessageId: string }> = [];
  const host: PsycherosExternalConversationService = {
    recordTelegramDm: () => Promise.resolve({ status: "ignored", reason: "unbound" }),
    enableTelegramDm: () => Promise.resolve({ conversationId: "destination",
      conversationCreated: true }),
    setTelegramDmParticipation: () => Promise.resolve(),
    queueTelegramContactProbe(input) {
      probes.push({ toolCallId: input.toolCallId, username: input.username });
      return Promise.resolve({ sequence: 1 });
    },
    queueTelegramDmToolMessage(input) {
      messages.push({ toolCallId: input.toolCallId, chatId: input.chatId,
        content: input.content });
      return Promise.resolve({ sequence: messages.length,
        conversationId: "destination", messageId: "assistant-id",
        created: true });
    },
    recordTelegramDmPart: () => Promise.resolve(),
    listTelegramContactProbeReceipts: () => Promise.resolve(receipts),
  };
  return { host, probes, messages, receipts };
}

Deno.test("voluntary DM requires exact approved recipient and holds text for verification", async () => {
  const path = await Deno.makeTempDir();
  const fake = outboundHost();
  const signal = new AbortController().signal;
  setSendDmRuntime({ botId: "101", statePath: path, signal,
    service: fake.host });
  try {
    const call = (recipient_id?: string) => sendTelegramDmTool.execute({
      recipient_id, text: "Public original",
    }, { toolCallId: "tool-1", conversationId: "source" });
    strictEqual((await call()).isError, true);
    strictEqual((await call("999")).isError, true); // No default-owner fallback.
    await privateContacts(path).addOutbound("101", "202", "@recipient_bot",
      "Recipient");
    const result = await call("202");
    strictEqual(result.isError, undefined);
    strictEqual(result.content.includes("held"), true);
    strictEqual(fake.messages.length, 0);
    strictEqual(fake.probes.length, 1);
    fake.receipts.push({ sequence: 1, toolCallId: "tool-1",
      expectedChatId: "202", acceptedChatId: "202", telegramMessageId: "7" });
    await privateContacts(path).reconcileProbes("101", fake.host);
    strictEqual(fake.messages.length, 1);
    strictEqual(fake.messages[0].chatId, "202");
    strictEqual(fake.messages[0].content, "Public original");
    await privateContacts(path).reconcileProbes("101", fake.host);
    strictEqual(fake.messages.length, 1);
  } finally {
    setSendDmRuntime();
    await Deno.remove(path, { recursive: true });
  }
});

Deno.test("username mismatch blocks all held content and cannot redirect approval", async () => {
  const path = await Deno.makeTempDir();
  const fake = outboundHost();
  try {
    const contacts = privateContacts(path);
    await contacts.addOutbound("101", "202", "@recipient_bot", "Recipient");
    await contacts.queueIntent({ botId: "101", accountId: "202",
      sourceConversationId: "source", toolCallId: "tool-2",
      content: "Secret public content" }, fake.host);
    fake.receipts.push({ sequence: 1, toolCallId: "tool-2",
      expectedChatId: "202", acceptedChatId: "999", telegramMessageId: "8" });
    await contacts.reconcileProbes("101", fake.host);
    strictEqual(fake.messages.length, 0);
    strictEqual((await contacts.list("101")).contacts[0].routeBlocked, true);
    strictEqual((await contacts.list("101")).outboundPending[0].state,
      "blocked");
    strictEqual(await contacts.allowedDelivery("101", "202"), false);
    await contacts.updateRoute("101", "202", "@corrected_bot");
    strictEqual((await contacts.list("101")).contacts[0].routeBlocked, false);
    await contacts.reconcileProbes("101", fake.host);
    strictEqual(fake.messages.length, 0); // Old text never rerouted.
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("probe sends only neutral text and compares Telegram's numeric result", async () => {
  const sends: string[] = [];
  const accepted: string[] = [];
  const transport = createTelegramTransport("101:synthetic", (_url, options) => {
    const body = JSON.parse(String(options?.body)) as {
      chat_id: string; text: string };
    sends.push(body.text);
    strictEqual(body.chat_id, "@recipient_bot");
    return Promise.resolve(Response.json({ ok: true,
      result: { message_id: 9, chat: { id: 999 } } }));
  }, { sendIntervalMs: 0 });
  let mismatch = false;
  try {
    await transport.sendContactProbe("@recipient_bot", "202",
      new AbortController().signal, {
        onAccepted: async (_id, chatId) => { accepted.push(chatId); },
      });
  } catch (error) {
    mismatch = error instanceof TelegramApiError;
  }
  strictEqual(mismatch, true);
  strictEqual(sends.length, 1);
  strictEqual(sends[0], CONTACT_PROBE_TEXT);
  strictEqual(accepted[0], "999");
});

Deno.test("pause and revoke prevent a queued verified contact delivery", async () => {
  const path = await Deno.makeTempDir();
  const fake = outboundHost();
  try {
    const contacts = privateContacts(path);
    await contacts.addOutbound("101", "202", "@recipient_bot", "Recipient");
    await contacts.queueIntent({ botId: "101", accountId: "202",
      sourceConversationId: "source", toolCallId: "tool-3",
      content: "Public content" }, fake.host);
    fake.receipts.push({ sequence: 1, toolCallId: "tool-3",
      expectedChatId: "202", acceptedChatId: "202", telegramMessageId: "10" });
    await contacts.reconcileProbes("101", fake.host);
    const service = { ...fake.host,
      setTelegramDmEnabled: () => Promise.resolve() };
    await contacts.setState("101", "202", "paused", service);
    strictEqual(await contacts.allowedDelivery("101", "202"), false);
    await contacts.setState("101", "202", "revoked", service);
    strictEqual(await contacts.allowedDelivery("101", "202"), false);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("neutral probe update never enters recipient companion intake", async () => {
  const controller = new AbortController();
  let handled = 0;
  let saved = 0;
  const transport = createTelegramTransport("202:synthetic", () =>
    Promise.resolve(Response.json({ ok: true, result: [{
      update_id: 4,
      message: { chat: { id: 101, type: "private" }, message_id: 11,
        from: { id: 101, first_name: "A", is_bot: true },
        date: 1_800_000_000, text: CONTACT_PROBE_TEXT },
    }] })), { sendIntervalMs: 0 });
  await transport.poll(async () => { handled++; }, controller.signal, {
    load: async () => undefined,
    save: async (_id, offset) => { saved = offset; controller.abort(); },
  });
  strictEqual(handled, 0);
  strictEqual(saved, 5);
});

Deno.test("accepted private text records Telegram message IDs and rejects missing chat identity", async () => {
  const recorded: Array<{ part: number; messageId: string; chatId: string }> = [];
  let includeChat = true;
  const transport = createTelegramTransport("101:synthetic", () =>
    Promise.resolve(Response.json({ ok: true, result: {
      message_id: 55, ...(includeChat ? { chat: { id: 202 } } : {}),
    } })), { sendIntervalMs: 0 });
  await transport.sendDmText("202", "Public text",
    new AbortController().signal, {
      onAccepted: async (part, messageId, chatId) => {
        recorded.push({ part, messageId, chatId });
      },
    });
  strictEqual(recorded.length, 1);
  strictEqual(recorded[0].messageId, "55");
  strictEqual(recorded[0].chatId, "202");
  includeChat = false;
  let uncertain = false;
  try {
    await transport.sendDmText("202", "Second public text",
      new AbortController().signal, { onAccepted: async () => {} });
  } catch (error) { uncertain = error instanceof TelegramApiError; }
  strictEqual(uncertain, true);
});

Deno.test("restart after accepted probe resumes one destination enqueue", async () => {
  const path = await Deno.makeTempDir();
  const fake = outboundHost();
  try {
    const first = new PrivateContacts(path);
    await first.addOutbound("101", "202", "@recipient_bot", "Recipient");
    await first.queueIntent({ botId: "101", accountId: "202",
      sourceConversationId: "source", toolCallId: "restart-tool",
      content: "Original after restart" }, fake.host);
    fake.receipts.push({ sequence: 1, toolCallId: "restart-tool",
      expectedChatId: "202", acceptedChatId: "202", telegramMessageId: "55" });
    await new PrivateContacts(path).reconcileProbes("101", fake.host);
    strictEqual(fake.messages.length, 1);
    await new PrivateContacts(path).reconcileProbes("101", fake.host);
    strictEqual(fake.messages.length, 1);
  } finally { await Deno.remove(path, { recursive: true }); }
});
