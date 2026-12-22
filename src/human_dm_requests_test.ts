import { deepStrictEqual as assertEquals } from "node:assert/strict";
import {
  blockDiscoveredDm,
  dismissDiscoveredDm,
  isBlockedHumanDm,
  listBlockedHumanDms,
  listDiscoveredDms,
  rememberDiscoveredDm,
  unblockDiscoveredDm,
} from "./discovery.ts";
import { createIncomingHandler } from "./plugin.ts";
import type { PluginServices } from "./plugin.ts";

function message(botId: string, chatId: string) {
  return {
    botId,
    chatId,
    senderId: chatId,
    senderName: "Unknown",
    senderIsBot: false,
    messageId: "1",
    sentAt: 1_700_000_000,
    text: "not stored in discovery",
  } as Parameters<typeof rememberDiscoveredDm>[1];
}

Deno.test("dismissal is persistent until a later discovery; block survives repeat discovery", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-human-dm-" });
  try {
    await rememberDiscoveredDm(root, message("101", "500"));
    await rememberDiscoveredDm(root, message("202", "500"));
    await dismissDiscoveredDm(root, "101", "500");
    assertEquals((await listDiscoveredDms(root)).map((r) => r.botId), ["202"]);
    await rememberDiscoveredDm(root, message("101", "500"));
    assertEquals((await listDiscoveredDms(root)).length, 2);
    await blockDiscoveredDm(root, "101", "500");
    await rememberDiscoveredDm(root, message("101", "500"));
    assertEquals(await isBlockedHumanDm(root, "101", "500"), true);
    assertEquals((await listDiscoveredDms(root)).map((r) => r.botId), ["202"]);
    assertEquals(await listBlockedHumanDms(root), [{
      botId: "101",
      chatId: "500",
    }]);
    await unblockDiscoveredDm(root, "101", "500");
    assertEquals(await isBlockedHumanDm(root, "101", "500"), false);
    assertEquals((await listDiscoveredDms(root)).length, 1);
    await rememberDiscoveredDm(root, message("101", "500"));
    assertEquals((await listDiscoveredDms(root)).length, 2);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("blocked human DM stops before host intake", async () => {
  const root = await Deno.makeTempDir({
    prefix: "psychopomp-human-dm-intake-",
  });
  try {
    await blockDiscoveredDm(root, "101", "500");
    let hostCalls = 0;
    const incoming = createIncomingHandler({
      statePath: root,
      externalConversations: {
        recordTelegramDm: () => {
          hostCalls++;
          throw new Error("Blocked DM reached the host");
        },
      } as unknown as PluginServices["externalConversations"],
    }, "101");
    await incoming(message("101", "500"));
    assertEquals(hostCalls, 0);
    assertEquals(await listDiscoveredDms(root), []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
