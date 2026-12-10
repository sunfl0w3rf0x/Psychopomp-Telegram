import { strictEqual } from "node:assert/strict";
import { PrivateContacts } from "./private-contacts.ts";
import { PrivateDmPolicy } from "./private-dm-policy.ts";
import { dmReactionTool, reactionJournal, setReactionRuntime } from "./reactions.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";
import { createTelegramTransport, TelegramApiError } from "./telegram.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import type { PluginServices } from "./plugin.ts";

Deno.test("private reaction targets the claimed receipt, ends the turn, and obeys budget", async () => {
  const root = await Deno.makeTempDir();
  const controller = new AbortController();
  let mode: "active" | "observe-only" = "active";
  let enabled = true;
  let allowed = true;
  const service = {
    async listTelegramDmSettings() { return { bindings: [{ botId: "101",
      chatId: "202", conversationId: "dm-202", enabled,
      participation: mode, stale: false, title: "Synthetic" }], conversations: [] }; },
    async setTelegramDmParticipation(_key: unknown, next: typeof mode) { mode = next; },
    async setTelegramDmEnabled(_key: unknown, next: boolean) { enabled = next; },
  } as unknown as PsycherosExternalConversationService;
  const sent: string[] = [];
  try {
    await new PrivateContacts(root).addOutbound("101", "202", "@synthetic_peer", "Peer");
    await new PrivateDmPolicy(root).configure({ senderHourlyLimit: 12,
      installationHourlyLimit: 60, outboundSegmentsHourlyLimit: 120,
      reactionHourlyLimit: 1 });
    setReactionRuntime({ botId: "101", statePath: root,
      signal: controller.signal, service,
      async send(chatId, messageId, emoji, _signal, beforeSend) {
        strictEqual(await beforeSend?.(), true);
        sent.push(`${chatId}:${messageId}:${emoji}`);
      } });
    const ctx = (toolCallId: string, messageId: string) => ({ toolCallId,
      conversationId: "dm-202",
      telegramReactionTarget: { kind: "dm" as const, messageId },
      externalTurnAllowed: () => allowed });
    strictEqual(dmReactionTool.visibleIn({ conversationId: "dm-202",
      telegramReactionTarget: { kind: "dm", messageId: "17" },
      db: { listTelegramDmBindings: () => [{ botId: "101",
        conversationId: "dm-202", enabled: true, participation: "active" }] } }), true);
    strictEqual(dmReactionTool.visibleIn({ conversationId: "dm-202",
      telegramReactionTarget: { kind: "group", messageId: "17" },
      db: { listTelegramDmBindings: () => [] } }), false);
    const result = await dmReactionTool.execute({ action: "react", emoji: "❤️" },
      ctx("call-1", "17"));
    strictEqual(result.endExternalTurn, true);
    strictEqual(result.isError, undefined);
    strictEqual(sent.join(","), "202:17:❤️");
    strictEqual((await dmReactionTool.execute({ action: "react", emoji: "❤️" },
      ctx("call-1", "17"))).endExternalTurn, true);
    strictEqual(sent.length, 1);
    strictEqual((await dmReactionTool.execute({ action: "react", emoji: "❤️" },
      ctx("call-2", "18"))).isError, true);
    strictEqual(sent.length, 1);
    strictEqual((await new PrivateDmPolicy(root).status("101")).reactions, 1);
    strictEqual((await reactionJournal(root, "dm").list("101"))[0].telegramMessageId, "17");
    strictEqual((await reactionJournal(root).list("101")).length, 0);
    strictEqual((await dmReactionTool.execute({ action: "pass" },
      ctx("pass", "19"))).endExternalTurn, true);
    allowed = false;
    strictEqual((await dmReactionTool.execute({ action: "pass" },
      ctx("refused", "20"))).isError, true);
    allowed = true;
    await new PrivateContacts(root).setState("101", "202", "paused", service);
    strictEqual((await dmReactionTool.execute({ action: "react", emoji: "❤️" },
      ctx("paused", "21"))).isError, true);
    strictEqual(sent.length, 1);
  } finally { setReactionRuntime(); await Deno.remove(root, { recursive: true }); }
});

