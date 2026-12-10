import { deepStrictEqual as assertEquals } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { start, stop } from "./plugin.ts";
import { filePollingProgress } from "./progress.ts";
import { TOKEN_KEY } from "./settings-routes.ts";

const upstream = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name:
    "synthetic Telegram input uses the ordinary host turn and fake outbound API",
  ignore: !upstream,
  async fn() {
    const source = upstream!;
    const { Server } = await import(
      pathToFileURL(join(source, "packages/psycheros/src/server/server.ts"))
        .href
    );
    const { createExternalConversationService } = await import(
      pathToFileURL(
        join(
          source,
          "packages/psycheros/src/plugins/external-conversations.ts",
        ),
      ).href
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-conversation-" });
    const server = new Server({
      port: 0,
      hostname: "127.0.0.1",
      projectRoot: join(source, "packages/psycheros"),
      dataRoot: root,
      memoryEnabled: false,
      ragConfig: { enabled: false },
    });
    const host = server as unknown as {
      db: {
        enableTelegramDm: (
          key: { botId: string; chatId: string },
        ) => { conversationId: string };
        setTelegramDmParticipation: (
          key: { botId: string; chatId: string },
          mode: "active",
        ) => void;
        getMessages: (conversationId: string) => Array<{ role: string }>;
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
      ) => Promise<void>;
    };
    // Keep the ordinary vault hook in the turn, with deterministic empty
    // retrieval and no embedding-model download in this synthetic test.
    host.vaultManager.reconcile = () => Promise.resolve();
    host.vaultManager.search = () => Promise.resolve([]);
    let calls = 0;
    let modelMessages: Array<{ role: string; content: string }> = [];
    let modelTools: unknown[] = [];
    host.llm = {
      persistentReasoningIntraTurn: false,
      async *chatStream(
        messages: Array<{ role: string; content: string }>,
        tools: unknown[],
      ) {
        calls++;
        modelMessages = messages;
        modelTools = tools;
        yield { type: "thinking", content: "Private reasoning" };
        yield { type: "content", content: "Host-selected public answer" };
        yield { type: "done", finishReason: "stop" };
      },
    };
    const key = { botId: "123", chatId: "456" };
    const conversation = host.db.enableTelegramDm(key);
    host.db.setTelegramDmParticipation(key, "active");
    const service = createExternalConversationService(host.db, {
      runTurn: (
        conversationId: string,
        messageId: string,
        content: string,
        allowed: () => boolean,
      ) =>
        host.runExternalTelegramTurn(
          conversationId,
          messageId,
          content,
          allowed,
        ),
    });
    let polls = 0;
    const sent: string[] = [];
    const completed = Promise.withResolvers<void>();
    const request: typeof fetch = (url, options) => {
      if (String(url).endsWith("/sendMessage")) {
        const body = JSON.parse(String(options?.body));
        sent.push(body.text);
        completed.resolve();
        return Promise.resolve(
          Response.json({ ok: true, result: {
            message_id: 9, chat: { id: Number(body.chat_id) },
          } }),
        );
      }
      polls++;
      if (polls === 1) {
        return Promise.resolve(Response.json({
          ok: true,
          result: [{
            update_id: 1,
            message: {
              chat: { id: 456, type: "private" },
              message_id: 7,
              from: { id: 456, first_name: "Alice", is_bot: false },
              date: 1_700_000_000,
              text: "Hello from Telegram",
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
        },
      });
      await Promise.race([
        completed.promise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("No synthetic reply")), 5_000)
        ),
      ]);
      await stop();
      assertEquals(
        await filePollingProgress(join(root, "plugin-state")).load("123"),
        2,
      );
      assertEquals(calls, 1);
      assertEquals(modelMessages[0]?.role, "system");
      assertEquals(
        modelMessages.some((m) =>
          m.role === "user" && m.content.includes("Hello from Telegram")
        ),
        true,
      );
      assertEquals(modelTools, []);
      assertEquals(sent, ["Host-selected public answer"]);
      assertEquals(
        host.db.getMessages(conversation.conversationId).map((m) => m.role),
        ["user", "assistant"],
      );
      assertEquals(
        (await service.requestTelegramDmTurn({ ...key, messageId: "7" })).state,
        "duplicate",
      );
    } finally {
      await stop();
      await server.stop();
      await Deno.remove(root, { recursive: true });
    }
  },
});
