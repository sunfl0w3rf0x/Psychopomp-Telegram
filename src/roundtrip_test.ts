/** Offline round trip through the actual adapter, host SQLite, and Telegram transport. */
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { syncOutgoingOnce } from "./outbound.ts";
import { start, stop } from "./plugin.ts";
import { createTelegramTransport } from "./telegram.ts";

const upstream = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name: "synthetic Telegram ↔ Psycheros DM round trip survives restart",
  ignore: !upstream,
  async fn() {
    const source = upstream!;
    const { DBClient } = await import(
      pathToFileURL(join(
        source,
        "packages/psycheros/src/db/client.ts",
      )).href
    );
    const { createExternalConversationService } = await import(
      pathToFileURL(
        join(
          source,
          "packages/psycheros/src/plugins/external-conversations.ts",
        ),
      ).href
    );
    const { EntityTurn } = await import(
      pathToFileURL(join(source, "packages/psycheros/src/entity/loop.ts")).href
    );
    const { renderMessage } = await import(
      pathToFileURL(join(
        source,
        "packages/psycheros/src/server/templates.ts",
      )).href
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-roundtrip-" });
    const path = join(root, ".psycheros", "psycheros.db").replaceAll("\\", "/");
    let db = new DBClient(path);
    const botId = "123";
    const chatId = "111222333";
    const key = { botId, chatId };
    const sent: Array<{ chat_id: string; text: string }> = [];
    const firstSend = Promise.withResolvers<void>();
    let getUpdates = 0;
    const updated = Promise.withResolvers<void>();
    const request: typeof fetch = (url, options) => {
      if (String(url).endsWith("/sendMessage")) {
        const body = JSON.parse(String(options?.body)) as {
          chat_id: string;
          text: string;
        };
        sent.push(body);
        firstSend.resolve();
        return Promise.resolve(
          Response.json({ ok: true, result: {
            message_id: 1, chat: { id: Number(body.chat_id) },
          } }),
        );
      }
      getUpdates++;
      if (getUpdates === 1) {
        return Promise.resolve(Response.json({
          ok: true,
          result: [{
            update_id: 1,
            message: {
              chat: { id: 111222333, type: "private" },
              message_id: 7,
              from: {
                id: 111222333,
                first_name: "Telegram Alice",
                is_bot: false,
              },
              date: 1_700_000_000,
              text: "Hello from synthetic Telegram",
            },
          }],
        }));
      }
      updated.resolve();
      return new Promise((_resolve, reject) =>
        options?.signal?.addEventListener(
          "abort",
          () => reject(options.signal?.reason),
          {
            once: true,
          },
        )
      );
    };
    try {
      const ordinary = db.createConversation("Ordinary web chat");
      db.addMessage(
        ordinary.id,
        { role: "assistant", content: "Private older reply" },
        undefined,
        true,
      );
      db.enableTelegramDm(key, { existingConversationId: ordinary.id });
      const indexed: string[] = [];
      const notified: string[] = [];
      let service = createExternalConversationService(db, {
        indexMessage: (id: string) => {
          indexed.push(id);
          return Promise.resolve();
        },
        notifyRecorded: (_conversationId: string, id: string) => {
          notified.push(id);
        },
      });
      const failures: unknown[] = [];
      start({
        statePath: join(root, "plugin-state"),
        externalConversations: service,
        psychopompDevelopment: {
          participation: "observe-only",
          outbound: true,
          token: `${botId}:synthetic`,
          request,
          reportFailure: (error) => {
            failures.push(error);
            updated.resolve();
          },
        },
      });
      await updated.promise;
      db.setTelegramDmParticipation(key, "active");
      db.addMessage(
        ordinary.id,
        { role: "assistant", content: "A public synthetic reply" },
        undefined,
        true,
      );
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          firstSend.promise,
          new Promise<void>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error("Synthetic outbound loop did not send")),
              5_000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      await stop();
      deepStrictEqual(failures, []);
      const messages = db.getMessages(ordinary.id);
      strictEqual(messages.length, 3);
      strictEqual(messages[1].content, "Hello from synthetic Telegram");
      strictEqual(
        messages[1].metadata?.external?.provenance.senderName,
        "Telegram Alice",
      );
      strictEqual(renderMessage(messages[1]).includes("Telegram Alice"), true);
      strictEqual(
        renderMessage(messages[1]).includes("Hello from synthetic Telegram"),
        true,
      );
      strictEqual(
        renderMessage({ ...messages[1], metadata: undefined }, undefined, {
          entityName: "Companion",
          userName: "Ordinary Owner",
        }).includes("Ordinary Owner"),
        true,
      );
      deepStrictEqual(indexed, [messages[1].id]);
      deepStrictEqual(notified, [messages[1].id]);
      strictEqual(
        db.getRawDb().prepare(
          "SELECT COUNT(*) AS n FROM external_message_receipts",
        )
          .get()?.n,
        1,
      );
      const telegram = createTelegramTransport(`${botId}:synthetic`, request);
      const send = (to: string, text: string) =>
        telegram.sendDmText(to, text, new AbortController().signal);
      strictEqual(await syncOutgoingOnce(service, botId, send), "idle");
      deepStrictEqual(sent, [{
        chat_id: chatId,
        text: "A public synthetic reply",
      }]);
      // Exercise the real host turn loop: its first committed assistant row
      // contains visible text plus tool calls, followed by tool results and
      // another assistant row. The plugin observes journal rows, not chunks.
      let generation = 0;
      const fakeLLM = {
        persistentReasoningIntraTurn: false,
        async *chatStream() {
          generation++;
          yield { type: "thinking", content: "hidden reasoning" };
          if (generation === 1) {
            yield { type: "content", content: "Before tools" };
            for (let i = 1; i <= 3; i++) {
              yield {
                type: "tool_call",
                toolCall: {
                  id: `call-${i}`,
                  type: "function",
                  function: {
                    name: "synthetic_reminder",
                    arguments: '{"private":"tool payload"}',
                  },
                },
              };
            }
            yield { type: "done", finishReason: "tool_calls" };
          } else {
            yield { type: "content", content: "After tools" };
            yield { type: "done", finishReason: "stop" };
          }
        },
      };
      const fakeRegistry = {
        getDefinitions: () => [],
        executeAll: (calls: Array<{ id: string }>) =>
          Promise.resolve(calls.map((call, i) => ({
            toolCallId: call.id,
            content: i < 2 ? "synthetic failure" : "synthetic success",
            isError: i < 2,
          }))),
      };
      service = createExternalConversationService(db, {
        runTurn: async (
          conversationId: string,
          messageId: string,
          content: string,
          allowed: () => boolean,
        ) => {
          const turn = new EntityTurn(
            fakeLLM as never,
            db,
            () => fakeRegistry as never,
            { projectRoot: join(source, "packages/psycheros"), dataRoot: root },
          );
          for await (
            const _chunk of turn.process(conversationId, content, {
              skipUserPersist: true,
              recordedUserMessageId: messageId,
              recordedTurnAllowed: allowed,
            })
          ) { /* Drain the ordinary turn. */ }
        },
      });
      const toolInput = {
        botId,
        chatId,
        messageId: "8",
        senderId: chatId,
        senderName: "Telegram Alice",
        senderIsBot: false,
        sentAt: 1_700_000_001,
        text: "Please set a synthetic reminder",
      };
      strictEqual(
        (await service.recordTelegramDm(toolInput)).status,
        "recorded",
      );
      strictEqual(
        (await service.requestTelegramDmTurn(toolInput)).state,
        "completed",
      );
      strictEqual(
        (await service.requestTelegramDmTurn(toolInput)).state,
        "duplicate",
      );
      strictEqual(generation, 2);
      const toolMessages = db.getMessages(ordinary.id);
      strictEqual(
        toolMessages.some((m: { content: string; toolCalls?: unknown[] }) =>
          m.content === "Before tools" &&
          m.toolCalls?.length === 3
        ),
        true,
      );
      strictEqual(
        toolMessages.filter((m: { role: string }) => m.role === "tool").length,
        3,
      );
      deepStrictEqual(
        toolMessages.filter((m: { role: string }) => m.role === "tool")
          .map((m: { content: string }) => m.content),
        ["synthetic failure", "synthetic failure", "synthetic success"],
      );
      strictEqual(await syncOutgoingOnce(service, botId, send), "sent");
      strictEqual(await syncOutgoingOnce(service, botId, send), "sent");
      strictEqual(await syncOutgoingOnce(service, botId, send), "idle");
      deepStrictEqual(sent.map((row) => row.text), [
        "A public synthetic reply",
        "Before tools",
        "After tools",
      ]);
      db.addMessage(
        ordinary.id,
        { role: "assistant", content: "Ambiguous Telegram send" },
        undefined,
        true,
      );
      strictEqual(
        await syncOutgoingOnce(
          service,
          botId,
          () => Promise.reject(new Error("synthetic transport interruption")),
        ),
        "uncertain",
      );
      db.close();
      db = new DBClient(path);
      service = createExternalConversationService(db);
      strictEqual(await syncOutgoingOnce(service, botId, send), "idle");
      const replay = await service.recordTelegramDm({
        botId,
        chatId,
        messageId: "7",
        senderId: chatId,
        senderName: "Renamed Alice",
        senderIsBot: false,
        sentAt: 1_700_000_000,
        text: "Hello from synthetic Telegram",
      });
      strictEqual(replay.status, "duplicate");
      db.addMessage(
        ordinary.id,
        { role: "assistant", content: "Reply raced with disable" },
        undefined,
        true,
      );
      const race = await syncOutgoingOnce(
        {
          claimTelegramDmDelivery: (id) => service.claimTelegramDmDelivery(id),
          maySendTelegramDmDelivery: (id, sequence) => {
            db.setTelegramDmEnabled(key, false);
            return service.maySendTelegramDmDelivery(id, sequence);
          },
          finishTelegramDmDelivery: (sequence, state) =>
            service.finishTelegramDmDelivery(sequence, state),
        },
        botId,
        send,
      );
      strictEqual(race, "skipped");
      db.setTelegramDmEnabled(key, false);
      db.addMessage(
        ordinary.id,
        { role: "assistant", content: "Reply while disabled" },
        undefined,
        true,
      );
      strictEqual(await syncOutgoingOnce(service, botId, send), "idle");
      const disabled = await service.recordTelegramDm({
        botId,
        chatId,
        messageId: "9",
        senderId: chatId,
        senderName: "Telegram Alice",
        senderIsBot: false,
        sentAt: 1_700_000_001,
        text: "Disabled input",
      });
      deepStrictEqual(disabled, { status: "ignored", reason: "disabled" });
      db.setTelegramDmEnabled(key, true);
      strictEqual(await syncOutgoingOnce(service, botId, send), "idle");
      db.addMessage(
        ordinary.id,
        { role: "assistant", content: "Reply after re-enable" },
        undefined,
        true,
      );
      strictEqual(await syncOutgoingOnce(service, botId, send), "sent");
      deepStrictEqual(sent.map((row) => row.text), [
        "A public synthetic reply",
        "Before tools",
        "After tools",
        "Reply after re-enable",
      ]);
      strictEqual(
        db.getRawDb().prepare("SELECT COUNT(*) AS n FROM turn_metrics")
          .get()?.n,
        2,
      );
    } finally {
      await stop();
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