Deno.test("uncertain private reaction is not retried and owner review never sends", async () => {
  const root = await Deno.makeTempDir();
  const controller = new AbortController();
  let calls = 0;
  const service = { async listTelegramDmSettings() { return {
    bindings: [{ botId: "101", chatId: "202", conversationId: "dm-202",
      enabled: true, participation: "active", stale: false, title: "Synthetic" }],
    conversations: [] }; } } as unknown as PsycherosExternalConversationService;
  try {
    await new PrivateContacts(root).addOutbound("101", "202", "@synthetic_peer", "Peer");
    setReactionRuntime({ botId: "101", statePath: root,
      signal: controller.signal, service,
      async send() { calls++; throw new Error("connection dropped after send"); } });
    const ctx = { toolCallId: "uncertain", conversationId: "dm-202",
      telegramReactionTarget: { kind: "dm" as const, messageId: "77" },
      externalTurnAllowed: () => true };
    const result = await dmReactionTool.execute({ action: "react", emoji: "❤️" }, ctx);
    strictEqual(result.isError, true);
    strictEqual(result.endExternalTurn, true);
    strictEqual((await reactionJournal(root, "dm").list("101"))[0].state, "uncertain");
    strictEqual((await dmReactionTool.execute({ action: "react", emoji: "❤️" }, ctx))
      .endExternalTurn, true);
    strictEqual(calls, 1);
    const route = createSettingsRoutes(async () => {}, () => undefined)
      .find((item) => item.path === "/reaction-reconcile")!;
    const services: PluginServices = { statePath: root,
      readSecrets: async () => ({ [TOKEN_KEY]: "101:synthetic" }) };
    const response = await route.handler(new Request("http://localhost/reaction-reconcile", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionId: "uncertain", outcome: "sent", kind: "dm" }),
    }), services);
    strictEqual(response.status, 200);
    strictEqual((await reactionJournal(root, "dm").list("101"))[0].state, "sent");
    strictEqual(calls, 1);
  } finally { setReactionRuntime(); await Deno.remove(root, { recursive: true }); }
});

Deno.test("native private transport calls setMessageReaction with exact positive IDs", async () => {
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const transport = createTelegramTransport("101:synthetic", (url, init) => {
    const method = String(url).split("/").at(-1)!;
    calls.push({ method, body: JSON.parse(String(init?.body)) });
    return Promise.resolve(Response.json({ ok: true, result: true }));
  }, { sendIntervalMs: 0 });
  const signal = new AbortController().signal;
  await transport.sendReaction("202", "17", "❤️", signal, async () => true);
  strictEqual(calls.length, 1);
  strictEqual(calls[0].method, "setMessageReaction");
  strictEqual(calls[0].body.chat_id, "202");
  strictEqual(calls[0].body.message_id, 17);
  strictEqual((calls[0].body.reaction as Array<{ emoji: string }>)[0].emoji, "❤️");
  let refused = false;
  try { await transport.sendReaction("202", "18", "❤️", signal, async () => false); }
  catch { refused = true; }
  strictEqual(refused, true);
  strictEqual(calls.length, 1);
  // A confirmed provider rejection remains a definite failure, not a resend.
  strictEqual(new TelegramApiError("setMessageReaction", "response", 400, true)
    .confirmedRejected, true);
});

Deno.test("primary human DM reactions retain the established budget exemption", async () => {
  const root = await Deno.makeTempDir();
  const controller = new AbortController();
  let sends = 0;
  const service = { async listTelegramDmSettings() { return {
    bindings: [{ botId: "101", chatId: "42", conversationId: "dm-42",
      enabled: true, participation: "active", stale: false, title: "Human" }],
    conversations: [] }; } } as unknown as PsycherosExternalConversationService;
  try {
    const policy = new PrivateDmPolicy(root);
    await policy.configure({ senderHourlyLimit: 12, installationHourlyLimit: 60,
      outboundSegmentsHourlyLimit: 120, reactionHourlyLimit: 1 });
    await policy.setPrimary("101", "42", ["42"]);
    setReactionRuntime({ botId: "101", statePath: root,
      signal: controller.signal, service, async send() { sends++; } });
    for (const messageId of ["17", "18"]) {
      const result = await dmReactionTool.execute({ action: "react", emoji: "❤️" }, {
        toolCallId: `human-${messageId}`, conversationId: "dm-42",
        telegramReactionTarget: { kind: "dm", messageId },
        externalTurnAllowed: () => true });
      strictEqual(result.endExternalTurn, true);
    }
    strictEqual(sends, 2);
    strictEqual((await policy.status("101")).reactions, 0);
  } finally { setReactionRuntime(); await Deno.remove(root, { recursive: true }); }
});

Deno.test("confirmed private reaction rejection is journaled as failed", async () => {
  const root = await Deno.makeTempDir();
  const controller = new AbortController();
  const service = { async listTelegramDmSettings() { return {
    bindings: [{ botId: "101", chatId: "202", conversationId: "dm-202",
      enabled: true, participation: "active", stale: false, title: "Peer" }],
    conversations: [] }; } } as unknown as PsycherosExternalConversationService;
  try {
    await new PrivateContacts(root).addOutbound("101", "202", "@synthetic_peer", "Peer");
    setReactionRuntime({ botId: "101", statePath: root,
      signal: controller.signal, service, async send() {
        throw new TelegramApiError("setMessageReaction", "response", 400, true);
      } });
    const result = await dmReactionTool.execute({ action: "react", emoji: "❤️" }, {
      toolCallId: "rejected", conversationId: "dm-202",
      telegramReactionTarget: { kind: "dm", messageId: "17" },
      externalTurnAllowed: () => true });
    strictEqual(result.isError, true);
    strictEqual(result.endExternalTurn, false);
    strictEqual((await reactionJournal(root, "dm").list("101"))[0].state, "failed");
  } finally { setReactionRuntime(); await Deno.remove(root, { recursive: true }); }
});
