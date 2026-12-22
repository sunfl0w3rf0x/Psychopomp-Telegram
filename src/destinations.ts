import { privateContacts } from "./private-contacts.ts";
import { isBlockedHumanDm } from "./discovery.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";

export type VoluntaryDestination = { selector: string; label: string;
  kind: "companion" | "human" | "group"; chatId: string;
  topicId?: string; accountId?: string };

async function selector(botId: string, chatId: string,
  topicId = ""): Promise<string> {
  const bytes = new TextEncoder().encode(`${botId}:${chatId}:${topicId}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return `tg_${Array.from(hash.slice(0, 12), (b) =>
    b.toString(16).padStart(2, "0")).join("")}`;
}

function safeLabel(value: string): string {
  return value.replace(/[\r\n\t\x00-\x1f]/g, " ").trim().slice(0, 100);
}

/** A fresh catalog is built for both prompt display and every tool action. */
export async function voluntaryDestinations(statePath: string, botId: string,
  service: PsycherosExternalConversationService): Promise<VoluntaryDestination[]> {
  if (!service.listTelegramDmSettings ||
    !service.listTelegramVerifiedHumanDms) return [];
  const [settings, verified, contacts] = await Promise.all([
    service.listTelegramDmSettings(botId),
    service.listTelegramVerifiedHumanDms(botId),
    privateContacts(statePath).list(botId),
  ]);
  const result: VoluntaryDestination[] = [];
  for (const contact of contacts.contacts) {
    if (contact.state !== "approved" || contact.routeBlocked) continue;
    const binding = settings.bindings.find((row) =>
      row.chatId === contact.accountId);
    if (binding && (!binding.enabled || binding.stale ||
      binding.participation !== "active")) continue;
    result.push({ selector: await selector(botId, contact.accountId),
      label: safeLabel(contact.label), kind: "companion",
      chatId: contact.accountId, accountId: contact.accountId });
  }
  for (const binding of settings.bindings) {
    if (!binding.enabled || binding.stale ||
      binding.participation !== "active" ||
      !verified.includes(binding.conversationId) ||
      contacts.contacts.some((contact) =>
        contact.accountId === binding.chatId) ||
      await isBlockedHumanDm(statePath, botId, binding.chatId)) continue;
    result.push({ selector: await selector(botId, binding.chatId),
      label: safeLabel(binding.title || "Approved human DM"),
      kind: "human", chatId: binding.chatId });
  }
  if (service.listTelegramGroupSettings) {
    for (const binding of await service.listTelegramGroupSettings(botId)) {
      if (!binding.enabled || binding.stale || binding.needsReapproval ||
        binding.outboundPaused || binding.turnPolicy.paused ||
        binding.turnPolicy.mode !== "active") continue;
      result.push({ selector: await selector(botId, binding.chatId,
        binding.topicId), label: `${safeLabel(binding.title || "Approved group")
          }${binding.topicId ? " · topic " + binding.topicId : ""}`,
        kind: "group", chatId: binding.chatId, topicId: binding.topicId });
    }
  }
  if (new Set(result.map((row) => row.selector)).size !== result.length) {
    throw new Error("Telegram destination selector collision");
  }
  return result.slice(0, 30);
}

export function destinationGuidance(rows: VoluntaryDestination[]): string | undefined {
  if (!rows.length) return undefined;
  return `Voluntary Telegram messages: use send_telegram_dm with a destination selector and public text only when you choose to initiate contact. Available approved destinations:\n${
    rows.map((row) => `- ${row.kind}: ${row.label} — ${row.selector}`).join("\n")
  }\nA queued message is a new public message; it is not a delivery reconciliation.`;
}
