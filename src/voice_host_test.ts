import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { privateContacts } from "./private-contacts.ts";
import { createIncomingHandler } from "./plugin.ts";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");
const host = (path: string) =>
  pathToFileURL(join(source!, "packages/psycheros", path)).href;
/** Synthetic Ogg first page with an OpusHead packet; codec output is mocked. */
const ogg = new Uint8Array(47);
ogg.set(new TextEncoder().encode("OggS"));
ogg[26] = 1;
ogg[27] = 19;
ogg.set(new TextEncoder().encode("OpusHead"), 28);

Deno.test({
  name:
    "voice adapter passes actual bytes to the selected host listener and labels derived words",
  ignore: !source,
  async fn() {
    const { prepareTelegramVoice, isOggOpus, synthesizeTelegramVoice } =
      await import(host("src/plugins/telegram-voice.ts"));
    const { pcm16ToWav16k } = await import(host("src/audio/mod.ts"));
    const root = await Deno.makeTempDir({ prefix: "psychopomp-voice-in-" });
    try {
      strictEqual(isOggOpus(ogg), true);
      const wav = pcm16ToWav16k(new Uint8Array(16_000));
      const seen: string[] = [];
      const content = await prepareTelegramVoice(
        root,
        "(voice note attached)",
        { fileId: "f7", fileUniqueId: "u7", duration: 1, bytes: ogg },
        {
          dataRoot: root,
          getActiveProfile: () => ({ acceptsAudio: true }) as never,
          getVoiceSettings: () => ({ listening: [] }) as never,
        },
        async (bytes: Uint8Array, direction: string) => {
          strictEqual(direction, "to-wav");
          deepStrictEqual(bytes, ogg);
          return wav;
        },
        async (bytes: Uint8Array, selected: { kind: string }) => {
          deepStrictEqual(bytes, wav);
          seen.push(selected.kind);
          return "synthetic words";
        },
      );
      strictEqual(seen.length, 1);
      deepStrictEqual(seen, ["main-model"]);
      strictEqual(
        content.includes(
          "Automatically derived audio understanding: synthetic words",
        ),
        true,
      );
      strictEqual(content.startsWith("[USER_AUDIO: /audio/uploads/"), true);
      const unsupported = await prepareTelegramVoice(root, "typed context", {
        fileId: "f8",
        fileUniqueId: "u8",
        duration: 1,
        bytes: new Uint8Array([1, 2, 3]),
      }, {
        dataRoot: root,
        getActiveProfile: () => null,
        getVoiceSettings: () => ({ listening: [] }) as never,
      });
      strictEqual(
        unsupported,
        "[USER_VOICE_UNAVAILABLE: unsupported] typed context",
      );
      const unheard = await prepareTelegramVoice(
        root,
        "(voice note attached)",
        { fileId: "f9", fileUniqueId: "u9", duration: 1, bytes: ogg },
        {
          dataRoot: root,
          getActiveProfile: () => null,
          getVoiceSettings: () => ({ listening: [] }) as never,
        },
        async () => wav,
      );
      strictEqual(unheard.includes("not understood yet:"), true);
      let ttsCalls = 0;
      const settings = {
        voices: [{
          id: "voice-1",
          name: "Synthetic voice",
          provider: "custom",
          settings: {
            custom: { baseUrl: "http://synthetic.invalid", model: "fake" },
          },
        }],
        clipVoiceId: "voice-1",
      } as never;
      const spoken = await synthesizeTelegramVoice(
        root,
        "Hello from the companion",
        settings,
        async (bytes: Uint8Array, direction: string) => {
          strictEqual(direction, "to-opus");
          strictEqual(bytes.length > 44, true);
          return ogg;
        },
        async function* (_text: string, profile: { id: string }) {
          ttsCalls++;
          strictEqual(profile.id, "voice-1");
          yield new Uint8Array(24_000);
        } as never,
      );
      strictEqual(ttsCalls, 1);
      strictEqual(spoken.path.startsWith("/audio/entity/"), true);
      deepStrictEqual(spoken.bytes, ogg);
      const missing = await synthesizeTelegramVoice(
        root,
        "hello",
        { voices: [] } as never,
        async () => ogg,
        async function* () {
          yield new Uint8Array(24_000);
        } as never,
      )
        .then(() => false, () => true);
      strictEqual(missing, true);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name: "voice DM receipt, restart, and public journal are idempotent",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(host("src/db/client.ts"));
    const { createExternalConversationService } = await import(
      host("src/plugins/external-conversations.ts")
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-voice-db-" });
    const path = join(root, "host.db");
    let db = new DBClient(path);
    try {
      const key = { botId: "101", chatId: "202" };
      const binding = db.enableTelegramDm(key);
      db.setTelegramDmParticipation(key, "active");
      let processed = 0;
      let synthesized = 0;
      const effects = {
        prepareVoice: async (
          _id: string,
          _text: string,
          voice: { bytes?: Uint8Array },
        ) => {
          processed++;
          deepStrictEqual(voice.bytes, ogg);
          return "[USER_AUDIO: /audio/uploads/synthetic.ogg | audio file, 0:01 | Automatically derived audio understanding: hello]";
        },
        synthesizeVoice: async (_text: string) => {
          synthesized++;
          return ({
            path: "/audio/entity/11111111-1111-1111-1111-111111111111.ogg",
            bytes: ogg,
            durationMs: 1000,
          });
        },
        readVoice: async () => ogg,
      };
      let service = createExternalConversationService(db, effects);
      const input = {
        ...key,
        messageId: "7",
        senderId: "202",
        senderName: "Synthetic human",
        senderIsBot: false,
        sentAt: 1_700_000_000,
        text: "(voice note attached)",
        voice: { fileId: "f7", fileUniqueId: "u7", duration: 1, bytes: ogg },
      };
      strictEqual((await service.recordTelegramDm(input)).status, "recorded");
      strictEqual((await service.recordTelegramDm(input)).status, "duplicate");
      strictEqual(processed, 1);
      db.close();
      db = new DBClient(path);
      service = createExternalConversationService(db, effects);
      strictEqual((await service.recordTelegramDm(input)).status, "duplicate");
      strictEqual(processed, 1);
      const rows = db.getMessages(binding.conversationId).filter((
        r: { role: string },
      ) => r.role === "user");
      strictEqual(rows.length, 1);
      const queued = await service.queueTelegramPublicVoice!({
        botId: "101",
        conversationId: binding.conversationId,
        toolCallId: "speak-1",
        text: "Hello aloud",
        replyToMessageId: "7",
      });
      strictEqual(queued.created, true);
      const repeat = await service.queueTelegramPublicVoice!({
        botId: "101",
        conversationId: binding.conversationId,
        toolCallId: "speak-1",
        text: "Hello aloud",
        replyToMessageId: "7",
      });
      strictEqual(repeat.created, false);
      strictEqual(synthesized, 1);
      const claim = db.claimTelegramDmDelivery("101")!;
      strictEqual(claim.voicePath, queued.path);
      deepStrictEqual(
        (await service.readTelegramVoiceDelivery!("101", claim.sequence)).bytes,
        ogg,
      );
      db.recordTelegramDmPart("101", claim.sequence, 0, "88", "202");
      db.finishTelegramDmDelivery(claim.sequence, "sent");
      strictEqual(db.claimTelegramDmDelivery("101"), null);
      db.setTelegramDmParticipation(key, "observe-only");
      const refused = await service.queueTelegramPublicVoice!({
        botId: "101",
        conversationId: binding.conversationId,
        toolCallId: "speak-2",
        text: "Must not synthesize",
        replyToMessageId: "7",
      }).then(() => false, () => true);
      strictEqual(refused, true);
      strictEqual(synthesized, 1);
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name: "first preapproved bot DM loads voice after its binding is created",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(host("src/db/client.ts"));
    const { createExternalConversationService } = await import(
      host("src/plugins/external-conversations.ts")
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-first-voice-" });
    const db = new DBClient(join(root, "host.db"));
    try {
      await privateContacts(root).addOutbound(
        "101",
        "202",
        "@synthetic_bot",
        "Synthetic peer",
      );
      let prepared = 0;
      let loaded = 0;
      const service = createExternalConversationService(db, {
        prepareVoice: async (
          _id: string,
          _text: string,
          voice: { bytes?: Uint8Array },
        ) => {
          prepared++;
          deepStrictEqual(voice.bytes, ogg);
          return "[USER_AUDIO: /audio/uploads/first.ogg | derived: hello]";
        },
        runTurn: async () => {},
      });
      const handle = createIncomingHandler(
        { statePath: root, externalConversations: service },
        "101",
        undefined,
        async (voice) => {
          loaded++;
          return { ...voice, bytes: ogg };
        },
      );
      await handle({
        updateId: 1,
        botId: "101",
        chatId: "202",
        messageId: "7",
        senderId: "202",
        senderName: "Synthetic peer",
        senderIsBot: true,
        sentAt: 1_700_000_000,
        text: "(voice note attached)",
        voice: { fileId: "f7", fileUniqueId: "u7", duration: 1 },
      });
      strictEqual(loaded, 1);
      strictEqual(prepared, 1);
      const binding = db.getTelegramDmBinding({ botId: "101", chatId: "202" })!;
      strictEqual(
        db.getMessages(binding.conversationId).filter((m: {
          role: string;
        }) => m.role === "user").length,
        1,
      );
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name:
    "voice topic retains Observe Only, active claim, and journal destination",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(host("src/db/client.ts"));
    const { createExternalConversationService } = await import(
      host("src/plugins/external-conversations.ts")
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-voice-topic-" });
    const db = new DBClient(join(root, "host.db"));
    try {
      let now = 100_000;
      const claims: string[] = [];
      const key = { botId: "101", chatId: "-500", topicId: "3" };
      const approval = {
        chatType: "supergroup" as const,
        title: "Synthetic topic",
        authorizationModel: "room-blocklist-v2" as const,
        blockedHumanIds: [],
        blockedBotIds: [],
      };
      const blocked = db.enableTelegramGroup(
        { ...key, topicId: "5" },
        { ...approval, blockedHumanIds: ["303"] },
      );
      const topic = db.enableTelegramGroup(key, approval);
      const sibling = db.enableTelegramGroup(
        { ...key, topicId: "4" },
        approval,
      );
      const service = createExternalConversationService(db, {
        now: () => now,
        prepareVoice: async () =>
          "[USER_VOICE_UNAVAILABLE: no configured listener]",
        synthesizeVoice: async () => ({
          path: "/audio/entity/11111111-1111-1111-1111-111111111111.ogg",
          bytes: ogg,
          durationMs: 1000,
        }),
        readVoice: async () => ogg,
        runTurn: async (
          conversationId: string,
          _id: string,
          _content: string,
          _allowed: () => boolean,
          _later?: boolean,
          _group?: boolean,
          target?: { messageId: string },
        ) => {
          strictEqual(conversationId, topic.conversationId);
          claims.push(target!.messageId);
        },
      });
      strictEqual(
        (await service.recordTelegramGroup({
          ...key,
          topicId: "5",
          chatType: "supergroup",
          messageId: "6",
          senderId: "303",
          senderName: "Blocked",
          senderIsBot: false,
          senderKind: "human",
          sentAt: 1_700_000_000,
          text: "(voice note attached)",
          voice: { fileId: "f6", fileUniqueId: "u6", duration: 1, bytes: ogg },
        })).reason,
        "blocked",
      );
      strictEqual(db.getMessages(blocked.conversationId).length, 0);
      const policy = (mode: "observe-only" | "active") => ({
        mode,
        paused: false,
        botReplies: true,
        debounceMs: 5000,
        maxWaitMs: 5000,
        botCooldownMs: 0,
        botBudget: 1,
      });
      service.setTelegramGroupTurnPolicy(key, policy("observe-only"));
      const input = (messageId: string) => ({
        ...key,
        chatType: "supergroup" as const,
        messageId,
        senderId: "202",
        senderName: "Synthetic member",
        senderIsBot: false,
        senderKind: "human" as const,
        sentAt: 1_700_000_000,
        text: "(voice note attached)",
        voice: {
          fileId: `f${messageId}`,
          fileUniqueId: `u${messageId}`,
          duration: 1,
          bytes: ogg,
        },
      });
      strictEqual(
        (await service.recordTelegramGroup(input("7"))).status,
        "recorded",
      );
      strictEqual(
        await service.runDueTelegramGroupTurn("101", 200_000),
        "idle",
      );
      strictEqual(db.getMessages(sibling.conversationId).length, 0);
      service.setTelegramGroupTurnPolicy(key, policy("active"));
      now = 300_000;
      strictEqual(
        (await service.recordTelegramGroup(input("8"))).status,
        "recorded",
      );
      strictEqual(
        await service.runDueTelegramGroupTurn("101", 304_999),
        "idle",
      );
      await service.runDueTelegramGroupTurn("101", 305_000);
      deepStrictEqual(claims, ["8"]);
      const queued = await service.queueTelegramPublicVoice!({
        botId: "101",
        conversationId: topic.conversationId,
        toolCallId: "topic-speech",
        text: "A short public reply",
        replyToMessageId: "8",
      });
      strictEqual(queued.created, true);
      const delivery = db.claimTelegramGroupDelivery("101")!;
      strictEqual(delivery.chatId, "-500");
      strictEqual(delivery.topicId, "3");
      strictEqual(delivery.replyToMessageId, "8");
      strictEqual(delivery.voicePath, queued.path);
      strictEqual(db.getMessages(sibling.conversationId).length, 0);
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
