import { deepStrictEqual, strictEqual } from "node:assert/strict";
import {
  createTelegramTransport,
  TelegramApiError,
  TelegramNotSentError,
} from "./telegram.ts";

Deno.test("group parser preserves signed chat and topic IDs and ignores anonymous/unsupported input", async () => {
  const chatId = -4_503_599_627_370_495;
  const updates = [
    {
      update_id: 1,
      message: {
        chat: {
          id: chatId,
          type: "supergroup",
          title: "Synthetic",
          is_forum: true,
        },
        message_id: 7,
        message_thread_id: 1,
        is_topic_message: true,
        date: 1_700_000_000,
        from: { id: 42, first_name: "Member", is_bot: false },
        text: "hi",
      },
    },
    {
      update_id: 2,
      message: {
        chat: { id: chatId, type: "supergroup", is_forum: true },
        message_id: 8,
        date: 1_700_000_000,
        from: { id: 42, first_name: "Member", is_bot: false },
        text: "no topic",
      },
    },
    {
      update_id: 3,
      message: {
        chat: { id: chatId, type: "supergroup", is_forum: true },
        message_thread_id: 1,
        message_id: 9,
        sender_chat: { id: chatId },
        date: 1_700_000_000,
        from: { id: 42, first_name: "Anonymous", is_bot: false },
        text: "unknown",
      },
    },
    {
      update_id: 4,
      message: {
        chat: { id: chatId, type: "supergroup" },
        message_id: 10,
        migrate_to_chat_id: -9_000_000_000,
        date: 1_700_000_000,
      },
    },
  ];
  const request: typeof fetch = () =>
    Promise.resolve(Response.json({
      ok: true,
      result: updates,
    }));
  const transport = createTelegramTransport("101:synthetic", request);
  const received: string[] = [];
  const controls: string[] = [];
  const controller = new AbortController();
  await transport.poll(
    (message) => {
      received.push(`${message.chatId}/${message.topicId}/${message.senderId}`);
      return Promise.resolve();
    },
    controller.signal,
    undefined,
    undefined,
    (control) => {
      controls.push(control.chatId);
      controller.abort();
      return Promise.resolve();
    },
  );
  deepStrictEqual(received, [`${chatId}/1/42`]);
  deepStrictEqual(controls, [String(chatId)]);
});

Deno.test("group direct address uses Telegram bot identity, not text resemblance", async () => {
  const updates = [
    {
      update_id: 1,
      message: {
        chat: { id: -555, type: "group" },
        message_id: 1,
        from: { id: 42, first_name: "Human", is_bot: false },
        reply_to_message: { message_id: 90, from: { id: 101 } },
        date: 1_700_000_000,
        text: "reply",
      },
    },
    {
      update_id: 2,
      message: {
        chat: { id: -555, type: "group" },
        message_id: 2,
        from: { id: 42, first_name: "Human", is_bot: false },
        entities: [{ type: "text_mention", user: { id: 101 } }],
        date: 1_700_000_001,
        text: "identity mention",
      },
    },
    {
      update_id: 3,
      message: {
        chat: { id: -555, type: "group" },
        message_id: 3,
        from: { id: 42, first_name: "Human", is_bot: false },
        entities: [{ type: "mention", offset: 0, length: 8 }],
        date: 1_700_000_002,
        text: "@someone",
      },
    },
    {
      update_id: 4,
      message: {
        chat: { id: -555, type: "group" },
        message_id: 4,
        from: { id: 42, first_name: "Human", is_bot: false },
        entities: [{ type: "mention", offset: 0, length: 13 }],
        date: 1_700_000_003,
        text: "@SyntheticBot hi",
      },
    },
  ];
  const controller = new AbortController();
  const direct: boolean[] = [];
  const transport = createTelegramTransport(
    "101:synthetic",
    (url) =>
      Promise.resolve(Response.json({
        ok: true,
        result: String(url).endsWith("/getMe")
          ? { id: 101, username: "SyntheticBot" }
          : updates,
      })),
  );
  await transport.poll((message) => {
    direct.push(message.directAddress === true);
    if (direct.length === updates.length) controller.abort();
    return Promise.resolve();
  }, controller.signal);
  deepStrictEqual(direct, [true, true, false, true]);
});

