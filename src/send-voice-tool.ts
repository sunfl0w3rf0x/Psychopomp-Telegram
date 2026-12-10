import type { PsycherosExternalConversationService } from "./psycheros.ts";

let runtime: {
  botId: string;
  service: PsycherosExternalConversationService;
  signal: AbortSignal;
} | undefined;
export function setSendVoiceRuntime(next?: typeof runtime): void {
  runtime = next;
}

/** Explicit public speech in the current, claimed Telegram conversation. */
export const sendTelegramVoiceTool = {
  visibleIn(
    ctx: { telegramReactionTarget?: { kind: "group" | "dm" } },
  ): boolean {
    return !!runtime && !runtime.signal.aborted &&
      !!ctx.telegramReactionTarget &&
      !!runtime.service.queueTelegramPublicVoice;
  },
  definition: {
    type: "function" as const,
    function: {
      name: "send_telegram_voice",
      description:
        "Speak a short public reply in my configured Psycheros voice and send it as one Telegram voice note. This is an intentional public action, not automatic speech for every reply.",
      parameters: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description:
              "The exact public words to speak (up to 1000 characters)",
          },
        },
        required: ["text"],
      },
    },
  },
  async execute(args: Record<string, unknown>, ctx: {
    conversationId: string;
    toolCallId: string;
    externalTurnAllowed?: () => boolean;
    telegramReactionTarget?: { kind: "group" | "dm"; messageId: string };
  }) {
    const fail = (reason: string) => ({
      toolCallId: ctx.toolCallId,
      content: reason,
      isError: true,
    });
    const current = runtime;
    if (
      !current || current.signal.aborted || !ctx.telegramReactionTarget ||
      !current.service.queueTelegramPublicVoice ||
      (ctx.externalTurnAllowed && !ctx.externalTurnAllowed())
    ) {
      return fail("Telegram voice output is unavailable for this turn");
    }
    const text = args.text;
    if (typeof text !== "string" || !text.trim() || text.length > 1000) {
      return fail("Invalid spoken text");
    }
    try {
      const queued = await current.service.queueTelegramPublicVoice({
        botId: current.botId,
        conversationId: ctx.conversationId,
        toolCallId: ctx.toolCallId,
        text,
        replyToMessageId: ctx.telegramReactionTarget.messageId,
      });
      return {
        toolCallId: ctx.toolCallId,
        content:
          "Public Telegram voice note queued in the ordinary delivery journal.",
        metadata: {
          audio: {
            path: queued.path,
            filePath: queued.path.replace(/^\//, ""),
            text,
            durationMs: queued.durationMs,
          },
        },
        endExternalTurn: true,
      };
    } catch {
      return fail("Psycheros could not prepare a public voice note");
    }
  },
};
