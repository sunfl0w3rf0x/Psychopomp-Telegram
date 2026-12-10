import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { rememberDiscoveredDm, rememberDiscoveredGroup } from "./discovery.ts";
import type { PluginServices } from "./plugin.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";

Deno.test("owner settings use stored bot identity and discovered DM only", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-owner-settings-" });
  const secrets: Record<string, string> = {};
  let restarts = 0;
  let binding: {
    botId: string;
    chatId: string;
    conversationId: string;
    enabled: boolean;
    participation: "observe-only" | "active";
    title: string;
    stale: false;
  } | undefined;
  const services: PluginServices = {
    statePath: root,
    env: { get: (name) => secrets[name] },
    readSecrets: () => Promise.resolve({ ...secrets }),
    writeSecret: (name, value) => {
      secrets[name] = value;
      return Promise.resolve();
    },
  };
  const routes = createSettingsRoutes(
    () => {
      restarts++;
      return Promise.resolve();
    },
    () => undefined,
    () => ({
      polling: "reconnecting",
      outbound: "running",
      lastError: "Telegram getUpdates connection failed; polling will retry",
      lastErrorAt: "2026-12-03T12:00:00.000Z",
    }),
  );
  const invoke = (path: string, method: string, body?: unknown) => {
    const route = routes.find((row) =>
      row.path === path && row.method === method
    )!;
    return route.handler(
      new Request(`http://localhost/api/plugins/psychopomp${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      services,
    );
  };
  try {
    const configured = await invoke("/token", "POST", {
      token: "123:synthetic",
    });
    strictEqual(configured.status, 200);
    strictEqual((await configured.text()).includes("synthetic"), false);
    strictEqual(secrets[TOKEN_KEY], "123:synthetic");
    strictEqual(restarts, 0);
    await rememberDiscoveredDm(root, {
      updateId: 1,
      botId: "123",
      chatId: "456",
      messageId: "7",
      senderId: "456",
      senderName: "Alice",
      senderIsBot: false,
      sentAt: 1_700_000_000,
      text: "Hello",
    });
    strictEqual((await (await invoke("/chats", "GET")).json()).active, false);
    services.externalConversations = {
      recordTelegramDm: () =>
        Promise.resolve({ status: "ignored", reason: "unbound" }),
      listTelegramDmSettings: () =>
        Promise.resolve({
          bindings: binding ? [binding] : [],
          conversations: binding
            ? []
            : [{ id: "web-conversation", title: "Web conversation" }],
        }),
      enableTelegramDm: (key, selection) => {
        deepStrictEqual(key, { botId: "123", chatId: "456" });
        binding = {
          ...key,
          conversationId: selection?.existingConversationId ??
            "web-conversation",
          enabled: true,
          participation: "observe-only",
          title: selection?.title ?? "",
          stale: false,
        };
        return Promise.resolve({
          conversationId: binding.conversationId,
          conversationCreated: false,
        });
      },
      setTelegramDmEnabled: (_key, enabled) => {
        if (binding) binding.enabled = enabled;
        return Promise.resolve();
      },
      setTelegramDmParticipation: (_key, mode) => {
        if (binding) binding.participation = mode;
        return Promise.resolve();
      },
      listTelegramDmDeliveryIssues: () =>
        Promise.resolve([{
          sequence: 5,
          chatId: "456",
          state: "uncertain",
          contentPreview: "Public reply",
        }]),
      listTelegramDmDeliveryActivity: () =>
        Promise.resolve([
          {
            sequence: 5,
            chatId: "456",
            state: "uncertain",
            createdAt: "2026-12-03T11:00:00.000Z",
            attemptedAt: "2026-12-03T11:01:00.000Z",
            finishedAt: "2026-12-03T11:02:00.000Z",
            reason: "Telegram sendMessage connection failed",
          },
        ]),
    };
    strictEqual(
      (await invoke("/chats", "POST", { chatId: "999", enabled: true })).status,
      409,
    );
    const enabled = await invoke("/chats", "POST", {
      chatId: "456",
      enabled: true,
      botId: "999",
      existingConversationId: "web-conversation",
    });
    strictEqual(enabled.status, 200);
    strictEqual(binding?.title, "Telegram DM · Alice");
    strictEqual(
      (await invoke("/mode", "POST", {
        chatId: "456",
        participation: "active",
      })).status,
      200,
    );
    strictEqual(binding?.participation, "active");
    const state = await (await invoke("/chats", "GET")).json();
    strictEqual(state.bindings[0].enabled, true);
    strictEqual(state.issueCount, 1);
    strictEqual(state.activity[0].state, "uncertain");
    strictEqual(state.transport.polling, "reconnecting");
    strictEqual(JSON.stringify(state).includes("Public reply"), false);
    strictEqual(JSON.stringify(state).includes("synthetic"), false);
    strictEqual(
      (await invoke("/chats", "POST", { chatId: "456", enabled: false }))
        .status,
      200,
    );
    strictEqual(binding?.enabled, false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("group owner settings approve rooms without participant allowlists", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-group-routes-" });
  let enabled = false;
  let approved: unknown;
  const services: PluginServices = {
    statePath: root,
    env: { get: () => undefined },
    readSecrets: () => Promise.resolve({ [TOKEN_KEY]: "123:synthetic" }),
    externalConversations: {
      recordTelegramDm: () =>
        Promise.resolve({ status: "ignored", reason: "unbound" }),
      enableTelegramGroup: (key, selection) => {
        approved = { key, selection };
        enabled = true;
        return Promise.resolve({
          conversationId: "web-group",
          conversationCreated: true,
        });
      },
      setTelegramGroupEnabled: (_key, value) => {
        enabled = value;
        return Promise.resolve();
      },
    },
  };
  const route = createSettingsRoutes(() => Promise.resolve(), () => undefined)
    .find((row) => row.path === "/groups" && row.method === "POST")!;
  const send = (body: unknown) =>
    route.handler(
      new Request(
        "http://localhost/api/plugins/psychopomp/groups",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      ),
      services,
    );
  try {
    await rememberDiscoveredGroup(root, {
      updateId: 1,
      botId: "123",
      chatId: "-456",
      topicId: "1",
      chatType: "supergroup",
      chatTitle: "Synthetic room",
      messageId: "7",
      senderId: "42",
      senderName: "Member",
      senderIsBot: false,
      senderKind: "human",
      sentAt: 1_700_000_000,
      text: "not stored",
    });
    strictEqual(
      (await send({
        chatId: "-999",
        topicId: "1",
        enabled: true,
        authorizationModel: "room-blocklist-v2",
        blockedHumanIds: [],
        blockedBotIds: [],
      })).status,
      409,
    );
    strictEqual(
      (await send({
        chatId: "-456",
        topicId: "1",
        enabled: true,
        authorizationModel: "legacy-allowlist",
        blockedHumanIds: [],
        blockedBotIds: [],
      })).status,
      400,
    );
    strictEqual(enabled, false);
    strictEqual(
      (await send({
        chatId: "-456",
        topicId: "1",
        enabled: true,
        authorizationModel: "room-blocklist-v2",
        blockedHumanIds: ["99"],
        blockedBotIds: [],
      })).status,
      200,
    );
    deepStrictEqual(approved, {
      key: { botId: "123", chatId: "-456", topicId: "1" },
      selection: {
        chatType: "supergroup",
        title: "Telegram group · Synthetic room · topic 1",
        existingConversationId: undefined,
        authorizationModel: "room-blocklist-v2",
        blockedHumanIds: ["99"],
        blockedBotIds: [],
        acknowledgeAudienceChange: undefined,
      },
    });
    strictEqual(
      (await send({ chatId: "-456", topicId: "1", enabled: false })).status,
      200,
    );
    strictEqual(enabled, false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
