import type { ConversationHost } from "./bridge.ts";
import type { TelegramText } from "./telegram.ts";
import type { OutboundHost } from "./outbound.ts";

/** Structural mirror of the optional Psycheros API v3 host capability. */
export interface PsycherosExternalConversationService
  extends Partial<OutboundHost> {
  mayRecordTelegramPhoto?(
    input: {
      botId: string;
      chatId: string;
      topicId?: string;
      senderId: string;
      senderKind?: "human" | "bot";
    },
  ): Promise<boolean>;
  queueTelegramPublicPhoto?(input: {
    botId: string;
    conversationId: string;
    toolCallId: string;
    imagePath: string;
    caption: string;
    replyToMessageId?: string;
  }): Promise<{ sequence: number; created: boolean }>;
  readTelegramPhotoDelivery?(
    botId: string,
    sequence: number,
  ): Promise<{ bytes: Uint8Array; caption: string }>;
  queueTelegramPublicVoice?(
    input: {
      botId: string;
      conversationId: string;
      toolCallId: string;
      text: string;
      replyToMessageId?: string;
    },
  ): Promise<
    { sequence: number; created: boolean; path: string; durationMs: number }
  >;
  readTelegramVoiceDelivery?(
    botId: string,
    sequence: number,
  ): Promise<{ bytes: Uint8Array; text: string; durationMs: number }>;
  peekTelegramDmDelivery?(botId: string, excludedChatIds?: string[]): Promise<
    {
      sequence: number;
      chatId: string;
      content: string;
      photoPath?: string;
      voicePath?: string;
      probeUsername?: string;
    } | null
  >;
  queueTelegramContactProbe?(input: {
    botId: string;
    expectedChatId: string;
    username: string;
    sourceConversationId: string;
    toolCallId: string;
  }): Promise<{ sequence: number }>;
  queueTelegramDmToolMessage?(input: {
    botId: string;
    chatId: string;
    toolCallId: string;
    content: string;
    requireHumanReceipt?: boolean;
  }): Promise<
    {
      sequence: number;
      conversationId: string;
      messageId: string;
      created: boolean;
    }
  >;
  queueTelegramGroupToolMessage?(input: { botId: string; chatId: string;
    topicId: string; toolCallId: string; content: string }): Promise<{
      sequence: number; conversationId: string; messageId: string;
      created: boolean }>;
  listTelegramVerifiedHumanDms?(botId: string): Promise<string[]>;
  recordTelegramDmPart?(
    botId: string,
    sequence: number,
    partIndex: number,
    telegramMessageId: string,
    acceptedChatId: string,
  ): Promise<void>;
  listTelegramContactProbeReceipts?(
    botId: string,
    toolCallIds?: string[],
  ): Promise<
    Array<{
      sequence: number;
      toolCallId: string;
      expectedChatId: string;
      acceptedChatId: string;
      telegramMessageId: string;
    }>
  >;
  listTelegramContactProbeActivity?(botId: string): Promise<
    Array<{
      sequence: number;
      expectedChatId: string;
      username: string;
      state: string;
      acceptedChatId: string | null;
    }>
  >;
  recordTelegramGroup?(input: {
    botId: string;
    chatId: string;
    topicId: string;
    chatType: "group" | "supergroup";
    messageId: string;
    senderId: string;
    senderName: string;
    senderIsBot: boolean;
    senderKind: "human" | "bot";
    sentAt: number;
    text: string;
    images?: Array<
      {
        fileId: string;
        fileUniqueId: string;
        mediaGroupId?: string;
        bytes?: Uint8Array;
        mimeType?: "image/jpeg" | "image/png" | "image/webp";
        failure?: "unavailable" | "oversized" | "unsupported";
      }
    >;
    voice?: NonNullable<TelegramText["voice"]>;
    replyToMessageId?: string;
    directAddress?: boolean;
  }): Promise<
    { status: "recorded" | "duplicate" | "ignored"; reason?: string }
  >;
  listTelegramGroupSettings?(botId: string): Promise<
    Array<{
      chatId: string;
      topicId: string;
      chatType: "group" | "supergroup";
      conversationId: string;
      enabled: boolean;
      outboundPaused: boolean;
      turnPolicy: {
        mode: "observe-only" | "mention-reply" | "active";
        paused: boolean;
        botReplies: boolean;
        debounceMs: number;
        maxWaitMs: number;
        botCooldownMs: number;
        botBudget: number;
        botAttempts: number;
        pendingDueAtMs: number | null;
      };
      title: string | null;
      stale: boolean;
      needsReapproval: boolean;
      blockedSenders: Array<{ senderId: string; senderKind: "human" | "bot" }>;
    }>
  >;
  enableTelegramGroup?(
    key: { botId: string; chatId: string; topicId: string },
    selection: {
      chatType: "group" | "supergroup";
      title: string;
      existingConversationId?: string;
      authorizationModel: "room-blocklist-v2";
      blockedHumanIds: string[];
      blockedBotIds: string[];
      acknowledgeAudienceChange?: boolean;
    },
  ): Promise<{ conversationId: string; conversationCreated: boolean }>;
  rotateTelegramGroupContext?(
    key: { botId: string; chatId: string; topicId: string },
    expectedConversationId: string,
    requestId: string,
    title: string,
  ): Promise<
    { previousConversationId: string; conversationId: string; created: boolean }
  >;
  setTelegramGroupEnabled?(
    key: { botId: string; chatId: string; topicId: string },
    enabled: boolean,
  ): Promise<void>;
  setTelegramGroupTurnPolicy?(
    key: { botId: string; chatId: string; topicId: string },
    policy: {
      mode: "observe-only" | "mention-reply" | "active";
      paused: boolean;
      botReplies: boolean;
      debounceMs?: number;
      maxWaitMs?: number;
      botCooldownMs?: number;
      botBudget?: number;
    },
  ): Promise<void>;
  runDueTelegramGroupTurn?(
    botId: string,
    nowMs?: number,
    admit?: (
      claim: {
        botId: string;
        chatId: string;
        topicId: string;
        senderId: string;
      },
    ) => Promise<boolean>,
  ): Promise<"idle" | "completed" | "superseded" | "uncertain" | "limited">;
  suspendTelegramGroup?(
    botId: string,
    chatId: string,
    topicId?: string,
  ): Promise<void>;
  claimTelegramGroupDelivery?(botId: string): Promise<
    {
      sequence: number;
      chatId: string;
      topicId: string;
      content: string;
      photoPath?: string;
      voicePath?: string;
      replyToMessageId?: string;
    } | null
  >;
  peekTelegramGroupDelivery?(botId: string): Promise<
    {
      sequence: number;
      chatId: string;
      topicId: string;
      content: string;
      photoPath?: string;
      voicePath?: string;
    } | null
  >;
  maySendTelegramGroupDelivery?(
    botId: string,
    sequence: number,
  ): Promise<boolean>;
  setTelegramGroupOutboundPaused?(
    key: { botId: string; chatId: string; topicId: string },
    paused: boolean,
  ): Promise<void>;
  assignTelegramGroupReplyTarget?(
    botId: string,
    sequence: number,
    targetMessageId: string | null,
    partIndex?: number,
  ): Promise<void>;
  recordTelegramGroupPart?(
    botId: string,
    sequence: number,
    partIndex: number,
    telegramMessageId: string,
  ): Promise<void>;
  holdInterruptedTelegramGroupDeliveries?(botId: string): Promise<void>;
  reconcileTelegramGroupDelivery?(
    botId: string,
    sequence: number,
    decision: "confirmed" | "skip",
  ): Promise<void>;
  listTelegramGroupPendingDeliveries?(botId: string): Promise<
    Array<{
      sequence: number;
      chatId: string;
      topicId: string;
      messageId: string;
      contentPreview: string;
      createdAt: string;
      targetMessageId: string | null;
      targetPartIndex: number;
    }>
  >;
  listTelegramGroupReplyTargets?(botId: string): Promise<
    Array<{
      chatId: string;
      topicId: string;
      messageId: string;
      partIndex: number;
      telegramMessageId: string;
      label: string;
      createdAt: string;
    }>
  >;
  listTelegramDmSettings?(botId: string): Promise<{
    bindings: Array<{
      botId: string;
      chatId: string;
      conversationId: string;
      enabled: boolean;
      participation: "observe-only" | "active";
      title: string | null;
      stale: boolean;
    }>;
    conversations: Array<{ id: string; title: string }>;
  }>;
  enableTelegramDm?(
    key: { botId: string; chatId: string },
    selection?: { existingConversationId?: string; title?: string },
  ): Promise<{ conversationId: string; conversationCreated: boolean }>;
  rotateTelegramDmContext?(
    key: { botId: string; chatId: string },
    expectedConversationId: string,
    requestId: string,
    title: string,
    existingConversationId?: string,
  ): Promise<
    { previousConversationId: string; conversationId: string; created: boolean }
  >;
  setTelegramDmEnabled?(
    key: { botId: string; chatId: string },
    enabled: boolean,
  ): Promise<void>;
  setTelegramDmParticipation?(
    key: { botId: string; chatId: string },
    mode: "observe-only" | "active",
  ): Promise<void>;
  listTelegramDmDeliveryIssues?(botId: string): Promise<
    Array<{
      sequence: number;
      chatId: string;
      topicId?: string;
      state: "sending" | "uncertain";
      contentPreview: string;
    }>
  >;
  reconcileTelegramDmDelivery?(
    botId: string,
    chatId: string,
    sequence: number,
    decision: "confirmed" | "skip",
  ): Promise<{ reconciled: boolean }>;
  getTelegramDmResetStatus?(
    key: { botId: string; chatId: string },
  ): Promise<
    {
      conversationId: string;
      stale: boolean;
      runningTurns: number;
      uncertainTurns: number;
      unclaimedInputs: number;
      unsentOutputs: number;
      sendingDeliveries: number;
      uncertainDeliveries: number;
    } | null
  >;
  listTelegramDmDeliveryActivity?(botId: string): Promise<
    Array<{
      sequence: number;
      chatId: string;
      topicId?: string;
      chatType?: string;
      deliveryType?: "text" | "photo" | "voice";
      acceptedParts?: number;
      failureKind?: string | null;
      state:
        | "pending"
        | "sending"
        | "sent"
        | "failed"
        | "uncertain"
        | "skipped";
      createdAt: string;
      attemptedAt: string | null;
      finishedAt: string | null;
      reason: string | null;
    }>
  >;
  requestTelegramDmTurn?(
    key: { botId: string; chatId: string; messageId: string },
  ): Promise<{ state: string }>;
  getTelegramDmTurnState?(
    key: { botId: string; chatId: string; messageId: string },
  ): Promise<"missing" | "running" | "completed" | "uncertain" | "superseded">;
  getTelegramDmTurnReview?(
    key: { botId: string; chatId: string },
    messageId: string,
    latestMessageId: string,
  ): Promise<{
    conversationId: string;
    state: "running" | "uncertain" | "completed" | "superseded";
    messageId: string;
    latestMessageId: string;
    recordedThroughLatest: number;
    unclaimedThroughLatest: number;
    otherUnfinished: number;
    latestAlreadyClaimed: boolean;
    newerRecorded: boolean;
    eligibleBinding: boolean;
    attributedAssistantRows: number;
    snapshotMatchedRows: number;
    assistantToolCallRows: number;
    possibleToolRows: number;
    journaledAssistantRows: number;
    outputBlockers: number;
    inFlight: boolean;
    canClose: boolean;
  }>;
  reconcileTelegramDmInterruptedTurn?(
    key: { botId: string; chatId: string },
    messageId: string,
    latestMessageId: string,
    expectedConversationId: string,
  ): Promise<{ reconciled: boolean; coalesced: number }>;
  recordTelegramDm(
    input: Omit<TelegramText, "updateId" | "photo" | "voice"> & {
      images?: Array<
        {
          fileId: string;
          fileUniqueId: string;
          mediaGroupId?: string;
          bytes?: Uint8Array;
          mimeType?: "image/jpeg" | "image/png" | "image/webp";
          failure?: "unavailable" | "oversized" | "unsupported";
        }
      >;
      voice?: NonNullable<TelegramText["voice"]>;
    },
  ): Promise<{
    status: "recorded" | "duplicate" | "ignored";
    conversationId?: string;
    messageId?: string;
    reason?: "unbound" | "disabled" | "stale";
  }>;
}

