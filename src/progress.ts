import { join } from "node:path";

export interface PollingProgress {
  load(botId: string): Promise<number | undefined>;
  save(botId: string, offset: number): Promise<void>;
}

/** The next update ID is saved only after its update has been handled. */
export function filePollingProgress(statePath: string): PollingProgress {
  const path = join(statePath, "polling-progress.json");
  return {
    async load(botId) {
      let data: unknown;
      try {
        data = JSON.parse(await Deno.readTextFile(path));
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) return undefined;
        throw error;
      }
      if (!data || typeof data !== "object") {
        throw new Error("Invalid Telegram polling progress");
      }
      const row = data as {
        version?: unknown;
        botId?: unknown;
        offset?: unknown;
      };
      if (
        row.version !== 1 || typeof row.botId !== "string" ||
        !Number.isSafeInteger(row.offset) || (row.offset as number) < 0
      ) {
        throw new Error("Invalid Telegram polling progress");
      }
      return row.botId === botId ? row.offset as number : undefined;
    },
    async save(botId, offset) {
      if (
        !/^[0-9]+$/.test(botId) || !Number.isSafeInteger(offset) || offset < 0
      ) {
        throw new Error("Invalid Telegram polling progress");
      }
      await Deno.mkdir(statePath, { recursive: true });
      const temporary = `${path}.${crypto.randomUUID()}.tmp`;
      try {
        await Deno.writeTextFile(
          temporary,
          JSON.stringify({ version: 1, botId, offset }) + "\n",
        );
        await Deno.rename(temporary, path);
      } finally {
        await Deno.remove(temporary).catch((error) => {
          if (!(error instanceof Deno.errors.NotFound)) throw error;
        });
      }
    },
  };
}
