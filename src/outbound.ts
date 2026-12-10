/** One bounded outbound journal step. A claimed send is never retried blindly. */
import { TelegramApiError, TelegramNotSentError } from "./telegram.ts";

export interface OutboundHost {
  claimTelegramDmDelivery(botId: string, expectedSequence?: number): Promise<
    {
      sequence: number;
      chatId: string;
      content: string;
      photoPath?: string;
      voicePath?: string;
      topicId?: string;
      replyToMessageId?: string;
      probeUsername?: string;
    } | null
  >;
  maySendTelegramDmDelivery(botId: string, sequence: number): Promise<boolean>;
  finishTelegramDmDelivery(
    sequence: number,
    state: "sent" | "uncertain" | "skipped" | "failed",
    reason?: string,
  ): Promise<void>;
}

export async function syncOutgoingOnce(
  host: OutboundHost,
  botId: string,
  send: (
    chatId: string,
    text: string,
    topicId?: string,
    item?: {
      sequence: number;
      replyToMessageId?: string;
      probeUsername?: string;
      photoPath?: string;
      voicePath?: string;
    },
  ) => Promise<void>,
): Promise<"idle" | "sent" | "failed" | "uncertain" | "skipped"> {
  const item = await host.claimTelegramDmDelivery(botId);
  if (!item) return "idle";
  if (!await host.maySendTelegramDmDelivery(botId, item.sequence)) {
    await host.finishTelegramDmDelivery(item.sequence, "skipped");
    return "skipped";
  }
  try {
    await send(item.chatId, item.content, item.topicId, item);
  } catch (error) {
    if (error instanceof TelegramNotSentError) {
      await host.finishTelegramDmDelivery(
        item.sequence,
        "skipped",
        error.message,
      );
      return "skipped";
    }
    const confirmed = error instanceof TelegramApiError &&
      error.confirmedRejected;
    const state = confirmed ? "failed" : "uncertain";
    const reason = error instanceof TelegramApiError
      ? error.message
      : "Telegram send result could not be confirmed";
    await host.finishTelegramDmDelivery(item.sequence, state, reason);
    return state;
  }
  await host.finishTelegramDmDelivery(item.sequence, "sent");
  return "sent";
}
