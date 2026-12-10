/** Owner settings routes against the real isolated host service and database. */
import { strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { rememberDiscoveredGroup } from "./discovery.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import type { PluginServices } from "./plugin.ts";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name: "owner group settings pause, target, and reconcile host journal output",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(
      pathToFileURL(join(
        source!,
        "packages/psycheros/src/db/client.ts",
      )).href
    );
    const { createExternalConversationService } = await import(
      pathToFileURL(join(
        source!,
        "packages/psycheros/src/plugins/external-conversations.ts",
      )).href
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-group-owner-" });
    const db = new DBClient(join(root, "host.db"));
    const botId = "123";
    const chatId = "-456";
    const topicId = "1";
    const host = createExternalConversationService(db);
    const services: PluginServices = {
      statePath: join(root, "state"),
      env: { get: () => undefined },
      readSecrets: () => Promise.resolve({ [TOKEN_KEY]: "123:synthetic" }),
      externalConversations: host,
    };
    const routes = createSettingsRoutes(
      () => Promise.resolve(),
      () => undefined,
    );
    const call = (path: string, method: string, body?: unknown) => {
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
      await rememberDiscoveredGroup(services.statePath, {
        updateId: 1,
        botId,
        chatId,
        topicId,
        chatType: "supergroup",
        chatTitle: "Synthetic room",
        messageId: "7",
        senderId: "42",
        senderName: "Synthetic member",
        senderIsBot: false,
        senderKind: "human",
        sentAt: 1_700_000_000,
        text: "never saved in discovery",
      });
      const before = await (await call("/chats", "GET")).json();
      strictEqual(before.groups.length, 1);
      strictEqual(before.groupBindings.length, 0);
      strictEqual(
        (await call("/groups", "POST", {
          chatId,
          topicId,
          enabled: true,
          authorizationModel: "legacy-allowlist",
          blockedHumanIds: [],
          blockedBotIds: [],
        })).status,
        400,
      );
      strictEqual(
        (await call("/groups", "POST", {
          chatId,
          topicId,
          enabled: true,
          authorizationModel: "room-blocklist-v2",
          blockedHumanIds: [],
          blockedBotIds: [],
        })).status,
        200,
      );
      const binding = db.getTelegramGroupBinding({ botId, chatId, topicId })!;
      strictEqual(binding.enabled, true);
      strictEqual(db.getTelegramGroupTurnPolicy({ botId, chatId, topicId })
        .debounceMs, 0);
      strictEqual((await call("/group-turn-policy", "POST", {
        chatId, topicId, mode: "active", paused: false,
        botReplies: false, debounceMs: 2000, maxWaitMs: 2000,
        botCooldownMs: 5000, botBudget: 6,
      })).status, 200);
      strictEqual(db.getTelegramGroupTurnPolicy({ botId, chatId, topicId })
        .pendingDueAtMs, null);
      strictEqual(db.getTelegramGroupTurnPolicy({ botId, chatId, topicId })
        .maxWaitMs, 2000);
      strictEqual(
        (await call("/group-safety", "POST", {
          senderHourlyLimit: 60,
          installationHourlyLimit: 180,
          outboundSegmentsHourlyLimit: 360,
          reactionHourlyLimit: 100,
        })).status,
        200,
      );
      const safety = await (await call("/chats", "GET")).json();
      strictEqual(safety.groupSafety.config.senderHourlyLimit, 60);
      strictEqual(safety.groupSafety.config.installationHourlyLimit, 180);
      strictEqual(safety.groupSafety.config.outboundSegmentsHourlyLimit, 360);
      strictEqual(safety.groupSafety.config.reactionHourlyLimit, 100);
      strictEqual(
        (await call("/group-outbound", "POST", {
          chatId,
          topicId,
          paused: true,
        })).status,
        200,
      );
      const incoming = await host.recordTelegramGroup({
        botId,
        chatId,
        topicId,
        chatType: "supergroup",
        messageId: "71",
        senderId: "42",
        senderName: "Synthetic member",
        senderIsBot: false,
        senderKind: "human",
        sentAt: 1_700_000_001,
        text: "A synthetic question",
      });
      if (incoming.status !== "recorded") {
        throw new Error("Synthetic intake failed");
      }
      db.addMessage(
        binding.conversationId,
        { role: "assistant", content: "A public synthetic answer" },
        undefined,
        true,
      );
      const paused = await (await call("/chats", "GET")).json();
      strictEqual(paused.groupBindings[0].outboundPaused, true);
      strictEqual(paused.groupPending.length, 1);
      strictEqual(paused.groupTargets[0].telegramMessageId, "71");
      const sequence = paused.groupPending[0].sequence;
      strictEqual(
        (await call("/group-reply-target", "POST", {
          sequence,
          targetMessageId: incoming.messageId,
          partIndex: 0,
        })).status,
        200,
      );
      strictEqual(
        (await call("/group-outbound", "POST", {
          chatId,
          topicId,
          paused: false,
        })).status,
        200,
      );
      strictEqual(
        (await host.claimTelegramGroupDelivery(botId))?.replyToMessageId,
        "71",
      );
      await host.finishTelegramDmDelivery(
        sequence,
        "uncertain",
        "Synthetic timeout",
      );
      const held = await (await call("/chats", "GET")).json();
      strictEqual(held.groupIssues.length, 1);
      strictEqual(
        held.groupIssues[0].contentPreview,
        "A public synthetic answer",
      );
      strictEqual(JSON.stringify(held).includes("123:synthetic"), false);
      strictEqual(
        (await call("/group-reconcile", "POST", {
          sequence,
          decision: "skip",
        })).status,
        200,
      );
      strictEqual(
        (await (await call("/chats", "GET")).json()).groupIssues.length,
        0,
      );
      strictEqual(
        (await call("/group-turn-policy", "POST", {
          chatId,
          topicId,
          mode: "mention-reply",
          paused: false,
          botReplies: false,
          debounceMs: 4000,
          maxWaitMs: 20000,
          botCooldownMs: 5000,
          botBudget: 6,
        })).status,
        200,
      );
      const policy = (await (await call("/chats", "GET")).json())
        .groupBindings[0].turnPolicy;
      strictEqual(policy.mode, "mention-reply");
      strictEqual(policy.botReplies, false);
      const safetyAfterModeChange = await (await call("/chats", "GET")).json();
      strictEqual(
        safetyAfterModeChange.groupSafety.config.senderHourlyLimit,
        60,
      );
      strictEqual(
        safetyAfterModeChange.groupSafety.config.installationHourlyLimit,
        180,
      );
      strictEqual(
        (await call("/group-turn-policy", "POST", {
          chatId,
          topicId,
          mode: "active",
          paused: false,
          botReplies: true,
          botBudget: 0,
        })).status,
        409,
      );
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
