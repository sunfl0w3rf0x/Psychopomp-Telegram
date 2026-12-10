/** Two ordinary host runners share only synthetic Telegram group events. */
import { strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { syncOutgoingOnce } from "./outbound.ts";
import { createTelegramTransport } from "./telegram.ts";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name:
    "a passed group opportunity emits nothing for a second companion to ingest",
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
    const root = await Deno.makeTempDir({ prefix: "psychopomp-two-pass-" });
    const dbA = new DBClient(join(root, "a.db"));
    const dbB = new DBClient(join(root, "b.db"));
    const key = (botId: string) => ({ botId, chatId: "-500", topicId: "1" });
    let aTurns = 0;
    let bTurns = 0;
    const a = createExternalConversationService(dbA, {
      async runTurn() {
        aTurns++;
      }, // The generated pass produced no public row.
    });
    const b = createExternalConversationService(dbB, {
      async runTurn() {
        bTurns++;
      },
    });
    try {
      for (const [service, botId] of [[a, "101"], [b, "202"]] as const) {
        await service.enableTelegramGroup(key(botId), {
          chatType: "supergroup",
          title: "Synthetic exchange",
          authorizationModel: "room-blocklist-v2",
          blockedHumanIds: [],
          blockedBotIds: [],
        });
        await service.setTelegramGroupTurnPolicy(key(botId), {
          mode: "active",
          paused: false,
          botReplies: true,
          debounceMs: 0,
          maxWaitMs: 0,
          botCooldownMs: 0,
          botBudget: 1,
        });
      }
      strictEqual(
        (await a.recordTelegramGroup({
          ...key("101"),
          chatType: "supergroup",
          messageId: "7",
          senderId: "42",
          senderName: "Synthetic human",
          senderIsBot: false,
          senderKind: "human",
          sentAt: 1_700_000_000,
          text: "Anything else?",
          directAddress: true,
        })).status,
        "recorded",
      );
      strictEqual(await a.runDueTelegramGroupTurn("101"), "completed");
      strictEqual(aTurns, 1);
      strictEqual(dbA.peekTelegramGroupDelivery("101"), null);
      strictEqual(await b.runDueTelegramGroupTurn("202"), "idle");
      strictEqual(bTurns, 0);
      strictEqual(dbB.getTelegramGroupTurnPolicy(key("202")).botAttempts, 0);
    } finally {
      dbA.close();
      dbB.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name:
    "two independent ordinary host turns exchange bounded group text with human priority",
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
    const root = await Deno.makeTempDir({ prefix: "psychopomp-two-runners-" });
    const key = (botId: string) => ({ botId, chatId: "-500", topicId: "1" });
    const servers: Array<{ stop(): Promise<void> }> = [];
    const sent: Array<{ botId: string; text: string }> = [];
    try {
      const makeHost = (botId: string, peerId: string) => {
        const server = new Server({
          port: 0,
          hostname: "127.0.0.1",
          projectRoot: join(source!, "packages/psycheros"),
          dataRoot: join(root, botId),
          memoryEnabled: false,
          ragConfig: { enabled: false },
        });
        servers.push(server);
        const host = server as unknown as {
          db: {
            getMessages(id: string): Array<{ role: string; content: string }>;
          };
          llm: unknown;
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
          ): Promise<void>;
        };
        host.vaultManager.reconcile = () => Promise.resolve();
        host.vaultManager.search = () => Promise.resolve([]);
        const contexts: string[] = [];
        let turns = 0;
        host.llm = {
          persistentReasoningIntraTurn: false,
          async *chatStream(
            messages: Array<{ role: string; content: string }>,
          ) {
            turns++;
            contexts.push(messages.map((row) => row.content).join("\n"));
            yield { type: "thinking", content: "Private synthetic reasoning" };
            yield { type: "content", content: `${botId} public ${turns}` };
            yield { type: "done", finishReason: "stop" };
          },
        };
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
        return {
          host,
          service,
          contexts,
          get turns() {
            return turns;
          },
          botId,
          peerId,
        };
      };
      const a = makeHost("101", "202");
      const b = makeHost("202", "101");
      const enable = async (side: typeof a) => {
        const binding = await side.service.enableTelegramGroup(
          key(side.botId),
          {
            chatType: "supergroup",
            title: `Synthetic ${side.botId}`,
            authorizationModel: "room-blocklist-v2",
            blockedHumanIds: [],
            blockedBotIds: [],
          },
        );
        await side.service.setTelegramGroupTurnPolicy(key(side.botId), {
          mode: "active",
          paused: false,
          botReplies: true,
          debounceMs: 0,
          maxWaitMs: 0,
          botCooldownMs: 0,
          botBudget: 1,
        });
        return binding.conversationId;
      };
      const aConversation = await enable(a);
      const bConversation = await enable(b);
      const record = async (
        side: typeof a,
        messageId: string,
        senderId: string,
        text: string,
      ) => {
        return await side.service.recordTelegramGroup({
          ...key(side.botId),
          chatType: "supergroup",
          messageId,
          senderId,
          senderName: senderId === "42" ? "Synthetic human" : "Synthetic peer",
          senderIsBot: senderId !== "42",
          senderKind: senderId === "42" ? "human" : "bot",
          sentAt: 1_700_000_000,
          text,
          directAddress: senderId === "42",
        });
      };
      const deliver = async (side: typeof a) => {
        const transport = createTelegramTransport(
          `${side.botId}:synthetic`,
          (_url, init) => {
            const body = JSON.parse(String(init?.body));
            sent.push({ botId: side.botId, text: body.text });
            return Promise.resolve(Response.json({
              ok: true,
              result: { message_id: 100 + sent.length },
            }));
          },
          { sendIntervalMs: 0 },
        );
        return await syncOutgoingOnce(
          {
            claimTelegramDmDelivery: (id) =>
              side.service.claimTelegramGroupDelivery(id),
            maySendTelegramDmDelivery: (id, seq) =>
              side.service.maySendTelegramGroupDelivery(id, seq),
            finishTelegramDmDelivery: (seq, state, reason) =>
              side.service.finishTelegramDmDelivery(seq, state, reason),
          },
          side.botId,
          (chatId, text, topicId, item) =>
            transport.sendGroupText(
              chatId,
              topicId ?? "",
              text,
              new AbortController().signal,
              {
                onAccepted: (index, telegramId) =>
                  side.service.recordTelegramGroupPart(
                    side.botId,
                    item!.sequence,
                    index,
                    telegramId,
                  ),
              },
            ),
        );
      };
      strictEqual(
        (await record(a, "7", "42", "Human starts a group chat")).status,
        "recorded",
      );
      strictEqual(
        (await record(b, "7", "42", "Human starts a group chat")).status,
        "recorded",
      );
      strictEqual(
        await a.service.runDueTelegramGroupTurn(a.botId),
        "completed",
      );
      strictEqual(await deliver(a), "sent");
      strictEqual(
        (await record(b, "101", "101", sent[0].text)).status,
        "recorded",
      );
      strictEqual(
        (await record(b, "8", "42", "Human interruption")).status,
        "recorded",
      );
      strictEqual(
        await b.service.runDueTelegramGroupTurn(b.botId),
        "completed",
      );
      strictEqual(b.contexts[0].includes("Human interruption"), true);
      strictEqual(b.contexts[0].includes("101 public 1"), true);
      strictEqual(await deliver(b), "sent");
      strictEqual(
        (await record(a, "102", "202", sent[1].text)).status,
        "recorded",
      );
      strictEqual(
        await a.service.runDueTelegramGroupTurn(a.botId),
        "completed",
      );
      strictEqual(await deliver(a), "sent");
      strictEqual(
        (await record(b, "103", "101", sent[2].text)).status,
        "recorded",
      );
      strictEqual(
        await b.service.runDueTelegramGroupTurn(b.botId),
        "completed",
      );
      strictEqual(await deliver(b), "sent");
      strictEqual(
        (await record(a, "104", "202", sent[3].text)).status,
        "recorded",
      );
      strictEqual(await a.service.runDueTelegramGroupTurn(a.botId), "idle");
      strictEqual(a.turns, 2);
      strictEqual(b.turns, 2);
      strictEqual(sent.length, 4);
      strictEqual(
        a.host.db.getMessages(aConversation)
          .some((row) =>
            row.role === "user" && row.content.includes("202 public 2")
          ),
        true,
      );
      strictEqual(
        b.host.db.getMessages(bConversation)
          .some((row) =>
            row.role === "user" && row.content.includes("101 public 1")
          ),
        true,
      );
      strictEqual(
        a.contexts.every((row) => !row.includes("Private synthetic reasoning")),
        true,
      );
    } finally {
      for (const server of servers) await server.stop();
      await Deno.remove(root, { recursive: true });
    }
  },
});
