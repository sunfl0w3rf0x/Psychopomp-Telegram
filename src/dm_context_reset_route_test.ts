import { strictEqual } from "node:assert/strict";
import { rememberDiscoveredDm } from "./discovery.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import type { PluginServices } from "./plugin.ts";

Deno.test("DM reset settings route scopes the selected authorized chat", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-dm-reset-route-" });
  const requestId = "11111111-1111-4111-8111-111111111111";
  let calls = 0;
  const services: PluginServices = {
    statePath: root,
    readSecrets: () => Promise.resolve({ [TOKEN_KEY]: "101:synthetic" }),
    externalConversations: {
      rotateTelegramDmContext: (
        key: { botId: string; chatId: string },
        expected: string,
        request: string,
        title: string,
      ) => {
        calls++;
        strictEqual(key.botId, "101");
        strictEqual(key.chatId, "500");
        strictEqual(expected, "old");
        strictEqual(request, requestId);
        strictEqual(title, "Telegram DM · Synthetic owner");
        return Promise.resolve({
          previousConversationId: "old",
          conversationId: "new",
          created: true,
        });
      },
    } as unknown as PluginServices["externalConversations"],
  };
  const route = createSettingsRoutes(() => Promise.resolve(), () => undefined)
    .find((item) => item.path === "/reset-dm")!;
  const call = (chatId: string, headers = {}) =>
    route.handler(
      new Request("http://localhost/api/plugins/psychopomp/reset-dm", {
        method: "POST",
        headers,
        body: JSON.stringify({
          chatId,
          expectedConversationId: "old",
          requestId,
        }),
      }),
      services,
    );
  try {
    strictEqual((await call("500")).status, 409);
    await rememberDiscoveredDm(root, {
      updateId: 1,
      botId: "101",
      chatId: "500",
      messageId: "1",
      senderId: "500",
      senderName: "Synthetic owner",
      senderIsBot: false,
      sentAt: 1_700_000_000,
      text: "Synthetic",
    });
    strictEqual(
      (await call("500", { "Sec-Fetch-Site": "cross-site" })).status,
      403,
    );
    strictEqual((await call("501")).status, 409);
    const response = await call("500");
    strictEqual(response.status, 200);
    strictEqual((await response.json()).conversationId, "new");
    strictEqual(calls, 1);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
