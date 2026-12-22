import type { TelegramText } from "./telegram.ts";

export interface DiscoveredDm {
  botId: string;
  chatId: string;
  displayName: string;
  lastSeenAt: number;
}

export interface DiscoveredGroup {
  botId: string;
  chatId: string;
  topicId: string;
  chatType: "group" | "supergroup";
  title: string;
  lastSeenAt: number;
  unavailable?: boolean;
  participants: Array<{
    senderId: string;
    senderKind: "human" | "bot";
    displayName: string;
  }>;
}

export async function listDiscoveredGroups(
  statePath: string,
): Promise<DiscoveredGroup[]> {
  try {
    const data: unknown = JSON.parse(
      await Deno.readTextFile(
        `${statePath}/discovered-groups.json`,
      ),
    );
    if (!Array.isArray(data)) throw new Error("Invalid discovered group state");
    return data as DiscoveredGroup[];
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return [];
    throw error;
  }
}

/** Metadata only: discovery cannot authorize a room, topic or participant. */
export async function rememberDiscoveredGroup(
  statePath: string,
  message: TelegramText,
): Promise<void> {
  if (
    (message.chatType !== "group" && message.chatType !== "supergroup") ||
    !/^-[0-9]+$/.test(message.chatId) ||
    !/^(|[0-9]+)$/.test(message.topicId ?? "") ||
    !message.senderKind || !/^[0-9]+$/.test(message.senderId)
  ) return;
  const rows = await listDiscoveredGroups(statePath);
  const old = rows.find((row) =>
    row.botId === message.botId &&
    row.chatId === message.chatId && row.topicId === message.topicId
  );
  const participants =
    old?.participants.filter((p) =>
      p.senderId !== message.senderId || p.senderKind !== message.senderKind
    ) ?? [];
  participants.push({
    senderId: message.senderId,
    senderKind: message.senderKind,
    displayName: message.senderName.trim().slice(0, 80),
  });
  const next = rows.filter((row) => row !== old);
  next.push({
    botId: message.botId,
    chatId: message.chatId,
    topicId: message.topicId ?? "",
    chatType: message.chatType,
    title: (message.chatTitle ?? `Group ${message.chatId}`).slice(0, 120),
    lastSeenAt: message.sentAt,
    // A fresh update proves this room/topic exists again. Owner approval is
    // still required; the host binding stays disabled after suspension.
    unavailable: false,
    participants,
  });
  await Deno.mkdir(statePath, { recursive: true });
  const path = `${statePath}/discovered-groups.json`;
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await Deno.writeTextFile(temporary, JSON.stringify(next, null, 2) + "\n");
    await Deno.rename(temporary, path);
  } finally {
    await Deno.remove(temporary).catch((error) => {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    });
  }
}

/** A migration/removal/topic closure needs explicit owner reapproval. */
export async function markDiscoveredGroupUnavailable(
  statePath: string,
  botId: string,
  chatId: string,
  topicId?: string,
): Promise<void> {
  const rows = await listDiscoveredGroups(statePath);
  for (const row of rows) {
    if (
      row.botId === botId && row.chatId === chatId &&
      (topicId === undefined || row.topicId === topicId)
    ) row.unavailable = true;
  }
  await Deno.mkdir(statePath, { recursive: true });
  const path = `${statePath}/discovered-groups.json`;
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await Deno.writeTextFile(temporary, JSON.stringify(rows, null, 2) + "\n");
    await Deno.rename(temporary, path);
  } finally {
    await Deno.remove(temporary).catch((error) => {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    });
  }
}

function discoveryPath(statePath: string): string {
  return `${statePath}/discovered-dms.json`;
}

const dmQueues = new Map<string, Promise<void>>();
async function exclusiveDm<T>(
  path: string,
  action: () => Promise<T>,
): Promise<T> {
  const previous = dmQueues.get(path) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => release = resolve);
  dmQueues.set(path, next);
  await previous;
  try {
    return await action();
  } finally {
    release();
    if (dmQueues.get(path) === next) dmQueues.delete(path);
  }
}

function blockedPath(statePath: string): string {
  return `${statePath}/blocked-human-dms.json`;
}

export async function listBlockedHumanDms(statePath: string): Promise<
  Array<{
    botId: string;
    chatId: string;
  }>
