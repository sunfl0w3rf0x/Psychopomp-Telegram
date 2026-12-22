import { strictEqual } from "node:assert/strict";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import type { PluginServices } from "./plugin.ts";

Deno.test("private delivery review route scopes bot and refuses invalid requests", async () => {
  const calls: unknown[][] = [];
  const services: PluginServices = {
    statePath: await Deno.makeTempDir(),
    readSecrets: () => Promise.resolve({ [TOKEN_KEY]: "101:synthetic" }),
    externalConversations: {
      reconcileTelegramDmDelivery: (...args: unknown[]) => {
        calls.push(args);
        if (args[1] !== "500") throw new Error("Private delivery not found");
        return Promise.resolve({ reconciled: true });
      },
    } as unknown as PluginServices["externalConversations"],
  };
  const route = createSettingsRoutes(() => Promise.resolve(), () => undefined)
    .find((item) => item.path === "/dm-reconcile")!;
  const call = (body: unknown, headers = {}) => route.handler(
    new Request("http://localhost/api/plugins/psychopomp/dm-reconcile", {
      method: "POST", headers, body: JSON.stringify(body),
    }), services);
  try {
    strictEqual((await call({ chatId: "500", sequence: 3, decision: "retry" })).status, 400);
    strictEqual((await call({ chatId: "500", sequence: 3, decision: "skip" },
      { "Sec-Fetch-Site": "cross-site" })).status, 403);
    strictEqual((await call({ chatId: "501", sequence: 3, decision: "skip" })).status, 409);
    strictEqual((await call({ chatId: "500", sequence: 3, decision: "confirmed" })).status, 200);
    strictEqual(calls.length, 2);
    strictEqual(calls[1][0], "101");
    strictEqual(calls[1][1], "500");
  } finally {
    await Deno.remove(services.statePath, { recursive: true });
  }
});
