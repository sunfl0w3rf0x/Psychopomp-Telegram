import type { TelegramText } from "./telegram.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";
import { privateDmPolicy } from "./private-dm-policy.ts";

const RETENTION_SECONDS = 14 * 24 * 60 * 60;
const MAX_KNOCKS = 100;
const MAX_PREVIEW = 8192;
const ID = /^[1-9][0-9]*$/;

export interface PrivateContact {
  botId: string;
  accountId: string;
  kind: "bot";
  state: "approved" | "paused" | "revoked" | "releasing";
  label: string;
  username?: string;
  displayName: string;
  notes: string;
  verified: boolean;
  reachable: boolean;
  routeBlocked?: boolean;
}

export interface PendingKnock {
  botId: string;
  accountId: string;
  chatId: string;
  messageId: string;
  senderName: string;
  username?: string;
  sentAt: number;
  text: string;
  state: "pending" | "releasing" | "rejected";
}

interface State {
  version: 1;
  contacts: PrivateContact[];
  knocks: PendingKnock[];
  attempts?: Array<{ botId: string; accountId: string; messageId: string;
    at: number; allowed: boolean }>;
  hardStops?: Array<{ botId: string; accountId: string }>;
  intents?: Array<{ botId: string; accountId: string; toolCallId: string;
    sourceConversationId: string; content: string;
    state: "waiting" | "probe-queued" | "queued" | "blocked" }>;
}

