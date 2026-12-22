import type { PsycherosExternalConversationService } from "./psycheros.ts";

const ID = /^[1-9][0-9]*$/;
const HOUR = 3_600_000;
const RECEIPT_RETENTION = 14 * 24 * HOUR;
export interface DmLimits {
  senderHourlyLimit: number;
  installationHourlyLimit: number;
  outboundSegmentsHourlyLimit: number;
  reactionHourlyLimit: number;
}
// Match the established group defaults and validation ranges.
export const dmDefaults: DmLimits = {
  senderHourlyLimit: 12, installationHourlyLimit: 60,
  outboundSegmentsHourlyLimit: 120, reactionHourlyLimit: 30,
};
type Deferred = { botId: string; chatId: string; conversationId: string;
  messageId: string; latestMessageId: string; dueAt: number;
  state: "pending" | "dispatching" | "uncertain"; reason?: string };
interface State {
  version: 1;
  primary: Array<{ botId: string; accountId: string | null;
    legacyHumanExempt: boolean; explicit?: boolean }>;
  config: DmLimits;
  attempts: Array<{ botId: string; chatId: string; messageId: string;
    at: number; allowed: boolean }>;
  outputs: Array<{ botId: string; sequence: number; segments: number; at: number }>;
  reactions?: Array<{ botId: string; actionId: string; at: number }>;
  deferred: Deferred[];
}
function valid(config: DmLimits): boolean {
  return Number.isSafeInteger(config.senderHourlyLimit) &&
    config.senderHourlyLimit >= 1 && config.senderHourlyLimit <= 120 &&
    Number.isSafeInteger(config.installationHourlyLimit) &&
    config.installationHourlyLimit >= config.senderHourlyLimit &&
    config.installationHourlyLimit <= 500 &&
    Number.isSafeInteger(config.outboundSegmentsHourlyLimit) &&
    config.outboundSegmentsHourlyLimit >= 1 &&
    config.outboundSegmentsHourlyLimit <= 500 &&
    Number.isSafeInteger(config.reactionHourlyLimit) &&
    config.reactionHourlyLimit >= 1 && config.reactionHourlyLimit <= 120;
}