export function createPsycherosHost(
  service: PsycherosExternalConversationService,
): ConversationHost {
  return {
    async record(message) {
      if (message.chatType) {
        if (
          !service.recordTelegramGroup || !message.senderKind ||
          message.topicId === undefined
        ) {
          throw new Error("Psychopomp needs host group recording capability");
        }
        await service.recordTelegramGroup({
          botId: message.botId,
          chatId: message.chatId,
          topicId: message.topicId,
          chatType: message.chatType,
          messageId: message.messageId,
          senderId: message.senderId,
          senderName: message.senderName,
          senderIsBot: message.senderIsBot,
          senderKind: message.senderKind,
          sentAt: message.sentAt,
          text: message.text,
          ...(message.photo ? { images: [message.photo] } : {}),
          ...(message.voice ? { voice: message.voice } : {}),
          replyToMessageId: message.replyToMessageId,
          directAddress: message.directAddress,
        });
        return;
      }
      const result = await service.recordTelegramDm({
        botId: message.botId,
        chatId: message.chatId,
        messageId: message.messageId,
        senderId: message.senderId,
        senderName: message.senderName,
        senderIsBot: message.senderIsBot,
        sentAt: message.sentAt,
        text: message.text,
        ...(message.photo ? { images: [message.photo] } : {}),
        ...(message.voice ? { voice: message.voice } : {}),
        replyToMessageId: message.replyToMessageId,
      });
      if (result.status === "recorded" || result.status === "duplicate") {
        await service.requestTelegramDmTurn?.({
          botId: message.botId,
          chatId: message.chatId,
          messageId: message.messageId,
        });
      }
    },
  };
}
