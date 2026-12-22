import {
  blockDiscoveredDm,
  dismissDiscoveredDm,
  listBlockedHumanDms,
  listDiscoveredDms,
  listDiscoveredGroups,
  unblockDiscoveredDm,
} from "./discovery.ts";
import type { BridgeStatus, PluginServices } from "./plugin.ts";
import { telegramBotId } from "./telegram.ts";
import { groupTurnLimits } from "./group-limits.ts";
import {
  listGroupInstructions,
  saveGroupInstructions,
} from "./group-instructions.ts";
import { reactionJournal } from "./reactions.ts";
import { privateContacts } from "./private-contacts.ts";
import { type DmLimits, privateDmPolicy } from "./private-dm-policy.ts";
import { listDmInstructions, saveDmInstructions } from "./dm-instructions.ts";

export const TOKEN_KEY = "PSYCHEROS_PLUGIN_PSYCHOPOMP_TELEGRAM_BOT_TOKEN";

function json(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function configuredBot(
  services: PluginServices,
): Promise<string | undefined> {
  const token = (await services.readSecrets?.())?.[TOKEN_KEY];
  return token ? telegramBotId(token) : undefined;
}

async function discoveredChat(
  services: PluginServices,
  botId: string,
  chatId: unknown,
) {
  if (typeof chatId !== "string" || !/^[0-9]+$/.test(chatId)) {
    throw new Error("Invalid Telegram chat ID");
  }
  const chat = (await listDiscoveredDms(services.statePath)).find((row) =>
    row.botId === botId && row.chatId === chatId
  );
  if (!chat) throw new Error("Chat has not been discovered by this bot");
  return chat;
}

export function createSettingsRoutes(
  restart: (services: PluginServices) => Promise<void>,
  lastFailure: () => string | undefined,
  bridgeStatus: () => BridgeStatus = () => ({
    polling: "idle",
    outbound: "idle",
  }),
) {
  return [
    {
      method: "POST",
      path: "/primary-human",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          accountId?: unknown;
        } | null;
        if (
          !input || input.accountId !== null &&
            typeof input.accountId !== "string"
        ) {
          return json({ error: "Invalid primary human selection" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        const bindings = (await services.externalConversations
          ?.listTelegramDmSettings?.(botId))?.bindings ?? [];
        const bots =
          (await privateContacts(services.statePath).list(botId)).contacts;
        const humanIds = bindings.filter((b) =>
          b.enabled &&
          !bots.some((c) => c.accountId === b.chatId)
        )
          .map((b) => b.chatId);
        try {
          await privateDmPolicy(services.statePath).setPrimary(
            botId,
            input.accountId as string | null,
            humanIds,
          );
          return json({ primaryHumanId: input.accountId });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not save primary human",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/private-dm-safety",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const config = await request.json().catch(() => null) as
          | DmLimits
          | null;
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        try {
          await privateDmPolicy(services.statePath).configure(config!);
          return json({ saved: true });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not save external DM limits",
          }, 400);
        }
      },
    },
    {
      method: "POST",
      path: "/private-contact",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          accountId?: unknown;
          action?: unknown;
          label?: unknown;
          notes?: unknown;
          username?: unknown;
        } | null;
        if (
          !input || typeof input.accountId !== "string" ||
          !/^[1-9][0-9]*$/.test(input.accountId) ||
          ![
            "approve",
            "reject",
            "pause",
            "resume",
            "revoke",
            "update",
            "add",
            "route",
            "discard-held",
          ].includes(
            String(input.action),
          )
        ) {
          return json({ error: "Invalid private contact action" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        const contacts = privateContacts(services.statePath);
        const host = services.externalConversations;
        try {
          if (input.action === "discard-held") {
            await contacts.discardHeld(botId, input.accountId);
          } else if (input.action === "route") {
            if (typeof input.username !== "string") {
              return json({ error: "Invalid bot route" }, 400);
            }
            await contacts.updateRoute(botId, input.accountId, input.username);
          } else if (input.action === "add") {
            if (
              typeof input.username !== "string" ||
              typeof input.label !== "string"
            ) {
              return json({ error: "Invalid outbound contact" }, 400);
            }
            await contacts.addOutbound(
              botId,
              input.accountId,
              input.username,
              input.label,
            );
          } else if (input.action === "update") {
            if (
              typeof input.label !== "string" ||
              typeof input.notes !== "string"
            ) {
              return json({ error: "Invalid contact details" }, 400);
            }
            await contacts.update(
              botId,
              input.accountId,
              input.label,
              input.notes,
            );
          } else if (input.action === "reject") {
            await contacts.reject(botId, input.accountId);
          } else {
            if (!host) {
              return json({ error: "Compatible host unavailable" }, 503);
            }
            if (input.action === "approve") {
              await contacts.approve(botId, input.accountId, host);
            } else {
              await contacts.setState(
                botId,
                input.accountId,
                input.action === "resume"
                  ? "approved"
                  : input.action === "pause"
                  ? "paused"
                  : "revoked",
                host,
              );
            }
          }
          return json({ state: await contacts.list(botId) });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not update private contact",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/token",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as
          | { token?: unknown }
          | null;
        if (
          !input || typeof input.token !== "string" ||
          input.token.length > 200
        ) return json({ error: "Invalid bot token" }, 400);
        let botId: string;
        try {
          botId = telegramBotId(input.token);
        } catch {
          return json({ error: "Invalid bot token" }, 400);
        }
        if (!services.writeSecret) {
          return json({ error: "Host secret store unavailable" }, 503);
        }
        await services.writeSecret(TOKEN_KEY, input.token);
        if (services.externalConversations) await restart(services);
        return json({ configured: true, botId });
      },
    },
    {
      method: "GET",
      path: "/chats",
      async handler(_request: Request, services: PluginServices) {
        const botId = await configuredBot(services);
        if (!botId) {
          return json({
            configured: false,
            active: false,
            chats: [],
            blockedHumanDms: [],
            privateContacts: [],
            privateSafety: null,
            pendingKnocks: [],
            outboundPending: [],
            probeActivity: [],
            groups: [],
            groupBindings: [],
            groupPending: [],
            groupTargets: [],
            groupIssues: [],
            groupSafety: null,
            groupInstructions: [],
            dmInstructions: [],
            reactions: [],
            dmReactions: [],
            bindings: [],
            conversations: [],
            activity: [],
            issueCount: 0,
            transport: bridgeStatus(),
            failure: lastFailure(),
          });
        }
        const host = services.externalConversations;
        const chats = (await listDiscoveredDms(services.statePath)).filter(
          (row) => row.botId === botId,
        );
        const privateState = await privateContacts(services.statePath).list(
          botId,
        );
        const policy = privateDmPolicy(services.statePath);
        const probeActivity =
          await host?.listTelegramContactProbeActivity?.(botId) ?? [];
        const groups = (await listDiscoveredGroups(services.statePath)).filter(
          (row) => row.botId === botId,
        );
        const settings = await host?.listTelegramDmSettings?.(botId);
        const humanIds = (settings?.bindings ?? []).filter((b) =>
          b.enabled &&
          !privateState.contacts.some((c) => c.accountId === b.chatId)
        )
          .map((b) => b.chatId);
        await policy.primary(botId, humanIds);
        const privateSafety = await policy.status(botId);
        const dmTurnReviews = await Promise.all(
          privateSafety.deferred
            .filter((row) => row.state === "uncertain")
            .map(async (row) => {
              try {
                const review = await host?.getTelegramDmTurnReview?.(
                  { botId, chatId: row.chatId },
                  row.messageId,
                  row.latestMessageId,
                );
                return {
                  chatId: row.chatId,
                  messageId: row.messageId,
                  latestMessageId: row.latestMessageId,
                  review: review ?? null,
                };
              } catch (error) {
                return {
                  chatId: row.chatId,
                  messageId: row.messageId,
                  latestMessageId: row.latestMessageId,
                  review: null,
                  error: error instanceof Error
                    ? error.message
                    : "Review evidence unavailable",
                };
              }
            }),
        );
        const groupBindings = await host?.listTelegramGroupSettings?.(botId) ??
          [];
        const issues = await host?.listTelegramDmDeliveryIssues?.(botId) ?? [];
        const activity = await host?.listTelegramDmDeliveryActivity?.(botId) ??
          [];
        const dmResetStatus = await Promise.all((settings?.bindings ?? []).map(
          async (binding) => ({
            chatId: binding.chatId,
            status: await host?.getTelegramDmResetStatus?.({
              botId,
              chatId: binding.chatId,
            }) ?? null,
          }),
        ));
        const groupPending =
          await host?.listTelegramGroupPendingDeliveries?.(botId) ?? [];
        const groupTargets =
          await host?.listTelegramGroupReplyTargets?.(botId) ?? [];
        const groupIssues = issues.filter((issue) =>
          groupBindings.some((binding) =>
            binding.chatId === issue.chatId &&
            binding.topicId === (issue.topicId ?? "")
          )
        );
        const groupSafety = await groupTurnLimits(services.statePath).status(
          botId,
        );
        const groupInstructions =
          (await listGroupInstructions(services.statePath))
            .filter((entry) => entry.botId === botId);
        const dmInstructions = (await listDmInstructions(services.statePath))
          .filter((entry) => entry.botId === botId);
        const reactions = await reactionJournal(services.statePath).list(botId);
        const dmReactions = await reactionJournal(services.statePath, "dm")
          .list(botId);
        return json({
          configured: true,
          botId,
          active: !!settings,
          chats,
          blockedHumanDms: (await listBlockedHumanDms(services.statePath))
            .filter((row) => row.botId === botId),
          privateContacts: privateState.contacts,
          privateSafety,
          dmTurnReviews,
          pendingKnocks: privateState.knocks,
          outboundPending: privateState.outboundPending,
          probeActivity,
          groups,
          groupBindings,
          groupPending,
          groupTargets,
          groupIssues,
          groupSafety,
          groupInstructions,
          dmInstructions,
          reactions,
          dmReactions,
          bindings: settings?.bindings ?? [],
          dmResetStatus,
          conversations: settings?.conversations ?? [],
          activity,
          issueCount: issues.length,
          transport: bridgeStatus(),
          failure: lastFailure(),
        });
      },
    },
    {
      method: "POST",
      path: "/group-outbound",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          chatId?: unknown;
          topicId?: unknown;
          paused?: unknown;
        } | null;
        if (
          !input || typeof input.chatId !== "string" ||
          typeof input.topicId !== "string" || typeof input.paused !== "boolean"
        ) {
          return json({ error: "Invalid group send setting" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        if (!services.externalConversations?.setTelegramGroupOutboundPaused) {
          return json(
            { error: "Compatible host group service unavailable" },
            503,
          );
        }
        try {
          await services.externalConversations.setTelegramGroupOutboundPaused(
            { botId, chatId: input.chatId, topicId: input.topicId },
            input.paused,
          );
          return json({ paused: input.paused });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not pause group sends",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/group-reply-target",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          sequence?: unknown;
          targetMessageId?: unknown;
          partIndex?: unknown;
        } | null;
        if (
          !input || !Number.isSafeInteger(input.sequence) ||
          (input.targetMessageId !== null &&
            typeof input.targetMessageId !== "string") ||
          !Number.isSafeInteger(input.partIndex)
        ) {
          return json({ error: "Invalid reply selection" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        if (!services.externalConversations?.assignTelegramGroupReplyTarget) {
          return json(
            { error: "Compatible host group service unavailable" },
            503,
          );
        }
        try {
          await services.externalConversations.assignTelegramGroupReplyTarget(
            botId,
            input.sequence as number,
            input.targetMessageId as string | null,
            input.partIndex as number,
          );
          return json({ saved: true });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not select reply",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/dm-reconcile",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          chatId?: unknown;
          sequence?: unknown;
          decision?: unknown;
        } | null;
        if (
          !input || typeof input.chatId !== "string" ||
          !/^[1-9][0-9]*$/.test(input.chatId) ||
          !Number.isSafeInteger(input.sequence) ||
          (input.decision !== "confirmed" && input.decision !== "skip")
        ) {
          return json({ error: "Invalid private delivery review" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        const reconcile = services.externalConversations
          ?.reconcileTelegramDmDelivery;
        if (!reconcile) {
          return json({
            error: "Compatible host DM review service unavailable",
          }, 503);
        }
        try {
          return json(
            await reconcile(
              botId,
              input.chatId,
              input.sequence as number,
              input.decision,
            ),
          );
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not review private delivery",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/group-reconcile",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          sequence?: unknown;
          decision?: unknown;
        } | null;
        if (
          !input || !Number.isSafeInteger(input.sequence) ||
          (input.decision !== "confirmed" && input.decision !== "skip")
        ) {
          return json({ error: "Invalid group reconciliation" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        if (!services.externalConversations?.reconcileTelegramGroupDelivery) {
          return json(
            { error: "Compatible host group service unavailable" },
            503,
          );
        }
        try {
          await services.externalConversations.reconcileTelegramGroupDelivery(
            botId,
            input.sequence as number,
            input.decision,
          );
          return json({ reconciled: true });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not reconcile group send",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/reaction-reconcile",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        const input = await request.json().catch(() => null) as {
          actionId?: unknown;
          outcome?: unknown;
          kind?: unknown;
        } | null;
        if (
          typeof input?.actionId !== "string" ||
          !input.actionId || input.actionId.length > 160 ||
          (input.outcome !== "sent" && input.outcome !== "failed") ||
          (input.kind !== undefined && input.kind !== "group" &&
            input.kind !== "dm")
        ) {
          return json({ error: "Invalid reaction review decision" }, 400);
        }
        try {
          await reactionJournal(
            services.statePath,
            input.kind === "dm" ? "dm" : "group",
          ).reconcile(
            botId,
            input.actionId,
            input.outcome,
          );
          return json({ saved: true });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not review reaction",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/reconcile-dm-turn",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          chatId?: unknown;
          expectedConversationId?: unknown;
          messageId?: unknown;
          latestMessageId?: unknown;
          reviewed?: unknown;
        } | null;
        if (
          !input || typeof input.chatId !== "string" ||
          !/^[1-9][0-9]*$/.test(input.chatId) ||
          typeof input.expectedConversationId !== "string" ||
          !input.expectedConversationId ||
          typeof input.messageId !== "string" ||
          !/^[1-9][0-9]*$/.test(input.messageId) ||
          typeof input.latestMessageId !== "string" ||
          !/^[1-9][0-9]*$/.test(input.latestMessageId) ||
          input.reviewed !== true
        ) {
          return json(
            { error: "Explicit private turn review is required" },
            400,
          );
        }
        const botId = await configuredBot(services);
        const host = services.externalConversations;
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        if (
          !host?.getTelegramDmTurnReview ||
          !host.reconcileTelegramDmInterruptedTurn ||
          !host.listTelegramDmSettings
        ) {
          return json(
            { error: "Compatible private turn review unavailable" },
            503,
          );
        }
        try {
          const binding = (await host.listTelegramDmSettings(botId)).bindings
            .find((row) => row.botId === botId && row.chatId === input.chatId);
          if (
            !binding || binding.conversationId !== input.expectedConversationId
          ) {
            throw new Error(
              "Authorized private DM binding changed; reload review",
            );
          }
          return json(
            await privateDmPolicy(services.statePath)
              .recoverInterrupted(
                botId,
                input.chatId,
                input.expectedConversationId,
                input.messageId,
                input.latestMessageId,
                host,
              ),
          );
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not reconcile private turn",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/discard-deferred-dm",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          chatId?: unknown;
          expectedConversationId?: unknown;
        } | null;
        if (
          !input || typeof input.chatId !== "string" ||
          !/^[1-9][0-9]*$/.test(input.chatId) ||
          typeof input.expectedConversationId !== "string" ||
          !input.expectedConversationId
        ) {
          return json({ error: "Invalid deferred reply selection" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        const binding = (await services.externalConversations
          ?.listTelegramDmSettings?.(botId))?.bindings.find((row) =>
            row.chatId === input.chatId
          );
        if (
          !binding || binding.conversationId !== input.expectedConversationId
        ) {
          return json({ error: "DM binding changed; reload settings" }, 409);
        }
        if (binding.enabled && binding.participation === "active") {
          return json(
            { error: "Pause or set this DM to Observe Only first" },
            409,
          );
        }
        try {
          const discarded = await privateDmPolicy(services.statePath)
            .discardPending(botId, input.chatId, input.expectedConversationId);
          return json({ discarded });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not discard deferred reply",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/dm-instructions",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          chatId?: unknown;
          text?: unknown;
        } | null;
        if (
          !input || typeof input.chatId !== "string" ||
          !/^[1-9][0-9]*$/.test(input.chatId) ||
          typeof input.text !== "string" || input.text.length > 2000 ||
          input.text.includes("\0")
        ) {
          return json({
            error: "Invalid DM guidance (maximum 2000 characters)",
          }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        const settings = await services.externalConversations
          ?.listTelegramDmSettings?.(botId);
        const binding = settings?.bindings.find((row) =>
          row.chatId === input.chatId && row.enabled && !row.stale
        );
        if (!binding) return json({ error: "Approve this DM first" }, 409);
        try {
          await saveDmInstructions(services.statePath, {
            botId,
            chatId: input.chatId,
            text: input.text,
          });
          return json({ saved: true });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not save DM guidance",
          }, 400);
        }
      },
    },
    {
      method: "POST",
      path: "/group-instructions",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          chatId?: unknown;
          topicId?: unknown;
          text?: unknown;
        } | null;
        if (
          !input || typeof input.chatId !== "string" ||
          typeof input.topicId !== "string" || typeof input.text !== "string" ||
          !/^-[0-9]+$/.test(input.chatId) ||
          !/^(|[0-9]+)$/.test(input.topicId) || input.text.length > 2000
        ) {
          return json({
            error: "Invalid room guidance (maximum 2000 characters)",
          }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        const bindings = await services.externalConversations
          ?.listTelegramGroupSettings?.(botId);
        const binding = bindings?.find((row) =>
          row.chatId === input.chatId && row.topicId === input.topicId &&
          row.enabled && !row.stale && !row.needsReapproval
        );
        if (!binding) {
          return json({ error: "Approve this room/topic first" }, 409);
        }
        try {
          await saveGroupInstructions(services.statePath, {
            botId,
            chatId: input.chatId,
            topicId: input.topicId,
            text: input.text,
          });
          return json({ saved: true });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not save room guidance",
          }, 400);
        }
      },
    },
    {
      method: "POST",
      path: "/group-safety",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        if (!await configuredBot(services)) {
          return json({ error: "Configure a bot token first" }, 409);
        }
        const input = await request.json().catch(() => null) as {
          senderHourlyLimit?: unknown;
          installationHourlyLimit?: unknown;
          outboundSegmentsHourlyLimit?: unknown;
          reactionHourlyLimit?: unknown;
        } | null;
        try {
          await groupTurnLimits(services.statePath).configure({
            senderHourlyLimit: input?.senderHourlyLimit as number,
            installationHourlyLimit: input?.installationHourlyLimit as number,
            outboundSegmentsHourlyLimit: input
              ?.outboundSegmentsHourlyLimit as number,
            reactionHourlyLimit: input?.reactionHourlyLimit as number,
          });
          return json({ saved: true });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not save group safety limits",
          }, 400);
        }
      },
    },
    {
      method: "POST",
      path: "/group-turn-policy",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          chatId?: unknown;
          topicId?: unknown;
          mode?: unknown;
          paused?: unknown;
          botReplies?: unknown;
          debounceMs?: unknown;
          maxWaitMs?: unknown;
          botCooldownMs?: unknown;
          botBudget?: unknown;
        } | null;
        if (
          !input || typeof input.chatId !== "string" ||
          typeof input.topicId !== "string" ||
          !["observe-only", "mention-reply", "active"].includes(
            String(input.mode),
          ) || typeof input.paused !== "boolean" ||
          typeof input.botReplies !== "boolean" ||
          [
            input.debounceMs,
            input.maxWaitMs,
            input.botCooldownMs,
            input.botBudget,
          ].some((value) => value !== undefined && !Number.isSafeInteger(value))
        ) {
          return json({ error: "Invalid group participation policy" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        if (!services.externalConversations?.setTelegramGroupTurnPolicy) {
          return json(
            { error: "Compatible host group service unavailable" },
            503,
          );
        }
        try {
          await services.externalConversations.setTelegramGroupTurnPolicy(
            { botId, chatId: input.chatId, topicId: input.topicId },
            {
              mode: input.mode as "observe-only" | "mention-reply" | "active",
              paused: input.paused,
              botReplies: input.botReplies,
              debounceMs: input.debounceMs as number | undefined,
              maxWaitMs: input.maxWaitMs as number | undefined,
              botCooldownMs: input.botCooldownMs as number | undefined,
              botBudget: input.botBudget as number | undefined,
            },
          );
          return json({ saved: true });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not update group participation",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/groups",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          chatId?: unknown;
          topicId?: unknown;
          enabled?: unknown;
          authorizationModel?: unknown;
          blockedHumanIds?: unknown;
          blockedBotIds?: unknown;
          acknowledgeAudienceChange?: unknown;
          existingConversationId?: unknown;
        } | null;
        if (
          !input || typeof input.chatId !== "string" ||
          typeof input.topicId !== "string" ||
          typeof input.enabled !== "boolean" ||
          (input.existingConversationId !== undefined &&
            typeof input.existingConversationId !== "string") ||
          (input.enabled && (input.authorizationModel !== "room-blocklist-v2" ||
            !Array.isArray(input.blockedHumanIds) ||
            !Array.isArray(input.blockedBotIds) ||
            [...input.blockedHumanIds, ...input.blockedBotIds].some((id) =>
              typeof id !== "string" || !/^[0-9]+$/.test(id)
            ))) ||
          (input.acknowledgeAudienceChange !== undefined &&
            typeof input.acknowledgeAudienceChange !== "boolean")
        ) {
          return json({ error: "Invalid group approval" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        const group = (await listDiscoveredGroups(services.statePath)).find(
          (row) =>
            row.botId === botId && row.chatId === input.chatId &&
            row.topicId === input.topicId,
        );
        if (!group) return json({ error: "Group/topic not discovered" }, 409);
        if (group.unavailable && input.enabled) {
          return json({
            error:
              "Group/topic unavailable; approve its new audience separately",
          }, 409);
        }
        const host = services.externalConversations;
        if (!host?.enableTelegramGroup || !host.setTelegramGroupEnabled) {
          return json(
            { error: "Compatible host group service unavailable" },
            503,
          );
        }
        const key = { botId, chatId: group.chatId, topicId: group.topicId };
        try {
          if (!input.enabled) {
            await host.setTelegramGroupEnabled(key, false);
            return json({ enabled: false });
          }
          const result = await host.enableTelegramGroup(key, {
            chatType: group.chatType,
            title: `Telegram group · ${group.title}` +
              (group.topicId ? ` · topic ${group.topicId}` : ""),
            existingConversationId: input.existingConversationId as
              | string
              | undefined,
            authorizationModel: "room-blocklist-v2",
            blockedHumanIds: input.blockedHumanIds as string[],
            blockedBotIds: input.blockedBotIds as string[],
            acknowledgeAudienceChange: input.acknowledgeAudienceChange as
              | boolean
              | undefined,
          });
          return json({ enabled: true, ...result });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not update group",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/reset-group",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          chatId?: unknown;
          topicId?: unknown;
          expectedConversationId?: unknown;
          requestId?: unknown;
        } | null;
        if (
          !input || typeof input.chatId !== "string" ||
          !/^-[0-9]+$/.test(input.chatId) ||
          typeof input.topicId !== "string" ||
          !/^(|[0-9]+)$/.test(input.topicId) ||
          typeof input.expectedConversationId !== "string" ||
          typeof input.requestId !== "string"
        ) {
          return json({ error: "Invalid group/topic context reset" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        const host = services.externalConversations;
        if (
          !host?.rotateTelegramGroupContext || !host.listTelegramGroupSettings
        ) {
          return json(
            { error: "Compatible host group reset unavailable" },
            503,
          );
        }
        try {
          const group = (await listDiscoveredGroups(services.statePath)).find(
            (row) =>
              row.botId === botId && row.chatId === input.chatId &&
              row.topicId === input.topicId,
          );
          if (!group || group.unavailable) {
            return json({ error: "Group/topic unavailable" }, 409);
          }
          const binding = (await host.listTelegramGroupSettings(botId)).find(
            (row) =>
              row.chatId === group.chatId && row.topicId === group.topicId,
          );
          if (!binding?.enabled || binding.stale || binding.needsReapproval) {
            return json({
              error:
                "Approved group/topic binding changed; refresh before resetting",
            }, 409);
          }
          const result = await host.rotateTelegramGroupContext(
            { botId, chatId: group.chatId, topicId: group.topicId },
            input.expectedConversationId,
            input.requestId,
            `Telegram group · ${group.title}` +
              (group.topicId ? ` · topic ${group.topicId}` : ""),
          );
          return json(result);
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not reset group/topic context",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/human-dm-request",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          chatId?: unknown;
          action?: unknown;
        } | null;
        if (
          !input || typeof input.chatId !== "string" ||
          !/^[0-9]+$/.test(input.chatId) ||
          !["dismiss", "block", "unblock"].includes(String(input.action))
        ) {
          return json({ error: "Invalid human DM request action" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        if (!services.externalConversations?.listTelegramDmSettings) {
          return json(
            { error: "Compatible host DM settings unavailable" },
            503,
          );
        }
        try {
          const bindings = (await services.externalConversations
            .listTelegramDmSettings(botId)).bindings;
          if (bindings.some((row) => row.chatId === input.chatId)) {
            throw new Error(
              "An authorized DM cannot be dismissed or blocked here",
            );
          }
          if (input.action !== "unblock") {
            await discoveredChat(services, botId, input.chatId);
          }
          if (input.action === "dismiss") {
            await dismissDiscoveredDm(services.statePath, botId, input.chatId);
          } else if (input.action === "block") {
            await blockDiscoveredDm(services.statePath, botId, input.chatId);
          } else {
            await unblockDiscoveredDm(services.statePath, botId, input.chatId);
          }
          return json({ action: input.action });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not update human DM request",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/chats",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as
          | {
            chatId?: unknown;
            enabled?: unknown;
            existingConversationId?: unknown;
          }
          | null;
        if (
          !input || typeof input.enabled !== "boolean" ||
          (input.existingConversationId !== undefined &&
            typeof input.existingConversationId !== "string")
        ) {
          return json({ error: "Invalid chat settings" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        const host = services.externalConversations;
        if (!host?.enableTelegramDm || !host.setTelegramDmEnabled) {
          return json(
            { error: "Enable Psychopomp with a compatible host" },
            503,
          );
        }
        try {
          const chat = await discoveredChat(services, botId, input.chatId);
          const key = { botId, chatId: chat.chatId };
          if (!input.enabled) {
            await host.setTelegramDmEnabled(key, false);
            return json({ enabled: false });
          }
          const result = await host.enableTelegramDm(key, {
            existingConversationId: input.existingConversationId as
              | string
              | undefined,
            title: `Telegram DM · ${chat.displayName}`,
          });
          return json({ enabled: true, ...result });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not update chat",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/reset-dm",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as {
          chatId?: unknown;
          expectedConversationId?: unknown;
          requestId?: unknown;
          existingConversationId?: unknown;
        } | null;
        if (
          !input || typeof input.chatId !== "string" ||
          !/^[0-9]+$/.test(input.chatId) ||
          typeof input.expectedConversationId !== "string" ||
          typeof input.requestId !== "string" ||
          (input.existingConversationId !== undefined &&
            typeof input.existingConversationId !== "string")
        ) {
          return json({ error: "Invalid DM context reset" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        if (
          !services.externalConversations?.rotateTelegramDmContext ||
          !services.externalConversations.listTelegramDmSettings
        ) {
          return json(
            { error: "Compatible host reset service unavailable" },
            503,
          );
        }
        try {
          const binding = (await services.externalConversations
            .listTelegramDmSettings(botId)).bindings.find((row) =>
              row.botId === botId && row.chatId === input.chatId
            );
          if (!binding) throw new Error("Authorized DM binding not found");
          const chat = (await listDiscoveredDms(services.statePath)).find(
            (row) => row.botId === botId && row.chatId === input.chatId,
          );
          const result = await services.externalConversations
            .rotateTelegramDmContext(
              { botId, chatId: input.chatId },
              input.expectedConversationId,
              input.requestId,
              `Telegram DM · ${chat?.displayName ?? input.chatId}`,
              input.existingConversationId,
            );
          return json(result);
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not reset DM context",
          }, 409);
        }
      },
    },
    {
      method: "POST",
      path: "/mode",
      async handler(request: Request, services: PluginServices) {
        if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
          return json({ error: "Cross-site settings request refused" }, 403);
        }
        const input = await request.json().catch(() => null) as
          | { chatId?: unknown; participation?: unknown }
          | null;
        if (
          !input || (input.participation !== "observe-only" &&
            input.participation !== "active")
        ) {
          return json({ error: "Invalid participation mode" }, 400);
        }
        const botId = await configuredBot(services);
        if (!botId) return json({ error: "Configure a bot token first" }, 409);
        const host = services.externalConversations;
        if (!host?.setTelegramDmParticipation) {
          return json(
            { error: "Enable Psychopomp with a compatible host" },
            503,
          );
        }
        try {
          const chat = await discoveredChat(services, botId, input.chatId);
          await host.setTelegramDmParticipation(
            { botId, chatId: chat.chatId },
            input.participation,
          );
          return json({ participation: input.participation });
        } catch (error) {
          return json({
            error: error instanceof Error
              ? error.message
              : "Could not update mode",
          }, 409);
        }
      },
    },
  ];
}
