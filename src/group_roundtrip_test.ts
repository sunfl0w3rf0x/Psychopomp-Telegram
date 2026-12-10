/** Two independent synthetic hosts share only one Telegram group transcript. */
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createIncomingHandler } from "./plugin.ts";
import { createTelegramTransport } from "./telegram.ts";
import { listDiscoveredGroups } from "./discovery.ts";
import { syncOutgoingOnce } from "./outbound.ts";

const source = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");
const chat = -4_503_599_627_370_495;
const chatId = String(chat);
const topicId = "1";

Deno.test({
  name:
    "two group installations record independently and exchange only public text",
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
    const root = await Deno.makeTempDir({ prefix: "psychopomp-two-groups-" });
    const a = new DBClient(join(root, "a.db"));
    const b = new DBClient(join(root, "b.db"));
    const aService = createExternalConversationService(a);
    const bService = createExternalConversationService(b);
    const aState = join(root, "a-state");
    const bState = join(root, "b-state");
    let updateId = 1;
    const update = (
      messageId: number,
      senderId: number,
      isBot: boolean,
      text: string,
    ) => ({
      update_id: updateId++,
      message: {
        chat: {
          id: chat,
          type: "supergroup",
          title: "Synthetic room",
          is_forum: true,
        },
        message_thread_id: 1,
        is_topic_message: true,
        message_id: messageId,
        from: {
          id: senderId,
          first_name: isBot ? "Peer bot" : "Member",
          is_bot: isBot,
        },
        date: 1_700_000_000,
        text,
      },
    });
    async function feed(
      botId: string,
      statePath: string,
      service: typeof aService,
      item: unknown,
    ) {
      const controller = new AbortController();
      const request: typeof fetch = () =>
        Promise.resolve(Response.json({
          ok: true,
          result: [item],
        }));
      const transport = createTelegramTransport(`${botId}:synthetic`, request);
      await transport.poll(async (message) => {
        await createIncomingHandler({
          statePath,
          externalConversations: service,
        }, botId)(message);
        controller.abort();
      }, controller.signal);
    }
    const sent: Array<
      {
        botId: string;
        chat_id: string;
        text: string;
        message_thread_id?: number;
        reply_parameters?: {
          message_id: number;
          allow_sending_without_reply: boolean;
        };
      }
    > = [];
    function send(botId: string, service: typeof aService) {
      const request: typeof fetch = (_url, init) => {
        const body = JSON.parse(String(init?.body));
        sent.push({ botId, ...body });
        return Promise.resolve(
          Response.json({
            ok: true,
            result: { message_id: 100 + sent.length },
          }),
        );
      };
      const transport = createTelegramTransport(`${botId}:synthetic`, request, {
        sendIntervalMs: 0,
      });
      return syncOutgoingOnce(
        {
          claimTelegramDmDelivery: (id) =>
            service.claimTelegramGroupDelivery(id),
          maySendTelegramDmDelivery: (id, seq) =>
            service.maySendTelegramGroupDelivery(id, seq),
          finishTelegramDmDelivery: (seq, state, reason) =>
            service.finishTelegramDmDelivery(seq, state, reason),
        },
        botId,
        (id, text, topic, item) =>
          transport.sendGroupText(
            id,
            topic ?? "",
            text,
            new AbortController().signal,
            {
              replyToMessageId: item?.replyToMessageId,
              onAccepted: (index, telegramId) =>
                service.recordTelegramGroupPart(
                  botId,
                  item!.sequence,
                  index,
                  telegramId,
                ),
            },
          ),
      );
    }
    try {
      const first = update(7, 42, false, "Discovery only");
      await feed("101", aState, aService, first);
      await feed("202", bState, bService, first);
      strictEqual(a.listConversations().length, 0);
      strictEqual(b.listConversations().length, 0);
      strictEqual((await listDiscoveredGroups(aState))[0].topicId, "1");
      const aBinding = await aService.enableTelegramGroup(
        { botId: "101", chatId, topicId },
        {
          chatType: "supergroup",
          title: "Synthetic room A",
          authorizationModel: "room-blocklist-v2",
          blockedHumanIds: [],
          blockedBotIds: [],
        },
      );
      const bBinding = await bService.enableTelegramGroup(
        { botId: "202", chatId, topicId },
        {
          chatType: "supergroup",
          title: "Synthetic room B",
          authorizationModel: "room-blocklist-v2",
          blockedHumanIds: [],
          blockedBotIds: [],
        },
      );
      const human = update(8, 42, false, "A shared question");
      await feed("101", aState, aService, human);
      await feed("202", bState, bService, human);
      strictEqual(a.getMessages(aBinding.conversationId).length, 1);
      strictEqual(b.getMessages(bBinding.conversationId).length, 1);
      a.addMessage(
        aBinding.conversationId,
        { role: "assistant", content: "Public reply from A" },
        undefined,
        true,
      );
      strictEqual(await send("101", aService), "sent");
      strictEqual(await send("101", aService), "idle");
      deepStrictEqual(sent as unknown, [{
        botId: "101",
        chat_id: chatId,
        message_thread_id: 1,
        text: "Public reply from A",
      }]);
      const peer = update(101, 101, true, "Public reply from A");
      await feed("101", aState, aService, peer); // local bot echo is ignored
      await feed("202", bState, bService, peer);
      strictEqual(a.getMessages(aBinding.conversationId).length, 2);
      const bRows = b.getMessages(bBinding.conversationId);
      strictEqual(bRows.length, 2);
      strictEqual(bRows[1].role, "user");
      strictEqual(bRows[1].metadata?.external?.provenance.senderKind, "bot");
      b.addMessage(
        bBinding.conversationId,
        { role: "assistant", content: "Public reply from B" },
        undefined,
        true,
      );
      strictEqual(await send("202", bService), "sent");
      await feed(
        "101",
        aState,
        aService,
        update(102, 202, true, "Public reply from B"),
      );
      strictEqual(
        a.getMessages(aBinding.conversationId).at(-1)?.metadata
          ?.external?.provenance.senderId,
        "202",
      );
      strictEqual(await send("101", aService), "idle");
      strictEqual(sent.length, 2);
      a.setTelegramGroupOutboundPaused({ botId: "101", chatId, topicId }, true);
      const targeted = a.addMessage(
        aBinding.conversationId,
        { role: "assistant", content: "A native reply" },
        undefined,
        true,
      );
      const pending = a.listTelegramGroupPendingDeliveries("101")
        .find((row: { messageId: string; sequence: number }) =>
          row.messageId === targeted.id
        )!;
      a.assignTelegramGroupReplyTarget(
        "101",
        pending.sequence,
        a.getMessages(aBinding.conversationId)[0].id,
      );
      a.setTelegramGroupOutboundPaused(
        { botId: "101", chatId, topicId },
        false,
      );
      strictEqual(await send("101", aService), "sent");
      strictEqual(sent[2].reply_parameters?.message_id, 8);
      strictEqual(sent[2].reply_parameters?.allow_sending_without_reply, false);
      strictEqual(
        a.listTelegramGroupReplyTargets("101")
          .some((row: { messageId: string; telegramMessageId: string }) =>
            row.messageId === targeted.id &&
            row.telegramMessageId === "103"
          ),
        true,
      );
      a.addMessage(
        aBinding.conversationId,
        { role: "assistant", content: "Revoked before group send" },
        undefined,
        true,
      );
      const revoked = await syncOutgoingOnce(
        {
          claimTelegramDmDelivery: (id) =>
            aService.claimTelegramGroupDelivery(id),
          maySendTelegramDmDelivery: (id, seq) => {
            a.setTelegramGroupEnabled({ botId: id, chatId, topicId }, false);
            return aService.maySendTelegramGroupDelivery(id, seq);
          },
          finishTelegramDmDelivery: (seq, state, reason) =>
            aService.finishTelegramDmDelivery(seq, state, reason),
        },
        "101",
        (_id, _text) => {
          throw new Error("Revoked group send must not reach Telegram");
        },
      );
      strictEqual(revoked, "skipped");
      a.setTelegramGroupEnabled({ botId: "101", chatId, topicId }, true);
      strictEqual(await send("101", aService), "idle");
      strictEqual(sent.length, 3);

      const autoA = createExternalConversationService(a, {
        runTurn(
          conversationId: string,
          _messageId: string,
          content: string,
          allowed: () => boolean,
        ) {
          strictEqual(allowed(), true);
          a.addMessage(
            conversationId,
            {
              role: "assistant",
              content: `A heard ${content}`,
            },
            undefined,
            true,
          );
          return Promise.resolve();
        },
      });
      const autoB = createExternalConversationService(b, {
        runTurn(
          conversationId: string,
          _messageId: string,
          content: string,
          allowed: () => boolean,
        ) {
          strictEqual(allowed(), true);
          b.addMessage(
            conversationId,
            {
              role: "assistant",
              content: `B heard ${content}`,
            },
            undefined,
            true,
          );
          return Promise.resolve();
        },
      });
      for (
        const [service, botId] of [[autoA, "101"], [autoB, "202"]] as const
      ) {
        await service.setTelegramGroupTurnPolicy({ botId, chatId, topicId }, {
          mode: "active",
          paused: false,
          botReplies: true,
          debounceMs: 0,
          maxWaitMs: 0,
          botCooldownMs: 0,
          botBudget: 1,
        });
      }
      const invited = update(200, 42, false, "Please talk together");
      await feed("101", aState, autoA, invited);
      await feed("202", bState, autoB, invited);
      strictEqual(await autoA.runDueTelegramGroupTurn("101"), "completed");
      strictEqual(await send("101", autoA), "sent");
      await feed(
        "202",
        bState,
        autoB,
        update(201, 101, true, "A heard Please talk together"),
      );
      strictEqual(await autoB.runDueTelegramGroupTurn("202"), "completed");
      strictEqual(await send("202", autoB), "sent");
      await feed(
        "101",
        aState,
        autoA,
        update(202, 202, true, "B heard Please talk together"),
      );
      strictEqual(await autoA.runDueTelegramGroupTurn("101"), "completed");
      strictEqual(await send("101", autoA), "sent");
      await feed(
        "202",
        bState,
        autoB,
        update(203, 101, true, "A heard B heard Please talk together"),
      );
      strictEqual(await autoB.runDueTelegramGroupTurn("202"), "completed");
      strictEqual(await send("202", autoB), "sent");
      await feed(
        "101",
        aState,
        autoA,
        update(204, 202, true, "B heard A heard B heard Please talk together"),
      );
      strictEqual(await autoA.runDueTelegramGroupTurn("101"), "idle");
      strictEqual(await send("101", autoA), "idle");
      deepStrictEqual(sent.slice(3).map((row) => [row.botId, row.text]), [
        ["101", "A heard Please talk together"],
        ["202", "B heard Please talk together"],
        ["101", "A heard B heard Please talk together"],
        ["202", "B heard A heard B heard Please talk together"],
      ]);
    } finally {
      a.close();
      b.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