/** Plugin-owned authorization and bounded pre-approval content. */
export class PrivateContacts {
  private queue = Promise.resolve();
  constructor(private readonly statePath: string, private readonly now = () =>
    Math.floor(Date.now() / 1000)) {}

  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolve) => release = resolve);
    await previous;
    try { return await fn(); } finally { release(); }
  }

  private get path(): string { return `${this.statePath}/private-contacts.json`; }

  private async read(): Promise<State> {
    let value: unknown;
    try { value = JSON.parse(await Deno.readTextFile(this.path)); }
    catch (error) {
      if (error instanceof Deno.errors.NotFound) {
        return { version: 1, contacts: [], knocks: [], attempts: [],
          hardStops: [], intents: [] };
      }
      throw error;
    }
    const state = value as State;
    if (state?.version !== 1 || !Array.isArray(state.contacts) ||
      !Array.isArray(state.knocks) || state.knocks.length > MAX_KNOCKS ||
      (state.attempts !== undefined && !Array.isArray(state.attempts)) ||
      (state.hardStops !== undefined && !Array.isArray(state.hardStops)) ||
      (state.intents !== undefined && !Array.isArray(state.intents)) ||
      (state.intents?.length ?? 0) > 100 ||
      !(state.attempts ?? []).every((a) => ID.test(a.botId) &&
        ID.test(a.accountId) && ID.test(a.messageId) &&
        Number.isSafeInteger(a.at) && typeof a.allowed === "boolean") ||
      !(state.hardStops ?? []).every((s) => ID.test(s.botId) &&
        ID.test(s.accountId)) ||
      !state.contacts.every((c) => ID.test(c.botId) && ID.test(c.accountId) &&
        c.kind === "bot" && typeof c.verified === "boolean" &&
        ["approved", "paused", "revoked", "releasing"].includes(c.state)) ||
      !state.knocks.every((k) => ID.test(k.botId) && ID.test(k.accountId) &&
        k.chatId === k.accountId && ID.test(k.messageId) &&
        typeof k.text === "string" && k.text.length <= MAX_PREVIEW &&
        ["pending", "releasing", "rejected"].includes(k.state)) ||
      !(state.intents ?? []).every((i) => ID.test(i.botId) &&
        ID.test(i.accountId) && i.toolCallId.length > 0 &&
        i.toolCallId.length <= 160 && i.content.length <= 8192 &&
        ["waiting", "probe-queued", "queued", "blocked"].includes(i.state))) {
      throw new Error("Invalid private contact state; private bot DMs stopped");
    }
    return state;
  }

  private async write(state: State): Promise<void> {
    await Deno.mkdir(this.statePath, { recursive: true });
    const temporary = `${this.path}.${crypto.randomUUID()}.tmp`;
    try {
      await Deno.writeTextFile(temporary, JSON.stringify(state, null, 2) + "\n");
      await Deno.rename(temporary, this.path);
    } finally {
      await Deno.remove(temporary).catch((error) => {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      });
    }
  }

  async list(botId: string): Promise<{ contacts: PrivateContact[];
    knocks: PendingKnock[];
    outboundPending: Array<{ accountId: string; state: string }> }> {
    return await this.exclusive(async () => {
      const state = await this.read();
      return {
        contacts: state.contacts.filter((c) => c.botId === botId),
        knocks: state.knocks.filter((k) => k.botId === botId &&
          k.state !== "rejected" && k.sentAt + RETENTION_SECONDS > this.now()),
        outboundPending: (state.intents ?? []).filter((i) =>
          i.botId === botId && i.state !== "queued").map((i) =>
          ({ accountId: i.accountId, state: i.state })),
      };
    });
  }

  /** Owner-supplied ID is the authorization key; username is an unverified route. */
  async addOutbound(botId: string, accountId: string, username: string,
    label: string): Promise<void> {
    if (!ID.test(botId) || !ID.test(accountId) ||
      !/^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username) ||
      !label.trim() || label.length > 120) {
      throw new Error("Invalid outbound bot contact");
    }
    await this.exclusive(async () => {
      const state = await this.read();
      if (state.contacts.some((c) => c.botId === botId &&
        c.accountId === accountId)) throw new Error("Contact already exists");
      state.contacts.push({ botId, accountId, kind: "bot", state: "approved",
        label: label.trim(), username: username.slice(1), displayName: label.trim(),
        notes: "", verified: false, reachable: false });
      await this.write(state);
    });
  }

  async allowedDelivery(botId: string, accountId: string): Promise<boolean> {
    return await this.exclusive(async () => {
      const contact = (await this.read()).contacts.find((c) =>
        c.botId === botId && c.accountId === accountId);
      return !contact || (contact.state === "approved" &&
        contact.verified && contact.reachable);
    });
  }

  async allowedProbe(botId: string, accountId: string,
    username: string): Promise<boolean> {
    return await this.exclusive(async () => {
      const contact = (await this.read()).contacts.find((c) =>
        c.botId === botId && c.accountId === accountId);
      return !!contact && contact.state === "approved" &&
        !contact.verified && !contact.routeBlocked &&
        `@${contact.username}`.toLowerCase() ===
          username.toLowerCase();
    });
  }

  /** The tool persists content before a neutral probe or destination enqueue. */
  async queueIntent(input: {
    botId: string; accountId: string; sourceConversationId: string;
    toolCallId: string; content: string;
  }, host: PsycherosExternalConversationService): Promise<"queued" | "verification-pending"> {
    if (!ID.test(input.botId) || !ID.test(input.accountId) ||
      !input.sourceConversationId || !input.toolCallId ||
      input.toolCallId.length > 160 || !input.content.trim() ||
      input.content.length > 8192) throw new Error("Invalid Telegram DM intent");
    return await this.exclusive(async () => {
      const state = await this.read();
      const contact = state.contacts.find((c) => c.botId === input.botId &&
        c.accountId === input.accountId);
      if (!contact || contact.state !== "approved") {
        throw new Error("Recipient is not an approved private contact");
      }
      if (contact.routeBlocked) {
        throw new Error("Recipient route mismatched the approved ID; owner review needed");
      }
      state.intents ??= [];
      let intent = state.intents.find((i) => i.toolCallId === input.toolCallId);
      if (intent && (intent.botId !== input.botId ||
        intent.accountId !== input.accountId ||
        intent.content !== input.content ||
        intent.sourceConversationId !== input.sourceConversationId)) {
        throw new Error("Conflicting Telegram DM tool replay");
      }
      if (!intent) {
        if (state.intents.length >= 100) {
          throw new Error("Private outbound queue full; owner review needed");
        }
        intent = { ...input, state: "waiting" };
        state.intents.push(intent);
        await this.write(state);
      }
      if (intent.state === "blocked") {
        throw new Error("Recipient verification failed; owner review needed");
      }
      if (contact.verified && contact.reachable) {
        await this.enqueueVerified(state, contact, intent, host);
        return "queued";
      }
      if (!contact.username || !host.queueTelegramContactProbe) {
        throw new Error("Verified Telegram route unavailable");
      }
      const first = state.intents.find((i) => i.botId === input.botId &&
        i.accountId === input.accountId &&
        (i.state === "waiting" || i.state === "probe-queued"));
      if (first === intent || !first?.state.includes("probe")) {
        await host.queueTelegramContactProbe({
          botId: input.botId, expectedChatId: input.accountId,
          username: `@${contact.username}`,
          sourceConversationId: first!.sourceConversationId,
          toolCallId: first!.toolCallId,
        });
        first!.state = "probe-queued";
        await this.write(state);
      }
      return "verification-pending";
    });
  }

  private async enqueueVerified(state: State, contact: PrivateContact,
    intent: NonNullable<State["intents"]>[number],
    host: PsycherosExternalConversationService): Promise<void> {
    if (intent.state === "queued") return;
    if (!host.enableTelegramDm || !host.setTelegramDmParticipation ||
      !host.queueTelegramDmToolMessage) {
      throw new Error("Compatible host destination DM service unavailable");
    }
    const key = { botId: contact.botId, chatId: contact.accountId };
    await host.enableTelegramDm(key, { title: `Telegram DM · ${contact.label}` });
    await host.setTelegramDmParticipation(key, "active");
    await host.queueTelegramDmToolMessage({
      botId: contact.botId, chatId: contact.accountId,
      toolCallId: intent.toolCallId, content: intent.content,
    });
    state.intents = state.intents?.filter((row) => row !== intent);
    await this.write(state);
  }

  /** Host receipts survive a crash between Telegram acceptance and local state. */
  async reconcileProbes(botId: string,
    host: PsycherosExternalConversationService): Promise<void> {
    if (!host.listTelegramContactProbeReceipts) return;
    const pendingIds = await this.exclusive(async () =>
      ((await this.read()).intents ?? []).filter((i) =>
        i.botId === botId && i.state !== "blocked")
        .map((i) => i.toolCallId));
    const receipts = pendingIds.length
      ? await host.listTelegramContactProbeReceipts(botId, pendingIds)
      : [];
    await this.exclusive(async () => {
      const state = await this.read();
      state.intents ??= [];
      for (const receipt of receipts) {
        const intent = state.intents.find((i) => i.toolCallId === receipt.toolCallId);
        if (!intent || intent.state === "blocked" || intent.botId !== botId ||
          intent.accountId !== receipt.expectedChatId) continue;
        const contact = state.contacts.find((c) => c.botId === botId &&
          c.accountId === intent.accountId);
        if (!contact || contact.state !== "approved") continue;
        if (receipt.acceptedChatId !== receipt.expectedChatId) {
          contact.routeBlocked = true;
          for (const waiting of state.intents.filter((i) =>
            i.botId === botId && i.accountId === contact.accountId &&
            i.state !== "queued")) {
            waiting.state = "blocked";
            waiting.content = "";
          }
          await this.write(state);
          continue;
        }
        contact.verified = true;
        contact.reachable = true;
        contact.routeBlocked = false;
        await this.write(state);
      }
      for (const contact of state.contacts.filter((c) =>
        c.botId === botId && c.state === "approved" && !c.verified &&
        !c.routeBlocked)) {
        const first = state.intents.find((i) => i.botId === botId &&
          i.accountId === contact.accountId &&
          (i.state === "waiting" || i.state === "probe-queued"));
        if (first && contact.username && host.queueTelegramContactProbe) {
          await host.queueTelegramContactProbe({ botId,
            expectedChatId: contact.accountId,
            username: `@${contact.username}`,
            sourceConversationId: first.sourceConversationId,
            toolCallId: first.toolCallId });
          first.state = "probe-queued";
          await this.write(state);
        }
      }
      for (const intent of state.intents) {
        const contact = state.contacts.find((c) => c.botId === botId &&
          c.accountId === intent.accountId && c.state === "approved" &&
          c.verified && c.reachable);
        if (contact && intent.state !== "blocked") {
          await this.enqueueVerified(state, contact, intent, host);
        }
      }
    });
  }

  /** An authoritative private update can identify the sender, never a username alone. */
  async receive(message: TelegramText,
    host: (message: TelegramText, turnAllowed: boolean) => Promise<void>): Promise<void> {
    if (!message.senderIsBot || message.senderId !== message.chatId ||
      !ID.test(message.botId) || !ID.test(message.chatId) ||
      !ID.test(message.messageId) || !Number.isSafeInteger(message.sentAt) ||
      !message.text || message.text.length > MAX_PREVIEW) return;
    await this.exclusive(async () => {
      const state = await this.read();
      const contact = state.contacts.find((c) =>
        c.botId === message.botId && c.accountId === message.senderId);
      if (contact?.state === "approved" || contact?.state === "paused") {
        // Hold the local lock across host intake so a concurrent owner revoke
        // cannot race between the authorization check and recording.
        contact.verified = true;
        contact.reachable = true;
        contact.routeBlocked = false;
        await this.write(state);
        await host(message, contact.state === "approved");
        contact.displayName = message.senderName.slice(0, 120);
        contact.username = message.senderUsername?.slice(0, 64);
        await this.write(state);
        return;
      }
      if (contact) return;
      state.knocks = state.knocks.filter((k) =>
        k.sentAt + RETENTION_SECONDS > this.now());
      const existing = state.knocks.find((k) =>
        k.botId === message.botId && k.accountId === message.senderId);
      if (existing) return; // The first message is the only response opportunity.
      if (state.knocks.length >= MAX_KNOCKS) return;
      state.knocks.push({
        botId: message.botId,
        accountId: message.senderId,
        chatId: message.chatId,
        messageId: message.messageId,
        senderName: message.senderName.slice(0, 120),
        username: message.senderUsername?.slice(0, 64),
        sentAt: message.sentAt,
        text: message.text.slice(0, MAX_PREVIEW),
        state: "pending",
      });
      await this.write(state);
    });
  }

  /** The original receipt and author survive each retry boundary. */
  async approve(botId: string, accountId: string,
    host: PsycherosExternalConversationService): Promise<void> {
    if (!ID.test(botId) || !ID.test(accountId)) throw new Error("Invalid account ID");
    if (!host.enableTelegramDm || !host.setTelegramDmParticipation ||
      !host.requestTelegramDmTurn || !host.setTelegramDmEnabled) {
      throw new Error("Compatible host DM service unavailable");
    }
    await this.exclusive(async () => {
      const state = await this.read();
      const knock = state.knocks.find((k) =>
        k.botId === botId && k.accountId === accountId);
      if (!knock || knock.state === "rejected" ||
        knock.sentAt + RETENTION_SECONDS <= this.now()) {
        throw new Error("Pending request unavailable or expired");
      }
      let contact = state.contacts.find((c) =>
        c.botId === botId && c.accountId === accountId);
      if (contact && contact.state !== "releasing" &&
        contact.state !== "approved") throw new Error("Contact is not pending");
      if (!contact) {
        contact = {
          botId, accountId, kind: "bot", state: "releasing",
          label: knock.senderName, displayName: knock.senderName,
          username: knock.username, notes: "", verified: true, reachable: true,
        };
        state.contacts.push(contact);
      }
      knock.state = "releasing";
      await this.write(state);
      const key = { botId, chatId: accountId };
      await host.enableTelegramDm!(key, { title: `Telegram DM · ${contact.label}` });
      await host.setTelegramDmParticipation!(key, "active");
      const result = await host.recordTelegramDm({
        botId, chatId: knock.chatId, messageId: knock.messageId,
        senderId: accountId, senderName: knock.senderName,
        senderIsBot: true, sentAt: knock.sentAt, text: knock.text,
      });
      if (result.status === "ignored") {
        throw new Error(`Host refused retained message: ${result.reason}`);
      }
      const policy = privateDmPolicy(this.statePath);
      const admission = await policy.admit(botId, accountId,
        result.conversationId!, knock.messageId);
      if (admission === "run") {
        await policy.dispatch(botId, accountId, knock.messageId, host);
      }
      contact.state = "approved";
      state.knocks = state.knocks.filter((k) => k !== knock);
      await this.write(state);
    });
  }

  async reject(botId: string, accountId: string): Promise<void> {
    await this.exclusive(async () => {
      const state = await this.read();
      const knock = state.knocks.find((k) =>
        k.botId === botId && k.accountId === accountId && k.state === "pending");
      if (!knock) throw new Error("Pending request unavailable");
      knock.state = "rejected";
      knock.text = "";
      await this.write(state);
    });
  }

  async update(botId: string, accountId: string, label: string,
    notes: string): Promise<void> {
    if (!ID.test(botId) || !ID.test(accountId) ||
      label.trim().length < 1 || label.length > 120 || notes.length > 500) {
      throw new Error("Invalid contact details");
    }
    await this.exclusive(async () => {
      const state = await this.read();
      const contact = state.contacts.find((c) =>
        c.botId === botId && c.accountId === accountId);
      if (!contact) throw new Error("Contact unavailable");
      contact.label = label.trim();
      contact.notes = notes.trim();
      await this.write(state);
    });
  }

  /** An owner may correct an unverified route; old held text stays blocked. */
  async updateRoute(botId: string, accountId: string,
    username: string): Promise<void> {
    if (!ID.test(botId) || !ID.test(accountId) ||
      !/^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username)) {
      throw new Error("Invalid bot username route");
    }
    await this.exclusive(async () => {
      const state = await this.read();
      const contact = state.contacts.find((c) => c.botId === botId &&
        c.accountId === accountId && !c.verified);
      if (!contact) throw new Error("Only an unverified route can be changed");
      contact.username = username.slice(1);
      contact.routeBlocked = false;
      for (const intent of state.intents ?? []) {
        if (intent.botId === botId && intent.accountId === accountId &&
          intent.state !== "queued") {
          intent.state = "blocked";
          intent.content = "";
        }
      }
      await this.write(state);
    });
  }

  async discardHeld(botId: string, accountId: string): Promise<void> {
    if (!ID.test(botId) || !ID.test(accountId)) throw new Error("Invalid contact ID");
    await this.exclusive(async () => {
      const state = await this.read();
      state.intents = (state.intents ?? []).filter((i) =>
        i.botId !== botId || i.accountId !== accountId);
      await this.write(state);
    });
  }

  /** Upgrade RC.8's disabled pause to an authorized, listen-only binding. */
  async reconcilePausedBindings(botId: string,
    host: PsycherosExternalConversationService): Promise<void> {
    await this.exclusive(async () => {
      const state = await this.read();
      const paused = state.contacts.filter((c) =>
        c.botId === botId && c.state === "paused");
      if (paused.length && (!host.setTelegramDmParticipation ||
        !host.setTelegramDmEnabled)) {
        throw new Error("Compatible host DM pause service unavailable");
      }
      const bindings = (await host.listTelegramDmSettings?.(botId))?.bindings;
      for (const contact of paused) {
        // A preapproved outbound contact may have no conversation yet.
        if (bindings && !bindings.some((b) => b.chatId === contact.accountId)) continue;
        const key = { botId, chatId: contact.accountId };
        await host.setTelegramDmParticipation!(key, "observe-only");
        await host.setTelegramDmEnabled!(key, true);
      }
    });
  }

  async setState(botId: string, accountId: string,
    desired: "approved" | "paused" | "revoked",
    host: PsycherosExternalConversationService): Promise<void> {
    await this.exclusive(async () => {
      const state = await this.read();
      const contact = state.contacts.find((c) =>
        c.botId === botId && c.accountId === accountId);
      if (!contact || contact.state === "releasing") {
        throw new Error("Contact unavailable");
      }
      if (!host.setTelegramDmEnabled || !host.setTelegramDmParticipation) {
        throw new Error("Compatible host DM service unavailable");
      }
      const binding = (await host.listTelegramDmSettings?.(botId))?.bindings
        .find((row) => row.chatId === accountId);
      if (desired === "approved") {
        if (contact.state === "revoked") {
          throw new Error("Revoked contact requires a new verified request");
        }
        if (binding || !host.listTelegramDmSettings) {
          await host.setTelegramDmEnabled({ botId, chatId: accountId }, true);
          await host.setTelegramDmParticipation({ botId, chatId: accountId }, "active");
        }
      } else if (desired === "paused") {
        // Observe Only retains authorized intake/history, while the host
        // blocks model turns and outgoing delivery for this binding.
        if (binding || !host.listTelegramDmSettings) {
          await host.setTelegramDmParticipation(
            { botId, chatId: accountId }, "observe-only");
          await host.setTelegramDmEnabled({ botId, chatId: accountId }, true);
        }
      } else {
        if (binding || !host.listTelegramDmSettings) {
          await host.setTelegramDmEnabled({ botId, chatId: accountId }, false);
        }
        for (const intent of state.intents ?? []) {
          if (intent.botId === botId && intent.accountId === accountId &&
            intent.state !== "queued") {
            intent.state = "blocked";
            intent.content = "";
          }
        }
      }
      contact.state = desired;
      await this.write(state);
    });
  }
}

const instances = new Map<string, PrivateContacts>();
export function privateContacts(statePath: string): PrivateContacts {
  let instance = instances.get(statePath);
  if (!instance) {
    instance = new PrivateContacts(statePath);
    instances.set(statePath, instance);
  }
  return instance;
}
