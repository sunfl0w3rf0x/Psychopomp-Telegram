import { privateContacts } from "./private-contacts.ts";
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
      description: "Deliberately send this public companion-authored text to one owner-approved Telegram private contact, identified by its numeric account ID. This is a new outbound message, not an ordinary reply. The text argument is externally visible. If the recipient needs first-contact verification, the text is held until Telegram confirms the exact approved numeric identity.",
      parameters: {
        type: "object",
        properties: {
          recipient_id: { type: "string",
            description: "Exact approved Telegram numeric account ID" },
          text: { type: "string",
            description: "Public text to send to that recipient" },
        },
        required: ["recipient_id", "text"],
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
    if (typeof args.recipient_id !== "string" ||
      !/^[1-9][0-9]*$/.test(args.recipient_id) ||
      typeof args.text !== "string" || !args.text.trim() ||
      args.text.length > 8192) {
      return fail("Provide one explicit approved numeric recipient ID and public text");
    }
    if (!current.service.queueTelegramDmToolMessage ||
      !current.service.queueTelegramContactProbe ||
      !current.service.listTelegramContactProbeReceipts ||
      !current.service.recordTelegramDmPart) {
      return fail("Compatible host outbound DM service unavailable");
    }
    try {
      const result = await privateContacts(current.statePath).queueIntent({
        botId: current.botId, accountId: args.recipient_id,
        toolCallId: ctx.toolCallId, sourceConversationId: ctx.conversationId,
        content: args.text,
      }, current.service);
      return { toolCallId: ctx.toolCallId,
        content: result === "queued"
          ? `Public Telegram DM queued for approved account ${args.recipient_id}; delivery is journaled separately.`
          : `Recipient ${args.recipient_id} is undergoing neutral Telegram identity verification. Public text is held and has not been sent.` };
    } catch (error) {
      return fail(error instanceof Error ? error.message :
        "Telegram DM could not be queued");
    }
  },
};
