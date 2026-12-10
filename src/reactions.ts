import { join } from "node:path";
import { groupTurnLimits } from "./group-limits.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";
import { TelegramApiError, TelegramNotSentError } from "./telegram.ts";
import { privateDmPolicy } from "./private-dm-policy.ts";
import { privateContacts } from "./private-contacts.ts";

const EMOJI = new Set(["👍", "❤️", "😂", "🎉", "🔥", "👀", "🙏"]);
export type ReactionState = "sending" | "sent" | "failed" | "uncertain";
export interface ReactionRecord {
  actionId: string;
  botId: string;
  chatId: string;
  topicId: string;
  telegramMessageId: string;
  emoji: string;
  state: ReactionState;
  createdAt: string;
  finishedAt?: string;
  reason?: string;
}
interface ReactionStateFile {
  version: 1;
  actions: ReactionRecord[];
}

/** Plugin-owned receipt journal. A sending or uncertain action is never resent. */
export class ReactionJournal {
  private queue = Promise.resolve();
  constructor(private statePath: string, private kind: "group" | "dm" = "group") {}
  private get filename(): string {
    return join(this.statePath, this.kind === "group"
      ? "group-reactions.json" : "dm-reactions.json");
  }
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }
  private async read(): Promise<ReactionStateFile> {
    let data: unknown;
    try {
      data = JSON.parse(
        await Deno.readTextFile(this.filename),
      );
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) {
        return { version: 1, actions: [] };
      }
      throw error;
    }
    const row = data as Partial<ReactionStateFile>;
    if (
      row?.version !== 1 || !Array.isArray(row.actions) ||
      !row.actions.every((action) =>
        typeof action.actionId === "string" &&
        /^[0-9]+$/.test(action.botId) &&
        (this.kind === "group" ? /^-[0-9]+$/.test(action.chatId) &&
          /^(|[0-9]+)$/.test(action.topicId) :
          /^[1-9][0-9]*$/.test(action.chatId) && action.topicId === "") &&
        /^[1-9][0-9]*$/.test(action.telegramMessageId) &&
        EMOJI.has(action.emoji) &&
        ["sending", "sent", "failed", "uncertain"].includes(action.state)
      )
    ) {
      throw new Error("Invalid persisted reaction journal; reactions stopped");
    }
    return row as ReactionStateFile;
  }
  private async write(state: ReactionStateFile): Promise<void> {
    await Deno.mkdir(this.statePath, { recursive: true });
    const path = this.filename;
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    try {
      await Deno.writeTextFile(temporary, JSON.stringify(state) + "\n");
      await Deno.rename(temporary, path);
    } finally {
      await Deno.remove(temporary).catch((error) => {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      });
    }
  }
  async claim(
    action: Omit<
      ReactionRecord,
      "state" | "createdAt" | "finishedAt" | "reason"
    >,
  ): Promise<ReactionRecord | null> {
    if (
      !action.actionId || action.actionId.length > 160 ||
      !/^[0-9]+$/.test(action.botId) ||
      (this.kind === "group" ? !/^-[0-9]+$/.test(action.chatId) ||
        !/^(|[0-9]+)$/.test(action.topicId) :
        !/^[1-9][0-9]*$/.test(action.chatId) || action.topicId !== "") ||
      !/^[1-9][0-9]*$/.test(action.telegramMessageId) ||
      !EMOJI.has(action.emoji)
    ) {
      throw new Error("Invalid reaction action");
    }
    return await this.exclusive(async () => {
      const state = await this.read();
      const prior = state.actions.find((row) =>
        row.actionId === action.actionId
      );
      if (prior) {
        if (
          prior.botId !== action.botId || prior.chatId !== action.chatId ||
          prior.topicId !== action.topicId ||
          prior.telegramMessageId !== action.telegramMessageId ||
          prior.emoji !== action.emoji
        ) throw new Error("Conflicting reaction replay");
        return prior;
      }
      state.actions.push({
        ...action,
        state: "sending",
        createdAt: new Date().toISOString(),
      });
      await this.write(state);
      return null;
    });
  }
  async finish(
    actionId: string,
    result: Exclude<ReactionState, "sending">,
    reason?: string,
  ): Promise<void> {
    await this.exclusive(async () => {
      const state = await this.read();
      const row = state.actions.find((action) => action.actionId === actionId);
      if (!row || row.state !== "sending") {
        throw new Error("Reaction claim unavailable");
      }
      row.state = result;
      row.finishedAt = new Date().toISOString();
      row.reason = reason?.slice(0, 160);
      await this.write(state);
    });
  }
  async list(botId: string): Promise<ReactionRecord[]> {
    return await this.exclusive(async () =>
      (await this.read()).actions
        .filter((action) => action.botId === botId).slice(-30)
    );
  }

  /** Owner reconciliation records an observation; it never invokes Telegram. */
  async reconcile(
    botId: string,
    actionId: string,
    outcome: "sent" | "failed",
  ): Promise<void> {
    await this.exclusive(async () => {
      const state = await this.read();
      const row = state.actions.find((action) =>
        action.botId === botId && action.actionId === actionId
      );
      if (!row || (row.state !== "sending" && row.state !== "uncertain")) {
        throw new Error("Reaction is not available for owner review");
      }
      row.state = outcome;
      row.finishedAt = new Date().toISOString();
      row.reason = outcome === "sent"
        ? "Owner observed the reaction in Telegram; no resend"
        : "Owner skipped the unconfirmed reaction; no resend";
      await this.write(state);
    });
  }
}

