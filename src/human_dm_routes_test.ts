import { deepStrictEqual, strictEqual } from "node:assert/strict";
import {
  isBlockedHumanDm,
  listDiscoveredDms,
  rememberDiscoveredDm,
} from "./discovery.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import type { PluginServices } from "./plugin.ts";

Deno.test("owner actions cannot block an authorized DM and stay scoped to one bot", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-request-route-" });
  let bound = false;
  const services: PluginServices = {
    statePath: root,
    readSecrets: () => Promise.resolve({ [TOKEN_KEY]: "101:synthetic" }),
    externalConversations: {
      listTelegramDmSettings: () =>
        Promise.resolve({
          bindings: bound
            ? [{
              botId: "101",
              chatId: "500",
              conversationId: "existing",
              enabled: true,
              participation: "active" as const,
              title: "Existing",
              stale: false,
            }]
            : [],
          conversations: [],
        }),
    } as unknown as PluginServices["externalConversations"],
  };
  const route = createSettingsRoutes(() => Promise.resolve(), () => undefined)
    .find((item) => item.path === "/human-dm-request")!;
  const call = (chatId: string, action: string) =>
    route.handler(
      new Request("http://localhost/api/plugins/psychopomp/human-dm-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, action }),
      }),
      services,
    );
  const message = {
    botId: "101",
    chatId: "500",
    senderId: "500",
    senderName: "Unknown",
    senderIsBot: false,
    messageId: "1",
    sentAt: 1_700_000_000,
    text: "Not authorized",
  } as Parameters<typeof rememberDiscoveredDm>[1];
  try {
    await rememberDiscoveredDm(root, message);
    await rememberDiscoveredDm(root, { ...message, botId: "202" });
    bound = true;
    strictEqual((await call("500", "block")).status, 409);
    strictEqual(await isBlockedHumanDm(root, "101", "500"), false);
    bound = false;
    strictEqual((await call("500", "block")).status, 200);
    strictEqual(await isBlockedHumanDm(root, "101", "500"), true);
    deepStrictEqual((await listDiscoveredDms(root)).map((row) => row.botId), [
      "202",
    ]);
    strictEqual((await call("500", "unblock")).status, 200);
    strictEqual(await isBlockedHumanDm(root, "101", "500"), false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
