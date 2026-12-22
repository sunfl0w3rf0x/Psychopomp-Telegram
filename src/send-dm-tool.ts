import { privateContacts } from "./private-contacts.ts";
import { voluntaryDestinations } from "./destinations.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";

interface Runtime {
  botId: string;
  statePath: string;
  signal: AbortSignal;
  service: PsycherosExternalConversationService;
}
let runtime: Runtime | undefined;
export function setSendDmRuntime(next?: Runtime): void { runtime = next; }

/** Host tool permissions decide whether this capability is registered. */
export const sendTelegramDmTool = {
  visibleIn(_ctx: { conversationId: string }): boolean {
    return !!runtime && !runtime.signal.aborted &&
      !!runtime.service.queueTelegramDmToolMessage &&
      !!runtime.service.queueTelegramContactProbe &&
      !!runtime.service.listTelegramContactProbeReceipts &&
      !!runtime.service.recordTelegramDmPart;
  },
  definition: {
    type: "function" as const,
    function: {
      name: "send_telegram_dm",
      description: "Deliberately send public companion-authored text to one approved Telegram destination. Choose an opaque destination selector from the current Telegram guidance. This is a new outbound message, not an ordinary reply or delivery reconciliation. Legacy recipient_id remains for already approved private bot contacts. Text is externally visible; first-contact bot text may be held for verification.",
      parameters: {
        type: "object",
        properties: {
          destination: { type: "string",
            description: "Opaque selector shown in the current approved destination list" },
          recipient_id: { type: "string",
            description: "Exact approved Telegram numeric account ID" },
          text: { type: "string",
            description: "Public text to send to that recipient" },
        },
        required: ["text"],
      },
    },
  },
  async execute(args: Record<string, unknown>, ctx: {
    toolCallId: string;
    conversationId: string;
    externalTurnAllowed?: () => boolean;
  }): Promise<{ toolCallId: string; content: string; isError?: boolean }> {
    const fail = (content: string) => ({
      toolCallId: ctx.toolCallId, content, isError: true,
    });
    const current = runtime;
    if (!current || current.signal.aborted ||
      (ctx.externalTurnAllowed && !ctx.externalTurnAllowed())) {
      return fail("Telegram DM bridge or originating turn is stopped");
    }
    const legacy = args.recipient_id !== undefined;
    const selected = args.destination !== undefined;
    if (legacy === selected ||
      (legacy && (typeof args.recipient_id !== "string" ||
        !/^[1-9][0-9]*$/.test(args.recipient_id))) ||
      (selected && (typeof args.destination !== "string" ||
        !/^tg_[0-9a-f]{24}$/.test(args.destination))) ||
      typeof args.text !== "string" || !args.text.trim() ||
      args.text.length > 8192) {
      return fail("Provide one approved destination selector and public text");
    }
    if (!current.service.queueTelegramDmToolMessage ||
      !current.service.queueTelegramContactProbe ||
      !current.service.listTelegramContactProbeReceipts ||
      !current.service.recordTelegramDmPart) {
      return fail("Compatible host outbound DM service unavailable");
    }
    try {
      let recipientId = args.recipient_id as string;
      if (selected) {
        const target = (await voluntaryDestinations(current.statePath,
          current.botId, current.service)).find((row) =>
          row.selector === args.destination);
        if (!target) return fail("Destination unavailable or no longer approved");
        if (target.kind === "group") {
          if (!current.service.queueTelegramGroupToolMessage) {
            return fail("Compatible host group send service unavailable");
          }
          await current.service.queueTelegramGroupToolMessage({
            botId: current.botId, chatId: target.chatId,
            topicId: target.topicId!, toolCallId: ctx.toolCallId,
            content: args.text });
          return { toolCallId: ctx.toolCallId,
            content: `Public Telegram group message queued for ${target.label}; delivery is journaled separately.` };
        }
        if (target.kind === "human") {
          await current.service.queueTelegramDmToolMessage({
            botId: current.botId, chatId: target.chatId,
            toolCallId: ctx.toolCallId, content: args.text,
            requireHumanReceipt: true });
          return { toolCallId: ctx.toolCallId,
            content: `Public Telegram human DM queued for ${target.label}; delivery is journaled separately.` };
        }
        recipientId = target.accountId!;
      }
      const result = await privateContacts(current.statePath).queueIntent({
        botId: current.botId, accountId: recipientId,
        toolCallId: ctx.toolCallId, sourceConversationId: ctx.conversationId,
        content: args.text,
      }, current.service);
      return { toolCallId: ctx.toolCallId,
        content: result === "queued"
          ? `Public Telegram DM queued for approved recipient; delivery is journaled separately.`
          : `Recipient is undergoing neutral Telegram identity verification. Public text is held and has not been sent.` };
    } catch (error) {
      return fail(error instanceof Error ? error.message :
        "Telegram DM could not be queued");
    }
  },
};
