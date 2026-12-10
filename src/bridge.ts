import type { TelegramText } from "./telegram.ts";

export interface ConversationHost {
  record(message: TelegramText): Promise<void>;
}

/** Host binding and enablement decide whether a parsed private DM is recorded. */
export function createDmHandler(
  host: ConversationHost,
) {
  return async (message: TelegramText): Promise<void> => {
    await host.record(message);
  };
}
