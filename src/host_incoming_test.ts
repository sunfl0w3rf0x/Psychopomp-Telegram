/** Offline Telegram parser → Psychopomp intake → real Psycheros host service. */
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { start, stop } from "./plugin.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";

const upstream = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");
// The isolated candidate reapplies the cumulative patch to this pinned source.
const requiredHostAncestor = "2b954d94bb0ead700895cd92b9ec04926d1452d5";
const botId = "123";
const enabledId = 111_222_333;
const disabledId = 444_555_666;
const unboundId = 777_888_999;
const staleId = 222_333_444;

function update(id: number, chatId: number, messageId: number, name: string) {
  return {
    update_id: id,
    message: {
      chat: { id: chatId, type: "private" },
      message_id: messageId,
      from: { id: chatId, first_name: name, is_bot: false },
      date: 1_700_000_000,
      text: "A synthetic hello",
    },
  };
}

async function deliver(
  updates: ReturnType<typeof update>[],
  service: PsycherosExternalConversationService,
  statePath: string,
) {
  const results: unknown[] = [];
  const failures: unknown[] = [];
  const finished = Promise.withResolvers<void>();
  let polls = 0;
  let outgoing = 0;
  const request: typeof fetch = (url, options) => {
    if (String(url).endsWith("/sendMessage")) {
      outgoing++;
      throw new Error("Unexpected outbound Telegram request");
    }
    polls++;
    if (polls === 1) {
      return Promise.resolve(Response.json({ ok: true, result: updates }));
    }
    finished.resolve();
    return new Promise((_resolve, reject) => {
      options?.signal?.addEventListener(
        "abort",
        () => reject(options.signal?.reason),
        { once: true },
      );
    });
  };
  start({
    statePath,
    externalConversations: {
      async recordTelegramDm(input) {
        const result = await service.recordTelegramDm(input);
        results.push(result);
        return result;
      },
    },
    psychopompDevelopment: {
      participation: "observe-only",
      token: `${botId}:synthetic`,
      request,
      reportFailure(error) {
        failures.push(error);
        finished.resolve();
      },
    },
  });
  try {
    await finished.promise;
  } finally {
    await stop();
  }
  deepStrictEqual(failures, []);
  strictEqual(outgoing, 0);
  strictEqual(polls, 2);
  return results;
}

Deno.test({
  name:
    "synthetic Telegram updates record only enabled bound DMs through the host",
  ignore: !upstream,
  async fn() {
    const source = upstream!;
    const git = await new Deno.Command("git", {
      args: ["merge-base", "--is-ancestor", requiredHostAncestor, "HEAD"],
      cwd: source,
    }).output();
    strictEqual(git.success, true);
    const { DBClient } = await import(
      pathToFileURL(join(
        source,
        "packages/psycheros/src/db/client.ts",
      )).href
    );
    const { createExternalConversationService } = await import(
      pathToFileURL(
        join(
          source,
          "packages/psycheros/src/plugins/external-conversations.ts",
        ),
      ).href
    );
    const { Server } = await import(
      pathToFileURL(
        join(source, "packages/psycheros/src/server/server.ts"),
      ).href
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-incoming-" });
    const dbPath = join(root, ".psycheros", "psycheros.db").replaceAll(
      "\\",
      "/",
    );
    let db = new DBClient(dbPath);
    try {
      const enabledKey = { botId, chatId: String(enabledId) };
      const disabledKey = { botId, chatId: String(disabledId) };
      const staleKey = { botId, chatId: String(staleId) };
      const enabled = db.enableTelegramDm(enabledKey);
      const disabled = db.enableTelegramDm(disabledKey);
      db.setTelegramDmEnabled(disabledKey, false);
      const stale = db.enableTelegramDm(staleKey);
      db.deleteConversation(stale.conversationId);

      const service = createExternalConversationService(db);
      const results = await deliver(
        [
          update(1, enabledId, 10, "Original sender"),
          update(2, enabledId, 10, "Renamed sender"),
          update(3, disabledId, 11, "Disabled sender"),
          update(4, unboundId, 12, "Unbound sender"),
          update(5, staleId, 13, "Stale sender"),
        ],
        service,
        join(root, "plugin-state"),
      );
      deepStrictEqual(
        results.map((value) => {
          const result = value as { status: string; reason?: string };
          return [result.status, result.reason];
        }),
        [
          ["recorded", undefined],
          ["duplicate", undefined],
          ["ignored", "disabled"],
          ["ignored", "unbound"],
          ["ignored", "stale"],
        ],
      );
      const messages = db.getMessages(enabled.conversationId);
      strictEqual(messages.length, 1);
      strictEqual(messages[0].role, "user");
      strictEqual(messages[0].content, "A synthetic hello");
      strictEqual(
        messages[0].metadata?.external?.provenance?.senderId,
        String(enabledId),
      );
      strictEqual(
        messages[0].metadata?.external?.provenance?.senderName,
        "Original sender",
      );
      strictEqual(db.getMessages(disabled.conversationId).length, 0);
      strictEqual(
        db.getTelegramDmBinding({ botId, chatId: String(unboundId) }),
        null,
      );
      const webServer = new Server({
        port: 0,
        hostname: "127.0.0.1",
        projectRoot: join(source, "packages/psycheros"),
        dataRoot: root,
        memoryEnabled: false,
        ragConfig: { enabled: false },
      });
      try {
        const handle = webServer as unknown as {
          handleRequest(request: Request): Promise<Response>;
        };
        const list = await handle.handleRequest(
          new Request("http://localhost/api/conversations"),
        );
        strictEqual(list.status, 200);
        strictEqual(
          (await list.json() as Array<{ id: string }>).some((row) =>
            row.id === enabled.conversationId
          ),
          true,
        );
        const response = await handle.handleRequest(
          new Request(
            `http://localhost/api/conversations/${enabled.conversationId}/messages`,
          ),
        );
        strictEqual(response.status, 200);
        const apiMessages = await response.json() as Array<{ id: string }>;
        strictEqual(apiMessages.length, 1);
        strictEqual(apiMessages[0].id, messages[0].id);
        const fragment = await handle.handleRequest(
          new Request(
            `http://localhost/fragments/chat/${enabled.conversationId}`,
          ),
        );
        strictEqual(fragment.status, 200);
        strictEqual(
          (await fragment.text()).includes("A synthetic hello"),
          true,
        );
      } finally {
        await webServer.stop();
      }
      const raw = db.getRawDb();
      strictEqual(
        (raw.prepare("SELECT COUNT(*) AS n FROM external_message_receipts")
          .get() as { n: number } | undefined)?.n,
        1,
      );
      strictEqual(
        (raw.prepare("SELECT COUNT(*) AS n FROM turn_metrics")
          .get() as { n: number } | undefined)?.n,
        0,
      );

      db.close();
      db = new DBClient(dbPath);
      const replay = await deliver(
        [update(6, enabledId, 10, "Another name")],
        createExternalConversationService(db),
        join(root, "plugin-state"),
      );
      strictEqual((replay[0] as { status: string }).status, "duplicate");
      strictEqual(db.getMessages(enabled.conversationId).length, 1);
      strictEqual(
        db.getMessages(enabled.conversationId)[0].metadata?.external?.provenance
          ?.senderName,
        "Original sender",
      );
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
