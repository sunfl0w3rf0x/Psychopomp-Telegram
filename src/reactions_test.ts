import { strictEqual } from "node:assert/strict";
import { groupTurnLimits } from "./group-limits.ts";
import {
  groupReactionTool,
  reactionJournal,
  setReactionRuntime,
} from "./reactions.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";
import { TelegramApiError } from "./telegram.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import type { PluginServices } from "./plugin.ts";

Deno.test("native group reaction resolves the authorized audience and never replays an uncertain action", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-reactions-" });
  const controller = new AbortController();
  await groupTurnLimits(root).configure({
    senderHourlyLimit: 12,
    installationHourlyLimit: 60,
    outboundSegmentsHourlyLimit: 120,
    reactionHourlyLimit: 4,
  });
  let sends = 0;
  let failure: unknown;
  const service = {
    listTelegramGroupSettings: () =>
      Promise.resolve([{
        conversationId: "conversation-a",
        botId: "101",
        chatId: "-500",
        topicId: "1",
        enabled: true,
        stale: false,
      }]),
    listTelegramGroupReplyTargets: () =>
      Promise.resolve([{
        chatId: "-500",
        topicId: "2",
        messageId: "wrong-topic",
        telegramMessageId: "88",
        label: "Human · Wrong topic",
        createdAt: "2026-01-02",
      }, {
        chatId: "-500",
        topicId: "1",
        messageId: "approved",
        telegramMessageId: "77",
        label: "Human · Approved",
        createdAt: "2026-01-01",
      }]),
  } as unknown as PsycherosExternalConversationService;
  setReactionRuntime({
    botId: "101",
    statePath: root,
    signal: controller.signal,
    service,
    send: (chatId, messageId, emoji) => {
      strictEqual(chatId, "-500");
      strictEqual(messageId, "77");
      strictEqual(emoji, "❤️");
      sends++;
      return failure ? Promise.reject(failure) : Promise.resolve();
    },
  });
  let allowed = true;
  const ctx = (toolCallId: string, conversationId = "conversation-a") => ({
    toolCallId,
    conversationId,
    telegramGroupTurn: true,
    telegramReactionTarget: { kind: "group" as const, messageId: "77" },
    externalTurnAllowed: () => allowed,
  });
  try {
    const visibility = (enabled: boolean, conversationId = "conversation-a") =>
      groupReactionTool.visibleIn({
        conversationId,
        telegramGroupTurn: true,
        telegramReactionTarget: { kind: "group", messageId: "77" },
        db: {
          listTelegramGroupBindings: () => [{
            conversationId: "conversation-a",
            enabled,
            stale: false,
          }],
        },
      });
    strictEqual(visibility(true), true);
    strictEqual(
      groupReactionTool.visibleIn({
        conversationId: "conversation-a",
        telegramGroupTurn: false,
        telegramReactionTarget: { kind: "group", messageId: "77" },
        db: {
          listTelegramGroupBindings: () => [{
            conversationId: "conversation-a",
            enabled: true,
            stale: false,
          }],
        },
      }),
      false,
    );
    strictEqual(visibility(false), false);
    strictEqual(visibility(true, "ordinary-web-chat"), false);
    strictEqual(
      (await groupReactionTool.execute({ emoji: "❤️" }, ctx("first"))).isError,
      undefined,
    );
    strictEqual(
      (await groupReactionTool.execute({ emoji: "❤️" }, ctx("first"))).isError,
      false,
    );
    strictEqual(sends, 1);
    const pass = await groupReactionTool.execute(
      { action: "pass" },
      ctx("pass"),
    );
    strictEqual(pass.endExternalTurn, true);
    strictEqual(pass.isError, undefined);
    strictEqual(sends, 1);
    allowed = false;
    strictEqual(
      (await groupReactionTool.execute({ action: "pass" }, ctx("revoked-pass")))
        .isError,
      true,
    );
    strictEqual(
      (await groupReactionTool.execute(
        { action: "react", emoji: "❤️" },
        ctx("revoked-reaction"),
      )).isError,
      true,
    );
    strictEqual(sends, 1);
    allowed = true;
    strictEqual(
      (await groupReactionTool.execute(
        { emoji: "❤️" },
        ctx("wrong-room", "conversation-b"),
      )).isError,
      true,
    );
    strictEqual(sends, 1);
    failure = new Error("Synthetic connection loss");
    strictEqual(
      (await groupReactionTool.execute({ emoji: "❤️" }, ctx("uncertain")))
        .isError,
      true,
    );
    strictEqual(
      (await groupReactionTool.execute({ emoji: "❤️" }, ctx("uncertain")))
        .isError,
      true,
    );
    strictEqual(sends, 2);
    failure = new TelegramApiError("setMessageReaction", "response", 400, true);
    strictEqual(
      (await groupReactionTool.execute({ emoji: "❤️" }, ctx("rejected")))
        .isError,
      true,
    );
    const actions = await reactionJournal(root).list("101");
    strictEqual(
      actions.map((action) => action.state).join(","),
      "sent,uncertain,failed",
    );
    failure = new TelegramApiError("setMessageReaction", "response", 429, true);
    strictEqual(
      (await groupReactionTool.execute({ emoji: "❤️" }, ctx("rate-429")))
        .isError,
      true,
    );
    strictEqual(
      (await reactionJournal(root).list("101")).at(-1)?.state,
      "failed",
    );
    failure = undefined;
    strictEqual(
      (await groupReactionTool.execute({ emoji: "❤️" }, ctx("rate-limited")))
        .isError,
      true,
    );
    strictEqual(sends, 4);
    strictEqual(
      (await reactionJournal(root).list("101")).at(-1)?.reason,
      "Installation reaction hourly limit reached",
    );
    const review = createSettingsRoutes(
      () => Promise.resolve(),
      () => undefined,
    )
      .find((route) => route.path === "/reaction-reconcile")!;
    const services = {
      statePath: root,
      readSecrets: () => Promise.resolve({ [TOKEN_KEY]: "101:synthetic" }),
    } as PluginServices;
    const decide = (actionId: string, outcome: string) =>
      review.handler(
        new Request(
          "http://localhost/api/plugins/psychopomp/reaction-reconcile",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ actionId, outcome }),
          },
        ),
        services,
      );
    strictEqual((await decide("uncertain", "sent")).status, 200);
    strictEqual((await decide("uncertain", "failed")).status, 409);
    strictEqual((await decide("first", "failed")).status, 409);
    strictEqual(sends, 4);
    strictEqual(
      (await reactionJournal(root).list("101"))[1].reason,
      "Owner observed the reaction in Telegram; no resend",
    );
  } finally {
    setReactionRuntime();
    await Deno.remove(root, { recursive: true });
  }
});
