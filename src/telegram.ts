import type { PollingProgress } from "./progress.ts";

export const CONTACT_PROBE_TEXT =
  "Psychopomp contact verification (no companion message).";

/** Contains only method/status metadata, never the bot URL or response body. */
export class TelegramApiError extends Error {
  constructor(
    public readonly method:
      | "getUpdates"
      | "getMe"
      | "getFile"
      | "sendMessage"
      | "sendPhoto"
      | "sendVoice"
      | "setMessageReaction",
    public readonly kind: "connection" | "response" | "partial",
    public readonly status?: number,
    public readonly confirmedRejected = false,
  ) {
    super(
      kind === "partial"
        ? "Telegram reply may have been partly delivered"
        : kind === "connection"
        ? `Telegram ${method} connection failed`
        : `Telegram ${method} returned HTTP ${status ?? "unknown"}`,
    );
  }
}

/** The local authorization check stopped a group send before this part reached Telegram. */
export class TelegramNotSentError extends Error {}

export interface TelegramText {
  updateId: number;
  botId: string;
  chatId: string;
  messageId: string;
  senderId: string;
  senderName: string;
  senderUsername?: string;
  senderIsBot: boolean;
  sentAt: number;
  replyToMessageId?: string;
  text: string;
  photo?: {
    fileId: string;
    fileUniqueId: string;
    fileSize?: number;
    mediaGroupId?: string;
    bytes?: Uint8Array;
    mimeType?: "image/jpeg" | "image/png" | "image/webp";
    failure?: "unavailable" | "oversized" | "unsupported";
  };
  voice?: {
    fileId: string;
    fileUniqueId: string;
    duration: number;
    fileSize?: number;
    bytes?: Uint8Array;
    failure?: "unavailable" | "oversized" | "unsupported";
  };
  chatType?: "group" | "supergroup";
  chatTitle?: string;
  topicId?: string;
  senderKind?: "human" | "bot";
  /** Telegram reply or identity-bearing text mention addressed to this bot. */
  directAddress?: boolean;
}

export interface TelegramGroupControl {
  botId: string;
  chatId: string;
  /** Set only when one topic, rather than the whole room, closed. */
  topicId?: string;
}

type TelegramUpdate = {
  update_id: number;
  message?: {
    chat: { id: number; type: string; title?: string; is_forum?: boolean };
    message_id: number;
    message_thread_id?: number;
    is_topic_message?: boolean;
    migrate_to_chat_id?: number;
    migrate_from_chat_id?: number;
    forum_topic_closed?: object;
    left_chat_member?: { id: number };
    sender_chat?: { id: number };
    from?: {
      id: number;
      first_name: string;
      last_name?: string;
      username?: string;
      is_bot: boolean;
    };
    date: number;
    reply_to_message?: { message_id: number; from?: { id: number } };
    entities?: Array<{
      type: string;
      user?: { id: number };
      offset?: number;
      length?: number;
    }>;
    text?: string;
    caption?: string;
    caption_entities?: Array<
      { type: string; user?: { id: number }; offset?: number; length?: number }
    >;
    media_group_id?: string;
    photo?: Array<
      {
        file_id: string;
        file_unique_id: string;
        width: number;
        height: number;
        file_size?: number;
      }
    >;
    voice?: {
      file_id: string;
      file_unique_id: string;
      duration: number;
      mime_type?: string;
      file_size?: number;
    };
  };
  my_chat_member?: {
    chat: { id: number; type: string };
    new_chat_member: { status: string };
  };
};

function externalId(id: number): string {
  if (!Number.isSafeInteger(id)) throw new Error("Invalid Telegram identifier");
  return String(id);
}

export function telegramBotId(token: string): string {
  const match = /^([0-9]+):[A-Za-z0-9_-]+$/.exec(token);
  if (!match) throw new Error("Invalid Telegram bot token");
  return match[1];
}

/** Conservative UTF-16 bound; no parse mode or entity markup is sent. */
export function splitTelegramText(text: string): string[] {
  if (!text.trim()) throw new Error("Empty Telegram message");
  const chunks: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 4096, text.length);
    if (
      end < text.length && end > start &&
      /[\uD800-\uDBFF]/.test(text[end - 1])
    ) end--;
    if (end <= start) throw new Error("Could not split Telegram message");
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

