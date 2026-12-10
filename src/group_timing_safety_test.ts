/** RC.12/UI1 timing and duplicate diagnostics; synthetic host state only. */
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { syncOutgoingOnce } from "./outbound.ts";
import { createTelegramTransport } from "./telegram.ts";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");
const hostModule = (file: string) =>
  pathToFileURL(join(source!, "packages/psycheros", file)).href;
const key = (botId: string) => ({ botId, chatId: "-500", topicId: "1" });
const approval = {
  chatType: "supergroup" as const,
  title: "Synthetic room",
  authorizationModel: "room-blocklist-v2" as const,
  blockedHumanIds: [],
  blockedBotIds: [],
};
const incoming = (botId: string, messageId: string, senderId = "42") => ({
  ...key(botId),
  chatType: "supergroup" as const,
  messageId,
  senderId,
  senderName: senderId === "42" ? "Synthetic human" : "Synthetic peer",
  senderIsBot: senderId !== "42",
  senderKind: senderId === "42" ? "human" as const : "bot" as const,
  sentAt: 1_700_000_000,
  text: `message ${messageId}`,
  directAddress: senderId === "42",
});
const policy = (
  paused = false,
  mode: "active" | "observe-only" = "active",
) => ({
  mode,
  paused,
  botReplies: true,
  debounceMs: 5000,
  maxWaitMs: 5000,
  botCooldownMs: 0,
  botBudget: 1,
});

