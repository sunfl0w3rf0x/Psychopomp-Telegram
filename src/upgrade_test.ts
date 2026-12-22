/** Verify Psycheros's real same-ID installer against synthetic Psychopomp state. */
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const upstream = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");
const project = join(dirname(fileURLToPath(import.meta.url)), "..");

Deno.test({
  name: "0.3.0-rc.15 zip is accepted by the pinned Psycheros installer",
  ignore: !upstream,
  async fn() {
    const { default: JSZip } = await import("npm:jszip@3");
    const { PluginInstaller } = await import(
      pathToFileURL(
        join(upstream!, "packages/psycheros/src/plugins/installer.ts"),
      )
        .href
    );
    const root = await Deno.makeTempDir({ prefix: "psychopomp-package-" });
    try {
      const zip = new JSZip();
      zip.file(
        "plugin.json",
        await Deno.readTextFile(join(project, "plugin.json")),
      );
      let runtimeFiles = 0;
      for await (const entry of Deno.readDir(join(project, "src"))) {
        if (
          !entry.isFile || !entry.name.endsWith(".ts") ||
          entry.name.endsWith("_test.ts")
        ) continue;
        zip.file(
          `src/${entry.name}`,
          await Deno.readFile(join(project, "src", entry.name)),
        );
        runtimeFiles++;
      }
      const preview = await new PluginInstaller(root).inspectZip(
        await zip.generateAsync({ type: "uint8array" }),
        "psychopomp-0.3.0-rc.15.zip",
      );
      strictEqual(preview.manifest.id, "psychopomp");
      strictEqual(preview.manifest.version, "0.3.0-rc.15");
      strictEqual(preview.manifest.apiVersion, 3);
      strictEqual(preview.manifest.enabled, false);
      strictEqual(preview.restartRequired, true);
      strictEqual(runtimeFiles > 0, true);
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  },
});

for (
  const previousVersion of [
    "0.1.1",
    "0.2.0",
    "0.3.0-rc.1",
    "0.3.0-rc.2",
    "0.3.0-rc.3",
    "0.3.0-rc.4",
    "0.3.0-rc.5",
    "0.3.0-rc.6",
    "0.3.0-rc.7",
    "0.3.0-rc.8",
    "0.3.0-rc.9",
    "0.3.0-rc.10",
    "0.3.0-rc.11",
    "0.3.0-rc.12",
    "0.3.0-rc.13",
    "0.3.0-rc.14",
  ]
) {
  Deno.test({
    name:
      `same-ID ${previousVersion} upgrade to 0.3.0 candidate preserves state after offline transfer`,
    ignore: !upstream,
    async fn() {
      const source = upstream!;
      const { default: JSZip } = await import("npm:jszip@3");
      const { PluginInstaller } = await import(
        pathToFileURL(
          join(source, "packages/psycheros/src/plugins/installer.ts"),
        )
          .href
      );
      const { DBClient } = await import(
        pathToFileURL(join(source, "packages/psycheros/src/db/client.ts"))
          .href
      );
      const { createExternalConversationService } = await import(
        pathToFileURL(
          join(
            source,
            "packages/psycheros/src/plugins/external-conversations.ts",
          ),
        ).href
      );
      const root = await Deno.makeTempDir({ prefix: "psychopomp-upgrade-" });
      const pluginDir = join(root, ".psycheros", "plugins", "psychopomp");
      const stateDir = join(pluginDir, "state");
      const secretPath = join(
        root,
        ".psycheros",
        "plugin-secrets",
        "psychopomp.env",
      );
      const logPath = join(root, ".psycheros", "plugin-logs", "psychopomp.log");
      const dbPath = join(root, ".psycheros", "psycheros.db").replaceAll(
        "\\",
        "/",
      );
      const newManifest = JSON.parse(
        await Deno.readTextFile(join(project, "plugin.json")),
      );
      strictEqual(newManifest.id, "psychopomp");
      strictEqual(newManifest.version, "0.3.0-rc.15");
      let db: InstanceType<typeof DBClient> | undefined;
      let groupConversationId: string | undefined;
      try {
        await Deno.mkdir(join(pluginDir, "src"), { recursive: true });
        await Deno.mkdir(stateDir);
        await Deno.mkdir(dirname(secretPath), { recursive: true });
        await Deno.mkdir(dirname(logPath), { recursive: true });
        await Deno.writeTextFile(
          join(pluginDir, "plugin.json"),
          JSON.stringify({
            ...newManifest,
            version: previousVersion,
            enabled: true,
          }),
        );
        await Deno.writeTextFile(
          join(pluginDir, "src", "plugin.ts"),
          `export default {version: "${previousVersion}"};`,
        );
        await Deno.writeTextFile(
          join(pluginDir, "src", "obsolete.ts"),
          "old code",
        );
        const progress = JSON.stringify({
          version: 1,
          botId: "123",
          offset: 47,
        });
        const discovery = JSON.stringify([{
          botId: "123",
          chatId: "456",
          displayName: "Synthetic sender",
          lastSeenAt: 1,
        }]);
        const groupDiscovery = JSON.stringify([{
          botId: "123",
          chatId: "-900",
          topicId: "7",
          chatTitle: "Synthetic room",
          participants: [],
          lastSeenAt: 1,
        }]);
        await Deno.writeTextFile(
          join(stateDir, "polling-progress.json"),
          progress,
        );
        await Deno.writeTextFile(
          join(stateDir, "discovered-dms.json"),
          discovery,
        );
        await Deno.writeTextFile(
          join(stateDir, "discovered-groups.json"),
          groupDiscovery,
        );
        const guidance = JSON.stringify({
          version: 1,
          entries: [{
            botId: "123",
            chatId: "-900",
            topicId: "7",
            text: "Synthetic owner guidance",
          }],
        });
        await Deno.writeTextFile(
          join(stateDir, "group-instructions.json"),
          guidance,
        );
        const rc9DmGuidance = JSON.stringify({
          version: 1,
          entries: [{
            botId: "123",
            chatId: "456",
            text: "Synthetic private guidance",
          }],
        });
        if (previousVersion === "0.3.0-rc.9") {
          await Deno.writeTextFile(
            join(stateDir, "dm-instructions.json"),
            rc9DmGuidance,
          );
        }
        const rc7Contacts = JSON.stringify({
          version: 1,
          contacts: [{
            botId: "123",
            accountId: "789",
            kind: "bot",
            state: "approved",
            label: "Synthetic peer",
            displayName: "Peer",
            notes: "",
            verified: true,
            reachable: true,
          }],
          knocks: [],
          attempts: [],
          hardStops: [{ botId: "123", accountId: "789" }],
          intents: [],
        });
        if (previousVersion === "0.3.0-rc.7") {
          await Deno.writeTextFile(
            join(stateDir, "private-contacts.json"),
            rc7Contacts,
          );
        }
        const rc8Contacts = JSON.stringify({
          version: 1,
          contacts: [{
            botId: "123",
            accountId: "789",
            kind: "bot",
            state: "paused",
            label: "Synthetic peer",
            displayName: "Peer",
            notes: "owner note",
            verified: true,
            reachable: true,
          }],
          knocks: [],
          attempts: [],
          intents: [],
        });
        const rc8Policy = JSON.stringify({
          version: 1,
          primary: [{
            botId: "123",
            accountId: "456",
            legacyHumanExempt: false,
            explicit: true,
          }],
          config: {
            senderHourlyLimit: 12,
            installationHourlyLimit: 60,
            outboundSegmentsHourlyLimit: 120,
            reactionHourlyLimit: 30,
          },
          attempts: [{
            botId: "123",
            chatId: "789",
            messageId: "17",
            at: 1_800_000_000_000,
            allowed: false,
          }],
          outputs: [],
          deferred: [{
            botId: "123",
            chatId: "789",
            conversationId: "synthetic-peer",
            messageId: "17",
            latestMessageId: "17",
            dueAt: 1_800_003_600_000,
            state: "pending",
          }],
        });
        if (previousVersion === "0.3.0-rc.8") {
          await Deno.writeTextFile(
            join(stateDir, "private-contacts.json"),
            rc8Contacts,
          );
          await Deno.writeTextFile(
            join(stateDir, "private-dm-policy.json"),
            rc8Policy,
          );
        }
        const safety = JSON.stringify({
          version: 1,
          config: {
            senderHourlyLimit: 12,
            installationHourlyLimit: 60,
            outboundSegmentsHourlyLimit: 120,
            reactionHourlyLimit: 30,
          },
          attempts: [{ at: 100_000, botId: "123", senderId: "42" }],
          holds: [],
          outputAttempts: [],
          outputHolds: [],
          reactionAttempts: [],
        });
        if (
          previousVersion === "0.3.0-rc.2" || previousVersion === "0.3.0-rc.3"
        ) {
          await Deno.writeTextFile(
            join(stateDir, "group-turn-limits.json"),
            safety,
          );
        }
        const mockSecret =
          "PSYCHEROS_PLUGIN_PSYCHOPOMP_TELEGRAM_BOT_TOKEN=123:synthetic\n";
        await Deno.writeTextFile(secretPath, mockSecret);
        await Deno.writeTextFile(logPath, "synthetic historical diagnostic\n");

        db = new DBClient(dbPath);
        const key = { botId: "123", chatId: "456" };
        const bound = db.enableTelegramDm(key);
        db.setTelegramDmParticipation(key, "active");
        if (previousVersion !== "0.1.1") {
          groupConversationId = db.enableTelegramGroup(
            { botId: "123", chatId: "-900", topicId: "7" },
            {
              chatType: "supergroup",
              title: "Synthetic room",
              authorizationModel: "room-blocklist-v2",
              blockedHumanIds: [],
              blockedBotIds: [],
            },
          ).conversationId;
        }
        db.addMessage(
          bound.conversationId,
          { role: "assistant", content: "Synthetic public reply" },
          undefined,
          true,
        );
        const delivery = db.claimTelegramDmDelivery(key.botId)!;
        db.finishTelegramDmDelivery(
          delivery.sequence,
          "uncertain",
          "Mock network failure",
        );
        db.close();
        db = undefined;

        const entrypoint =
          pathToFileURL(join(pluginDir, "src", "plugin.ts")).href;
        const cachedOld = await import(entrypoint);
        strictEqual(cachedOld.default.version, previousVersion);
        const zip = new JSZip();
        zip.file(
          "plugin.json",
          JSON.stringify({ ...newManifest, enabled: true }),
        );
        zip.file("src/plugin.ts", 'export default {version: "0.3.0-rc.15"};');
        const installer = new PluginInstaller(root);
        const preview = await installer.inspectZip(
          await zip.generateAsync({ type: "uint8array" }),
          "psychopomp-0.3.0-rc.15.zip",
        );
        strictEqual(preview.existing?.version, previousVersion);
        strictEqual(preview.manifest.version, "0.3.0-rc.15");
        strictEqual(preview.restartRequired, true);
        const result = await installer.installDraft(preview.draftId);
        strictEqual(result.backupPath !== undefined, true);
        strictEqual(result.restartRequired, true);
        strictEqual(
          JSON.parse(await Deno.readTextFile(join(pluginDir, "plugin.json")))
            .version,
          "0.3.0-rc.15",
        );
        strictEqual(
          await Deno.readTextFile(
            join(result.backupPath!, "state", "polling-progress.json"),
          ),
          progress,
        );
        strictEqual(
          await Deno.stat(stateDir).then(() => true, () => false),
          false,
        );
        strictEqual(
          await Deno.stat(join(pluginDir, "src", "obsolete.ts")).then(
            () => true,
            () => false,
          ),
          false,
        );
        strictEqual(await Deno.readTextFile(secretPath), mockSecret);
        strictEqual(
          await Deno.readTextFile(logPath),
          "synthetic historical diagnostic\n",
        );
        strictEqual(
          (await import(entrypoint)).default.version,
          previousVersion,
        );

        // A stopped-host repair can restore state before the new process starts.
        await Deno.mkdir(stateDir);
        for await (
          const entry of Deno.readDir(join(result.backupPath!, "state"))
        ) {
          if (!entry.isFile) continue;
          const file = entry.name;
          await Deno.copyFile(
            join(result.backupPath!, "state", file),
            join(stateDir, file),
          );
        }
        strictEqual(
          await Deno.readTextFile(join(stateDir, "polling-progress.json")),
          progress,
        );
        strictEqual(
          await Deno.readTextFile(join(stateDir, "discovered-dms.json")),
          discovery,
        );
        strictEqual(
          await Deno.readTextFile(join(stateDir, "discovered-groups.json")),
          groupDiscovery,
        );
        strictEqual(
          await Deno.readTextFile(join(stateDir, "group-instructions.json")),
          guidance,
        );
        if (previousVersion === "0.3.0-rc.9") {
          strictEqual(
            await Deno.readTextFile(
              join(stateDir, "dm-instructions.json"),
            ),
            rc9DmGuidance,
          );
        }
        if (previousVersion === "0.3.0-rc.7") {
          strictEqual(
            await Deno.readTextFile(
              join(stateDir, "private-contacts.json"),
            ),
            rc7Contacts,
          );
        }
        if (previousVersion === "0.3.0-rc.8") {
          strictEqual(
            await Deno.readTextFile(
              join(stateDir, "private-contacts.json"),
            ),
            rc8Contacts,
          );
          strictEqual(
            await Deno.readTextFile(
              join(stateDir, "private-dm-policy.json"),
            ),
            rc8Policy,
          );
        }
        if (
          previousVersion === "0.3.0-rc.2" || previousVersion === "0.3.0-rc.3"
        ) {
          strictEqual(
            await Deno.readTextFile(join(stateDir, "group-turn-limits.json")),
            safety,
          );
        }
        const fresh = await new Deno.Command(Deno.execPath(), {
          args: [
            "eval",
            `console.log((await import(${
              JSON.stringify(entrypoint)
            })).default.version)`,
          ],
          stdout: "piped",
          stderr: "piped",
        }).output();
        strictEqual(
          fresh.success,
          true,
          new TextDecoder().decode(fresh.stderr),
        );
        strictEqual(
          new TextDecoder().decode(fresh.stdout).trim(),
          "0.3.0-rc.15",
        );

        db = new DBClient(dbPath);
        const settings = await createExternalConversationService(db)
          .listTelegramDmSettings("123");
        deepStrictEqual(
          settings.bindings.map((row: {
            chatId: string;
            conversationId: string;
            enabled: boolean;
            participation: string;
          }) => [
            row.chatId,
            row.conversationId,
            row.enabled,
            row.participation,
          ]),
          [["456", bound.conversationId, true, "active"]],
        );
        strictEqual(
          db.listTelegramDmDeliveryActivity("123")[0].state,
          "uncertain",
        );
        strictEqual(db.claimTelegramDmDelivery("123"), null);
        if (groupConversationId) {
          const groups = db.listTelegramGroupBindings("123");
          strictEqual(groups[0].conversationId, groupConversationId);
          strictEqual(groups[0].enabled, true);
          strictEqual(groups[0].blockedSenders.length, 0);
        }
      } finally {
        db?.close();
        await Deno.remove(root, { recursive: true });
      }
    },
  });
}
