import { join } from "node:path";

const FILE = "group-instructions.json";
const MAX_CHARS = 2000;
type Entry = { botId: string; chatId: string; topicId: string; text: string };
type Binding = {
  chatId: string;
  topicId: string;
  conversationId: string;
  enabled: boolean;
  stale?: boolean;
  needsReapproval?: boolean;
};
const queues = new Map<string, Promise<void>>();

function valid(entry: Entry): boolean {
  return /^[0-9]+$/.test(entry.botId) && /^-[0-9]+$/.test(entry.chatId) &&
    /^(|[0-9]+)$/.test(entry.topicId) && typeof entry.text === "string" &&
    entry.text.length <= MAX_CHARS && !entry.text.includes("\0");
}

export async function listGroupInstructions(
  statePath: string,
): Promise<Entry[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(await Deno.readTextFile(join(statePath, FILE)));
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return [];
    throw error;
  }
  if (
    !raw || typeof raw !== "object" ||
    (raw as { version?: unknown }).version !== 1 ||
    !Array.isArray((raw as { entries?: unknown }).entries) ||
    !(raw as { entries: Entry[] }).entries.every(valid)
  ) {
    throw new Error("Invalid persisted group instructions");
  }
  return (raw as { entries: Entry[] }).entries;
}

/** Settings-only write. Caller must verify the current host binding first. */
export async function saveGroupInstructions(
  statePath: string,
  entry: Entry,
): Promise<void> {
  if (!valid(entry)) {
    throw new Error("Invalid group instructions (maximum 2000 characters)");
  }
  const prior = queues.get(statePath) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => release = resolve);
  queues.set(statePath, next);
  await prior;
  try {
    const entries = (await listGroupInstructions(statePath)).filter((item) =>
      item.botId !== entry.botId || item.chatId !== entry.chatId ||
      item.topicId !== entry.topicId
    );
    if (entry.text.trim()) entries.push(entry);
    await Deno.mkdir(statePath, { recursive: true });
    const path = join(statePath, FILE);
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    try {
      await Deno.writeTextFile(
        temporary,
        JSON.stringify({ version: 1, entries }) + "\n",
      );
      await Deno.rename(temporary, path);
    } finally {
      await Deno.remove(temporary).catch((error) => {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      });
    }
  } finally {
    release();
    if (queues.get(statePath) === next) queues.delete(statePath);
  }
}

/** Host prompt hook: only the currently enabled binding for this conversation. */
export async function roomInstructionsForTurn(
  statePath: string,
  botId: string,
  conversationId: string,
  bindings: Binding[],
): Promise<string | undefined> {
  const current = bindings.find((binding) =>
    binding.conversationId === conversationId &&
    binding.enabled && !binding.stale && !binding.needsReapproval
  );
  if (!current) return undefined;
  const entries = await listGroupInstructions(statePath);
  const parent = current.topicId
    ? bindings.find((binding) =>
      binding.chatId === current.chatId &&
      binding.topicId === "" && binding.enabled && !binding.stale &&
      !binding.needsReapproval
    )
    : undefined;
  const group = entries.find((entry) =>
    entry.botId === botId && entry.chatId === current.chatId &&
    entry.topicId === ""
  );
  const topic = entries.find((entry) =>
    entry.botId === botId && entry.chatId === current.chatId &&
    entry.topicId === current.topicId
  );
  const parts = [
    ...(group?.text.trim() && (!current.topicId || parent)
      ? [`Owner guidance for this Telegram group:\n${group.text}`]
      : []),
    ...(current.topicId && topic?.text.trim()
      ? [`Additional owner guidance for this topic:\n${topic.text}`]
      : []),
  ];
  return parts.length ? parts.join("\n\n") : undefined;
}
