import { strictEqual, deepStrictEqual } from "node:assert/strict";
import { PrivateContacts } from "./private-contacts.ts";
import { createIncomingHandler } from "./plugin.ts";
import { createSettingsRoutes } from "./settings-routes.ts";
import { PrivateDmPolicy } from "./private-dm-policy.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";
import type { TelegramText } from "./telegram.ts";

const now = 1_800_000_000;
const botMessage = (senderId = "9876543210123", messageId = "17"): TelegramText => ({
  updateId: 1, botId: "101", chatId: senderId, senderId, messageId,
  senderName: "Synthetic bot", senderUsername: "first_name_bot",
  senderIsBot: true, sentAt: now, text: "Original first message",
});

function fakeHost() {
  const receipts = new Map<string, unknown>();
  const turns = new Set<string>();
  const bindings = new Map<string, { enabled: boolean; mode: string }>();
  let failTurn = false;
  const host: PsycherosExternalConversationService = {
    async listTelegramDmSettings(botId) {
      return { bindings: [...bindings].map(([chatId, value]) => ({ botId,
        chatId, conversationId: `dm-${chatId}`, enabled: value.enabled,
        participation: value.mode as "active" | "observe-only",
        stale: false, title: null })), conversations: [] };
    },
    async enableTelegramDm(key) {
      bindings.set(key.chatId, { enabled: true, mode: "observe-only" });
      return { conversationId: `dm-${key.chatId}`, conversationCreated: true };
    },
    async setTelegramDmParticipation(key, mode) {
      const binding = bindings.get(key.chatId)!;
      binding.mode = mode;
    },
    async setTelegramDmEnabled(key, enabled) {
      bindings.get(key.chatId)!.enabled = enabled;
    },
    async recordTelegramDm(input) {
      if (!bindings.get(input.chatId)?.enabled) {
        return { status: "ignored", reason: "disabled" };
      }
      const key = `${input.botId}:${input.chatId}:${input.messageId}`;
      const prior = receipts.has(key);
      receipts.set(key, input);
      return { status: prior ? "duplicate" : "recorded",
        conversationId: `dm-${input.chatId}`, messageId: key };
    },
    async requestTelegramDmTurn(key) {
      const receipt = `${key.botId}:${key.chatId}:${key.messageId}`;
      if (turns.has(receipt)) return { state: "duplicate" };
      turns.add(receipt);
      if (failTurn) throw new Error("simulated interruption after claim");
      return { state: "completed" }; // Includes intentional silence.
    },
  };
  return { host, receipts, turns, bindings, setFailTurn: (v: boolean) => failTurn = v };
}