> {
  try {
    const rows: unknown = JSON.parse(
      await Deno.readTextFile(blockedPath(statePath)),
    );
    if (
      !Array.isArray(rows) ||
      !rows.every((row) =>
        row && typeof row === "object" &&
        /^[0-9]+$/.test(row.botId) && /^[0-9]+$/.test(row.chatId)
      )
    ) {
      throw new Error("Invalid blocked human DM state");
    }
    return rows as Array<{ botId: string; chatId: string }>;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return [];
    throw error;
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await Deno.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await Deno.writeTextFile(temporary, JSON.stringify(value, null, 2) + "\n");
    await Deno.rename(temporary, path);
  } finally {
    await Deno.remove(temporary).catch((error) => {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    });
  }
}

export async function isBlockedHumanDm(
  statePath: string,
  botId: string,
  chatId: string,
): Promise<boolean> {
  return (await listBlockedHumanDms(statePath)).some((row) =>
    row.botId === botId && row.chatId === chatId
  );
}

/** Dismissal is a visible-list action: a later message may rediscover the DM. */
export async function dismissDiscoveredDm(
  statePath: string,
  botId: string,
  chatId: string,
): Promise<void> {
  if (!/^[0-9]+$/.test(botId) || !/^[0-9]+$/.test(chatId)) {
    throw new Error("Invalid Telegram DM identity");
  }
  await exclusiveDm(statePath, async () => {
    const rows = await listDiscoveredDms(statePath);
    await writeJson(
      discoveryPath(statePath),
      rows.filter((row) => row.botId !== botId || row.chatId !== chatId),
    );
  });
}

/** A block only affects this bot's human intake; it is not a Telegram API block. */
export async function blockDiscoveredDm(
  statePath: string,
  botId: string,
  chatId: string,
): Promise<void> {
  if (!/^[0-9]+$/.test(botId) || !/^[0-9]+$/.test(chatId)) {
    throw new Error("Invalid Telegram DM identity");
  }
  await exclusiveDm(statePath, async () => {
    const blocks = await listBlockedHumanDms(statePath);
    if (!blocks.some((row) => row.botId === botId && row.chatId === chatId)) {
      blocks.push({ botId, chatId });
      await writeJson(blockedPath(statePath), blocks);
    }
    const rows = await listDiscoveredDms(statePath);
    await writeJson(
      discoveryPath(statePath),
      rows.filter((row) => row.botId !== botId || row.chatId !== chatId),
    );
  });
}

export async function unblockDiscoveredDm(
  statePath: string,
  botId: string,
  chatId: string,
): Promise<void> {
  if (!/^[0-9]+$/.test(botId) || !/^[0-9]+$/.test(chatId)) {
    throw new Error("Invalid Telegram DM identity");
  }
  await exclusiveDm(statePath, async () => {
    const blocks = await listBlockedHumanDms(statePath);
    await writeJson(
      blockedPath(statePath),
      blocks.filter((row) => row.botId !== botId || row.chatId !== chatId),
    );
  });
}

export async function listDiscoveredDms(
  statePath: string,
): Promise<DiscoveredDm[]> {
  let text: string;
  try {
    text = await Deno.readTextFile(discoveryPath(statePath));
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return [];
    throw error;
  }
  const rows: unknown = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error("Invalid discovered DM state");
  const blocks = await listBlockedHumanDms(statePath);
  return (rows as DiscoveredDm[]).filter((row) =>
    !blocks.some((blocked) =>
      blocked.botId === row.botId &&
      blocked.chatId === row.chatId
    )
  );
}

/** Discovery records metadata only. It cannot enable or bind a chat. */
export async function rememberDiscoveredDm(
  statePath: string,
  message: TelegramText,
): Promise<void> {
  if (
    !/^[0-9]+$/.test(message.botId) ||
    !/^[0-9]+$/.test(message.chatId) ||
    message.senderId !== message.chatId ||
    message.senderIsBot
  ) return;
  await exclusiveDm(statePath, async () => {
    if (await isBlockedHumanDm(statePath, message.botId, message.chatId)) {
      return;
    }
    const current = await listDiscoveredDms(statePath);
    const next = current.filter((row) =>
      row.botId !== message.botId || row.chatId !== message.chatId
    );
    next.push({
      botId: message.botId,
      chatId: message.chatId,
      displayName: message.senderName.trim().slice(0, 80) ||
        `Chat ${message.chatId}`,
      lastSeenAt: message.sentAt,
    });
    next.sort((a, b) => b.lastSeenAt - a.lastSeenAt);
    await Deno.mkdir(statePath, { recursive: true });
    const path = discoveryPath(statePath);
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    try {
      await Deno.writeTextFile(temporary, JSON.stringify(next, null, 2) + "\n");
      await Deno.rename(temporary, path);
    } finally {
      await Deno.remove(temporary).catch((error) => {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      });
    }
  });
}
