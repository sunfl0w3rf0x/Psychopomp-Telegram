import { join } from "node:path";

const WINDOW_MS = 60 * 60 * 1000;
const PATH_NAME = "group-turn-limits.json";

export interface GroupTurnAdmission {
  botId: string;
  chatId: string;
  topicId: string;
  senderId: string;
}

export interface GroupSafetyConfig {
  senderHourlyLimit: number;
  installationHourlyLimit: number;
  outboundSegmentsHourlyLimit: number;
  reactionHourlyLimit: number;
}

interface Attempt {
  at: number;
  botId: string;
  senderId: string;
}
interface Hold extends GroupTurnAdmission {
  at: number;
  reason: "sender" | "installation";
}
interface OutputAttempt {
  at: number;
  botId: string;
  sequence: number;
  segments: number;
}
interface OutputHold {
  at: number;
  botId: string;
  chatId: string;
  topicId: string;
  sequence: number;
  segments: number;
}
interface ReactionAttempt {
  at: number;
  botId: string;
  actionId: string;
}
interface State {
  version: 1;
  config: GroupSafetyConfig;
  attempts: Attempt[];
  holds: Hold[];
  outputAttempts: OutputAttempt[];
  outputHolds: OutputHold[];
  reactionAttempts: ReactionAttempt[];
}

const defaults: GroupSafetyConfig = {
  senderHourlyLimit: 12,
  installationHourlyLimit: 60,
  outboundSegmentsHourlyLimit: 120,
  reactionHourlyLimit: 30,
};

function validLimit(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 1 &&
    Number(value) <= 120;
}

function validInstallationLimit(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 1 &&
    Number(value) <= 500;
}

function validId(value: string, signed = false): boolean {
  return (signed ? /^-?[0-9]+$/ : /^[0-9]+$/).test(value);
}

/** One process owns one plugin state directory; serialize its atomic file updates. */
export class GroupTurnLimits {
  private queue = Promise.resolve();
  constructor(
    private statePath: string,
    private now: () => number = Date.now,
  ) {}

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

