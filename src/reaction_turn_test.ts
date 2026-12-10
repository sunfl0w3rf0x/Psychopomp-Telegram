/** Ordinary host turn using the plugin's native reaction tool and no public text. */
import { strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { groupReactionTool, setReactionRuntime } from "./reactions.ts";
import { syncOutgoingOnce } from "./outbound.ts";
import { createTelegramTransport } from "./telegram.ts";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name: "reaction-only ordinary group turn sends one native action and no text",
  ignore: !source,
  async fn() {
    const { Server } = await import(
      pathToFileURL(join(source!, "packages/psycheros/src/server/server.ts"))
        .href
    );
    const { createExternalConversationService } = await import(
      pathToFileURL(
        join(
          source!,
          "packages/psycheros/src/plugins/external-conversations.ts",
        ),
      ).href
    );
    const root = await Deno.makeTempDir({
      prefix: "psychopomp-reaction-turn-",
    });
    const server = new Server({
      port: 0,
      hostname: "127.0.0.1",
      projectRoot: join(source!, "packages/psycheros"),
      dataRoot: root,
      memoryEnabled: false,
      ragConfig: { enabled: false },
    });
    const host = server as unknown as {
      db: {
        peekTelegramGroupDelivery(botId: string): unknown;
        getMessages(id: string): Array<{ role: string; content: string }>;
      };
      llm: unknown;
      tools: unknown;
      vaultManager: {
        reconcile(): Promise<void>;
        search(): Promise<unknown[]>;
      };
      runExternalTelegramTurn(
        id: string,
        messageId: string,
        content: string,
        allowed: () => boolean,
        allowLater?: boolean,
        telegramGroupTurn?: boolean,
        telegramReactionTarget?: { kind: "group" | "dm"; messageId: string },
      ): Promise<void>;
    };
    host.vaultManager.reconcile = () => Promise.resolve();
    host.vaultManager.search = () => Promise.resolve([]);
    let modelCalls = 0;
    host.llm = {
      persistentReasoningIntraTurn: false,
      async *chatStream() {
        modelCalls++;
        if (modelCalls === 1 || modelCalls === 2) {
          if (modelCalls === 2) {
            yield { type: "content", content: "Before the reaction." };
          }
          yield {
            type: "tool_call",
            toolCall: {
              id: modelCalls === 1 ? "reaction-call" : "reaction-call-2",
              type: "function",
              function: {
                name: "react_in_telegram_group",
                arguments: '{"action":"react","emoji":"❤️"}',
              },
            },
          };
          yield { type: "done", finishReason: "tool_calls" };
        } else if (modelCalls === 3) {
          yield {
            type: "tool_call",
            toolCall: {
              id: "pass-call",
              type: "function",
              function: {
                name: "react_in_telegram_group",
                arguments: '{"action":"pass"}',
              },
            },
          };
          yield { type: "done", finishReason: "tool_calls" };
        } else if (modelCalls === 4) {
          yield { type: "content", content: "Fresh response." };
          yield { type: "done", finishReason: "stop" };
        } else if (modelCalls === 5) {
          yield { type: "content", content: "Before the pass." };
          yield {
            type: "tool_call",
            toolCall: {
              id: "pass-after-text",
              type: "function",
              function: {
                name: "react_in_telegram_group",
                arguments: '{"action":"pass"}',
              },
            },
          };
          yield { type: "done", finishReason: "tool_calls" };
        } else if (modelCalls === 6) {
          yield { type: "tool_call", toolCall: { id: "claimed-target",
            type: "function", function: { name: "react_in_telegram_group",
              arguments: '{"action":"react","emoji":"❤️"}' } } };
          yield { type: "done", finishReason: "tool_calls" };
        } else {
          throw new Error("Terminal action incorrectly resumed generation");
        }
      },
    };
    let sends = 0;
    const service = createExternalConversationService(host.db, {
      runTurn: (
        id: string,
        messageId: string,
        content: string,
        allowed: () => boolean,
        allowLater?: boolean,
        telegramGroupTurn?: boolean,
        telegramReactionTarget?: { kind: "group" | "dm"; messageId: string },
      ) =>
        host.runExternalTelegramTurn(
          id,
          messageId,
          content,
          allowed,
          allowLater,
          telegramGroupTurn,
          telegramReactionTarget,
        ),
    });
    const key = { botId: "101", chatId: "-500", topicId: "1" };
    const controller = new AbortController();
    try {
      const binding = await service.enableTelegramGroup(key, {
        chatType: "supergroup",
        title: "Synthetic room",
        authorizationModel: "room-blocklist-v2",
        blockedHumanIds: [],
        blockedBotIds: [],
      });
      await service.setTelegramGroupTurnPolicy(key, {
        mode: "mention-reply",
        paused: false,
        botReplies: false,
        debounceMs: 0,
        maxWaitMs: 0,
      });
      host.tools = {
        getDefinitions: () => [groupReactionTool.definition],
        executeAll: (
          calls: Array<{ id: string; function: { arguments: string } }>,
          context: {
            telegramGroupTurn?: boolean;
            telegramReactionTarget?: { kind: "group" | "dm"; messageId: string };
            externalTurnAllowed?: () => boolean;
          },
        ) =>
          Promise.all(calls.map((call) =>
            groupReactionTool.execute(
              JSON.parse(call.function.arguments),
              {
                toolCallId: call.id,
                conversationId: binding.conversationId,
                telegramGroupTurn: context.telegramGroupTurn,
                telegramReactionTarget: context.telegramReactionTarget,
                externalTurnAllowed: context.externalTurnAllowed,
              },
            )
          )),
      };
      setReactionRuntime({
        botId: "101",
        statePath: join(root, "plugin-state"),
        signal: controller.signal,
        service,
        send: (_chatId, messageId, emoji) => {
          strictEqual(messageId, sends === 0 ? "7" : sends === 1 ? "8" : "12");
          strictEqual(emoji, "❤️");
          sends++;
          return Promise.resolve();
        },
      });
      const result = await service.recordTelegramGroup({
        ...key,
        chatType: "supergroup",
        messageId: "7",
        senderId: "42",
        senderName: "Synthetic human",
        senderIsBot: false,
        senderKind: "human",
        sentAt: 1_700_000_000,
        text: "Please react",
        directAddress: true,
      });
      strictEqual(result.status, "recorded");
      strictEqual(await service.runDueTelegramGroupTurn("101"), "completed");
      strictEqual(sends, 1);
      strictEqual(modelCalls, 1);
      strictEqual(host.db.peekTelegramGroupDelivery("101"), null);
      strictEqual(
        host.db.getMessages(binding.conversationId)
          .filter((row) => row.role === "assistant" && row.content.trim())
          .length,
        0,
      );
      const second = await service.recordTelegramGroup({
        ...key,
        chatType: "supergroup",
        messageId: "8",
        senderId: "42",
        senderName: "Synthetic human",
        senderIsBot: false,
        senderKind: "human",
        sentAt: 1_700_000_001,
        text: "Please react and say something",
        directAddress: true,
      });
      strictEqual(second.status, "recorded");
      strictEqual(await service.runDueTelegramGroupTurn("101"), "completed");
      strictEqual(sends, 2);
      strictEqual(modelCalls, 2);
      const publicText = host.db.getMessages(binding.conversationId)
        .filter((row) => row.role === "assistant" && row.content.trim())
        .map((row) => row.content);
      strictEqual(
        publicText.join("|"),
        "Before the reaction.",
      );
      const delivered: string[] = [];
      const transport = createTelegramTransport(
        "101:synthetic",
        (_url, init) => {
          const body = JSON.parse(String(init?.body));
          delivered.push(body.text);
          return Promise.resolve(Response.json({
            ok: true,
            result: { message_id: 20 + delivered.length },
          }));
        },
        { sendIntervalMs: 0 },
      );
      const sendNext = () =>
        syncOutgoingOnce(
          {
            claimTelegramDmDelivery: (botId) =>
              service.claimTelegramGroupDelivery(botId),
            maySendTelegramDmDelivery: (botId, sequence) =>
              service.maySendTelegramGroupDelivery(botId, sequence),
            finishTelegramDmDelivery: (sequence, state, reason) =>
              service.finishTelegramDmDelivery(sequence, state, reason),
          },
          "101",
          (chatId, text, topicId, item) =>
            transport.sendGroupText(
              chatId,
              topicId ?? "",
              text,
              controller.signal,
              {
                onAccepted: (index, telegramMessageId) =>
                  service.recordTelegramGroupPart(
                    "101",
                    item!.sequence,
                    index,
                    telegramMessageId,
                  ),
              },
            ),
        );
      strictEqual(await sendNext(), "sent");
      strictEqual(await sendNext(), "idle");
      strictEqual(
        delivered.join("|"),
        "Before the reaction.",
      );
      const third = await service.recordTelegramGroup({
        ...key,
        chatType: "supergroup",
        messageId: "9",
        senderId: "42",
        senderName: "Synthetic human",
        senderIsBot: false,
        senderKind: "human",
        sentAt: 1_700_000_002,
        text: "You can pass",
        directAddress: true,
      });
      strictEqual(third.status, "recorded");
      strictEqual(await service.runDueTelegramGroupTurn("101"), "completed");
      strictEqual(modelCalls, 3);
      strictEqual(sends, 2);
      strictEqual(host.db.peekTelegramGroupDelivery("101"), null);
      strictEqual(await sendNext(), "idle");
      strictEqual(
        (await service.recordTelegramGroup({
          ...key,
          chatType: "supergroup",
          messageId: "9",
          senderId: "42",
          senderName: "Synthetic human",
          senderIsBot: false,
          senderKind: "human",
          sentAt: 1_700_000_002,
          text: "You can pass",
          directAddress: true,
        })).status,
        "duplicate",
      );
      strictEqual(await service.runDueTelegramGroupTurn("101"), "idle");
      const fourth = await service.recordTelegramGroup({
        ...key,
        chatType: "supergroup",
        messageId: "10",
        senderId: "42",
        senderName: "Synthetic human",
        senderIsBot: false,
        senderKind: "human",
        sentAt: 1_700_000_003,
        text: "A new topic",
        directAddress: true,
      });
      strictEqual(fourth.status, "recorded");
      strictEqual(await service.runDueTelegramGroupTurn("101"), "completed");
      strictEqual(modelCalls, 4);
      strictEqual(await sendNext(), "sent");
      strictEqual(delivered.at(-1), "Fresh response.");
      const fifth = await service.recordTelegramGroup({
        ...key,
        chatType: "supergroup",
        messageId: "11",
        senderId: "42",
        senderName: "Synthetic human",
        senderIsBot: false,
        senderKind: "human",
        sentAt: 1_700_000_004,
        text: "You can say something and pass",
        directAddress: true,
      });
      strictEqual(fifth.status, "recorded");
      strictEqual(await service.runDueTelegramGroupTurn("101"), "completed");
      strictEqual(modelCalls, 5);
      strictEqual(sends, 2);
      strictEqual(await sendNext(), "sent");
      strictEqual(await sendNext(), "idle");
      strictEqual(delivered.at(-1), "Before the pass.");
      strictEqual((await service.recordTelegramGroup({ ...key,
        chatType: "supergroup", messageId: "12", senderId: "42",
        senderName: "First synthetic human", senderIsBot: false,
        senderKind: "human", sentAt: 1_700_000_005,
        text: "React to this message", directAddress: true })).status, "recorded");
      strictEqual((await service.recordTelegramGroup({ ...key,
        chatType: "supergroup", messageId: "13", senderId: "43",
        senderName: "Second synthetic human", senderIsBot: false,
        senderKind: "human", sentAt: 1_700_000_006,
        text: "Unrelated message", directAddress: false })).status, "recorded");
      strictEqual(await service.runDueTelegramGroupTurn("101"), "completed");
      strictEqual(sends, 3); // Claimed message 12, even though 13 is newer.
      strictEqual(modelCalls, 6);
      strictEqual(await sendNext(), "idle");
    } finally {
      setReactionRuntime();
      await server.stop();
      await Deno.remove(root, { recursive: true });
    }
  },
});
