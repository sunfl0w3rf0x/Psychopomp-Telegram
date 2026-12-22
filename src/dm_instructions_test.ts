import { strictEqual } from "node:assert/strict";
import {
  dmInstructionsForTurn,
  listDmInstructions,
  saveDmInstructions,
} from "./dm-instructions.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import type { PluginServices } from "./plugin.ts";
import { promptHooks, start, stop } from "./plugin.ts";

Deno.test("DM guidance persists by account and follows only its current binding", async () => {
  const root = await Deno.makeTempDir();
  const bindings = [
    { chatId: "77", conversationId: "old", enabled: true },
    { chatId: "88", conversationId: "other", enabled: true },
  ];
  try {
    await saveDmInstructions(root, {
      botId: "101",
      chatId: "77",
      text: "Keep your own voice.",
    });
    await saveDmInstructions(root, {
      botId: "101",
      chatId: "88",
      text: "OTHER",
    });
    strictEqual((await listDmInstructions(root)).length, 2);
    strictEqual(
      (await dmInstructionsForTurn(root, "101", "old", bindings))?.includes(
        "Keep your own voice.",
      ),
      true,
    );
    strictEqual(
      (await dmInstructionsForTurn(root, "101", "other", bindings))?.includes(
        "OTHER",
      ),
      true,
    );
    strictEqual(
      await dmInstructionsForTurn(root, "102", "old", bindings),
      undefined,
    );
    bindings[0].conversationId = "new";
    strictEqual(
      await dmInstructionsForTurn(root, "101", "old", bindings),
      undefined,
    );
    strictEqual(
      (await dmInstructionsForTurn(root, "101", "new", bindings))?.includes(
        "Keep your own voice.",
      ),
      true,
    );
    bindings[0].enabled = false;
    strictEqual(
      await dmInstructionsForTurn(root, "101", "new", bindings),
      undefined,
    );
    await saveDmInstructions(root, { botId: "101", chatId: "77", text: "" });
    strictEqual((await listDmInstructions(root)).length, 1);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("companion closing guidance is scoped to an active approved binding", async () => {
  const root = await Deno.makeTempDir();
  const binding = [{ chatId: "202", conversationId: "peer", enabled: true,
    stale: false }];
  try {
    const guidance = await dmInstructionsForTurn(root, "101", "peer",
      binding, true);
    strictEqual(guidance?.includes("react_in_telegram_dm"), true);
    strictEqual(guidance?.includes("independently initiated"), true);
    strictEqual(await dmInstructionsForTurn(root, "101", "peer", binding),
      undefined);
    binding[0].enabled = false;
    strictEqual(await dmInstructionsForTurn(root, "101", "peer", binding,
      true), undefined);
  } finally { await Deno.remove(root, { recursive: true }); }
});

Deno.test("DM guidance route requires an enabled binding and prompt hook isolates it", async () => {
  const root = await Deno.makeTempDir();
  let enabled = false;
  const services: PluginServices = {
    statePath: root,
    readSecrets: async () => ({ [TOKEN_KEY]: "101:synthetic" }),
    externalConversations: {
      listTelegramDmSettings: async () => ({
        bindings: [{
          botId: "101",
          chatId: "77",
          conversationId: "dm",
          enabled,
          participation: "active",
          stale: false,
        }],
        conversations: [],
      }),
    } as unknown as PluginServices["externalConversations"],
    psychopompDevelopment: {
      token: "101:synthetic",
      participation: "observe-only",
      outbound: false,
      request: (_url, options) =>
        new Promise<Response>((_resolve, reject) =>
          options?.signal?.addEventListener(
            "abort",
            () => reject(new Error("stopped")),
            { once: true },
          )
        ),
      reportFailure: () => {},
    },
  };
  const route = createSettingsRoutes(async () => {}, () => undefined)
    .find((r) => r.path === "/dm-instructions")!;
  const request = (chatId: string, text: string, crossSite = false) =>
    new Request("http://localhost/dm-instructions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(crossSite ? { "Sec-Fetch-Site": "cross-site" } : {}),
      },
      body: JSON.stringify({ chatId, text }),
    });
  try {
    strictEqual(
      (await route.handler(request("77", "GUIDANCE"), services)).status,
      409,
    );
    enabled = true;
    strictEqual(
      (await route.handler(request("88", "GUIDANCE"), services)).status,
      409,
    );
    strictEqual(
      (await route.handler(request("77", "GUIDANCE", true), services)).status,
      403,
    );
    strictEqual(
      (await route.handler(request("77", "GUIDANCE"), services)).status,
      200,
    );
    start(services);
    strictEqual(
      (await promptHooks[0].run({ conversationId: "dm" }))?.includes(
        "GUIDANCE",
      ),
      true,
    );
    strictEqual(
      await promptHooks[0].run({ conversationId: "unrelated" }),
      undefined,
    );
  } finally {
    await stop();
    await Deno.remove(root, { recursive: true });
  }
});