const journals = new Map<string, ReactionJournal>();
export function reactionJournal(statePath: string,
  kind: "group" | "dm" = "group"): ReactionJournal {
  const key = `${kind}:${statePath}`;
  let journal = journals.get(key);
  if (!journal) {
    journal = new ReactionJournal(statePath, kind);
    journals.set(key, journal);
  }
  return journal;
}

interface Runtime {
  botId: string;
  statePath: string;
  signal: AbortSignal;
  service: PsycherosExternalConversationService;
  send: (
    chatId: string,
    messageId: string,
    emoji: string,
    signal: AbortSignal,
    beforeSend?: () => Promise<boolean>,
  ) => Promise<void>;
}
let runtime: Runtime | undefined;
export function setReactionRuntime(next?: Runtime): void {
  runtime = next;
}

/** The target and audience are resolved from host-owned bindings, never model IDs. */
export const groupReactionTool = {
  visibleIn(ctx: {
    conversationId: string;
    telegramGroupTurn?: boolean;
    telegramReactionTarget?: { kind: "group" | "dm"; messageId: string };
    db: {
      listTelegramGroupBindings(botId: string): Array<{
        conversationId: string;
        enabled: boolean;
        stale: boolean;
      }>;
    };
  }): boolean {
    const current = runtime;
    if (!ctx.telegramGroupTurn ||
      ctx.telegramReactionTarget?.kind !== "group" ||
      !/^[1-9][0-9]*$/.test(ctx.telegramReactionTarget.messageId) ||
      !current || current.signal.aborted) {
      return false;
    }
    try {
      return ctx.db.listTelegramGroupBindings(current.botId).some((row) =>
        row.conversationId === ctx.conversationId && row.enabled && !row.stale
      );
    } catch {
      return false;
    }
  },
  definition: {
    type: "function" as const,
    function: {
      name: "react_in_telegram_group",
      description:
        "In this Telegram group turn, choose action 'react' to add one native emoji reaction to the participant message that triggered this turn, or 'pass' to finish without sending text or a reaction. Either action finishes the turn without another assistant reply. Any public text I wrote before the action remains public. Available emoji: 👍 ❤️ 😂 🎉 🔥 👀 🙏.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["react", "pass"] },
          emoji: { type: "string", enum: [...EMOJI] },
        },
        required: ["action"],
      },
    },
  },
  async execute(
    args: Record<string, unknown>,
    ctx: {
      toolCallId: string;
      conversationId: string;
      telegramGroupTurn?: boolean;
      telegramReactionTarget?: { kind: "group" | "dm"; messageId: string };
      externalTurnAllowed?: () => boolean;
    },
  ): Promise<{
    toolCallId: string;
    content: string;
    isError?: boolean;
    endExternalTurn?: boolean;
  }> {
    const fail = (content: string) => ({
      toolCallId: ctx.toolCallId,
      content,
      isError: true,
    });
    const current = runtime;
    if (
      !ctx.telegramGroupTurn ||
      ctx.telegramReactionTarget?.kind !== "group" ||
      !/^[1-9][0-9]*$/.test(ctx.telegramReactionTarget.messageId) ||
      !ctx.externalTurnAllowed?.() || !current ||
      current.signal.aborted
    ) {
      return fail("Telegram group bridge is stopped");
    }
    const action = args.action ?? (args.emoji ? "react" : undefined);
    if (action !== "react" && action !== "pass") {
      return fail("Unsupported Telegram group action");
    }
    if (
      action === "react" &&
      (typeof args.emoji !== "string" || !EMOJI.has(args.emoji))
    ) {
      return fail("Unsupported native reaction emoji");
    }
    if (action === "pass" && args.emoji !== undefined) {
      return fail("A pass cannot include a reaction emoji");
    }
    if (!current.service.listTelegramGroupSettings) {
      return fail("Compatible host group target service unavailable");
    }
    const binding =
      (await current.service.listTelegramGroupSettings(current.botId))
        .find((row) =>
          row.conversationId === ctx.conversationId &&
          row.enabled && !row.stale
        );
    if (!binding) {
      return fail("Current conversation is not an enabled Telegram group");
    }
    if (action === "pass") {
      if (!ctx.externalTurnAllowed?.()) {
        return fail("Telegram group turn authorization changed");
      }
      return {
        toolCallId: ctx.toolCallId,
        content: "Telegram group turn passed; no external action was sent",
        endExternalTurn: true,
      };
    }
    const emoji = args.emoji as string;
    const targetMessageId = ctx.telegramReactionTarget.messageId;
    const journal = reactionJournal(current.statePath);
    const prior = await journal.claim({
      actionId: ctx.toolCallId,
      botId: current.botId,
      chatId: binding.chatId,
      topicId: binding.topicId,
      telegramMessageId: targetMessageId,
      emoji,
    });
    if (prior) {
      return {
        toolCallId: ctx.toolCallId,
        content: `Reaction already recorded: ${prior.state}`,
        isError: prior.state !== "sent",
        endExternalTurn: prior.state === "sent",
      };
    }
    try {
      if (
        !await groupTurnLimits(current.statePath).reserveReaction(
          current.botId,
          ctx.toolCallId,
        )
      ) {
        await journal.finish(
          ctx.toolCallId,
          "failed",
          "Installation reaction hourly limit reached",
        );
        return fail("Reaction hourly limit reached");
      }
      const fresh =
        (await current.service.listTelegramGroupSettings(current.botId))
          .some((row) =>
            row.conversationId === ctx.conversationId &&
            row.enabled && !row.stale && row.chatId === binding.chatId &&
            row.topicId === binding.topicId
          );
      if (!fresh) {
        await journal.finish(
          ctx.toolCallId,
          "failed",
          "Group authorization changed",
        );
        return fail("Group authorization changed before reaction");
      }
      if (!ctx.externalTurnAllowed?.()) {
        await journal.finish(
          ctx.toolCallId,
          "failed",
          "Group turn authorization changed",
        );
        return fail("Group turn authorization changed before reaction");
      }
      await current.send(
        binding.chatId,
        targetMessageId,
        emoji,
        current.signal,
        async () => ctx.externalTurnAllowed?.() === true &&
          (await current.service.listTelegramGroupSettings!(current.botId))
            .some((row) => row.conversationId === ctx.conversationId &&
              row.enabled && !row.stale && row.chatId === binding.chatId &&
              row.topicId === binding.topicId),
      );
      await journal.finish(ctx.toolCallId, "sent");
      return {
        toolCallId: ctx.toolCallId,
        content: "Native Telegram reaction accepted; no text was sent",
        endExternalTurn: true,
      };
    } catch (error) {
      const definite = error instanceof TelegramNotSentError ||
        error instanceof TelegramApiError && error.confirmedRejected;
      await journal.finish(
        ctx.toolCallId,
        definite ? "failed" : "uncertain",
        error instanceof TelegramApiError
          ? error.message
          : "Reaction outcome unknown",
      );
      return {
        ...fail(definite ? "Telegram rejected the reaction" :
          "Reaction outcome uncertain; do not retry automatically"),
        endExternalTurn: !definite,
      };
    }
  },
};