  private async read(): Promise<State> {
    let raw: unknown;
    try {
      raw = JSON.parse(
        await Deno.readTextFile(join(this.statePath, PATH_NAME)),
      );
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) {
        return {
          version: 1,
          config: { ...defaults },
          attempts: [],
          holds: [],
          outputAttempts: [],
          outputHolds: [],
          reactionAttempts: [],
        };
      }
      throw error;
    }
    const state = raw as Partial<State>;
    if (
      state?.config && state.config.outboundSegmentsHourlyLimit === undefined
    ) {
      state.config.outboundSegmentsHourlyLimit =
        defaults.outboundSegmentsHourlyLimit;
    }
    if (state?.config && state.config.reactionHourlyLimit === undefined) {
      state.config.reactionHourlyLimit = defaults.reactionHourlyLimit;
    }
    state.outputAttempts ??= [];
    state.outputHolds ??= [];
    state.reactionAttempts ??= [];
    if (
      state?.version !== 1 || !validLimit(state.config?.senderHourlyLimit) ||
      !validInstallationLimit(state.config?.installationHourlyLimit) ||
      !Number.isSafeInteger(state.config?.outboundSegmentsHourlyLimit) ||
      Number(state.config?.outboundSegmentsHourlyLimit) < 1 ||
      Number(state.config?.outboundSegmentsHourlyLimit) > 500 ||
      !validLimit(state.config?.reactionHourlyLimit) ||
      state.config.senderHourlyLimit > state.config.installationHourlyLimit ||
      !Array.isArray(state.attempts) || !Array.isArray(state.holds) ||
      !Array.isArray(state.outputAttempts) ||
      !Array.isArray(state.outputHolds) ||
      !Array.isArray(state.reactionAttempts) ||
      !state.attempts.every((entry) =>
        Number.isSafeInteger(entry.at) &&
        validId(entry.botId) && validId(entry.senderId)
      ) ||
      !state.holds.every((entry) =>
        Number.isSafeInteger(entry.at) &&
        validId(entry.botId) && validId(entry.chatId, true) &&
        validId(entry.topicId || "0") && validId(entry.senderId) &&
        ["sender", "installation"].includes(entry.reason)
      ) ||
      !state.outputAttempts.every((entry) =>
        Number.isSafeInteger(entry.at) &&
        validId(entry.botId) && Number.isSafeInteger(entry.sequence) &&
        entry.sequence > 0 && Number.isSafeInteger(entry.segments) &&
        entry.segments > 0
      ) ||
      !state.outputHolds.every((entry) =>
        Number.isSafeInteger(entry.at) &&
        validId(entry.botId) && validId(entry.chatId, true) &&
        validId(entry.topicId || "0") && Number.isSafeInteger(entry.sequence) &&
        entry.sequence > 0 && Number.isSafeInteger(entry.segments) &&
        entry.segments > 0
      ) ||
      !state.reactionAttempts.every((entry) =>
        Number.isSafeInteger(entry.at) && validId(entry.botId) &&
        typeof entry.actionId === "string" && entry.actionId.length > 0 &&
        entry.actionId.length <= 160
      )
    ) {
      throw new Error(
        "Invalid persisted group turn limits; automatic turns stopped",
      );
    }
    return state as State;
  }

  private async write(state: State): Promise<void> {
    await Deno.mkdir(this.statePath, { recursive: true });
    const path = join(this.statePath, PATH_NAME);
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

  async configure(config: GroupSafetyConfig): Promise<void> {
    if (
      !validLimit(config.senderHourlyLimit) ||
      !validInstallationLimit(config.installationHourlyLimit) ||
      !Number.isSafeInteger(config.outboundSegmentsHourlyLimit) ||
      config.outboundSegmentsHourlyLimit < 1 ||
      config.outboundSegmentsHourlyLimit > 500 ||
      !validLimit(config.reactionHourlyLimit) ||
      config.senderHourlyLimit > config.installationHourlyLimit
    ) {
      throw new Error(
        "Invalid group safety limits: sender 1–120, installation 1–500, " +
          "text segments 1–500, reactions 1–120; sender cannot exceed installation",
      );
    }
    await this.exclusive(async () => {
      const state = await this.read();
      state.config = { ...config };
      await this.write(state);
    });
  }

  /** Persist admission before any model or tool effect; a crash may consume capacity. */
  async reserve(claim: GroupTurnAdmission): Promise<boolean> {
    if (
      !validId(claim.botId) || !validId(claim.chatId, true) ||
      !validId(claim.topicId || "0") || !validId(claim.senderId)
    ) {
      throw new Error("Invalid automatic group turn identity");
    }
    return await this.exclusive(async () => {
      const now = this.now();
      if (!Number.isSafeInteger(now)) {
        throw new Error("Invalid scheduler clock");
      }
      const state = await this.read();
      state.attempts = state.attempts.filter((entry) =>
        entry.at > now - WINDOW_MS
      );
      const sender = state.attempts.filter((entry) =>
        entry.botId === claim.botId && entry.senderId === claim.senderId
      ).length;
      const installation = state.attempts.filter((entry) =>
        entry.botId === claim.botId
      ).length;
      const reason = sender >= state.config.senderHourlyLimit
        ? "sender"
        : installation >= state.config.installationHourlyLimit
        ? "installation"
        : null;
      if (reason) {
        state.holds.push({ ...claim, at: now, reason });
        state.holds = state.holds.slice(-100);
      } else {
        state.attempts.push({
          at: now,
          botId: claim.botId,
          senderId: claim.senderId,
        });
      }
      await this.write(state);
      return reason === null;
    });
  }

  /** Reserve all Telegram text parts before claiming the public journal row. */
  async reserveOutput(output: {
    botId: string;
    chatId: string;
    topicId: string;
    sequence: number;
    segments: number;
  }): Promise<boolean> {
    if (
      !validId(output.botId) || !validId(output.chatId, true) ||
      !validId(output.topicId || "0") ||
      !Number.isSafeInteger(output.sequence) ||
      output.sequence < 1 || !Number.isSafeInteger(output.segments) ||
      output.segments < 1
    ) throw new Error("Invalid group output reservation");
    return await this.exclusive(async () => {
      const now = this.now();
      const state = await this.read();
      state.outputAttempts = state.outputAttempts.filter((entry) =>
        entry.at > now - WINDOW_MS
      );
      if (
        state.outputAttempts.some((entry) =>
          entry.botId === output.botId && entry.sequence === output.sequence
        )
      ) {
        return true;
      }
      const used = state.outputAttempts.filter((entry) =>
        entry.botId === output.botId
      ).reduce((total, entry) => total + entry.segments, 0);
      if (used + output.segments > state.config.outboundSegmentsHourlyLimit) {
        if (
          !state.outputHolds.some((entry) =>
            entry.botId === output.botId && entry.sequence === output.sequence
          )
        ) {
          state.outputHolds.push({ ...output, at: now });
          state.outputHolds = state.outputHolds.slice(-100);
        }
        await this.write(state);
        return false;
      }
      state.outputAttempts.push({
        at: now,
        botId: output.botId,
        sequence: output.sequence,
        segments: output.segments,
      });
      state.outputHolds = state.outputHolds.filter((entry) =>
        entry.botId !== output.botId || entry.sequence !== output.sequence
      );
      await this.write(state);
      return true;
    });
  }

  async reserveReaction(botId: string, actionId: string): Promise<boolean> {
    if (!validId(botId) || !actionId || actionId.length > 160) {
      throw new Error("Invalid reaction admission identity");
    }
    return await this.exclusive(async () => {
      const now = this.now();
      const state = await this.read();
      state.reactionAttempts = state.reactionAttempts.filter((entry) =>
        entry.at > now - WINDOW_MS
      );
      if (
        state.reactionAttempts.some((entry) =>
          entry.botId === botId && entry.actionId === actionId
        )
      ) return true;
      if (
        state.reactionAttempts.filter((entry) => entry.botId === botId)
          .length >= state.config.reactionHourlyLimit
      ) {
        return false;
      }
      state.reactionAttempts.push({ at: now, botId, actionId });
      await this.write(state);
      return true;
    });
  }

  async status(botId: string) {
    if (!validId(botId)) throw new Error("Invalid Telegram bot identity");
    return await this.exclusive(async () => {
      const state = await this.read();
      const now = this.now();
      return {
        config: state.config,
        installationAttempts: state.attempts.filter((entry) =>
          entry.botId === botId && entry.at > now - WINDOW_MS
        ).length,
        holds: state.holds.filter((entry) =>
          entry.botId === botId
        ).slice(-20),
        outboundSegments: state.outputAttempts.filter((entry) =>
          entry.botId === botId && entry.at > now - WINDOW_MS
        )
          .reduce((total, entry) => total + entry.segments, 0),
        outputHolds: state.outputHolds.filter((entry) => entry.botId === botId)
          .slice(-20),
        reactionAttempts: state.reactionAttempts.filter((entry) =>
          entry.botId === botId && entry.at > now - WINDOW_MS
        ).length,
      };
    });
  }
}

const instances = new Map<string, GroupTurnLimits>();
export function groupTurnLimits(statePath: string): GroupTurnLimits {
  let instance = instances.get(statePath);
  if (!instance) {
    instance = new GroupTurnLimits(statePath);
    instances.set(statePath, instance);
  }
  return instance;
}
