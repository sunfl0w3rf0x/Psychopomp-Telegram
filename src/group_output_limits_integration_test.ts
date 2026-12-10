import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { groupTurnLimits } from "./group-limits.ts";
import { start, stop } from "./plugin.ts";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name:
    "group output limit holds a committed journal row and resumes without replay",
  ignore: !source,
  async fn() {
    const { DBClient } = await import(
      pathToFileURL(join(source!, "packages/psycheros/src/db/client.ts")).href
    );
    const { createExternalConversationService } = await import(
      pathToFileURL(
        join(
          source!,
          "packages/psycheros/src/plugins/external-conversations.ts",
        ),
      ).href
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-output-limit-" });
    const db = new DBClient(join(root, "host.db"));
    const service = createExternalConversationService(db);
    const statePath = join(root, "state");
    const key = { botId: "101", chatId: "-500", topicId: "1" };
    const sent: string[] = [];
    const request: typeof fetch = (url, init) => {
      if (String(url).endsWith("/sendMessage")) {
        const body = JSON.parse(String(init?.body));
        sent.push(body.text);
        return Promise.resolve(
          Response.json({
            ok: true,
            result: { message_id: 100 + sent.length },
          }),
        );
      }
      return new Promise((_resolve, reject) =>
        init?.signal?.addEventListener(
          "abort",
          () => reject(init.signal?.reason),
          { once: true },
        )
      );
    };
    const services = {
      statePath,
      externalConversations: service,
      env: { get: () => undefined },
      psychopompDevelopment: {
        participation: "observe-only" as const,
        outbound: true,
        token: "101:synthetic",
        request,
        reportFailure: (error: unknown) => {
          throw error;
        },
        sendIntervalMs: 0,
      },
    };
    const until = async (condition: () => boolean | Promise<boolean>) => {
      const deadline = Date.now() + 3000;
      while (!await condition()) {
        if (Date.now() > deadline) {
          throw new Error("Synthetic output state did not settle");
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    try {
      const binding = await service.enableTelegramGroup(key, {
        chatType: "supergroup",
        title: "Synthetic room",
        authorizationModel: "room-blocklist-v2",
        blockedHumanIds: [],
        blockedBotIds: [],
      });
      await groupTurnLimits(statePath).configure({
        senderHourlyLimit: 12,
        installationHourlyLimit: 60,
        outboundSegmentsHourlyLimit: 1,
        reactionHourlyLimit: 30,
      });
      db.addMessage(
        binding.conversationId,
        { role: "assistant", content: "First public answer" },
        undefined,
        true,
      );
      db.addMessage(
        binding.conversationId,
        { role: "assistant", content: "S".repeat(4100) },
        undefined,
        true,
      );
      start(services);
      await until(async () =>
        (await service.listTelegramGroupSettings("101"))
          .some((row: { outboundPaused: boolean }) => row.outboundPaused)
      );
      await stop();
      deepStrictEqual(sent, ["First public answer"]);
      strictEqual(
        (await service.listTelegramGroupPendingDeliveries("101"))
          .some((row: { contentPreview: string }) =>
            row.contentPreview.startsWith("S")
          ),
        true,
      );
      strictEqual(
        (await groupTurnLimits(statePath).status("101"))
          .outputHolds.length,
        1,
      );
      await groupTurnLimits(statePath).configure({
        senderHourlyLimit: 12,
        installationHourlyLimit: 60,
        outboundSegmentsHourlyLimit: 3,
        reactionHourlyLimit: 30,
      });
      await service.setTelegramGroupOutboundPaused(key, false);
      start(services);
      await until(() => sent.length === 3);
      await stop();
      strictEqual(sent[0], "First public answer");
      strictEqual(sent.slice(1).join(""), "S".repeat(4100));
      strictEqual(
        (await groupTurnLimits(statePath).status("101"))
          .outputHolds.length,
        0,
      );
    } finally {
      await stop();
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
