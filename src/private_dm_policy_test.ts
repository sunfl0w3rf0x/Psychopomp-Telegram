import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { PrivateDmPolicy } from "./private-dm-policy.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";
import { createIncomingHandler } from "./plugin.ts";
import type { PluginServices } from "./plugin.ts";
import { createSettingsRoutes } from "./settings-routes.ts";
import type { TelegramText } from "./telegram.ts";

const base = 1_800_000_000_000;
const config = { senderHourlyLimit: 1, installationHourlyLimit: 2,
  outboundSegmentsHourlyLimit: 2, reactionHourlyLimit: 1 };

Deno.test("primary human persists and legacy ambiguous humans remain unrestricted", async () => {
  const path = await Deno.makeTempDir();
  try {
    const first = new PrivateDmPolicy(path, () => base);
    strictEqual((await first.primary("102", ["42"])).accountId, "42");
    strictEqual((await first.primary("101", ["42", "43"])).legacyHumanExempt, true);
    strictEqual(await first.exempt("101", "43", false, ["42", "43"]), true);
    await first.setPrimary("101", "42", ["42", "43"]);
    const restarted = new PrivateDmPolicy(path, () => base);
    strictEqual(await restarted.exempt("101", "42", false, ["42", "43"]), true);
    strictEqual(await restarted.exempt("101", "43", false, ["42", "43"]), false);
    strictEqual(await restarted.exempt("101", "42", true, ["42", "43"]), false);
    await restarted.setPrimary("101", null, ["42", "43"]);
    strictEqual(await restarted.exempt("101", "42", false, ["42", "43"]), false);
    let refused = false;
    try { await restarted.setPrimary("101", "999", ["42", "43"]); }
    catch { refused = true; }
    strictEqual(refused, true);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("RC.7 hard stops are ignored while recent hourly attempts migrate", async () => {
  const path = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(`${path}/private-contacts.json`, JSON.stringify({
      attempts: [{ botId: "101", accountId: "77", messageId: "1",
        at: base / 1000 - 5, allowed: true }],
      hardStops: [{ botId: "101", accountId: "77" }],
    }));
    const policy = new PrivateDmPolicy(path, () => base);
    await policy.configure(config);
    strictEqual((await policy.status("101")).attempts, 1);
    strictEqual(await policy.admit("101", "77", "conv-77", "2"), "deferred");
    const state = JSON.parse(await Deno.readTextFile(`${path}/private-dm-policy.json`));
    strictEqual(state.deferred.length, 1);
    strictEqual(state.hardStops, undefined);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("temporary limit records one coalesced opportunity and resumes after restart", async () => {
  const path = await Deno.makeTempDir();
  try {
    let now = base;
    const policy = new PrivateDmPolicy(path, () => now);
    await policy.configure(config);
    strictEqual(await policy.admit("101", "77", "conv-77", "1"), "run");
    await policy.finish("101", "77", "1", "completed"); // genuine pass
    strictEqual(await policy.admit("101", "77", "conv-77", "2"), "deferred");
    strictEqual(await policy.admit("101", "77", "conv-77", "3"), "deferred");
    const restarted = new PrivateDmPolicy(path, () => now);
    const turns: string[] = [];
    const host = {
      async listTelegramDmSettings() { return { bindings: [{ chatId: "77",
        conversationId: "conv-77", enabled: true, participation: "active" }],
        conversations: [] }; },
      async requestTelegramDmTurn(input: { messageId: string }) {
        turns.push(input.messageId); return { state: "completed" };
      },
      async getTelegramDmTurnState() { return "missing" as const; },
    } as unknown as PsycherosExternalConversationService;
    strictEqual(await restarted.runDue("101", host, async () => true), "idle");
    now += 3_600_001;
    strictEqual(await restarted.runDue("101", host, async () => true), "ran");
    deepStrictEqual(turns, ["3"]);
    strictEqual((await restarted.status("101")).deferred.length, 0);
    strictEqual(await restarted.admit("101", "77", "conv-77", "2"),
      "duplicate");
    strictEqual((await restarted.status("101")).deferred.length, 0);
    for (let i = 4; i <= 30; i++) {
      now += 3_600_001;
      strictEqual(await restarted.admit("101", "77", "conv-77", String(i)), "run");
      await restarted.finish("101", "77", String(i), "completed");
    }
    strictEqual((await restarted.status("101")).deferred.length, 0);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("two synthetic peers can keep replying until an hourly hold later resumes", async () => {
  const leftPath = await Deno.makeTempDir();
  const rightPath = await Deno.makeTempDir();
  try {
    let now = base;
    const left = new PrivateDmPolicy(leftPath, () => now);
    const right = new PrivateDmPolicy(rightPath, () => now);
    const limits = { ...config, senderHourlyLimit: 2 };
    await left.configure(limits);
    await right.configure(limits);
    for (const [policy, botId, chatId, messageId] of [
      [left, "101", "202", "1"], [right, "202", "101", "2"],
      [left, "101", "202", "3"], [right, "202", "101", "4"],
    ] as const) {
      strictEqual(await policy.admit(botId, chatId, `dm-${chatId}`, messageId), "run");
      await policy.finish(botId, chatId, messageId, "completed");
    }
    strictEqual(await left.admit("101", "202", "dm-202", "5"), "deferred");
    strictEqual((await left.status("101")).deferred[0].latestMessageId, "5");
    let resumed = 0;
    const host = { async listTelegramDmSettings() { return { bindings: [{ chatId: "202",
      conversationId: "dm-202", enabled: true, participation: "active" }],
      conversations: [] }; },
      async requestTelegramDmTurn() { resumed++; return { state: "completed" }; },
    } as unknown as PsycherosExternalConversationService;
    now += 3_600_001;
    strictEqual(await new PrivateDmPolicy(leftPath, () => now).runDue(
      "101", host, async () => true), "ran");
    strictEqual(resumed, 1);
    strictEqual((await left.status("101")).deferred.length, 0);
  } finally {
    await Deno.remove(leftPath, { recursive: true });
    await Deno.remove(rightPath, { recursive: true });
  }
});

Deno.test("binding reset and owner pause cannot dispatch stale deferred turn", async () => {
  const path = await Deno.makeTempDir();
  try {
    let now = base;
    const policy = new PrivateDmPolicy(path, () => now);
    await policy.configure(config);
    await policy.admit("101", "77", "old", "1");
    await policy.finish("101", "77", "1", "completed");
    await policy.admit("101", "77", "old", "2");
    now += 3_600_001;
    let calls = 0;
    let conversationId = "old";
    const host = {
      async listTelegramDmSettings() { return { bindings: [{ chatId: "77",
        conversationId, enabled: true, participation: "active" }],
        conversations: [] }; },
      async requestTelegramDmTurn() { calls++; return { state: "completed" }; },
    } as unknown as PsycherosExternalConversationService;
    strictEqual(await policy.runDue("101", host, async () => false), "idle");
    strictEqual(calls, 0);
    conversationId = "new";
    strictEqual(await policy.runDue("101", host, async () => true), "ran");
    strictEqual(calls, 0);
    strictEqual((await policy.status("101")).deferred.length, 0);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("paused deferred reply can be discarded without changing receipts or budgets", async () => {
  const path = await Deno.makeTempDir();
  try {
    let now = base;
    const policy = new PrivateDmPolicy(path, () => now);
    await policy.configure(config);
    strictEqual(await policy.admit("101", "77", "conv-77", "1"), "run");
    await policy.finish("101", "77", "1", "completed");
    strictEqual(await policy.admit("101", "77", "conv-77", "2"), "deferred");
    const before = await Deno.readTextFile(`${path}/private-dm-policy.json`);
    let calls = 0;
    let participation = "observe-only";
    const host = { async listTelegramDmSettings() { return { bindings: [{ chatId: "77",
      conversationId: "conv-77", enabled: true, participation }], conversations: [] }; },
      async requestTelegramDmTurn() { calls++; return { state: "completed" }; },
    } as unknown as PsycherosExternalConversationService;
    now += 3_600_001;
    strictEqual(await new PrivateDmPolicy(path, () => now).runDue("101", host, async () => true), "idle");
    strictEqual(calls, 0);
    strictEqual(await policy.discardPending("101", "77", "wrong"), false);
    strictEqual(await policy.discardPending("101", "77", "conv-77"), true);
    strictEqual(await policy.discardPending("101", "77", "conv-77"), false);
    const after = await Deno.readTextFile(`${path}/private-dm-policy.json`);
    const old = JSON.parse(before), current = JSON.parse(after);
    deepStrictEqual(current.attempts, old.attempts);
    deepStrictEqual(current.outputs, old.outputs);
    participation = "active";
    strictEqual(await new PrivateDmPolicy(path, () => now).runDue("101", host, async () => true), "idle");
    strictEqual(calls, 0);
    strictEqual(await policy.admit("101", "77", "conv-77", "3"), "run");
    await policy.finish("101", "77", "3", "completed");
    strictEqual((await policy.status("101")).deferred.length, 0);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("owner discard route refuses active, stale, and cross-site requests", async () => {
  const path = await Deno.makeTempDir();
  try {
    const policy = new PrivateDmPolicy(path, () => base);
    await policy.configure(config);
    await policy.admit("101", "77", "conv-77", "1");
    await policy.finish("101", "77", "1", "completed");
    await policy.admit("101", "77", "conv-77", "2");
    let participation = "active";
    const services: PluginServices = { statePath: path,
      readSecrets: async () => ({ PSYCHEROS_PLUGIN_PSYCHOPOMP_TELEGRAM_BOT_TOKEN: "101:synthetic" }),
      externalConversations: { async listTelegramDmSettings() { return {
        bindings: [{ chatId: "77", conversationId: "conv-77", enabled: true,
          participation }], conversations: [] }; } } as unknown as
        PsycherosExternalConversationService };
    const route = createSettingsRoutes(async () => {}, () => undefined)
      .find((row) => row.path === "/discard-deferred-dm")!;
    const request = (conversationId: string, crossSite = false) =>
      new Request("http://localhost/discard-deferred-dm", { method: "POST",
        headers: { "Content-Type": "application/json",
          ...(crossSite ? { "Sec-Fetch-Site": "cross-site" } : {}) },
        body: JSON.stringify({ chatId: "77", expectedConversationId: conversationId }) });
    strictEqual((await route.handler(request("conv-77", true), services)).status, 403);
    strictEqual((await route.handler(request("conv-77"), services)).status, 409);
    participation = "observe-only";
    strictEqual((await route.handler(request("wrong"), services)).status, 409);
    const result = await route.handler(request("conv-77"), services);
    strictEqual(result.status, 200);
    strictEqual((await result.json()).discarded, true);
    strictEqual((await policy.status("101")).deferred.length, 0);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("invalid settings are atomic and outbound capacity is separate", async () => {
  const path = await Deno.makeTempDir();
  try {
    const policy = new PrivateDmPolicy(path, () => base);
    await policy.configure(config);
    let refused = false;
    try { await policy.configure({ ...config, senderHourlyLimit: 3 }); }
    catch { refused = true; }
    strictEqual(refused, true);
    deepStrictEqual((await policy.status("101")).config, config);
    strictEqual(await policy.reserveOutput("101", 10, 2), true);
    strictEqual(await policy.reserveOutput("101", 10, 2), true);
    strictEqual(await policy.reserveOutput("101", 11, 1), false);
    strictEqual((await policy.status("101")).outboundSegments, 2);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("private reaction capacity survives restart and resets only by elapsed window", async () => {
  const path = await Deno.makeTempDir();
  try {
    let now = base;
    const first = new PrivateDmPolicy(path, () => now);
    await first.configure({ ...config, reactionHourlyLimit: 1 });
    strictEqual(await first.reserveReaction("101", "action-1"), true);
    strictEqual(await first.reserveReaction("101", "action-1"), true);
    const restarted = new PrivateDmPolicy(path, () => now);
    strictEqual(await restarted.reserveReaction("101", "action-2"), false);
    strictEqual((await restarted.status("101")).reactions, 1);
    now += 3_600_001;
    strictEqual(await restarted.reserveReaction("101", "action-2"), true);
    strictEqual((await restarted.status("101")).reactions, 1);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("primary human turns bypass external budgets while other human DMs defer", async () => {
  const path = await Deno.makeTempDir();
  try {
    await new PrivateDmPolicy(path).configure(config);
    await new PrivateDmPolicy(path).setPrimary("101", "42", ["42", "43"]);
    const recorded: string[] = [];
    const turns: string[] = [];
    const host = {
      async listTelegramDmSettings() { return { bindings: ["42", "43"].map((chatId) =>
        ({ botId: "101", chatId, conversationId: `conv-${chatId}`,
          enabled: true, participation: "active", title: null, stale: false })),
        conversations: [] }; },
      async recordTelegramDm(input: TelegramText) {
        recorded.push(`${input.chatId}:${input.messageId}`);
        return { status: "recorded" as const,
          conversationId: `conv-${input.chatId}`, messageId: input.messageId };
      },
      async requestTelegramDmTurn(input: { chatId: string; messageId: string }) {
        turns.push(`${input.chatId}:${input.messageId}`);
        return { state: "completed" };
      },
    } as PsycherosExternalConversationService;
    const incoming = createIncomingHandler({ statePath: path,
      externalConversations: host }, "101");
    const message = (chatId: string, messageId: string): TelegramText => ({
      updateId: Number(messageId), botId: "101", chatId,
      senderId: chatId, messageId, senderName: `Human ${chatId}`,
      senderIsBot: false, sentAt: base / 1000, text: "Synthetic message",
    });
    for (let i = 1; i <= 5; i++) await incoming(message("42", String(i)));
    await incoming(message("43", "6"));
    await incoming(message("43", "7"));
    strictEqual(recorded.length, 7);
    deepStrictEqual(turns, ["42:1", "42:2", "42:3", "42:4", "42:5", "43:6"]);
    strictEqual((await new PrivateDmPolicy(path).status("101")).deferred.length, 1);
    strictEqual((await new PrivateDmPolicy(path).status("101")).primary?.accountId, "42");
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("primary-human settings route requires an approved human binding", async () => {
  const path = await Deno.makeTempDir();
  try {
    const route = createSettingsRoutes(async () => {}, () => undefined)
      .find((r) => r.path === "/primary-human")!;
    const services = { statePath: path,
      readSecrets: async () => ({
        PSYCHEROS_PLUGIN_PSYCHOPOMP_TELEGRAM_BOT_TOKEN: "101:synthetic",
      }),
      externalConversations: {
        async listTelegramDmSettings() { return { bindings: [{
          botId: "101", chatId: "42", conversationId: "conv-42",
          enabled: true, participation: "active" as const,
          title: null, stale: false }], conversations: [] }; },
        async recordTelegramDm() { return { status: "ignored" as const }; },
      } };
    const request = (accountId: string | null, crossSite = false) =>
      new Request("https://localhost/primary-human", { method: "POST",
        headers: { "Content-Type": "application/json",
          ...(crossSite ? { "Sec-Fetch-Site": "cross-site" } : {}) },
        body: JSON.stringify({ accountId }) });
    strictEqual((await route.handler(request("42", true), services)).status, 403);
    strictEqual((await route.handler(request("99"), services)).status, 409);
    strictEqual((await route.handler(request("42"), services)).status, 200);
    strictEqual((await new PrivateDmPolicy(path).status("101")).primary?.accountId, "42");
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("paused deferred peer cannot starve another eligible private DM", async () => {
  const path = await Deno.makeTempDir();
  try {
    let now = base;
    const policy = new PrivateDmPolicy(path, () => now);
    await policy.configure(config);
    for (const chatId of ["77", "78"]) {
      strictEqual(await policy.admit("101", chatId, `conv-${chatId}`, "1"), "run");
      await policy.finish("101", chatId, "1", "completed");
      strictEqual(await policy.admit("101", chatId, `conv-${chatId}`, "2"), "deferred");
    }
    now += 3_600_001;
    const turns: string[] = [];
    const host = {
      async listTelegramDmSettings() { return { bindings: ["77", "78"].map(
        (chatId) => ({ chatId, conversationId: `conv-${chatId}`,
          enabled: true, participation: "active" })), conversations: [] }; },
      async requestTelegramDmTurn(input: { chatId: string }) {
        turns.push(input.chatId); return { state: "completed" };
      },
    } as unknown as PsycherosExternalConversationService;
    strictEqual(await policy.runDue("101", host,
      async (chatId) => chatId !== "77"), "ran");
    deepStrictEqual(turns, ["78"]);
    strictEqual((await policy.status("101")).deferred.length, 1);
  } finally { await Deno.remove(path, { recursive: true }); }
});

Deno.test("designating a deferred human as primary releases one unmetered turn", async () => {
  const path = await Deno.makeTempDir();
  try {
    const policy = new PrivateDmPolicy(path, () => base);
    await policy.configure(config);
    await policy.admit("101", "42", "conv-42", "1");
    await policy.finish("101", "42", "1", "completed");
    await policy.admit("101", "42", "conv-42", "2");
    await policy.setPrimary("101", "42", ["42"]);
    let turns = 0;
    const host = {
      async listTelegramDmSettings() { return { bindings: [{ chatId: "42",
        conversationId: "conv-42", enabled: true, participation: "active" }],
        conversations: [] }; },
      async requestTelegramDmTurn() { turns++; return { state: "completed" }; },
    } as unknown as PsycherosExternalConversationService;
    strictEqual(await policy.runDue("101", host, async () => true,
      (chatId) => policy.exempt("101", chatId, false, ["42"])), "ran");
    strictEqual(turns, 1);
    strictEqual((await policy.status("101")).attempts, 1);
  } finally { await Deno.remove(path, { recursive: true }); }
});
