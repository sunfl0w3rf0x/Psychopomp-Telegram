import { deepStrictEqual, strictEqual, throws } from "node:assert/strict";
import { start, stop } from "./plugin.ts";
import type { PsycherosExternalConversationService } from "./psycheros.ts";

const chatId = 4_000_000_000_123;

function dm(updateId: number, messageId: number) {
  return {
    update_id: updateId,
    message: {
      chat: { type: "private", id: chatId },
      from: {
        id: chatId,
        first_name: "Test",
        last_name: "Sender",
        is_bot: false,
      },
      message_id: messageId,
      date: 1_700_000_000,
      text: "Hello, Psychopomp",
    },
  };
}

Deno.test("synthetic intake calls only the host recording capability", async () => {
  const statePath = await Deno.makeTempDir({ prefix: "psychopomp-plugin-" });
  const calls: unknown[] = [];
  const offsets: unknown[] = [];
  const nextPoll = Promise.withResolvers<void>();
  let outgoing = 0;
  const service: PsycherosExternalConversationService = {
    recordTelegramDm(input) {
      calls.push(input);
      return Promise.resolve({
        status: calls.length === 1 ? "recorded" : "duplicate",
        conversationId: "bound",
        messageId: "stored",
      });
    },
  };
  const request: typeof fetch = (url, options) => {
    if (String(url).endsWith("/sendMessage")) {
      outgoing++;
      throw new Error("Unexpected Telegram send");
    }
    const body = JSON.parse(String(options?.body));
    offsets.push(body.offset);
    if (offsets.length === 1) {
      return Promise.resolve(Response.json({
        ok: true,
        result: [dm(11, 7), dm(12, 7)],
      }));
    }
    nextPoll.resolve();
    return new Promise((_resolve, reject) => {
      options?.signal?.addEventListener(
        "abort",
        () => reject(options.signal?.reason),
        {
          once: true,
        },
      );
    });
  };
  start({ statePath });
  start({
    statePath,
    externalConversations: service,
    psychopompDevelopment: {
      participation: "observe-only",
      token: "123:synthetic",
      request,
      reportFailure: (error) => {
        throw error;
      },
    },
  });
  try {
    await nextPoll.promise;
    strictEqual(calls.length, 2);
    deepStrictEqual(calls[0], {
      botId: "123",
      chatId: String(chatId),
      messageId: "7",
      senderId: String(chatId),
      senderName: "Test Sender",
      senderIsBot: false,
      sentAt: 1_700_000_000,
      text: "Hello, Psychopomp",
      replyToMessageId: undefined,
    });
    deepStrictEqual(offsets, [undefined, 13]);
    strictEqual(outgoing, 0);
  } finally {
    await stop();
    await Deno.remove(statePath, { recursive: true });
  }
});

Deno.test("synthetic polling refuses to start without the host capability", () => {
  throws(() =>
    start({
      statePath: "unused",
      psychopompDevelopment: {
        participation: "observe-only",
        token: "123:synthetic",
        request: () => {
          throw new Error("Should not poll");
        },
        reportFailure: () => {},
      },
    }), /host external conversation service/);
});

Deno.test("recording failure leaves the Telegram update unacknowledged", async () => {
  const statePath = await Deno.makeTempDir({ prefix: "psychopomp-failure-" });
  const failure = new Error("Synthetic host failure");
  const reported = Promise.withResolvers<unknown>();
  const offsets: unknown[] = [];
  start({
    statePath,
    externalConversations: {
      recordTelegramDm: () => Promise.reject(failure),
    },
    psychopompDevelopment: {
      participation: "observe-only",
      token: "123:synthetic",
      request: (_url, options) => {
        offsets.push(JSON.parse(String(options?.body)).offset);
        return Promise.resolve(Response.json({
          ok: true,
          result: [dm(11, 7)],
        }));
      },
      reportFailure: reported.resolve,
    },
  });
  try {
    strictEqual(await reported.promise, failure);
    deepStrictEqual(offsets, [undefined]);
  } finally {
    await stop();
    await Deno.remove(statePath, { recursive: true });
  }
});

Deno.test("missing outbound capability fails before polling starts", () => {
  let polls = 0;
  throws(() =>
    start({
      statePath: "unused",
      externalConversations: {
        recordTelegramDm: () => Promise.resolve({ status: "ignored" }),
      },
      psychopompDevelopment: {
        participation: "observe-only",
        outbound: true,
        token: "123:synthetic",
        request: () => {
          polls++;
          throw new Error("Unexpected poll");
        },
        reportFailure: () => {},
      },
    }), /host outbound delivery methods/);
  strictEqual(polls, 0);
});

Deno.test("active intake cannot start before turn policy exists", () => {
  throws(() =>
    start({
      statePath: "unused",
      externalConversations: {
        recordTelegramDm: () =>
          Promise.resolve({ status: "ignored", reason: "unbound" }),
      },
      psychopompDevelopment: {
        participation: "active" as never,
        token: "123:synthetic",
        request: () => {
          throw new Error("Should not poll");
        },
        reportFailure: () => {},
      },
    }), /Only observe-only intake is implemented/);
});
