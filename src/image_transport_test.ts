import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { createTelegramTransport, TelegramApiError } from "./telegram.ts";
import { syncOutgoingOnce } from "./outbound.ts";

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);

Deno.test("photo and caption keep one DM receipt and use bounded getFile", async () => {
  const controller = new AbortController();
  const urls: string[] = [];
  const request: typeof fetch = (url) => {
    urls.push(String(url));
    if (String(url).endsWith("/getUpdates")) {
      return Promise.resolve(Response.json({
        ok: true,
        result: [{
          update_id: 9,
          message: {
            chat: { id: 202, type: "private" },
            message_id: 7,
            from: { id: 202, first_name: "Synthetic", is_bot: false },
            date: 1_700_000_000,
            caption: "What is this?",
            photo: [
              {
                file_id: "large",
                file_unique_id: "large-u",
                width: 1000,
                height: 1000,
                file_size: 9_000_000,
              },
              {
                file_id: "small",
                file_unique_id: "small-u",
                width: 500,
                height: 500,
                file_size: 1000,
              },
            ],
          },
        }],
      }));
    }
    if (String(url).endsWith("/getFile")) {
      return Promise.resolve(
        Response.json({
          ok: true,
          result: { file_path: "photos/safe.png", file_size: png.length },
        }),
      );
    }
    return Promise.resolve(new Response(png));
  };
  const transport = createTelegramTransport("101:synthetic", request);
  await transport.poll(async (message) => {
    strictEqual(message.messageId, "7");
    strictEqual(message.text, "What is this?");
    strictEqual(message.photo?.fileId, "small");
    const loaded = await transport.loadPhoto(message.photo!, controller.signal);
    strictEqual(loaded.mimeType, "image/png");
    deepStrictEqual(loaded.bytes, png);
    controller.abort();
  }, controller.signal);
  strictEqual(urls.filter((url) => url.endsWith("/getFile")).length, 1);
  strictEqual(urls.some((url) => url.endsWith("/photos/safe.png")), true);
});

Deno.test("journaled photo sends exact topic and receipt once; ambiguity is held", async () => {
  const sent: FormData[] = [];
  const request: typeof fetch = (_url, init) => {
    sent.push(init!.body as FormData);
    if (sent.length === 2) return Promise.reject(new Error("connection lost"));
    return Promise.resolve(
      Response.json({
        ok: true,
        result: { message_id: 88, chat: { id: -500 } },
      }),
    );
  };
  const transport = createTelegramTransport("101:synthetic", request, {
    sendIntervalMs: 0,
  });
  const states: string[] = [];
  let sequence = 1;
  const host = {
    async claimTelegramDmDelivery() {
      return sequence <= 2
        ? {
          sequence: sequence++,
          chatId: "-500",
          topicId: "3",
          content: "caption",
          photoPath: "/generated-images/x.png",
          replyToMessageId: "7",
        }
        : null;
    },
    async maySendTelegramDmDelivery() {
      return true;
    },
    async finishTelegramDmDelivery(_seq: number, state: string) {
      states.push(state);
    },
  };
  const send = async (
    chatId: string,
    _text: string,
    topicId?: string,
    item?: { replyToMessageId?: string },
  ) =>
    await transport.sendPhoto(
      chatId,
      topicId ?? "",
      png,
      "caption",
      new AbortController().signal,
      { replyToMessageId: item?.replyToMessageId },
    );
  strictEqual(await syncOutgoingOnce(host, "101", send), "sent");
  strictEqual(sent[0].get("chat_id"), "-500");
  strictEqual(sent[0].get("message_thread_id"), "3");
  strictEqual(sent[0].get("caption"), "caption");
  strictEqual(
    JSON.parse(String(sent[0].get("reply_parameters"))).message_id,
    7,
  );
  strictEqual(await syncOutgoingOnce(host, "101", send), "uncertain");
  deepStrictEqual(states, ["sent", "uncertain"]);
  strictEqual(sent.length, 2);
  strictEqual(await syncOutgoingOnce(host, "101", send), "idle");
  strictEqual(TelegramApiError !== undefined, true);
});
