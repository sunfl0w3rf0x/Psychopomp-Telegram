import type { PsycherosExternalConversationService } from "./psycheros.ts";

let runtime: {
  botId: string;
  service: PsycherosExternalConversationService;
  signal: AbortSignal;
} | undefined;
export function setSendPhotoRuntime(next?: typeof runtime): void {
  runtime = next;
}

/** An explicit public choice; the host resolves only same-conversation images. */
export const sendTelegramPhotoTool = {
  visibleIn(
    ctx: { telegramReactionTarget?: { kind: "group" | "dm" } },
  ): boolean {
    return !!runtime && !runtime.signal.aborted &&
      !!ctx.telegramReactionTarget &&
      !!runtime.service.queueTelegramPublicPhoto;
  },
  definition: {
    type: "function" as const,
    function: {
      name: "send_telegram_photo",
      description:
        "Share one generated image from this Telegram conversation as a public photo reply. Use a path returned by generate_image in this conversation. This sends the image to Telegram; an unshared generated image remains private.",
      parameters: {
        type: "object",
        properties: {
          image_path: { type: "string", description: "Generated image path" },
          caption: {
            type: "string",
            description: "Optional public photo caption",
          },
        },
        required: ["image_path"],
      },
    },
  },
  async execute(args: Record<string, unknown>, ctx: {
    conversationId: string;
    toolCallId: string;
    externalTurnAllowed?: () => boolean;
    telegramReactionTarget?: { kind: "group" | "dm"; messageId: string };
  }): Promise<
    {
      toolCallId: string;
      content: string;
      isError?: boolean;
      endExternalTurn?: boolean;
    }
  > {
    const fail = (reason: string) => ({
      toolCallId: ctx.toolCallId,
      content: reason,
      isError: true,
    });
    const current = runtime;
    if (
      !current || current.signal.aborted || !ctx.telegramReactionTarget ||
      !current.service.queueTelegramPublicPhoto ||
      (ctx.externalTurnAllowed && !ctx.externalTurnAllowed())
    ) {
      return fail("Telegram photo output is unavailable for this turn");
    }
    const path = args.image_path;
    const caption = args.caption ?? "";
    if (
      typeof path !== "string" || typeof caption !== "string" ||
      caption.length > 1024
    ) return fail("Invalid image path or caption");
    try {
      await current.service.queueTelegramPublicPhoto({
        botId: current.botId,
        conversationId: ctx.conversationId,
        toolCallId: ctx.toolCallId,
        imagePath: path.startsWith("/") ? path : `/${path}`,
        caption,
        replyToMessageId: ctx.telegramReactionTarget.messageId,
      });
      return {
        toolCallId: ctx.toolCallId,
        content:
          "Public Telegram photo queued in the ordinary delivery journal.",
        endExternalTurn: true,
      };
    } catch {
      return fail(
        "The image could not be shared in this Telegram conversation",
      );
    }
  },
};
