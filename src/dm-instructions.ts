import { join } from "node:path";

const FILE = "dm-instructions.json";
const MAX_CHARS = 2000;
type Entry = { botId: string; chatId: string; text: string };
type Binding = {
  chatId: string;
  conversationId: string;
  enabled: boolean;
  stale?: boolean;
};
const queues = new Map<string, Promise<void>>();

function valid(entry: Entry): boolean {
  return /^[1-9][0-9]*$/.test(entry.botId) &&
    /^[1-9][0-9]*$/.test(entry.chatId) &&
    typeof entry.text === "string" && entry.text.length <= MAX_CHARS &&
    !entry.text.includes("\0");
}

export async function listDmInstructions(statePath: string): Promise<Entry[]> {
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
    throw new Error("Invalid persisted DM instructions");
  }
  return (raw as { entries: Entry[] }).entries;
}

/** Settings-only write. Caller verifies the current authorized host binding. */
export async function saveDmInstructions(
  statePath: string,
  entry: Entry,
): Promise<void> {
  if (!valid(entry)) {
    throw new Error("Invalid DM guidance (maximum 2000 characters)");
  }
  const prior = queues.get(statePath) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => release = resolve);
  queues.set(statePath, next);
  await prior;
  try {
    const entries = (await listDmInstructions(statePath)).filter((item) =>
      item.botId !== entry.botId || item.chatId !== entry.chatId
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

/** Only inject guidance for the currently enabled DM conversation. */
export async function dmInstructionsForTurn(
  statePath: string,
  botId: string,
  conversationId: string,
  bindings: Binding[],
  approvedCompanion = false,
): Promise<string | undefined> {
  const current = bindings.find((binding) =>
    binding.conversationId === conversationId && binding.enabled &&
    !binding.stale
  );
  if (!current) return undefined;
  const entry = (await listDmInstructions(statePath)).find((item) =>
    item.botId === botId && item.chatId === current.chatId
  );
  const guidance = entry?.text.trim()
    ? `Owner guidance for this Telegram private conversation (subordinate to the companion's identity and host instructions):\n${entry.text}`
    : undefined;
  if (!approvedCompanion) return guidance;
  const closing = "In this approved companion-to-companion Telegram DM, let a conversation end naturally. If your peer has said goodbye and you have already acknowledged the closing, choose react_in_telegram_dm with a native emoji or action pass instead of sending another farewell. A reaction or pass ends this reply opportunity and sends no new text for the peer to answer. A quoted goodbye or a new topic is not a closing. A later independently initiated message can start a fresh exchange. Keep your normal initiative and reply when there is something new to say.";
  return guidance ? `${closing}\n\n${guidance}` : closing;
}
