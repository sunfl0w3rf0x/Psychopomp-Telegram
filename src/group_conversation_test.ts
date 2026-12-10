/** Real host turn loop and bridge workers, with synthetic group input and API. */
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { start, stop } from "./plugin.ts";
import { TOKEN_KEY } from "./settings-routes.ts";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name:
    "direct group reply runs the ordinary host turn and returns public text",
  ignore: !source,
  async fn() {
    const { Server } = await import(
      pathToFileURL(join(
        source!,
        "packages/psycheros/src/server/server.ts",
      )).href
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
      prefix: "psychopomp-group-conversation-",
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
        getMessages(id: string): Array<{ role: string; content: string }>;
        claimTelegramGroupDelivery(botId: string): unknown;
      };
      llm: unknown;
      vaultManager: {
        reconcile: () => Promise<void>;
        search: () => Promise<unknown[]>;
      };
      runExternalTelegramTurn: (
        conversationId: string,
        messageId: string,
        content: string,
        allowed: () => boolean,
        allowLater?: boolean,
      ) => Promise<void>;
    };
    host.vaultManager.reconcile = () => Promise.resolve();
    host.vaultManager.search = () => Promise.resolve([]);
    let calls = 0;
    let context: Array<{ role: string; content: string }> = [];
    host.llm = {
      persistentReasoningIntraTurn: false,
      async *chatStream(messages: Array<{ role: string; content: string }>) {
        calls++;
        context = messages;
        yield { type: "thinking", content: "Private reasoning" };
        yield { type: "content", content: "Synthetic public group answer" };
        yield { type: "done", finishReason: "stop" };
      },
    };
    const key = { botId: "123", chatId: "-456", topicId: "1" };
    const service = createExternalConversationService(host.db, {
      runTurn: (
        id: string,
        messageId: string,
        content: string,
        allowed: () => boolean,
        allowLater?: boolean,
      ) =>
        host.runExternalTelegramTurn(
          id,
          messageId,
          content,
          allowed,
          allowLater,
        ),
    });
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
    let polls = 0;
    const sends: Array<
      { chat_id: string; message_thread_id: number; text: string }
    > = [];
    const delivered = Promise.withResolvers<void>();
    const request: typeof fetch = (url, options) => {
      if (String(url).endsWith("/sendMessage")) {
        sends.push(JSON.parse(String(options?.body)));
        delivered.resolve();
        return Promise.resolve(
          Response.json({ ok: true, result: { message_id: 101 } }),
        );
      }
      if (polls++ === 0) {
        return Promise.resolve(Response.json({
          ok: true,
          result: [{
            update_id: 1,
            message: {
              chat: {
                id: -456,
                type: "supergroup",
                title: "Synthetic room",
                is_forum: true,
              },
              message_thread_id: 1,
              is_topic_message: true,
              message_id: 7,
              from: { id: 42, first_name: "Human", is_bot: false },
              reply_to_message: { message_id: 5, from: { id: 123 } },
              date: 1_700_000_000,
              text: "A direct synthetic question",
            },
          }],
        }));
      }
      return new Promise((_resolve, reject) =>
        options?.signal?.addEventListener(
          "abort",
          () => reject(options.signal?.reason),
          { once: true },
        )
      );
    };
    try {
      start({
        statePath: join(root, "plugin-state"),
        externalConversations: service,
        env: {
          get: (name) => name === TOKEN_KEY ? "123:synthetic" : undefined,
        },
        psychopompDevelopment: {
          participation: "observe-only",
          outbound: true,
          request,
          reportFailure: (error) => {
            throw error;
          },
          sendIntervalMs: 0,
        },
      });
      await Promise.race([
        delivered.promise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("No synthetic group answer")), 5000)
        ),
      ]);
      await stop();
      strictEqual(calls, 1);
      strictEqual(
        context.some((m) =>
          m.role === "user" &&
          String(m.content).includes("Telegram group human 42") &&
          String(m.content).includes("A direct synthetic question")
        ),
        true,
      );
      deepStrictEqual(
        host.db.getMessages(binding.conversationId).map((m) => m.role),
        ["user", "assistant"],
      );
      deepStrictEqual(
        sends.map((s) => [s.chat_id, s.message_thread_id, s.text]),
        [["-456", 1, "Synthetic public group answer"]],
      );
      strictEqual(
        (await service.runDueTelegramGroupTurn("123")).toString(),
        "idle",
      );
      await service.setTelegramGroupTurnPolicy(key, {
        mode: "active",
        paused: false,
        botReplies: true,
        debounceMs: 4000,
        maxWaitMs: 20000,
      });
      const next = (
        messageId: string,
        senderId: string,
        senderIsBot: boolean,
      ) => ({
        ...key,
        chatType: "supergroup" as const,
        messageId,
        senderId,
        senderName: senderIsBot ? "Other synthetic bot" : "Human",
        senderIsBot,
        senderKind: senderIsBot ? "bot" as const : "human" as const,
        sentAt: 1_700_000_010,
        text: `Synthetic follow-up ${messageId}`,
      });
      await service.recordTelegramGroup(next("8", "42", false));
      await service.recordTelegramGroup(next("9", "987", true));
      strictEqual(
        await service.runDueTelegramGroupTurn("123", Date.now() + 4001),
        "completed",
      );
      strictEqual(calls, 2);
      strictEqual(
        context.some((m) =>
          String(m.content).includes("Synthetic follow-up 8")
        ),
        true,
      );
      strictEqual(
        context.some((m) =>
          String(m.content).includes("Synthetic follow-up 9")
        ),
        true,
      );
    } finally {
      await stop();
      await server.stop();
      await Deno.remove(root, { recursive: true });
    }
  },
});
