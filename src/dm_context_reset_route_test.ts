import { strictEqual } from "node:assert/strict";
import { dismissDiscoveredDm, rememberDiscoveredDm } from "./discovery.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import type { PluginServices } from "./plugin.ts";

Deno.test("DM reset settings route scopes the selected authorized chat", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-dm-reset-route-" });
  const requestId = "11111111-1111-4111-8111-111111111111";
  let calls = 0;
  let authorized = false;
  let expectedTitle = "Telegram DM · Synthetic owner";
  const services: PluginServices = {
    statePath: root,
    readSecrets: () => Promise.resolve({ [TOKEN_KEY]: "101:synthetic" }),
    externalConversations: {
      listTelegramDmSettings: () =>
        Promise.resolve({
          bindings: authorized
            ? [{
              botId: "101",
              chatId: "500",
              conversationId: "old",
              enabled: false,
              participation: "active",
              title: "Old",
              stale: true,
            }]
            : [],
          conversations: [],
        }),
      rotateTelegramDmContext: (
        key: { botId: string; chatId: string },
        expected: string,
        request: string,
        title: string,
        existingConversationId?: string,
      ) => {
        calls++;
        strictEqual(key.botId, "101");
        strictEqual(key.chatId, "500");
        strictEqual(expected, "old");
        strictEqual(request, requestId);
        strictEqual(title, expectedTitle);
        strictEqual(existingConversationId, "selected");
        return Promise.resolve({
          previousConversationId: "old",
          conversationId: "new",
          created: true,
        });
      },
      getTelegramDmResetStatus: (key: { botId: string; chatId: string }) => {
        strictEqual(key.botId, "101");
        strictEqual(key.chatId, "500");
        return Promise.resolve({
          conversationId: "old",
          stale: true,
          runningTurns: 1,
          uncertainTurns: 0,
          unclaimedInputs: 6,
          unsentOutputs: 0,
          sendingDeliveries: 0,
          uncertainDeliveries: 1,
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
          existingConversationId: "selected",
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
    authorized = true;
    const chatsRoute = createSettingsRoutes(
      () => Promise.resolve(),
      () => undefined,
    )
      .find((item) => item.path === "/chats" && item.method === "GET")!;
    const chats = await chatsRoute.handler(
      new Request("http://localhost/api/plugins/psychopomp/chats"),
      services,
    );
    strictEqual(
      (await chats.json()).dmResetStatus[0].status.unclaimedInputs,
      6,
    );
    const response = await call("500");
    strictEqual(response.status, 200);
    strictEqual((await response.json()).conversationId, "new");
    strictEqual(calls, 1);
    await dismissDiscoveredDm(root, "101", "500");
    expectedTitle = "Telegram DM · 500";
    strictEqual((await call("500")).status, 200);
    strictEqual(calls, 2);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
