/** Synthetic host-backed image receipts and public journal claims. */
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "npm:sharp@0.33.5";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");
const png = new Uint8Array(
  await sharp({
    create: { width: 1, height: 1, channels: 3, background: "#ff0000" },
  }).png().toBuffer(),
);

Deno.test({
  name: "DM photo stays receipt-bound across duplicate and restart",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(
      pathToFileURL(join(source!, "packages/psycheros/src/db/client.ts")).href
    );
    const { createExternalConversationService } = await import(
      pathToFileURL(
        join(
          source!,
          "packages/psycheros/src/plugins/external-conversations.ts",
        ),
      ).href
    );
    const { prepareTelegramImage, claimedTelegramVisionImage } = await import(
      pathToFileURL(
        join(source!, "packages/psycheros/src/plugins/telegram-image.ts"),
      ).href
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-image-dm-" });
    const path = join(root, "host.db");
    let db = new DBClient(path);
    const key = { botId: "101", chatId: "202" };
    try {
      const binding = db.enableTelegramDm(key);
      db.setTelegramDmParticipation(key, "active");
      const service = createExternalConversationService(db, {
        prepareImage: (id: string, caption: string, image: never) =>
          prepareTelegramImage(root, id, caption, image, true),
      });
      const input = {
        ...key,
        messageId: "7",
        senderId: "202",
        senderName: "Synthetic person",
        senderIsBot: false,
        sentAt: 1_700_000_000,
        text: "What is this?",
        images: [{
          fileId: "file-7",
          fileUniqueId: "unique-7",
          bytes: png,
          mimeType: "image/png" as const,
        }],
      };
      const first = await service.recordTelegramDm(input);
      strictEqual(first.status, "recorded");
      strictEqual((await service.recordTelegramDm(input)).status, "duplicate");
      const rows = db.getMessages(binding.conversationId)
        .filter((m: { role: string }) => m.role === "user");
      strictEqual(rows.length, 1);
      strictEqual(rows[0].content.includes("What is this?"), true);
      strictEqual(rows[0].content.startsWith("[USER_IMAGE:"), true);
      const vision = await claimedTelegramVisionImage(root, rows[0].content);
      strictEqual(vision?.length, 1);
      strictEqual(
        vision![0].image_url.url.startsWith("data:image/png;base64,"),
        true,
      );
      db.close();
      db = new DBClient(path);
      const after = db.getMessages(binding.conversationId)
        .filter((m: { role: string }) => m.role === "user");
      strictEqual(after.length, 1);
      strictEqual(after[0].content, rows[0].content);
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name: "selected host photo is journaled for its DM or topic only",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(
      pathToFileURL(join(source!, "packages/psycheros/src/db/client.ts")).href
    );
    const { createExternalConversationService } = await import(
      pathToFileURL(
        join(
          source!,
          "packages/psycheros/src/plugins/external-conversations.ts",
        ),
      ).href
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-image-out-" });
    const db = new DBClient(join(root, "host.db"));
    try {
      const service = createExternalConversationService(db, {
        readPhoto: async (path: string) => {
          strictEqual(path, "/generated-images/synthetic.png");
          return png;
        },
      });
      const dmKey = { botId: "101", chatId: "202" };
      const dm = db.enableTelegramDm(dmKey);
      db.setTelegramDmParticipation(dmKey, "active");
      const groupKey = { botId: "101", chatId: "-500", topicId: "3" };
      const group = db.enableTelegramGroup(groupKey, {
        chatType: "supergroup",
        title: "Synthetic topic",
        authorizationModel: "room-blocklist-v2",
        blockedHumanIds: [],
        blockedBotIds: [],
      });
      const imagePath = "/generated-images/synthetic.png";
      for (const conversationId of [dm.conversationId, group.conversationId]) {
        db.addMessage(
          conversationId,
          {
            role: "tool",
            content: "Generated",
            metadata: {
              image: {
                path: imagePath,
                filePath: "generated-images/synthetic.png",
                prompt: "Synthetic",
                generatorName: "fake",
              },
            },
          } as never,
        );
      }
      const sourceRow = await service.recordTelegramGroup({
        ...groupKey,
        chatType: "supergroup",
        messageId: "8",
        senderId: "303",
        senderName: "Synthetic member",
        senderIsBot: false,
        senderKind: "human",
        sentAt: 1_700_000_000,
        text: "Show me the image",
      });
      strictEqual(sourceRow.status, "recorded");
      const dmPhoto = await service.queueTelegramPublicPhoto!({
        botId: "101",
        conversationId: dm.conversationId,
        toolCallId: "dm-photo",
        imagePath,
        caption: "DM caption",
      });
      strictEqual(dmPhoto.created, true);
      strictEqual(
        (await service.queueTelegramPublicPhoto!({
          botId: "101",
          conversationId: dm.conversationId,
          toolCallId: "dm-photo",
          imagePath,
          caption: "DM caption",
        })).sequence,
        dmPhoto.sequence,
      );
      strictEqual(
        (await service.peekTelegramDmDelivery!("101"))?.photoPath,
        imagePath,
      );
      const dmClaim = await service.claimTelegramDmDelivery!("101");
      strictEqual(dmClaim?.sequence, dmPhoto.sequence);
      deepStrictEqual(
        (await service.readTelegramPhotoDelivery!("101", dmPhoto.sequence))
          .bytes,
        png,
      );
      await service.finishTelegramDmDelivery!(dmPhoto.sequence, "sent");
      const groupPhoto = await service.queueTelegramPublicPhoto!({
        botId: "101",
        conversationId: group.conversationId,
        toolCallId: "group-photo",
        imagePath,
        caption: "Topic caption",
        replyToMessageId: "8",
      });
      strictEqual(groupPhoto.created, true);
      const peek = await service.peekTelegramGroupDelivery!("101");
      strictEqual(peek?.topicId, "3");
      strictEqual(peek?.photoPath, imagePath);
      const claim = await service.claimTelegramGroupDelivery!("101");
      strictEqual(claim?.replyToMessageId, "8");
      strictEqual(claim?.sequence, groupPhoto.sequence);
      deepStrictEqual(
        (await service.readTelegramPhotoDelivery!("101", groupPhoto.sequence))
          .bytes,
        png,
      );
      let rejected = false;
      try {
        await service.queueTelegramPublicPhoto!({
          botId: "101",
          conversationId: dm.conversationId,
          toolCallId: "cross-photo",
          imagePath: "/generated-images/other-private.png",
          caption: "",
        });
      } catch {
        rejected = true;
      }
      strictEqual(rejected, true);
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name: "claimed DM turns send their own native pixels to the model",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(
      pathToFileURL(join(
        source!,
        "packages/psycheros/src/db/client.ts",
      )).href
    );
    const { EntityTurn } = await import(
      pathToFileURL(join(
        source!,
        "packages/psycheros/src/entity/loop.ts",
      )).href
    );
    const { createDefaultRegistry } = await import(
      pathToFileURL(join(
        source!,
        "packages/psycheros/src/tools/mod.ts",
      )).href
    );
    const { createExternalConversationService } = await import(
      pathToFileURL(join(
        source!,
        "packages/psycheros/src/plugins/external-conversations.ts",
      )).href
    );
    const { prepareTelegramImage, claimedTelegramVisionImage } = await import(
      pathToFileURL(
        join(source!, "packages/psycheros/src/plugins/telegram-image.ts"),
      ).href
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-pixel-turn-" });
    const db = new DBClient(join(root, "host.db"));
    const registry = createDefaultRegistry([]);
    const second = new Uint8Array(
      await sharp({
        create: { width: 1, height: 1, channels: 3, background: "#0000ff" },
      }).png().toBuffer(),
    );
    const key = { botId: "101", chatId: "202" };
    const input = (messageId: string, bytes: Uint8Array) => ({
      ...key,
      messageId,
      senderId: "202",
      senderName: "Synthetic person",
      senderIsBot: false,
      sentAt: 1_700_000_000,
      text: `caption ${messageId}`,
      images: [{
        fileId: `file-${messageId}`,
        fileUniqueId: `unique-${messageId}`,
        bytes,
        mimeType: "image/png" as const,
      }],
    });
    const pixels: string[] = [];
    let active = 0;
    let maximumActive = 0;
    let calls = 0;
    const service = createExternalConversationService(db, {
      prepareImage: (id: string, caption: string, image: never) =>
        prepareTelegramImage(root, id, caption, image, true),
      async runTurn(
        conversationId: string,
        messageId: string,
        content: string,
        allowed: () => boolean,
        allowLater?: boolean,
        group?: boolean,
        target?: { kind: "group" | "dm"; messageId: string },
      ) {
        const visionImages = await claimedTelegramVisionImage(root, content);
        const model = {
          persistentReasoningIntraTurn: false,
          async *chatStream(messages: Array<{ content: unknown }>) {
            active++;
            maximumActive = Math.max(active, maximumActive);
            calls++;
            const parts = messages.flatMap((m) =>
              Array.isArray(m.content) ? m.content : []
            );
            pixels.push(
              parts.find((p: { type: string }) => p.type === "image_url")
                ?.image_url.url ?? "",
            );
            if (calls === 1) {
              strictEqual(
                (await service.recordTelegramDm(input("8", second)))
                  .status,
                "recorded",
              );
            }
            yield { type: "content", content: `answer ${calls}` };
            yield { type: "done", finishReason: "stop" };
            active--;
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
            visionImages,
          })
        ) { /* Drain ordinary host turn. */ }
      },
    });
    try {
      db.enableTelegramDm(key);
      db.setTelegramDmParticipation(key, "active");
      strictEqual(
        (await service.recordTelegramDm(input("7", png))).status,
        "recorded",
      );
      strictEqual(
        (await service.requestTelegramDmTurn({ ...key, messageId: "7" }))
          .state,
        "completed",
      );
      strictEqual(
        (await service.requestTelegramDmTurn({ ...key, messageId: "8" }))
          .state,
        "completed",
      );
      strictEqual(calls, 2);
      strictEqual(maximumActive, 1);
      strictEqual(pixels[0].includes(btoa(String.fromCharCode(...png))), true);
      strictEqual(
        pixels[1].includes(btoa(String.fromCharCode(...second))),
        true,
      );
      strictEqual(pixels[0] === pixels[1], false);
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name: "caption fallback distinguishes derived vision from human caption",
  ignore: !source,
  async fn() {
    const { prepareTelegramImage } = await import(
      pathToFileURL(join(
        source!,
        "packages/psycheros/src/plugins/telegram-image.ts",
      )).href
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-caption-" });
    try {
      let calls = 0;
      const content = await prepareTelegramImage(
        root,
        "telegram:101:202:7",
        "My own caption",
        { fileId: "f7", fileUniqueId: "u7", bytes: png, mimeType: "image/png" },
        false,
        {
          enabled: true,
          provider: "custom",
          custom: { baseUrl: "http://synthetic.invalid", model: "fake" },
        },
        async () => {
          calls++;
          return {
            short: "a blue shape",
            long: "a derived description of a blue shape",
          };
        },
      );
      strictEqual(calls, 1);
      strictEqual(content.includes("Caption: a derived description"), true);
      strictEqual(content.endsWith("My own caption"), true);
      const unsupported = await prepareTelegramImage(
        root,
        "telegram:101:202:8",
        "Human caption",
        { fileId: "f8", fileUniqueId: "u8", failure: "oversized" },
        false,
      );
      strictEqual(
        unsupported,
        "[USER_IMAGE_UNAVAILABLE: oversized] Human caption",
      );
      const malformed = await prepareTelegramImage(
        root,
        "telegram:101:202:9",
        "Malformed photo",
        {
          fileId: "f9",
          fileUniqueId: "u9",
          bytes: png.subarray(0, 12),
          mimeType: "image/png",
        },
        true,
      );
      strictEqual(
        malformed,
        "[USER_IMAGE_UNAVAILABLE: unsupported] Malformed photo",
      );
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});

Deno.test({
  name:
    "topic photo observes without a turn, then active photo keeps its topic claim",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(
      pathToFileURL(join(
        source!,
        "packages/psycheros/src/db/client.ts",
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
    const { prepareTelegramImage } = await import(
      pathToFileURL(join(
        source!,
        "packages/psycheros/src/plugins/telegram-image.ts",
      )).href
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-topic-photo-" });
    const db = new DBClient(join(root, "host.db"));
    try {
      let now = 100_000;
      const claims: string[] = [];
      const service = createExternalConversationService(db, {
        now: () => now,
        prepareImage: (id: string, caption: string, image: never) =>
          prepareTelegramImage(root, id, caption, image, true),
        async runTurn(
          conversationId: string,
          _messageId: string,
          _content: string,
          _allowed: () => boolean,
          _allowLater?: boolean,
          _group?: boolean,
          target?: { messageId: string },
        ) {
          strictEqual(conversationId, topic.conversationId);
          claims.push(target!.messageId);
        },
      });
      const approval = {
        chatType: "supergroup" as const,
        title: "Synthetic room",
        authorizationModel: "room-blocklist-v2" as const,
        blockedHumanIds: [],
        blockedBotIds: [],
      };
      const parent = await service.enableTelegramGroup({
        botId: "101",
        chatId: "-500",
        topicId: "",
      }, approval);
      const key = { botId: "101", chatId: "-500", topicId: "3" };
      const topic = await service.enableTelegramGroup(key, approval);
      await service.setTelegramGroupTurnPolicy(key, {
        mode: "observe-only",
        paused: false,
        botReplies: true,
        debounceMs: 5000,
        maxWaitMs: 5000,
        botCooldownMs: 0,
        botBudget: 1,
      });
      const result = await service.recordTelegramGroup({
        ...key,
        chatType: "supergroup",
        messageId: "7",
        senderId: "202",
        senderName: "Synthetic member",
        senderIsBot: false,
        senderKind: "human",
        sentAt: 1_700_000_000,
        text: "Topic caption",
        images: [{
          fileId: "f7",
          fileUniqueId: "u7",
          bytes: png,
          mimeType: "image/png",
        }],
      });
      strictEqual(result.status, "recorded");
      strictEqual(
        db.getMessages(topic.conversationId)
          .filter((m: { role: string }) => m.role === "user").length,
        1,
      );
      strictEqual(
        db.getMessages(parent.conversationId)
          .filter((m: { role: string }) => m.role === "user").length,
        0,
      );
      strictEqual(
        await service.runDueTelegramGroupTurn("101", 9_999_999_999),
        "idle",
      );
      await service.setTelegramGroupTurnPolicy(key, {
        mode: "active",
        paused: false,
        botReplies: true,
        debounceMs: 5000,
        maxWaitMs: 5000,
        botCooldownMs: 0,
        botBudget: 1,
      });
      now = 200_000;
      strictEqual(
        (await service.recordTelegramGroup({
          ...key,
          chatType: "supergroup",
          messageId: "8",
          senderId: "202",
          senderName: "Synthetic member",
          senderIsBot: false,
          senderKind: "human",
          sentAt: 1_700_000_001,
          text: "Second topic photo",
          images: [{
            fileId: "f8",
            fileUniqueId: "u8",
            bytes: png,
            mimeType: "image/png",
          }],
        })).status,
        "recorded",
      );
      strictEqual(
        await service.runDueTelegramGroupTurn("101", 204_999),
        "idle",
      );
      await service.runDueTelegramGroupTurn("101", 205_000);
      strictEqual(claims.join(","), "8");
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
