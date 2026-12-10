import { strictEqual } from "node:assert/strict";
import {
  listGroupInstructions,
  roomInstructionsForTurn,
  saveGroupInstructions,
} from "./group-instructions.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import type { PluginServices } from "./plugin.ts";
import { promptHooks, start, stop } from "./plugin.ts";

Deno.test("approved room guidance is scoped, inherited, editable, and restart safe", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-guidance-" });
  const key = { botId: "101", chatId: "-500" };
  const bindings = [
    { chatId: "-500", topicId: "", conversationId: "group", enabled: true },
    { chatId: "-500", topicId: "7", conversationId: "topic", enabled: true },
    { chatId: "-600", topicId: "", conversationId: "other", enabled: true },
  ];
  try {
    await saveGroupInstructions(root, {
      ...key,
      topicId: "",
      text: "GROUP SENTINEL",
    });
    await saveGroupInstructions(root, {
      ...key,
      topicId: "7",
      text: "TOPIC SENTINEL",
    });
    await saveGroupInstructions(root, {
      botId: "101",
      chatId: "-600",
      topicId: "",
      text: "OTHER SENTINEL",
    });
    strictEqual((await listGroupInstructions(root)).length, 3);
    strictEqual(
      await roomInstructionsForTurn(root, "101", "group", bindings),
      "Owner guidance for this Telegram group:\nGROUP SENTINEL",
    );
    strictEqual(
      await roomInstructionsForTurn(root, "101", "topic", bindings),
      "Owner guidance for this Telegram group:\nGROUP SENTINEL\n\nAdditional owner guidance for this topic:\nTOPIC SENTINEL",
    );
    strictEqual(
      await roomInstructionsForTurn(root, "101", "other", bindings),
      "Owner guidance for this Telegram group:\nOTHER SENTINEL",
    );
    strictEqual(
      await roomInstructionsForTurn(root, "101", "dm", bindings),
      undefined,
    );
    strictEqual(
      await roomInstructionsForTurn(root, "202", "topic", bindings),
      undefined,
    );
    bindings[0].enabled = false;
    strictEqual(
      await roomInstructionsForTurn(root, "101", "topic", bindings),
      "Additional owner guidance for this topic:\nTOPIC SENTINEL",
    );
    bindings[1].enabled = false;
    strictEqual(
      await roomInstructionsForTurn(root, "101", "topic", bindings),
      undefined,
    );
    bindings[1].enabled = true;
    await saveGroupInstructions(root, { ...key, topicId: "7", text: "EDITED" });
    strictEqual(
      (await roomInstructionsForTurn(root, "101", "topic", bindings))?.includes(
        "EDITED",
      ),
      true,
    );
    await saveGroupInstructions(root, { ...key, topicId: "7", text: "" });
    strictEqual(
      await roomInstructionsForTurn(root, "101", "topic", bindings),
      undefined,
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("active prompt hook supplies room guidance without a Telegram connection", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-guidance-hook-" });
  const bindings = [
    { chatId: "-500", topicId: "", conversationId: "group", enabled: true },
    { chatId: "-500", topicId: "7", conversationId: "topic", enabled: true },
  ];
  const services: PluginServices = {
    statePath: root,
    externalConversations: {
      recordTelegramDm: () => Promise.resolve({ status: "ignored" }),
      listTelegramGroupSettings: () => Promise.resolve(bindings),
    } as unknown as PluginServices["externalConversations"],
    psychopompDevelopment: {
      participation: "observe-only",
      token: "101:synthetic",
      outbound: false,
      request: (_url, options) =>
        new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () =>
            reject(new Error("stopped")), { once: true });
        }),
      reportFailure: () => {},
    },
  };
  try {
    await saveGroupInstructions(root, {
      botId: "101",
      chatId: "-500",
      topicId: "",
      text: "GROUP SENTINEL",
    });
    await saveGroupInstructions(root, {
      botId: "101",
      chatId: "-500",
      topicId: "7",
      text: "TOPIC SENTINEL",
    });
    start(services);
    strictEqual(
      await promptHooks[0].run({ conversationId: "topic" }),
      "Owner guidance for this Telegram group:\nGROUP SENTINEL\n\nAdditional owner guidance for this topic:\nTOPIC SENTINEL",
    );
    strictEqual(
      await promptHooks[0].run({ conversationId: "unrelated" }),
      undefined,
    );
    bindings[1].enabled = false;
    strictEqual(
      await promptHooks[0].run({ conversationId: "topic" }),
      undefined,
    );
  } finally {
    await stop();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("settings route refuses unapproved room and oversized guidance", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-guidance-route-" });
  let enabled = false;
  const services: PluginServices = {
    statePath: root,
    readSecrets: () => Promise.resolve({ [TOKEN_KEY]: "101:synthetic" }),
    externalConversations: {
      listTelegramGroupSettings: () =>
        Promise.resolve([{
          chatId: "-500",
          topicId: "",
          conversationId: "group",
          enabled,
          stale: false,
          needsReapproval: false,
        }]),
    } as unknown as PluginServices["externalConversations"],
  };
  const route = createSettingsRoutes(() => Promise.resolve(), () => undefined)
    .find((item) => item.path === "/group-instructions")!;
  const call = (text: string, headers = {}) =>
    route.handler(
      new Request(
        "http://localhost/api/plugins/psychopomp/group-instructions",
        {
          method: "POST",
          headers,
          body: JSON.stringify({ chatId: "-500", topicId: "", text }),
        },
      ),
      services,
    );
  try {
    strictEqual(
      (await call("FORGED EXTERNAL TEXT", { "Sec-Fetch-Site": "cross-site" }))
        .status,
      403,
    );
    strictEqual((await call("UNAPPROVED")).status, 409);
    enabled = true;
    strictEqual((await call("x".repeat(2001))).status, 400);
    strictEqual((await call("OWNER SENTINEL")).status, 200);
    strictEqual((await listGroupInstructions(root))[0].text, "OWNER SENTINEL");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
