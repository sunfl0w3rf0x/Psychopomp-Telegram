import { strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PrivateContacts } from "./private-contacts.ts";
import { privateDmPolicy } from "./private-dm-policy.ts";
import { dmReactionTool, setReactionRuntime } from "./reactions.ts";
import { sendTelegramDmTool, setSendDmRuntime } from "./send-dm-tool.ts";
import { voluntaryDestinations } from "./destinations.ts";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({ name: "claimed goodnight DM reacts without text to its exact receipt",
  ignore: !source, async fn() {
    const { Server } = await import(pathToFileURL(join(source!,
      "packages/psycheros/src/server/server.ts")).href);
    const { createExternalConversationService } = await import(pathToFileURL(join(source!,
      "packages/psycheros/src/plugins/external-conversations.ts")).href);
    const root = await Deno.makeTempDir();
    const server = new Server({ port: 0, hostname: "127.0.0.1",
      projectRoot: join(source!, "packages/psycheros"), dataRoot: root,
      memoryEnabled: false, ragConfig: { enabled: false } });
    const host = server as unknown as { db: {
      getMessages(id: string): Array<{ role: string; content: string }>;
      peekTelegramDmDelivery(botId: string): unknown;
    }; llm: unknown; tools: unknown; vaultManager: {
      reconcile(): Promise<void>; search(): Promise<unknown[]> };
      runExternalTelegramTurn(id: string, messageId: string, content: string,
        allowed: () => boolean, allowLater?: boolean, group?: boolean,
        target?: { kind: "group" | "dm"; messageId: string }): Promise<void> };
    host.vaultManager.reconcile = () => Promise.resolve();
    host.vaultManager.search = () => Promise.resolve([]);
    const statePath = join(root, "plugin-state");
    const controller = new AbortController();
    const service = createExternalConversationService(host.db, {
      runTurn: (id: string, messageId: string, content: string,
        allowed: () => boolean, allowLater?: boolean, group?: boolean,
        target?: { kind: "group" | "dm"; messageId: string }) =>
        host.runExternalTelegramTurn(id, messageId, content, allowed,
          allowLater, group, target),
    });
    let modelCalls = 0;
    let sends = 0;
    const incoming = (messageId: string, text: string) => ({ botId: "101",
      chatId: "202", messageId, senderId: "202", senderName: "Synthetic peer",
      senderIsBot: true, sentAt: 1_700_000_000, text });
    host.llm = { persistentReasoningIntraTurn: false,
      async *chatStream() {
        modelCalls++;
        if (modelCalls === 1) {
          // The next receipt arrives after this turn's snapshot. It must not
          // change the reaction target selected by the first host claim.
          strictEqual((await service.recordTelegramDm(incoming("8", "One more thought"))).status,
            "recorded");
        }
        if (modelCalls > 2) throw new Error("Terminal DM action resumed generation");
        yield { type: "tool_call", toolCall: { id: `dm-action-${modelCalls}`,
          type: "function", function: { name: "react_in_telegram_dm",
            arguments: modelCalls === 1
              ? '{"action":"react","emoji":"❤️"}' : '{"action":"pass"}' } } };
        yield { type: "done", finishReason: "tool_calls" };
      } };
    try {
      const key = { botId: "101", chatId: "202" };
      const binding = await service.enableTelegramDm(key);
      await service.setTelegramDmParticipation(key, "active");
      await new PrivateContacts(statePath).addOutbound("101", "202",
        "@synthetic_peer", "Peer");
      await new PrivateContacts(statePath).receive({
        ...incoming("6", "Independent hello"), updateId: 6,
        senderUsername: "synthetic_peer",
      }, async () => {});
      setSendDmRuntime({ botId: "101", statePath,
        signal: controller.signal, service });
      const destination = (await voluntaryDestinations(statePath, "101",
        service)).find((row) => row.kind === "companion")!.selector;
      strictEqual((await sendTelegramDmTool.execute({ destination,
        text: "Independent invitation" }, { toolCallId: "voluntary-1",
        conversationId: "source" })).isError, undefined);
      host.tools = { getDefinitions: () => [dmReactionTool.definition],
        executeAll: (calls: Array<{ id: string; function: { arguments: string } }>,
          context: { telegramReactionTarget?: { kind: "group" | "dm"; messageId: string };
            externalTurnAllowed?: () => boolean }) => Promise.all(calls.map((call) =>
          dmReactionTool.execute(JSON.parse(call.function.arguments), {
            toolCallId: call.id, conversationId: binding.conversationId,
            telegramReactionTarget: context.telegramReactionTarget,
            externalTurnAllowed: context.externalTurnAllowed })) ) };
      setReactionRuntime({ botId: "101", statePath, signal: controller.signal,
        service, send: async (chatId, messageId) => {
          strictEqual(chatId, "202"); strictEqual(messageId, "7"); sends++;
        } });
      strictEqual((await service.recordTelegramDm(incoming("7", "Goodnight again"))).status,
        "recorded");
      const policy = privateDmPolicy(statePath);
      strictEqual(await policy.admit("101", "202", binding.conversationId, "7"), "run");
      await policy.dispatch("101", "202", "7", service);
      strictEqual(sends, 1);
      strictEqual(modelCalls, 1);
      strictEqual((await policy.status("101")).deferred.length, 0);
      strictEqual((host.db.peekTelegramDmDelivery("101") as
        { content?: string } | null)?.content, "Independent invitation");
      strictEqual(host.db.getMessages(binding.conversationId)
        .filter((row) => row.role === "assistant" && row.content.trim()).length, 1);
      strictEqual(await service.requestTelegramDmTurn({ ...key, messageId: "7" })
        .then((r: { state: string }) => r.state), "duplicate");
      strictEqual(modelCalls, 1);
      strictEqual(await policy.admit("101", "202", binding.conversationId, "8"), "run");
      await policy.dispatch("101", "202", "8", service);
      // The first turn's later assistant tool row belongs to message 7.
      // Message 8 keeps its own opportunity and can deliberately pass.
      strictEqual(modelCalls, 2);
      strictEqual(sends, 1);
      strictEqual((await policy.status("101")).deferred.length, 0);
      strictEqual(await service.getTelegramDmTurnState?.({ ...key,
        messageId: "8" }), "completed");
      strictEqual(host.db.getMessages(binding.conversationId)
        .filter((row) => row.role === "user").length, 2);
      strictEqual((await sendTelegramDmTool.execute({ destination,
        text: "A new independent topic" }, { toolCallId: "voluntary-2",
        conversationId: "source" })).isError, undefined);
      strictEqual(host.db.getMessages(binding.conversationId)
        .filter((row) => row.role === "assistant" && row.content.trim()).length, 2);
    } finally { setSendDmRuntime(); setReactionRuntime(); await server.stop();
      await Deno.remove(root, { recursive: true }); }
  } });