/** Private turns target the exact receipt selected by the host, never a model ID. */
export const dmReactionTool = {
  visibleIn(ctx: {
    conversationId: string;
    telegramReactionTarget?: { kind: "group" | "dm"; messageId: string };
    db: { listTelegramDmBindings(): Array<{ botId: string;
      conversationId: string; enabled: boolean; participation: string }> };
  }): boolean {
    const current = runtime;
    if (!current || current.signal.aborted ||
      ctx.telegramReactionTarget?.kind !== "dm" ||
      !/^[1-9][0-9]*$/.test(ctx.telegramReactionTarget.messageId)) return false;
    try {
      return ctx.db.listTelegramDmBindings().some((row) =>
        row.botId === current.botId && row.conversationId === ctx.conversationId &&
        row.enabled && row.participation === "active");
    } catch { return false; }
  },
  definition: {
    type: "function" as const,
    function: {
      name: "react_in_telegram_dm",
      description: "In this authorized Telegram private DM turn, react to the exact incoming message that triggered this turn, or pass without replying. A successful reaction or pass ends this turn without more text. Available emoji: 👍 ❤️ 😂 🎉 🔥 👀 🙏.",
      parameters: { type: "object", properties: {
        action: { type: "string", enum: ["react", "pass"] },
        emoji: { type: "string", enum: [...EMOJI] },
      }, required: ["action"] },
    },
  },
  async execute(args: Record<string, unknown>, ctx: {
    toolCallId: string;
    conversationId: string;
    telegramReactionTarget?: { kind: "group" | "dm"; messageId: string };
    externalTurnAllowed?: () => boolean;
  }): Promise<{ toolCallId: string; content: string; isError?: boolean;
    endExternalTurn?: boolean }> {
    const fail = (content: string) => ({ toolCallId: ctx.toolCallId,
      content, isError: true });
    const current = runtime;
    if (!current || current.signal.aborted ||
      ctx.telegramReactionTarget?.kind !== "dm" ||
      !/^[1-9][0-9]*$/.test(ctx.telegramReactionTarget.messageId) ||
      !ctx.externalTurnAllowed?.() || !current.service.listTelegramDmSettings) {
      return fail("Authorized Telegram DM turn unavailable");
    }
    const action = args.action ?? (args.emoji ? "react" : undefined);
    if (action !== "react" && action !== "pass") {
      return fail("Unsupported Telegram DM action");
    }
    if (action === "react" && (typeof args.emoji !== "string" ||
      !EMOJI.has(args.emoji))) return fail("Unsupported native reaction emoji");
    if (action === "pass" && args.emoji !== undefined) {
      return fail("A pass cannot include a reaction emoji");
    }
    const binding = (await current.service.listTelegramDmSettings(current.botId))
      .bindings.find((row) => row.conversationId === ctx.conversationId &&
        row.enabled && !row.stale && row.participation === "active");
    if (!binding) return fail("Current conversation is not an active Telegram DM");
    const authorized = async () => {
      if (!ctx.externalTurnAllowed?.() || current.signal.aborted) return false;
      const fresh = (await current.service.listTelegramDmSettings!(current.botId))
        .bindings.some((row) => row.chatId === binding.chatId &&
          row.conversationId === ctx.conversationId && row.enabled &&
          !row.stale && row.participation === "active");
      if (!fresh) return false;
      const contact = (await privateContacts(current.statePath)
        .list(current.botId)).contacts.find((row) =>
          row.accountId === binding.chatId);
      return !contact || contact.state === "approved";
    };
    if (!await authorized()) return fail("Private contact authorization changed");
    if (action === "pass") return { toolCallId: ctx.toolCallId,
      content: "Telegram DM turn passed; no external action was sent",
      endExternalTurn: true };
    const targetMessageId = ctx.telegramReactionTarget.messageId;
    const journal = reactionJournal(current.statePath, "dm");
    const prior = await journal.claim({ actionId: ctx.toolCallId,
      botId: current.botId, chatId: binding.chatId, topicId: "",
      telegramMessageId: targetMessageId, emoji: args.emoji as string });
    if (prior) return { toolCallId: ctx.toolCallId,
      content: `Private reaction already recorded: ${prior.state}`,
      isError: prior.state !== "sent",
      endExternalTurn: prior.state === "sent" ||
        prior.state === "uncertain" || prior.state === "sending" };
    try {
      const contacts = (await privateContacts(current.statePath)
        .list(current.botId)).contacts;
      const humanIds = (await current.service.listTelegramDmSettings(current.botId))
        .bindings.filter((row) => row.enabled &&
          !contacts.some((contact) => contact.accountId === row.chatId))
        .map((row) => row.chatId);
      const policy = privateDmPolicy(current.statePath);
      const unmetered = await policy.exempt(current.botId, binding.chatId,
        contacts.some((contact) => contact.accountId === binding.chatId), humanIds);
      if (!unmetered && !await policy.reserveReaction(
        current.botId, ctx.toolCallId)) {
        await journal.finish(ctx.toolCallId, "failed", "Private reaction hourly limit reached");
        return fail("Private reaction hourly limit reached");
      }
      if (!await authorized()) {
        await journal.finish(ctx.toolCallId, "failed", "Private authorization changed");
        return fail("Private authorization changed before reaction");
      }
      await current.send(binding.chatId, targetMessageId,
        args.emoji as string, current.signal, authorized);
      await journal.finish(ctx.toolCallId, "sent");
      return { toolCallId: ctx.toolCallId,
        content: "Native Telegram private reaction accepted; no text was sent",
        endExternalTurn: true };
    } catch (error) {
      const definite = error instanceof TelegramNotSentError ||
        error instanceof TelegramApiError && error.confirmedRejected;
      await journal.finish(ctx.toolCallId, definite ? "failed" : "uncertain",
        error instanceof TelegramApiError ? error.message :
          definite ? "Authorization changed before send" : "Reaction outcome unknown");
      return { ...fail(definite ? "Telegram rejected the private reaction" :
        "Private reaction outcome uncertain; do not retry automatically"),
        endExternalTurn: !definite };
    }
  },
};