Deno.test({
  name:
    "P48-P49: a slow 5-second turn serializes later receipts without moving deadlines",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(hostModule("src/db/client.ts"));
    const { EntityTurn } = await import(hostModule("src/entity/loop.ts"));
    const { createDefaultRegistry } = await import(
      hostModule("src/tools/mod.ts")
    );
    const { createExternalConversationService } = await import(
      hostModule("src/plugins/external-conversations.ts")
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-ui1-slow-" });
    const db = new DBClient(join(root, "host.db"));
    const registry = createDefaultRegistry([]);
    let now = 100_000;
    let modelCalls = 0;
    let active = 0;
    let maximumActive = 0;
    let firstEntered!: () => void;
    let secondClaimed!: () => void;
    let releaseFirst!: () => void;
    const firstEnteredPromise = new Promise<void>((resolve) =>
      firstEntered = resolve
    );
    const secondClaimedPromise = new Promise<void>((resolve) =>
      secondClaimed = resolve
    );
    const firstReleasePromise = new Promise<void>((resolve) =>
      releaseFirst = resolve
    );
    const contexts: string[] = [];
    const targets: string[] = [];
    const service = createExternalConversationService(db, {
      now: () => now,
      async runTurn(
        conversationId: string,
        messageId: string,
        content: string,
        allowed: () => boolean,
        allowLater?: boolean,
        group?: boolean,
        target?: { kind: "group" | "dm"; messageId: string },
      ) {
        targets.push(target!.messageId);
        if (target?.messageId === "10") secondClaimed();
        const model = {
          persistentReasoningIntraTurn: false,
          async *chatStream(messages: Array<{ content: unknown }>) {
            modelCalls++;
            active++;
            maximumActive = Math.max(maximumActive, active);
            contexts.push(
              messages.map((row) => String(row.content)).join("\n"),
            );
            try {
              if (modelCalls === 1) {
                firstEntered();
                await firstReleasePromise;
              }
              yield { type: "content", content: `reply ${modelCalls}` };
              yield { type: "done", finishReason: "stop" };
            } finally {
              active--;
            }
          },
        };
        const turn = new EntityTurn(model as never, db, () => registry, {
          projectRoot: join(source!, "packages/psycheros"),
          dataRoot: root,
        });
        for await (
          const _ of turn.process(conversationId, content, {
            skipUserPersist: true,
            recordedUserMessageId: messageId,
            recordedTurnAllowed: allowed,
            allowLaterRecordedInput: allowLater,
            telegramGroupTurn: group,
            telegramReactionTarget: target,
          })
        ) { /* Drain the ordinary host turn. */ }
      },
    });
    try {
      const binding = await service.enableTelegramGroup(key("101"), approval);
      await service.setTelegramGroupTurnPolicy(key("101"), policy());
      strictEqual(
        (await service.recordTelegramGroup(incoming("101", "7"))).status,
        "recorded",
      );
      now = 102_000;
      strictEqual(
        (await service.recordTelegramGroup(incoming("101", "8"))).status,
        "recorded",
      );
      strictEqual(db.getMessages(binding.conversationId).length, 2);
      strictEqual(
        db.getTelegramGroupTurnPolicy(key("101")).pendingDueAtMs,
        105_000,
      );
      strictEqual(
        await service.runDueTelegramGroupTurn("101", 104_999),
        "idle",
      );
      now = 105_000;
      const first = service.runDueTelegramGroupTurn("101", now);
      await firstEnteredPromise;
      now = 106_000;
      strictEqual(
        (await service.recordTelegramGroup(incoming("101", "9"))).status,
        "recorded",
      );
      now = 107_000;
      strictEqual(
        (await service.recordTelegramGroup(incoming("101", "10"))).status,
        "recorded",
      );
      strictEqual(
        db.getMessages(binding.conversationId)
          .filter((row: { role: string }) => row.role === "user").length,
        4,
      );
      strictEqual(
        db.getTelegramGroupTurnPolicy(key("101")).pendingDueAtMs,
        111_000,
      );
      now = 111_000;
      const second = service.runDueTelegramGroupTurn("101", now);
      await secondClaimedPromise;
      strictEqual(modelCalls, 1);
      strictEqual(maximumActive, 1);
      releaseFirst();
      strictEqual(await first, "completed");
      strictEqual(await second, "completed");
      deepStrictEqual(targets, ["8", "10"]);
      strictEqual(modelCalls, 2);
      strictEqual(maximumActive, 1);
      strictEqual(contexts[0].includes("message 8"), true);
      strictEqual(contexts[0].includes("message 9"), false);
      strictEqual(contexts[1].includes("message 9"), true);
      strictEqual(contexts[1].includes("message 10"), true);
      strictEqual(
        (await service.recordTelegramGroup(incoming("101", "10"))).status,
        "duplicate",
      );
      strictEqual(
        await service.runDueTelegramGroupTurn("101", 111_001),
        "idle",
      );
    } finally {
      releaseFirst();
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name:
    "P50: replay and an ambiguous earlier send cannot duplicate or overtake delivery",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(hostModule("src/db/client.ts"));
    const { createExternalConversationService } = await import(
      hostModule("src/plugins/external-conversations.ts")
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-ui1-send-" });
    const path = join(root, "host.db");
    let db = new DBClient(path);
    let service = createExternalConversationService(db);
    let sendCalls = 0;
    try {
      const binding = await service.enableTelegramGroup(key("101"), approval);
      strictEqual(
        (await service.recordTelegramGroup(incoming("101", "7"))).status,
        "recorded",
      );
      strictEqual(
        (await service.recordTelegramGroup(incoming("101", "7"))).status,
        "duplicate",
      );
      db.addMessage(
        binding.conversationId,
        { role: "assistant", content: "first public result" },
        undefined,
        true,
      );
      db.addMessage(
        binding.conversationId,
        { role: "assistant", content: "later public result" },
        undefined,
        true,
      );
      const firstSequence = db.peekTelegramGroupDelivery("101")!.sequence;
      const outbound = () => ({
        claimTelegramDmDelivery: (id: string) =>
          service.claimTelegramGroupDelivery(id),
        maySendTelegramDmDelivery: (id: string, sequence: number) =>
          service.maySendTelegramGroupDelivery(id, sequence),
        finishTelegramDmDelivery: (
          sequence: number,
          state:
            | "sent"
            | "uncertain"
            | "skipped"
            | "failed",
          reason?: string,
        ) => service.finishTelegramDmDelivery(sequence, state, reason),
      });
      strictEqual(
        await syncOutgoingOnce(
          outbound(),
          "101",
          async (_chatId, text, _topicId, item) => {
            sendCalls++;
            strictEqual(text, "first public result");
            strictEqual(item?.sequence, firstSequence);
            await service.recordTelegramGroupPart(
              "101",
              firstSequence,
              0,
              "801",
            );
            throw new Error(
              "Synthetic transport lost the final acknowledgment",
            );
          },
        ),
        "uncertain",
      );
      strictEqual(sendCalls, 1);
      strictEqual(
        db.getRawDb().prepare(
          "SELECT state FROM external_telegram_deliveries WHERE journal_seq = ?",
        ).get(firstSequence).state,
        "uncertain",
      );
      strictEqual(
        await syncOutgoingOnce(outbound(), "101", async () => {
          sendCalls++;
          throw new Error("Unexpected resend");
        }),
        "idle",
      );
      db.close();
      db = new DBClient(path);
      service = createExternalConversationService(db);
      await service.holdInterruptedTelegramGroupDeliveries("101");
      strictEqual(
        await syncOutgoingOnce(outbound(), "101", async () => {
          sendCalls++;
          throw new Error("Unexpected restart resend");
        }),
        "idle",
      );
      strictEqual(sendCalls, 1);
      strictEqual(
        db.getRawDb().prepare(
          "SELECT telegram_message_id FROM external_telegram_group_parts WHERE journal_seq = ?",
        ).get(firstSequence).telegram_message_id,
        "801",
      );
      strictEqual(
        db.getRawDb().prepare(
          "SELECT COUNT(*) AS n FROM external_public_message_journal WHERE conversation_id = ?",
        ).get(binding.conversationId).n,
        2,
      );
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name:
    "P51-P52: independent slow and fast peers can reply close together without rearming",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(hostModule("src/db/client.ts"));
    const { createExternalConversationService } = await import(
      hostModule("src/plugins/external-conversations.ts")
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-ui1-peers-" });
    const pathA = join(root, "a.db");
    const dbB = new DBClient(join(root, "b.db"));
    let dbA = new DBClient(pathA);
    let now = 100_000;
    let aCalls = 0;
    let bCalls = 0;
    let aStarted!: () => void;
    let releaseA!: () => void;
    const aStartedPromise = new Promise<void>((resolve) => aStarted = resolve);
    const aReleasePromise = new Promise<void>((resolve) => releaseA = resolve);
    const makeA = () =>
      createExternalConversationService(dbA, {
        now: () => now,
        async runTurn(
          conversationId: string,
          _messageId: string,
          _content: string,
          allowed: () => boolean,
        ) {
          aCalls++;
          if (aCalls === 1) {
            aStarted();
            await aReleasePromise;
          }
          strictEqual(allowed(), true);
          dbA.addMessage(
            conversationId,
            { role: "assistant", content: `A public ${aCalls}` },
            undefined,
            true,
          );
        },
      });
    let a = makeA();
    const b = createExternalConversationService(dbB, {
      now: () => now,
      async runTurn(
        conversationId: string,
        _messageId: string,
        _content: string,
        allowed: () => boolean,
      ) {
        bCalls++;
        strictEqual(allowed(), true);
        dbB.addMessage(
          conversationId,
          { role: "assistant", content: `B public ${bCalls}` },
          undefined,
          true,
        );
      },
    });
    const sentA: string[] = [];
    const sentB: string[] = [];
    const deliver = async (side: "A" | "B") => {
      const service = side === "A" ? a : b;
      const botId = side === "A" ? "101" : "202";
      const sent = side === "A" ? sentA : sentB;
      const transport = createTelegramTransport(
        `${botId}:synthetic`,
        (_url, init) => {
          const body = JSON.parse(String(init?.body));
          sent.push(body.text);
          return Promise.resolve(
            Response.json({
              ok: true,
              result: { message_id: (side === "A" ? 200 : 100) + sent.length },
            }),
          );
        },
        { sendIntervalMs: 0 },
      );
      return await syncOutgoingOnce(
        {
          claimTelegramDmDelivery: (id) =>
            service.claimTelegramGroupDelivery(id),
          maySendTelegramDmDelivery: (id, sequence) =>
            service.maySendTelegramGroupDelivery(id, sequence),
          finishTelegramDmDelivery: (sequence, state, reason) =>
            service.finishTelegramDmDelivery(sequence, state, reason),
        },
        botId,
        (chatId, text, topicId, item) =>
          transport.sendGroupText(
            chatId,
            topicId ?? "",
            text,
            new AbortController().signal,
            {
              onAccepted: (part, telegramId) =>
                service.recordTelegramGroupPart(
                  botId,
                  item!.sequence,
                  part,
                  telegramId,
                ),
            },
          ),
      );
    };
    try {
      await a.enableTelegramGroup(key("101"), approval);
      await b.enableTelegramGroup(key("202"), approval);
      await a.setTelegramGroupTurnPolicy(key("101"), policy());
      await b.setTelegramGroupTurnPolicy(key("202"), policy());
      strictEqual(
        (await a.recordTelegramGroup(incoming("101", "7"))).status,
        "recorded",
      );
      strictEqual(
        (await b.recordTelegramGroup(incoming("202", "7"))).status,
        "recorded",
      );
      now = 105_000;
      const slowA = a.runDueTelegramGroupTurn("101", now);
      await aStartedPromise;
      now = 108_000;
      strictEqual(await b.runDueTelegramGroupTurn("202", now), "completed");
      strictEqual(await deliver("B"), "sent");
      deepStrictEqual(sentB, ["B public 1"]);
      strictEqual(
        (await a.recordTelegramGroup(incoming("101", "101", "202")))
          .status,
        "recorded",
      );
      strictEqual(
        dbA.getTelegramGroupTurnPolicy(key("101")).pendingDueAtMs,
        113_000,
      );
      await b.setTelegramGroupTurnPolicy(key("202"), policy(true));
      now = 115_000;
      releaseA();
      strictEqual(await slowA, "completed");
      strictEqual(await a.runDueTelegramGroupTurn("101", now), "completed");
      strictEqual(aCalls, 2);
      strictEqual(bCalls, 1);
      strictEqual(dbB.getTelegramGroupTurnPolicy(key("202")).paused, true);
      strictEqual(await deliver("A"), "sent");
      strictEqual(await deliver("A"), "sent");
      deepStrictEqual(sentA, ["A public 1", "A public 2"]);
      strictEqual(await deliver("A"), "idle");
      now = 116_000;
      strictEqual(
        (await a.recordTelegramGroup(incoming("101", "102", "202")))
          .status,
        "recorded",
      );
      await a.setTelegramGroupTurnPolicy(key("101"), policy(true));
      dbA.close();
      dbA = new DBClient(pathA);
      a = makeA();
      now = 121_000;
      strictEqual(await a.runDueTelegramGroupTurn("101", now), "idle");
      await a.setTelegramGroupTurnPolicy(key("101"), policy());
      strictEqual(await a.runDueTelegramGroupTurn("101", now), "idle");
      strictEqual(dbA.getTelegramGroupTurnPolicy(key("101")).botAttempts, 1);
      await a.setTelegramGroupTurnPolicy(
        key("101"),
        policy(false, "observe-only"),
      );
      strictEqual(
        (await a.recordTelegramGroup(incoming("101", "103", "202")))
          .status,
        "recorded",
      );
      strictEqual(await a.runDueTelegramGroupTurn("101", 126_000), "idle");
      strictEqual(aCalls, 2);
    } finally {
      releaseA();
      dbA.close();
      dbB.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
