import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import { GroupTurnLimits } from "./group-limits.ts";
import type { PluginServices } from "./plugin.ts";

Deno.test("safety settings save, reload, and survive a mode change", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-safety-route-" });
  const config = {
    senderHourlyLimit: 60,
    installationHourlyLimit: 180,
    outboundSegmentsHourlyLimit: 360,
    reactionHourlyLimit: 100,
  };
  let modeChanges = 0;
  const services: PluginServices = {
    statePath: root,
    readSecrets: () => Promise.resolve({ [TOKEN_KEY]: "101:synthetic" }),
    externalConversations: {
      setTelegramGroupTurnPolicy: () => {
        modeChanges++;
        return Promise.resolve();
      },
    } as unknown as PluginServices["externalConversations"],
  };
  const routes = createSettingsRoutes(
    () => Promise.resolve(),
    () => undefined,
  );
  const call = (path: string, method: string, body?: unknown) =>
    routes.find((row) => row.path === path && row.method === method)!.handler(
      new Request(`http://localhost/api/plugins/psychopomp${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      services,
    );
  try {
    const original = await (await call("/chats", "GET")).json();
    deepStrictEqual(original.groupSafety.config, {
      senderHourlyLimit: 12,
      installationHourlyLimit: 60,
      outboundSegmentsHourlyLimit: 120,
      reactionHourlyLimit: 30,
    });
    strictEqual((await call("/group-safety", "POST", config)).status, 200);
    deepStrictEqual(
      (await (await call("/chats", "GET")).json()).groupSafety.config,
      config,
    );
    strictEqual(
      (await call("/group-turn-policy", "POST", {
        chatId: "-500",
        topicId: "1",
        mode: "active",
        paused: false,
        botReplies: true,
      })).status,
      200,
    );
    strictEqual(modeChanges, 1);
    deepStrictEqual(
      (await (await call("/chats", "GET")).json()).groupSafety.config,
      config,
    );
    deepStrictEqual(
      (await new GroupTurnLimits(root).status("101")).config,
      config,
    );
    strictEqual(
      (await call("/group-safety", "POST", {
        ...config,
        installationHourlyLimit: 501,
      })).status,
      400,
    );
    deepStrictEqual(
      (await (await call("/chats", "GET")).json()).groupSafety.config,
      config,
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