export function createTelegramTransport(
  token: string,
  request: typeof fetch,
  options: {
    sendIntervalMs?: number;
    now?: () => number;
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  } = {},
) {
  const botId = telegramBotId(token);
  const sendIntervalMs = options.sendIntervalMs ?? 1100;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ??
    ((ms: number, signal: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(timer);
          reject(signal.reason);
        };
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        }, ms);
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) onAbort();
      }));
  let lastSendAt: number | undefined;
  let lastReactionAt: number | undefined;
  let botUsername: string | undefined;

  async function addressedByMention(
    message: NonNullable<TelegramUpdate["message"]>,
    signal: AbortSignal,
  ): Promise<boolean> {
    const mentions = (message.entities ?? message.caption_entities)?.filter(
      (entity) => entity.type === "mention",
    ) ?? [];
    if (mentions.length === 0) return false;
    if (!botUsername) {
      const me = await call<{ id: number; username?: string }>(
        "getMe",
        {},
        signal,
      );
      if (externalId(me.id) !== botId || !me.username) {
        throw new Error("Telegram bot identity did not match configured token");
      }
      botUsername = me.username;
    }
    return mentions.some((entity) =>
      Number.isSafeInteger(entity.offset) &&
      Number.isSafeInteger(entity.length) &&
      (message.text ?? message.caption ?? "").slice(
          entity.offset!,
          entity.offset! + entity.length!,
        )
          .toLowerCase() ===
        `@${botUsername!.toLowerCase()}`
    );
  }

  function selectedPhoto(message: NonNullable<TelegramUpdate["message"]>) {
    const variants = message.photo;
    if (!variants?.length) return undefined;
    const withinLimit = variants.filter((photo) =>
      photo.file_size === undefined || photo.file_size <= 8 * 1024 * 1024
    );
    const candidates = withinLimit.length ? withinLimit : variants;
    const choice = [...candidates].sort((a, b) =>
      a.width * a.height - b.width * b.height
    ).at(-1)!;
    return {
      fileId: choice.file_id,
      fileUniqueId: choice.file_unique_id,
      fileSize: choice.file_size,
      mediaGroupId: message.media_group_id,
    };
  }

  async function pacedSend(
    chatId: string,
    text: string,
    signal: AbortSignal,
    topicId?: string,
    replyToMessageId?: string,
    beforeSend?: () => Promise<boolean>,
    expectedChatId?: string,
    onAccepted?: (messageId: string, acceptedChatId: string) => Promise<void>,
  ): Promise<string> {
    if (lastSendAt !== undefined) {
      const wait = sendIntervalMs - (now() - lastSendAt);
      if (wait > 0) await sleep(wait, signal);
    }
    signal.throwIfAborted();
    if (beforeSend && !await beforeSend()) {
      throw new TelegramNotSentError("Group authorization changed before send");
    }
    lastSendAt = now();
    const sent = await call<{ message_id: number; chat?: { id: number } }>(
      "sendMessage",
      {
        chat_id: chatId,
        text,
        ...(topicId ? { message_thread_id: Number(topicId) } : {}),
        ...(replyToMessageId
          ? {
            reply_parameters: {
              message_id: Number(replyToMessageId),
              allow_sending_without_reply: false,
            },
          }
          : {}),
      },
      signal,
    );
    if (
      !Number.isSafeInteger(sent.message_id) || sent.message_id < 1 ||
      ((expectedChatId || onAccepted) && !sent.chat) ||
      (sent.chat && !Number.isSafeInteger(sent.chat.id))
    ) {
      throw new TelegramApiError("sendMessage", "response");
    }
    if (sent.chat) {
      await onAccepted?.(String(sent.message_id), String(sent.chat.id));
    }
    if (sent.chat && String(sent.chat.id) !== (expectedChatId ?? chatId)) {
      throw new TelegramApiError("sendMessage", "response");
    }
    return String(sent.message_id);
  }

  async function call<T>(
    method:
      | "getUpdates"
      | "getMe"
      | "getFile"
      | "sendMessage"
      | "setMessageReaction",
    body: object,
    signal: AbortSignal,
  ): Promise<T> {
    let response: Response;
    try {
      response = await request(
        `https://api.telegram.org/bot${token}/${method}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal,
        },
      );
    } catch {
      signal.throwIfAborted();
      throw new TelegramApiError(method, "connection");
    }
    const payload = await response.json().catch(() => null) as {
      ok?: boolean;
      result?: T;
      error_code?: number;
    } | null;
    if (!response.ok) {
      const confirmedRejected = (method === "sendMessage" ||
        method === "setMessageReaction") &&
        payload?.ok === false &&
        (payload.error_code === 400 || payload.error_code === 403 ||
          payload.error_code === 404);
      throw new TelegramApiError(
        method,
        "response",
        response.status,
        confirmedRejected,
      );
    }
    if (payload?.ok !== true || payload.result === undefined) {
      throw new TelegramApiError(method, "response", response.status);
    }
    return payload.result;
  }

  return {
    botId,
    async loadPhoto(
      photo: NonNullable<TelegramText["photo"]>,
      signal: AbortSignal,
    ): Promise<NonNullable<TelegramText["photo"]>> {
      const max = 8 * 1024 * 1024;
      if (photo.fileSize !== undefined && photo.fileSize > max) {
        return { ...photo, failure: "oversized" };
      }
      try {
        const file = await call<{ file_path?: string; file_size?: number }>(
          "getFile",
          { file_id: photo.fileId },
          AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        );
        if (file.file_size !== undefined && file.file_size > max) {
          return { ...photo, failure: "oversized" };
        }
        const path = file.file_path;
        if (
          !path || !/^[A-Za-z0-9_./-]+$/.test(path) ||
          path.startsWith("/") || path.split("/").includes("..")
        ) {
          return { ...photo, failure: "unavailable" };
        }
        const timeout = AbortSignal.timeout(15_000);
        const response = await request(
          `https://api.telegram.org/file/bot${token}/${path}`,
          { signal: AbortSignal.any([signal, timeout]) },
        );
        if (!response.ok || !response.body) {
          return { ...photo, failure: "unavailable" };
        }
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          for (;;) {
            const item = await reader.read();
            if (item.done) break;
            size += item.value.length;
            if (size > max) return { ...photo, failure: "oversized" };
            chunks.push(item.value);
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        const jpeg = bytes.length >= 3 && bytes[0] === 0xff &&
          bytes[1] === 0xd8 && bytes[2] === 0xff;
        const png = bytes.length >= 8 &&
          [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v);
        const webp = bytes.length >= 12 &&
          new TextDecoder().decode(bytes.subarray(0, 4)) === "RIFF" &&
          new TextDecoder().decode(bytes.subarray(8, 12)) === "WEBP";
        const mimeType = jpeg
          ? "image/jpeg"
          : png
          ? "image/png"
          : webp
          ? "image/webp"
          : undefined;
        return mimeType
          ? { ...photo, bytes, mimeType }
          : { ...photo, failure: "unsupported" };
      } catch {
        signal.throwIfAborted();
        return { ...photo, failure: "unavailable" };
      }
    },
    async loadVoice(
      voice: NonNullable<TelegramText["voice"]>,
      signal: AbortSignal,
    ): Promise<NonNullable<TelegramText["voice"]>> {
      const max = 8 * 1024 * 1024;
      if (voice.fileSize !== undefined && voice.fileSize > max) {
        return { ...voice, failure: "oversized" };
      }
      if (
        !Number.isSafeInteger(voice.duration) || voice.duration < 0 ||
        voice.duration > 300
      ) {
        return { ...voice, failure: "unsupported" };
      }
      try {
        const file = await call<{ file_path?: string; file_size?: number }>(
          "getFile",
          { file_id: voice.fileId },
          AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        );
        if (file.file_size !== undefined && file.file_size > max) {
          return { ...voice, failure: "oversized" };
        }
        const path = file.file_path;
        if (
          !path || !/^[A-Za-z0-9_./-]+$/.test(path) || path.startsWith("/") ||
          path.split("/").includes("..")
        ) return { ...voice, failure: "unavailable" };
        const response = await request(
          `https://api.telegram.org/file/bot${token}/${path}`,
          { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) },
        );
        if (!response.ok || !response.body) {
          return { ...voice, failure: "unavailable" };
        }
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        try {
          for (;;) {
            const result = await reader.read();
            if (result.done) break;
            length += result.value.length;
            if (length > max) return { ...voice, failure: "oversized" };
            chunks.push(result.value);
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        // Full codec verification and decoding belong to the host adapter.
        return length >= 47 &&
            new TextDecoder().decode(bytes.subarray(0, 4)) === "OggS"
          ? { ...voice, bytes }
          : { ...voice, failure: "unsupported" };
      } catch {
        signal.throwIfAborted();
        return { ...voice, failure: "unavailable" };
      }
    },
    async sendReaction(
      chatId: string,
      messageId: string,
      emoji: string,
      signal: AbortSignal,
      beforeSend?: () => Promise<boolean>,
    ): Promise<void> {
      if (
        !/^-?[1-9][0-9]*$/.test(chatId) ||
        !Number.isSafeInteger(Number(chatId)) ||
        !/^[1-9][0-9]*$/.test(messageId) ||
        !Number.isSafeInteger(Number(messageId))
      ) {
        throw new Error("Invalid Telegram reaction destination");
      }
      if (lastReactionAt !== undefined) {
        const wait = 1100 - (now() - lastReactionAt);
        if (wait > 0) await sleep(wait, signal);
      }
      signal.throwIfAborted();
      if (beforeSend && !await beforeSend()) {
        throw new TelegramNotSentError(
          "Reaction authorization changed before send",
        );
      }
      lastReactionAt = now();
      const accepted = await call<boolean>("setMessageReaction", {
        chat_id: chatId,
        message_id: Number(messageId),
        reaction: [{ type: "emoji", emoji }],
      }, signal);
      if (accepted !== true) {
        throw new TelegramApiError("setMessageReaction", "response", 200, true);
      }
    },
    async poll(
      handle: (message: TelegramText) => Promise<void>,
      signal: AbortSignal,
      progress?: PollingProgress,
      onPollSuccess?: () => void,
      onGroupControl?: (control: TelegramGroupControl) => Promise<void>,
    ): Promise<void> {
      let offset = await progress?.load(botId);
      while (!signal.aborted) {
        const updates = await call<TelegramUpdate[]>("getUpdates", {
          offset,
          timeout: 20,
          allowed_updates: ["message", "my_chat_member"],
        }, signal);
        onPollSuccess?.();
        for (const update of updates) {
          signal.throwIfAborted();
          if (
            !Number.isSafeInteger(update.update_id) || update.update_id < 0 ||
            update.update_id === Number.MAX_SAFE_INTEGER
          ) {
            throw new Error("Invalid Telegram update identifier");
          }
          if (offset !== undefined && update.update_id < offset) continue;
          const message = update.message;
          if (
            message &&
            (message.chat.type === "group" ||
              message.chat.type === "supergroup")
          ) {
            const chatId = externalId(message.chat.id);
            if (
              message.migrate_to_chat_id !== undefined ||
              message.left_chat_member?.id === Number(botId)
            ) {
              await onGroupControl?.({ botId, chatId });
            } else if (message.migrate_from_chat_id !== undefined) {
              await onGroupControl?.({
                botId,
                chatId: externalId(message.migrate_from_chat_id),
              });
            } else if (
              message.forum_topic_closed &&
              message.message_thread_id !== undefined
            ) {
              await onGroupControl?.({
                botId,
                chatId,
                topicId: externalId(message.message_thread_id),
              });
            } else if (
              message.from && !message.sender_chat &&
              (typeof message.text === "string" || !!message.photo?.length ||
                !!message.voice) &&
              !(message.chat.is_forum &&
                message.message_thread_id === undefined) &&
              !(message.is_topic_message &&
                message.message_thread_id === undefined)
            ) {
              await handle({
                updateId: update.update_id,
                botId,
                chatId,
                chatType: message.chat.type,
                chatTitle: message.chat.title ?? `Group ${chatId}`,
                topicId: message.message_thread_id === undefined
                  ? ""
                  : externalId(message.message_thread_id),
                messageId: externalId(message.message_id),
                senderId: externalId(message.from.id),
                senderName: [message.from.first_name, message.from.last_name]
                  .filter(Boolean).join(" "),
                senderUsername: message.from.username,
                senderIsBot: message.from.is_bot,
                senderKind: message.from.is_bot ? "bot" : "human",
                sentAt: message.date,
                replyToMessageId: message.reply_to_message &&
                  externalId(message.reply_to_message.message_id),
                photo: selectedPhoto(message),
                voice: message.voice
                  ? {
                    fileId: message.voice.file_id,
                    fileUniqueId: message.voice.file_unique_id,
                    duration: message.voice.duration,
                    fileSize: message.voice.file_size,
                  }
                  : undefined,
                directAddress: message.reply_to_message?.from?.id ===
                    Number(botId) ||
                  (message.entities ?? message.caption_entities)?.some((
                      entity,
                    ) =>
                      entity.type === "text_mention" &&
                      entity.user?.id === Number(botId)
                    ) === true ||
                  await addressedByMention(message, signal),
                text: message.text ?? message.caption ??
                  (message.voice
                    ? "(voice note attached)"
                    : "(image attached)"),
              });
            }
          }
          const member = update.my_chat_member;
          if (
            member && (member.chat.type === "group" ||
              member.chat.type === "supergroup") &&
            (member.new_chat_member.status === "left" ||
              member.new_chat_member.status === "kicked")
          ) {
            await onGroupControl?.({
              botId,
              chatId: externalId(member.chat.id),
            });
          }
          if (
            message?.chat.type === "private" && message.from &&
            (typeof message.text === "string" || !!message.photo?.length ||
              !!message.voice)
          ) {
            if (message.from.is_bot && message.text === CONTACT_PROBE_TEXT) {
              const nextOffset = update.update_id + 1;
              await progress?.save(botId, nextOffset);
              offset = nextOffset;
              continue;
            }
            await handle({
              updateId: update.update_id,
              botId,
              chatId: externalId(message.chat.id),
              messageId: externalId(message.message_id),
              senderId: externalId(message.from.id),
              senderName: [message.from.first_name, message.from.last_name]
                .filter(Boolean).join(" "),
              senderUsername: message.from.username,
              senderIsBot: message.from.is_bot,
              sentAt: message.date,
              replyToMessageId: message.reply_to_message &&
                externalId(message.reply_to_message.message_id),
              photo: selectedPhoto(message),
              voice: message.voice
                ? {
                  fileId: message.voice.file_id,
                  fileUniqueId: message.voice.file_unique_id,
                  duration: message.voice.duration,
                  fileSize: message.voice.file_size,
                }
                : undefined,
              text: message.text ?? message.caption ??
                (message.voice ? "(voice note attached)" : "(image attached)"),
            });
          }
          const nextOffset = update.update_id + 1;
          await progress?.save(botId, nextOffset);
          offset = nextOffset;
        }
      }
    },
    async sendText(
      message: TelegramText,
      text: string,
      signal: AbortSignal,
    ): Promise<void> {
      await call("sendMessage", {
        chat_id: Number(message.chatId),
        text,
        reply_parameters: { message_id: Number(message.messageId) },
      }, signal);
    },
    async sendPhoto(
      chatId: string,
      topicId: string,
      bytes: Uint8Array,
      caption: string,
      signal: AbortSignal,
      options: {
        replyToMessageId?: string;
        beforeSend?: () => Promise<boolean>;
        onAccepted?: (
          messageId: string,
          acceptedChatId: string,
        ) => Promise<void>;
      } = {},
    ): Promise<void> {
      if (
        !/^-?[1-9][0-9]*$/.test(chatId) ||
        !/^(|[1-9][0-9]*)$/.test(topicId) ||
        !bytes.length || bytes.length > 10 * 1024 * 1024 ||
        caption.length > 1024
      ) throw new Error("Invalid Telegram photo delivery");
      if (lastSendAt !== undefined) {
        const wait = sendIntervalMs - (now() - lastSendAt);
        if (wait > 0) await sleep(wait, signal);
      }
      signal.throwIfAborted();
      if (options.beforeSend && !await options.beforeSend()) {
        throw new TelegramNotSentError(
          "Photo authorization changed before send",
        );
      }
      const jpeg = bytes.length >= 3 && bytes[0] === 255 &&
        bytes[1] === 216 && bytes[2] === 255;
      const png = bytes.length >= 8 &&
        [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n);
      const webp = bytes.length >= 12 &&
        new TextDecoder().decode(bytes.subarray(0, 4)) === "RIFF" &&
        new TextDecoder().decode(bytes.subarray(8, 12)) === "WEBP";
      if (!jpeg && !png && !webp) {
        throw new TelegramNotSentError(
          "Generated image format is unsupported",
        );
      }
      const mime = jpeg ? "image/jpeg" : png ? "image/png" : "image/webp";
      const form = new FormData();
      form.set("chat_id", chatId);
      if (topicId) form.set("message_thread_id", topicId);
      if (caption) form.set("caption", caption);
      if (options.replyToMessageId) {
        form.set(
          "reply_parameters",
          JSON.stringify({
            message_id: Number(options.replyToMessageId),
            allow_sending_without_reply: false,
          }),
        );
      }
      const copy = new Uint8Array(bytes);
      form.set(
        "photo",
        new Blob([copy], { type: mime }),
        `photo.${jpeg ? "jpg" : png ? "png" : "webp"}`,
      );
      lastSendAt = now();
      let response: Response;
      try {
        response = await request(
          `https://api.telegram.org/bot${token}/sendPhoto`,
          { method: "POST", body: form, signal },
        );
      } catch {
        signal.throwIfAborted();
        throw new TelegramApiError("sendPhoto", "connection");
      }
      const payload = await response.json().catch(() => null) as {
        ok?: boolean;
        error_code?: number;
        result?: { message_id?: number; chat?: { id?: number } };
      } | null;
      if (
        !response.ok || payload?.ok !== true || !payload.result ||
        !Number.isSafeInteger(payload.result.message_id) ||
        !Number.isSafeInteger(payload.result.chat?.id) ||
        String(payload.result.chat!.id) !== chatId
      ) {
        throw new TelegramApiError(
          "sendPhoto",
          "response",
          response.status,
          payload?.ok === false && [400, 403, 404].includes(
            payload.error_code ?? 0,
          ),
        );
      }
      await options.onAccepted?.(
        String(payload.result.message_id),
        String(payload.result.chat!.id),
      );
    },
    async sendVoice(
      chatId: string,
      topicId: string,
      bytes: Uint8Array,
      durationMs: number,
      signal: AbortSignal,
      options: {
        replyToMessageId?: string;
        beforeSend?: () => Promise<boolean>;
        onAccepted?: (
          messageId: string,
          acceptedChatId: string,
        ) => Promise<void>;
      } = {},
    ): Promise<void> {
      if (
        !/^-?[1-9][0-9]*$/.test(chatId) || !/^(|[1-9][0-9]*)$/.test(topicId) ||
        bytes.length < 47 || bytes.length > 10 * 1024 * 1024 ||
        !Number.isFinite(durationMs) || durationMs < 1 || durationMs > 300_000
      ) {
        throw new TelegramNotSentError("Invalid Telegram voice delivery");
      }
      if (new TextDecoder().decode(bytes.subarray(0, 4)) !== "OggS") {
        throw new TelegramNotSentError("Generated voice format is unsupported");
      }
      if (lastSendAt !== undefined) {
        const wait = sendIntervalMs - (now() - lastSendAt);
        if (wait > 0) await sleep(wait, signal);
      }
      signal.throwIfAborted();
      if (options.beforeSend && !await options.beforeSend()) {
        throw new TelegramNotSentError(
          "Voice authorization changed before send",
        );
      }
      const form = new FormData();
      form.set("chat_id", chatId);
      if (topicId) form.set("message_thread_id", topicId);
      form.set("duration", String(Math.max(1, Math.round(durationMs / 1000))));
      if (options.replyToMessageId) {
        form.set(
          "reply_parameters",
          JSON.stringify({
            message_id: Number(options.replyToMessageId),
            allow_sending_without_reply: false,
          }),
        );
      }
      form.set(
        "voice",
        new Blob([new Uint8Array(bytes)], { type: "audio/ogg" }),
        "voice.ogg",
      );
      lastSendAt = now();
      let response: Response;
      try {
        response = await request(
          `https://api.telegram.org/bot${token}/sendVoice`,
          { method: "POST", body: form, signal },
        );
      } catch {
        signal.throwIfAborted();
        throw new TelegramApiError("sendVoice", "connection");
      }
      const payload = await response.json().catch(() => null) as {
        ok?: boolean;
        error_code?: number;
        result?: {
          message_id?: number;
          chat?: { id?: number };
          voice?: object;
        };
      } | null;
      if (
        !response.ok || payload?.ok !== true || !payload.result?.voice ||
        !Number.isSafeInteger(payload.result.message_id) ||
        !Number.isSafeInteger(payload.result.chat?.id) ||
        String(payload.result.chat!.id) !== chatId
      ) {
        throw new TelegramApiError(
          "sendVoice",
          "response",
          response.status,
          payload?.ok === false &&
            [400, 403, 404].includes(payload.error_code ?? 0),
        );
      }
      await options.onAccepted?.(
        String(payload.result.message_id),
        String(payload.result.chat!.id),
      );
    },
    async sendDmText(
      chatId: string,
      text: string,
      signal: AbortSignal,
      options: {
        beforePart?: () => Promise<boolean>;
        onAccepted?: (
          partIndex: number,
          messageId: string,
          acceptedChatId: string,
        ) => Promise<void>;
      } = {},
    ): Promise<void> {
      if (!/^[0-9]+$/.test(chatId) || !text.trim()) {
        throw new Error("Invalid Telegram DM delivery");
      }
      let acceptedParts = 0;
      for (const part of splitTelegramText(text)) {
        try {
          await pacedSend(
            chatId,
            part,
            signal,
            undefined,
            undefined,
            options.beforePart,
            undefined,
            options.onAccepted
              ? (messageId, acceptedChatId) =>
                options.onAccepted!(
                  acceptedParts,
                  messageId,
                  acceptedChatId,
                )
              : undefined,
          );
          acceptedParts++;
        } catch (error) {
          if (acceptedParts > 0) {
            throw new TelegramApiError("sendMessage", "partial");
          }
          throw error;
        }
      }
    },
    async sendContactProbe(
      username: string,
      expectedChatId: string,
      signal: AbortSignal,
      options: {
        beforeSend?: () => Promise<boolean>;
        onAccepted?: (
          messageId: string,
          acceptedChatId: string,
        ) => Promise<void>;
      } = {},
    ): Promise<void> {
      if (
        !/^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username) ||
        !/^[1-9][0-9]*$/.test(expectedChatId)
      ) {
        throw new Error("Invalid Telegram contact probe target");
      }
      await pacedSend(
        username,
        CONTACT_PROBE_TEXT,
        signal,
        undefined,
        undefined,
        options.beforeSend,
        expectedChatId,
        options.onAccepted,
      );
    },
    async sendGroupText(
      chatId: string,
      topicId: string,
      text: string,
      signal: AbortSignal,
      options: {
        replyToMessageId?: string;
        beforePart?: () => Promise<boolean>;
        onAccepted?: (
          partIndex: number,
          telegramMessageId: string,
        ) => Promise<void>;
      } = {},
    ): Promise<void> {
      if (
        !/^-[0-9]+$/.test(chatId) || !/^(|[0-9]+)$/.test(topicId) ||
        !text.trim() || (options.replyToMessageId !== undefined &&
          (!/^[1-9][0-9]*$/.test(options.replyToMessageId) ||
            !Number.isSafeInteger(Number(options.replyToMessageId))))
      ) throw new Error("Invalid Telegram group delivery");
      let acceptedParts = 0;
      for (const part of splitTelegramText(text)) {
        try {
          const telegramMessageId = await pacedSend(
            chatId,
            part,
            signal,
            topicId,
            options.replyToMessageId,
            options.beforePart,
          );
          await options.onAccepted?.(acceptedParts, telegramMessageId);
          acceptedParts++;
        } catch (error) {
          if (acceptedParts > 0) {
            throw new TelegramApiError("sendMessage", "partial");
          }
          throw error;
        }
      }
    },
  };
}
