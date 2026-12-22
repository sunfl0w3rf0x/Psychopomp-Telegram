import { strictEqual } from "node:assert/strict";
import { PrivateContacts } from "./private-contacts.ts";
import { voluntaryDestinations } from "./destinations.ts";
import { sendTelegramDmTool, setSendDmRuntime } from "./send-dm-tool.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";

Deno.test("opaque destinations route approved companion, human and topic sends", async () => {
  const root = await Deno.makeTempDir();
  const sent: string[] = [];
  let groupPaused = false;
  let humanEnabled = true;
  const host = {
    async listTelegramDmSettings() { return { bindings: [
      { botId: "101", chatId: "202", conversationId: "bot-conv",
        enabled: true, participation: "active", stale: false, title: "Peer" },
      { botId: "101", chatId: "303", conversationId: "human-conv",
        enabled: humanEnabled, participation: "active", stale: false,
        title: "Approved human" },
    ], conversations: [] }; },
    async listTelegramVerifiedHumanDms() { return ["human-conv"]; },
    async listTelegramGroupSettings() { return [{ chatId: "-404",
      topicId: "7", chatType: "supergroup", conversationId: "group-conv",
      enabled: true, outboundPaused: groupPaused, stale: false,
      needsReapproval: false, title: "Approved room",
      turnPolicy: { mode: "active", paused: false } }]; },
    async queueTelegramDmToolMessage(input: { chatId: string;
      requireHumanReceipt?: boolean }) {
      sent.push(`dm:${input.chatId}:${!!input.requireHumanReceipt}`);
      return { sequence: sent.length, conversationId: "destination",
        messageId: "row", created: true }; },
    async queueTelegramGroupToolMessage(input: { chatId: string;
      topicId: string }) {
      sent.push(`group:${input.chatId}:${input.topicId}`);
      return { sequence: sent.length, conversationId: "group-conv",
        messageId: "row", created: true }; },
    async queueTelegramContactProbe() { return { sequence: 1 }; },
    async listTelegramContactProbeReceipts() { return []; },
    async recordTelegramDmPart() {},
  } as unknown as PsycherosExternalConversationService;
  setSendDmRuntime({ botId: "101", statePath: root,
    signal: new AbortController().signal, service: host });
  try {
    await new PrivateContacts(root).addOutbound("101", "202",
      "@synthetic_peer", "Synthetic peer");
    const rows = await voluntaryDestinations(root, "101", host);
    strictEqual(rows.length, 3);
    strictEqual(rows.every((row) => /^tg_[0-9a-f]{24}$/.test(row.selector)),
      true);
    const invoke = (kind: string, callId: string) =>
      sendTelegramDmTool.execute({ destination: rows.find((row) =>
        row.kind === kind)!.selector, text: "Synthetic public text" },
      { toolCallId: callId, conversationId: "source" });
    strictEqual((await invoke("human", "human-send")).isError, undefined);
    strictEqual((await invoke("group", "group-send")).isError, undefined);
    strictEqual(sent.join(","), "dm:303:true,group:-404:7");
    strictEqual((await invoke("companion", "bot-send")).isError, undefined);
    // An unverified bot is held for the existing exact-ID neutral probe.
    strictEqual(sent.length, 2);
    humanEnabled = false;
    strictEqual((await invoke("human", "human-denied")).isError, true);
    groupPaused = true;
    strictEqual((await invoke("group", "group-denied")).isError, true);
    strictEqual(sent.length, 2);
    strictEqual((await sendTelegramDmTool.execute({ destination:
      "tg_000000000000000000000000", text: "No" },
      { toolCallId: "unknown", conversationId: "source" })).isError, true);
  } finally { setSendDmRuntime(); await Deno.remove(root, { recursive: true }); }
});