Deno.test("bot knock is isolated, bounded, deduplicated and survives restart", async () => {
  const path = await Deno.makeTempDir();
  try {
    const store = new PrivateContacts(path, () => now);
    let hostCalls = 0;
    await store.receive(botMessage(), async () => { hostCalls++; });
    await store.receive({ ...botMessage(), updateId: 2 }, async () => { hostCalls++; });
    await store.receive(botMessage("9876543210123", "18"), async () => { hostCalls++; });
    strictEqual(hostCalls, 0);
    const restarted = new PrivateContacts(path, () => now);
    const pending = (await restarted.list("101")).knocks;
    strictEqual(pending.length, 1);
    strictEqual(pending[0].messageId, "17");
    strictEqual(pending[0].text, "Original first message");
    strictEqual(pending[0].accountId, "9876543210123");
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("approval releases original author and receipt once and enables replies", async () => {
  const path = await Deno.makeTempDir();
  try {
    const store = new PrivateContacts(path, () => now);
    const fake = fakeHost();
    await store.receive(botMessage(), async () => { throw new Error("unapproved intake"); });
    await store.approve("101", "9876543210123", fake.host);
    strictEqual(fake.receipts.size, 1);
    strictEqual(fake.turns.size, 1);
    const original = [...fake.receipts.values()][0] as TelegramText;
    strictEqual(original.senderId, "9876543210123");
    strictEqual(original.senderIsBot, true);
    strictEqual(original.sentAt, now);
    strictEqual(original.messageId, "17");
    deepStrictEqual(fake.bindings.get("9876543210123"),
      { enabled: true, mode: "active" });
    strictEqual((await store.list("101")).contacts[0].state, "approved");
    strictEqual((await store.list("101")).knocks.length, 0);
    // A duplicate update may reach host intake but cannot duplicate its receipt or turn.
    await store.receive(botMessage(), async (m) => {
      await fake.host.recordTelegramDm(m);
      await fake.host.requestTelegramDmTurn!({ botId: m.botId,
        chatId: m.chatId, messageId: m.messageId });
    });
    strictEqual(fake.receipts.size, 1);
    strictEqual(fake.turns.size, 1);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("mutual preapproval bypasses knocks while one-sided and mismatched IDs remain pending", async () => {
  const leftPath = await Deno.makeTempDir();
  const rightPath = await Deno.makeTempDir();
  try {
    const left = new PrivateContacts(leftPath, () => now);
    const right = new PrivateContacts(rightPath, () => now);
    await left.addOutbound("101", "202", "@synthetic_bot_a", "Peer A");
    await right.addOutbound("202", "101", "@synthetic_bot_b", "Peer B");
    let leftIntake = 0, rightIntake = 0;
    await left.receive({ ...botMessage("202"), botId: "101" }, async (_m, allowed) => {
      strictEqual(allowed, true); leftIntake++;
    });
    await right.receive({ ...botMessage("101"), botId: "202" }, async (_m, allowed) => {
      strictEqual(allowed, true); rightIntake++;
    });
    strictEqual(leftIntake, 1);
    strictEqual(rightIntake, 1);
    strictEqual((await left.list("101")).knocks.length, 0);
    strictEqual((await right.list("202")).knocks.length, 0);
    // A changeable username cannot stand in for the approved numeric account.
    await left.receive({ ...botMessage("203", "18"), botId: "101",
      senderUsername: "synthetic_bot_a" }, async () => { throw new Error("unauthorized intake"); });
    strictEqual((await left.list("101")).knocks[0].accountId, "203");
    await left.reject("101", "203");
    strictEqual((await left.list("101")).knocks.length, 0);
    strictEqual(JSON.parse(await Deno.readTextFile(`${leftPath}/private-contacts.json`))
      .knocks.find((k: { accountId: string }) => k.accountId === "203").text, "");
    strictEqual(rightIntake, 1);
    const oneSidedPath = await Deno.makeTempDir();
    const oneSided = new PrivateContacts(oneSidedPath, () => now);
    try {
      await oneSided.receive({ ...botMessage("101"), botId: "202" }, async () => {
        throw new Error("unapproved intake");
      });
      strictEqual((await oneSided.list("202")).knocks.length, 1);
    } finally { await Deno.remove(oneSidedPath, { recursive: true }); }
  } finally {
    await Deno.remove(leftPath, { recursive: true });
    await Deno.remove(rightPath, { recursive: true });
  }
});

Deno.test("paused preapproved first message creates an Observe Only binding", async () => {
  const path = await Deno.makeTempDir();
  try {
    const contacts = new PrivateContacts(path, () => now);
    await contacts.addOutbound("101", "202", "@synthetic_bot_a", "Peer A");
    const fake = fakeHost();
    await contacts.setState("101", "202", "paused", fake.host);
    strictEqual(fake.bindings.has("202"), false);
    await contacts.reconcilePausedBindings("101", fake.host);
    const host = { ...fake.host,
      async recordTelegramDm(input: TelegramText) {
        if (!fake.bindings.has(input.chatId)) return { status: "ignored" as const, reason: "unbound" };
        return await fake.host.recordTelegramDm(input);
      },
    } as PsycherosExternalConversationService;
    await createIncomingHandler({ statePath: path, externalConversations: host }, "101")
      ({ ...botMessage("202"), botId: "101" });
    deepStrictEqual(fake.bindings.get("202"), { enabled: true, mode: "observe-only" });
    strictEqual(fake.receipts.size, 1);
    strictEqual(fake.turns.size, 0);
    strictEqual((await contacts.list("101")).knocks.length, 0);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("interrupted approval resumes without duplicate intake or generation", async () => {
  const path = await Deno.makeTempDir();
  try {
    const fake = fakeHost();
    const first = new PrivateContacts(path, () => now);
    await first.receive(botMessage(), async () => {});
    fake.setFailTurn(true);
    await first.approve("101", "9876543210123", fake.host);
    strictEqual((await first.list("101")).knocks.length, 0);
    strictEqual((await new PrivateDmPolicy(path).status("101")).deferred[0].state,
      "uncertain");
    fake.setFailTurn(false);
    await new PrivateContacts(path, () => now).receive(botMessage(), async (m) => {
      await fake.host.recordTelegramDm(m);
    });
    strictEqual(fake.receipts.size, 1);
    strictEqual(fake.turns.size, 1);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("rejection, expiry, mutable names, pause and independent installations", async () => {
  const leftPath = await Deno.makeTempDir();
  const rightPath = await Deno.makeTempDir();
  try {
    const left = new PrivateContacts(leftPath, () => now);
    const right = new PrivateContacts(rightPath, () => now);
    const fake = fakeHost();
    await left.receive(botMessage(), async () => {});
    await left.receive({ ...botMessage("9876543210124"),
      senderName: "Synthetic bot" }, async () => {});
    strictEqual((await left.list("101")).knocks.length, 2);
    await left.reject("101", "9876543210124");
    strictEqual((await left.list("101")).knocks.length, 1);
    await left.approve("101", "9876543210123", fake.host);
    strictEqual((await right.list("101")).contacts.length, 0);
    await left.setState("101", "9876543210123", "paused", fake.host);
    // RC.8 stored paused contacts with their host binding disabled.
    await fake.host.setTelegramDmEnabled!({ botId: "101",
      chatId: "9876543210123" }, false);
    await new PrivateContacts(leftPath, () => now).reconcilePausedBindings(
      "101", fake.host);
    let called = 0;
    await left.receive({ ...botMessage("9876543210123", "19"),
      senderUsername: "changed_name_bot" }, async (message, turnAllowed) => {
        called++;
        strictEqual(turnAllowed, false);
        await fake.host.recordTelegramDm(message);
      });
    strictEqual(called, 1);
    strictEqual(fake.receipts.size, 2);
    strictEqual(fake.turns.size, 1);
    deepStrictEqual(fake.bindings.get("9876543210123"),
      { enabled: true, mode: "observe-only" });
    strictEqual((await left.list("101")).contacts[0].username, "changed_name_bot");
    await left.setState("101", "9876543210123", "revoked", fake.host);
    strictEqual(fake.bindings.get("9876543210123")?.enabled, false);
    const old = new PrivateContacts(rightPath, () => now + 15 * 24 * 60 * 60);
    await right.receive(botMessage(), async () => {});
    strictEqual((await old.list("101")).knocks.length, 0);
  } finally {
    await Deno.remove(leftPath, { recursive: true });
    await Deno.remove(rightPath, { recursive: true });
  }
});

Deno.test("human DM path remains host-owned and bot group traffic remains separate", async () => {
  const path = await Deno.makeTempDir();
  try {
    const fake = fakeHost();
    await fake.host.enableTelegramDm!({ botId: "101", chatId: "42" });
    const handler = createIncomingHandler({ statePath: path,
      externalConversations: fake.host }, "101");
    await handler({ ...botMessage("42"), senderIsBot: false,
      senderName: "Human", text: "Hi" });
    strictEqual(fake.receipts.size, 1);
    strictEqual((await new PrivateContacts(path).list("101")).knocks.length, 0);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("bounded knocks and no permanent daily bot turn stop", async () => {
  const path = await Deno.makeTempDir();
  try {
    let clock = now;
    const store = new PrivateContacts(path, () => clock);
    for (let index = 1; index <= 110; index++) {
      await store.receive(botMessage(String(5_000_000 + index)), async () => {});
    }
    strictEqual((await store.list("101")).knocks.length, 100);
    const fake = fakeHost();
    await store.approve("101", "5000001", fake.host);
    let allowed = 0;
    for (let index = 1; index <= 30; index++) {
      clock = now + index * 1800;
      await store.receive({ ...botMessage("5000001", String(index + 100)),
        sentAt: clock }, async (_message, admitted) => {
          if (admitted) allowed++;
        });
    }
    strictEqual(allowed, 30); // Hourly capacity clears; no daily ceiling.
    const restarted = new PrivateContacts(path, () => now + 31 * 3600);
    strictEqual((await restarted.list("101")).contacts[0].state, "approved");
    let afterRestart = false;
    await restarted.receive({ ...botMessage("5000001", "999"),
      sentAt: now + 31 * 3600 }, async (_m, admitted) => {
        afterRestart = admitted;
      });
    strictEqual(afterRestart, true);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("settings action refuses cross-site and unknown account IDs", async () => {
  const path = await Deno.makeTempDir();
  try {
    const route = createSettingsRoutes(async () => {}, () => undefined)
      .find((r) => r.path === "/private-contact")!;
    const services = { statePath: path,
      readSecrets: async () => ({
        PSYCHEROS_PLUGIN_PSYCHOPOMP_TELEGRAM_BOT_TOKEN: "101:synthetic",
      }), externalConversations: fakeHost().host };
    const request = (accountId: string, crossSite = false) =>
      new Request("https://localhost/private-contact", {
        method: "POST", headers: {
          "Content-Type": "application/json",
          ...(crossSite ? { "Sec-Fetch-Site": "cross-site" } : {}),
        }, body: JSON.stringify({ accountId, action: "approve" }),
      });
    strictEqual((await route.handler(request("5000001", true), services)).status, 403);
    strictEqual((await route.handler(request("5000001"), services)).status, 409);
    strictEqual((await route.handler(request("@renamed_bot"), services)).status, 400);
  } finally { await Deno.remove(path, { recursive: true }); }
});