Deno.test("group authorization is rechecked immediately before each split send", async () => {
  let requests = 0;
  let allowed = true;
  const transport = createTelegramTransport(
    "101:synthetic",
    () => {
      requests++;
      return Promise.resolve(Response.json({
        ok: true,
        result: { message_id: requests },
      }));
    },
    { sendIntervalMs: 0 },
  );
  const options = {
    beforePart: () => Promise.resolve(allowed),
    onAccepted: () => {
      allowed = false;
      return Promise.resolve();
    },
  };
  try {
    await transport.sendGroupText(
      "-4503599627370495",
      "1",
      "x".repeat(4100),
      new AbortController().signal,
      options,
    );
    throw new Error("Expected partial delivery after revocation");
  } catch (error) {
    strictEqual(error instanceof TelegramApiError, true);
    strictEqual((error as TelegramApiError).kind, "partial");
  }
  strictEqual(requests, 1);
  try {
    await transport.sendGroupText(
      "-4503599627370495",
      "1",
      "another message",
      new AbortController().signal,
      options,
    );
    throw new Error("Expected a send to be skipped before the first part");
  } catch (error) {
    strictEqual(error instanceof TelegramNotSentError, true);
  }
  strictEqual(requests, 1);
});

Deno.test("group send splits in order and holds a partly accepted send", async () => {
  const sent: Array<
    {
      chat_id: string;
      message_thread_id: number;
      text: string;
      reply_parameters?: {
        message_id: number;
        allow_sending_without_reply: boolean;
      };
    }
  > = [];
  const accepted: Array<[number, string]> = [];
  const request: typeof fetch = (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return Promise.resolve(
      Response.json({ ok: true, result: { message_id: sent.length } }),
    );
  };
  const transport = createTelegramTransport("101:synthetic", request, {
    sendIntervalMs: 0,
  });
  await transport.sendGroupText(
    "-4503599627370495",
    "1",
    "x".repeat(4100),
    new AbortController().signal,
    {
      replyToMessageId: "71",
      onAccepted: (index, id) => {
        accepted.push([index, id]);
        return Promise.resolve();
      },
    },
  );
  strictEqual(sent.length, 2);
  strictEqual(sent.map((part) => part.text).join(""), "x".repeat(4100));
  deepStrictEqual(accepted, [[0, "1"], [1, "2"]]);
  strictEqual(
    sent.every((part) =>
      part.reply_parameters?.message_id === 71 &&
      part.reply_parameters?.allow_sending_without_reply === false
    ),
    true,
  );
  strictEqual(
    sent.every((part) =>
      part.chat_id === "-4503599627370495" &&
      part.message_thread_id === 1
    ),
    true,
  );
  let calls = 0;
  const partial = createTelegramTransport("101:synthetic", (_url, _init) => {
    calls++;
    return Promise.resolve(
      calls === 1
        ? Response.json({ ok: true, result: { message_id: 1 } })
        : Response.json({ ok: false, error_code: 400 }, { status: 400 }),
    );
  }, { sendIntervalMs: 0 });
  try {
    await partial.sendGroupText(
      "-4503599627370495",
      "1",
      "y".repeat(4100),
      new AbortController().signal,
    );
    throw new Error("Expected a partial delivery error");
  } catch (error) {
    strictEqual(error instanceof TelegramApiError, true);
    strictEqual((error as TelegramApiError).kind, "partial");
  }
});

Deno.test("native reaction calls Telegram once with a scoped message target", async () => {
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const request: typeof fetch = (url, init) => {
    calls.push({
      method: String(url).split("/").at(-1)!,
      body: JSON.parse(String(init?.body)),
    });
    return Promise.resolve(Response.json({ ok: true, result: true }));
  };
  const transport = createTelegramTransport("101:synthetic", request);
  await transport.sendReaction(
    "-500",
    "77",
    "❤️",
    new AbortController().signal,
  );
  deepStrictEqual(calls, [{
    method: "setMessageReaction",
    body: {
      chat_id: "-500",
      message_id: 77,
      reaction: [{ type: "emoji", emoji: "❤️" }],
    },
  }]);
});