/** Independent DM capacity and one durable response opportunity per binding. */
export class PrivateDmPolicy {
  private queue = Promise.resolve();
  constructor(private path: string, private now: () => number = Date.now) {}
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const prior = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolve) => release = resolve);
    await prior;
    try { return await fn(); } finally { release(); }
  }
  private get filename() { return `${this.path}/private-dm-policy.json`; }
  private async read(): Promise<State> {
    let row: State;
    try { row = JSON.parse(await Deno.readTextFile(this.filename)); }
    catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      // RC.7 attempts remain usable for the first hour. Its 24/day hard stops
      // are deliberately not imported; they never represented a safety fault.
      let legacy: { attempts?: Array<{ botId: string; accountId: string;
        messageId: string; at: number; allowed: boolean }> } = {};
      try { legacy = JSON.parse(await Deno.readTextFile(`${this.path}/private-contacts.json`)); }
      catch (e) { if (!(e instanceof Deno.errors.NotFound)) throw e; }
      return { version: 1, primary: [], config: { ...dmDefaults },
        attempts: (legacy.attempts ?? []).filter((a) =>
          a.allowed && a.at * 1000 > this.now() - HOUR).map((a) =>
          ({ ...a, chatId: a.accountId, at: a.at * 1000 })),
        outputs: [], deferred: [] };
    }
    if (row?.version !== 1 || !valid(row.config) ||
      !Array.isArray(row.primary) || !Array.isArray(row.attempts) ||
      !Array.isArray(row.outputs) || !Array.isArray(row.deferred) ||
      (row.reactions !== undefined && (!Array.isArray(row.reactions) ||
        row.reactions.length > 5000 || !row.reactions.every((r) =>
          ID.test(r.botId) && typeof r.actionId === "string" &&
          r.actionId.length > 0 && r.actionId.length <= 160 &&
          Number.isSafeInteger(r.at)))) ||
      row.deferred.length > 200 || row.attempts.length > 5000 ||
      row.outputs.length > 500 ||
      !row.primary.every((p) => ID.test(p.botId) &&
        (p.accountId === null || ID.test(p.accountId)) &&
        typeof p.legacyHumanExempt === "boolean") ||
      !row.attempts.every((a) => ID.test(a.botId) && ID.test(a.chatId) &&
        ID.test(a.messageId) && Number.isSafeInteger(a.at) &&
        typeof a.allowed === "boolean") ||
      !row.outputs.every((o) => ID.test(o.botId) &&
        Number.isSafeInteger(o.sequence) && o.sequence > 0 &&
        Number.isSafeInteger(o.segments) && o.segments > 0 &&
        Number.isSafeInteger(o.at)) ||
      !row.deferred.every((d) => ID.test(d.botId) && ID.test(d.chatId) &&
        ID.test(d.messageId) && ID.test(d.latestMessageId) &&
        typeof d.conversationId === "string" &&
        Number.isSafeInteger(d.dueAt) &&
        ["pending", "dispatching", "uncertain"].includes(d.state))) {
      throw new Error("Invalid external DM policy; automatic turns stopped");
    }
    return row;
  }
  private async write(state: State) {
    state.attempts = state.attempts.slice(-5000);
    state.outputs = state.outputs.slice(-500);
    state.reactions = (state.reactions ?? []).filter((r) =>
      r.at > this.now() - RECEIPT_RETENTION).slice(-5000);
    await Deno.mkdir(this.path, { recursive: true });
    const tmp = `${this.filename}.${crypto.randomUUID()}.tmp`;
    try {
      await Deno.writeTextFile(tmp, JSON.stringify(state) + "\n");
      await Deno.rename(tmp, this.filename);
    } finally {
      await Deno.remove(tmp).catch((e) => {
        if (!(e instanceof Deno.errors.NotFound)) throw e;
      });
    }
  }
  async configure(config: DmLimits) {
    if (!valid(config)) throw new Error("Invalid external DM limits: sender 1–120, installation 1–500, text 1–500, reactions 1–120; sender cannot exceed installation");
    await this.exclusive(async () => {
      const state = await this.read(); state.config = { ...config };
      await this.write(state);
    });
  }
  async primary(botId: string, humanIds: string[]): Promise<{ accountId: string | null; legacyHumanExempt: boolean }> {
    return await this.exclusive(async () => {
      const state = await this.read();
      let row = state.primary.find((p) => p.botId === botId);
      if (!row) {
        row = { botId, accountId: humanIds.length === 1 ? humanIds[0] : null,
          legacyHumanExempt: humanIds.length > 1 };
        state.primary.push(row); await this.write(state);
      } else if (!row.explicit && row.accountId === null &&
        !row.legacyHumanExempt && humanIds.length === 1) {
        row.accountId = humanIds[0]; await this.write(state);
      }
      return { accountId: row.accountId, legacyHumanExempt: row.legacyHumanExempt };
    });
  }
  async setPrimary(botId: string, accountId: string | null, approvedHumanIds: string[]) {
    if (!ID.test(botId) || (accountId !== null &&
      (!ID.test(accountId) || !approvedHumanIds.includes(accountId)))) {
      throw new Error("Select an approved human DM");
    }
    await this.exclusive(async () => {
      const state = await this.read();
      state.primary = state.primary.filter((p) => p.botId !== botId);
      state.primary.push({ botId, accountId, legacyHumanExempt: false,
        explicit: true });
      await this.write(state);
    });
  }
  async exempt(botId: string, chatId: string, isBot: boolean,
    humanIds: string[]): Promise<boolean> {
    if (isBot) return false;
    const row = await this.primary(botId, humanIds);
    return row.accountId === chatId || row.legacyHumanExempt;
  }
  private nextEligible(state: State, botId: string, chatId: string, now: number) {
    const active = state.attempts.filter((a) => a.allowed && a.botId === botId &&
      a.at > now - HOUR).sort((a, b) => a.at - b.at);
    const peer = active.filter((a) => a.chatId === chatId);
    return Math.max(peer.length >= state.config.senderHourlyLimit
      ? peer[0].at + HOUR : now,
      active.length >= state.config.installationHourlyLimit
        ? active[0].at + HOUR : now);
  }
  /** Called only after a host receipt was recorded or found as a duplicate. */
  async admit(botId: string, chatId: string, conversationId: string,
    messageId: string): Promise<"run" | "deferred" | "duplicate"> {
    return await this.exclusive(async () => {
      const state = await this.read(); const now = this.now();
      state.attempts = state.attempts.filter((a) => a.at > now - RECEIPT_RETENTION);
      const prior = state.attempts.find((a) => a.botId === botId &&
        a.chatId === chatId && a.messageId === messageId);
      if (prior) return "duplicate";
      let pending = state.deferred.find((d) => d.botId === botId && d.chatId === chatId);
      if (pending && pending.conversationId !== conversationId) {
        state.deferred = state.deferred.filter((d) => d !== pending);
        pending = undefined;
      }
      const dueAt = this.nextEligible(state, botId, chatId, now);
      const run = !pending || pending.state === "pending"
        ? dueAt <= now : false;
      if (pending) {
        pending.latestMessageId = messageId;
        if (pending.state === "pending") pending.dueAt = dueAt;
      }
      if (!run) {
        if (!pending) {
          if (state.deferred.length >= 200) throw new Error("External DM deferred capacity full");
          state.deferred.push({ botId, chatId, conversationId,
            messageId, latestMessageId: messageId, dueAt, state: "pending" });
        }
        state.attempts.push({ botId, chatId, messageId, at: now, allowed: false });
        await this.write(state); return "deferred";
      }
      state.attempts.push({ botId, chatId, messageId, at: now, allowed: true });
      if (pending) {
        pending.messageId = messageId; pending.latestMessageId = messageId;
        pending.state = "dispatching"; pending.dueAt = now;
      } else state.deferred.push({ botId, chatId, conversationId,
        messageId, latestMessageId: messageId, dueAt: now, state: "dispatching" });
      await this.write(state); return "run";
    });
  }
  async finish(botId: string, chatId: string, messageId: string,
    outcome: string) {
    await this.exclusive(async () => {
      const state = await this.read();
      const row = state.deferred.find((d) => d.botId === botId &&
        d.chatId === chatId && d.messageId === messageId);
      if (!row) return;
      if (outcome === "completed" || outcome === "superseded" ||
        outcome === "duplicate" || outcome === "ignored") {
        if (row.latestMessageId === messageId) {
          state.deferred = state.deferred.filter((d) => d !== row);
        } else {
          row.messageId = row.latestMessageId;
          row.state = "pending";
          row.dueAt = this.nextEligible(state, botId, chatId, this.now());
        }
      } else { row.state = "uncertain"; row.reason = "Turn outcome needs owner review"; }
      await this.write(state);
    });
  }
  /** Owner may cancel only an unclaimed opportunity for the selected binding. */
  async discardPending(botId: string, chatId: string,
    conversationId: string): Promise<boolean> {
    return await this.exclusive(async () => {
      const state = await this.read();
      const row = state.deferred.find((d) => d.botId === botId &&
        d.chatId === chatId && d.conversationId === conversationId);
      if (!row) return false;
      if (row.state !== "pending") {
        throw new Error("This reply has already started or needs owner review");
      }
      state.deferred = state.deferred.filter((d) => d !== row);
      await this.write(state);
      return true;
    });
  }
  /** Owner review settles the host first, then releases one coalesced opportunity. */
  async recoverInterrupted(
    botId: string, chatId: string, conversationId: string,
    messageId: string, latestMessageId: string,
    host: PsycherosExternalConversationService,
  ): Promise<{ reconciled: boolean; coalesced: number; pending: boolean }> {
    if (!ID.test(botId) || !ID.test(chatId) || !ID.test(messageId) ||
      !ID.test(latestMessageId) || !conversationId ||
      !host.getTelegramDmTurnReview ||
      !host.reconcileTelegramDmInterruptedTurn) {
      throw new Error("Compatible private turn review service unavailable");
    }
    return await this.exclusive(async () => {
      const state = await this.read();
      const row = state.deferred.find((d) => d.botId === botId &&
        d.chatId === chatId && d.conversationId === conversationId);
      const review = await host.getTelegramDmTurnReview!(
        { botId, chatId }, messageId, latestMessageId);
      if (review.conversationId !== conversationId) {
        throw new Error("Private DM binding changed; reload review");
      }
      if (!row) {
        if (review.state === "superseded" || review.state === "completed") {
          return { reconciled: false, coalesced: 0, pending: false };
        }
        throw new Error("Deferred private turn changed; reload review");
      }
      if (row.state === "pending" && row.messageId === latestMessageId &&
        (review.state === "superseded" || review.state === "completed")) {
        return { reconciled: false, coalesced: 0, pending: true };
      }
      if (row.state !== "uncertain" || row.messageId !== messageId ||
        row.latestMessageId !== latestMessageId || !review.canClose) {
        throw new Error("Private turn or latest input changed; review again");
      }
      const binding = (await host.listTelegramDmSettings?.(botId))?.bindings.find(
        (b) => b.botId === botId && b.chatId === chatId);
      if (!binding || binding.conversationId !== conversationId ||
        !binding.enabled || binding.participation !== "active") {
        throw new Error("Authorized private DM binding changed");
      }
      const result = await host.reconcileTelegramDmInterruptedTurn!(
        { botId, chatId }, messageId, latestMessageId, conversationId);
      if (latestMessageId === messageId) {
        state.deferred = state.deferred.filter((d) => d !== row);
      } else {
        row.messageId = latestMessageId;
        row.state = "pending";
        row.dueAt = this.nextEligible(state, botId, chatId, this.now());
        delete row.reason;
      }
      await this.write(state);
      return { ...result, pending: latestMessageId !== messageId };
    });
  }
  async dispatch(botId: string, chatId: string, messageId: string,
    host: PsycherosExternalConversationService) {
    try {
      const result = await host.requestTelegramDmTurn!({ botId, chatId, messageId });
      await this.finish(botId, chatId, messageId, result.state);
    } catch {
      await this.finish(botId, chatId, messageId, "uncertain");
    }
  }
  private async claimDeferred(botId: string, chatId: string,
    unmetered: boolean): Promise<string | null> {
    return await this.exclusive(async () => {
      const state = await this.read(); const now = this.now();
      const row = state.deferred.find((d) => d.botId === botId &&
        d.chatId === chatId && d.state === "pending");
      if (!row) return null;
      state.attempts = state.attempts.filter((a) => a.at > now - RECEIPT_RETENTION);
      const due = this.nextEligible(state, botId, chatId, now);
      row.dueAt = due;
      if (!unmetered && due > now) { await this.write(state); return null; }
      const messageId = row.latestMessageId;
      if (!unmetered) {
        const prior = state.attempts.find((a) => a.botId === botId &&
          a.chatId === chatId && a.messageId === messageId);
        if (prior) { prior.allowed = true; prior.at = now; }
        else state.attempts.push({ botId, chatId, messageId,
          at: now, allowed: true });
      }
      row.messageId = messageId; row.state = "dispatching";
      await this.write(state);
      return messageId;
    });
  }
  /** One scheduler step, with binding and authorization rechecked by the host. */
  async runDue(botId: string, host: PsycherosExternalConversationService,
    authorized: (chatId: string) => Promise<boolean>,
    exempt: (chatId: string) => Promise<boolean> = async () => false,
  ): Promise<"idle" | "ran" | "uncertain"> {
    const candidates = await this.exclusive(async () => {
      const state = await this.read();
      let changed = false;
      for (const row of state.deferred.filter((d) => d.botId === botId &&
        d.state === "pending")) {
        const due = this.nextEligible(state, botId, row.chatId, this.now());
        if (due !== row.dueAt) { row.dueAt = due; changed = true; }
      }
      if (changed) await this.write(state);
      return state.deferred.filter((d) => d.botId === botId &&
        d.state !== "uncertain");
    });
    for (const pending of candidates) {
      const binding = (await host.listTelegramDmSettings?.(botId))?.bindings.find((b) =>
        b.chatId === pending.chatId);
      if (!binding || binding.conversationId !== pending.conversationId) {
        await this.finish(botId, pending.chatId, pending.messageId, "superseded");
        return "ran";
      }
      if (!binding.enabled || binding.participation !== "active" ||
        !await authorized(pending.chatId)) continue;
      if (pending.state === "dispatching") {
        const status = await host.getTelegramDmTurnState?.({ botId,
          chatId: pending.chatId, messageId: pending.messageId });
        if (status === "completed" || status === "superseded" ||
          status === "uncertain") {
          await this.finish(botId, pending.chatId, pending.messageId, status);
          return "ran";
        }
        if (status !== "missing") {
          await this.finish(botId, pending.chatId, pending.messageId,
            "uncertain");
          return "uncertain";
        }
        // The host confirms a crash occurred before any turn claim.
        await this.dispatch(botId, pending.chatId, pending.messageId, host);
        return "ran";
      }
      const unmetered = await exempt(pending.chatId);
      if (!unmetered && pending.dueAt > this.now()) continue;
      const messageId = await this.claimDeferred(botId,
        pending.chatId, unmetered);
      if (messageId) {
        await this.dispatch(botId, pending.chatId, messageId, host);
        return "ran";
      }
    }
    return "idle";
  }
  async reserveOutput(botId: string, sequence: number, segments: number) {
    return await this.exclusive(async () => {
      const state = await this.read(); const now = this.now();
      state.outputs = state.outputs.filter((o) => o.at > now - HOUR);
      if (state.outputs.some((o) => o.botId === botId && o.sequence === sequence)) return true;
      const used = state.outputs.filter((o) => o.botId === botId)
        .reduce((n, o) => n + o.segments, 0);
      if (used + segments > state.config.outboundSegmentsHourlyLimit) return false;
      state.outputs.push({ botId, sequence, segments, at: now });
      await this.write(state); return true;
    });
  }
  async reserveReaction(botId: string, actionId: string): Promise<boolean> {
    if (!ID.test(botId) || !actionId || actionId.length > 160) {
      throw new Error("Invalid DM reaction reservation");
    }
    return await this.exclusive(async () => {
      const state = await this.read(); const now = this.now();
      state.reactions ??= [];
      if (state.reactions.some((r) => r.botId === botId &&
        r.actionId === actionId)) return true;
      const used = state.reactions.filter((r) => r.botId === botId &&
        r.at > now - HOUR).length;
      if (used >= state.config.reactionHourlyLimit) return false;
      state.reactions.push({ botId, actionId, at: now });
      await this.write(state);
      return true;
    });
  }
  async status(botId: string) {
    return await this.exclusive(async () => {
      const state = await this.read();
      return { config: state.config, primary: state.primary.find((p) => p.botId === botId),
        deferred: state.deferred.filter((d) => d.botId === botId),
        attempts: state.attempts.filter((a) => a.botId === botId &&
          a.allowed && a.at > this.now() - HOUR).length,
        outboundSegments: state.outputs.filter((o) => o.botId === botId &&
          o.at > this.now() - HOUR).reduce((n, o) => n + o.segments, 0),
        reactions: (state.reactions ?? []).filter((r) => r.botId === botId &&
          r.at > this.now() - HOUR).length,
        outboundNextEligibleAt: state.outputs.filter((o) => o.botId === botId &&
          o.at > this.now() - HOUR).sort((a, b) => a.at - b.at)[0]?.at + HOUR || null };
    });
  }
}
const instances = new Map<string, PrivateDmPolicy>();
export function privateDmPolicy(path: string): PrivateDmPolicy {
  let instance = instances.get(path);
  if (!instance) { instance = new PrivateDmPolicy(path); instances.set(path, instance); }
  return instance;
}
