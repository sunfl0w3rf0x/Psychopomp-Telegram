import { strictEqual } from "node:assert/strict";
import { rememberDiscoveredGroup } from "./discovery.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import { filePollingProgress } from "./progress.ts";
import type { PluginServices } from "./plugin.ts";

Deno.test("group reset route selects the exact approved topic and refuses cross-site requests", async () => {
  const root = await Deno.makeTempDir({
    prefix: "psychopomp-group-reset-route-",
  });
  const calls: string[] = [];
  let approved = false;
  try {
    for (const topicId of ["", "7", "8"]) {
      await rememberDiscoveredGroup(root, {
        updateId: topicId ? Number(topicId) : 1,
        botId: "101",
        chatId: "-500",
        topicId,
        chatType: "supergroup",
        chatTitle: "Synthetic room",
        messageId: topicId || "1",
        senderId: "42",
        senderName: "Synthetic human",
        senderIsBot: false,
        senderKind: "human",
        sentAt: 1_700_000_000,
        text: "synthetic",
      });
    }
    await filePollingProgress(root).save("101", 17);
    const safetyPath = `${root}/group-turn-limits.json`;
    const guidancePath = `${root}/group-instructions.json`;
    await Deno.writeTextFile(safetyPath, '{"synthetic":"safety-sentinel"}\n');
    await Deno.writeTextFile(
      guidancePath,
      '{"synthetic":"guidance-sentinel"}\n',
    );
    const services: PluginServices = {
      statePath: root,
      readSecrets: () => Promise.resolve({ [TOKEN_KEY]: "101:synthetic" }),
      externalConversations: {
        listTelegramGroupSettings: () =>
          Promise.resolve(["", "7", "8"].map(
            (topicId) => ({
              chatId: "-500",
              topicId,
              conversationId: `old-${topicId}`,
              enabled: approved,
              stale: false,
              needsReapproval: false,
            }),
          )),
        rotateTelegramGroupContext: (
          key: { botId: string; chatId: string; topicId: string },
          expected: string,
          request: string,
          title: string,
        ) => {
          calls.push(
            `${key.botId}/${key.chatId}/${key.topicId}/${expected}/${request}/${title}`,
          );
          return Promise.resolve({
            previousConversationId: expected,
            conversationId: "new-7",
            created: true,
          });
        },
      } as unknown as PluginServices["externalConversations"],
    };
    const route = createSettingsRoutes(() => Promise.resolve(), () => undefined)
      .find((item) => item.path === "/reset-group")!;
    const call = (topicId: string, headers = {}) =>
      route.handler(
        new Request("http://localhost/api/plugins/psychopomp/reset-group", {
          method: "POST",
          headers,
          body: JSON.stringify({
            chatId: "-500",
            topicId,
            expectedConversationId: `old-${topicId}`,
            requestId: "11111111-1111-4111-8111-111111111111",
          }),
        }),
        services,
      );
    strictEqual(
      (await call("7", { "Sec-Fetch-Site": "cross-site" })).status,
      403,
    );
    strictEqual((await call("9")).status, 409);
    strictEqual((await call("7")).status, 409);
    strictEqual(calls.length, 0);
    approved = true;
    strictEqual((await call("7")).status, 200);
    strictEqual(calls.length, 1);
    strictEqual(await filePollingProgress(root).load("101"), 17);
    strictEqual(
      await Deno.readTextFile(safetyPath),
      '{"synthetic":"safety-sentinel"}\n',
    );
    strictEqual(
      await Deno.readTextFile(guidancePath),
      '{"synthetic":"guidance-sentinel"}\n',
    );
    strictEqual(
      calls[0],
      "101/-500/7/old-7/11111111-1111-4111-8111-111111111111/Telegram group · Synthetic room · topic 7",
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
