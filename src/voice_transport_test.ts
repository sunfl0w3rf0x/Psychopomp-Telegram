import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { createTelegramTransport } from "./telegram.ts";
import { syncOutgoingOnce } from "./outbound.ts";

const ogg = new Uint8Array(47);
ogg.set(new TextEncoder().encode("OggS"));
ogg[26] = 1;
ogg[27] = 19;
ogg.set(new TextEncoder().encode("OpusHead"), 28);

Deno.test("voice update uses the existing DM receipt and bounded getFile", async () => {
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
            voice: {
              file_id: "voice7",
              file_unique_id: "unique7",
              duration: 1,
              file_size: ogg.length,
            },
          },
        }],
      }));
    }
    if (String(url).endsWith("/getFile")) {
      return Promise.resolve(
        Response.json({
          ok: true,
          result: { file_path: "voice/safe.ogg", file_size: ogg.length },
        }),
      );
    }
    return Promise.resolve(new Response(ogg));
  };
  const transport = createTelegramTransport("101:synthetic", request);
  await transport.poll(async (message) => {
    strictEqual(message.messageId, "7");
    strictEqual(message.text, "(voice note attached)");
    const loaded = await transport.loadVoice(message.voice!, controller.signal);
    deepStrictEqual(loaded.bytes, ogg);
    controller.abort();
  }, controller.signal);
  strictEqual(urls.filter((u) => u.endsWith("/getFile")).length, 1);
});

Deno.test("journaled sendVoice carries topic, reply, confirmed ID, and holds ambiguity", async () => {
  const forms: FormData[] = [];
  const request: typeof fetch = (_url, init) => {
    forms.push(init!.body as FormData);
    if (forms.length === 2) return Promise.reject(new Error("ambiguous"));
    return Promise.resolve(
      Response.json({
        ok: true,
        result: {
          message_id: 88,
          chat: { id: -500 },
          voice: { file_id: "accepted" },
        },
      }),
    );
  };
  const transport = createTelegramTransport("101:synthetic", request, {
    sendIntervalMs: 0,
  });
  let sequence = 1;
  const outcomes: string[] = [];
  const host = {
    async claimTelegramDmDelivery() {
      return sequence <= 2
        ? {
          sequence: sequence++,
          chatId: "-500",
          topicId: "3",
          content: "spoken words",
          voicePath: "/audio/entity/synthetic.ogg",
          replyToMessageId: "7",
        }
        : null;
    },
    async maySendTelegramDmDelivery() {
      return true;
    },
    async finishTelegramDmDelivery(_seq: number, state: string) {
      outcomes.push(state);
    },
  };
  const accepted: string[] = [];
  const send = async (
    chatId: string,
    _text: string,
    topicId?: string,
    item?: { replyToMessageId?: string },
  ) =>
    transport.sendVoice(
      chatId,
      topicId ?? "",
      ogg,
      1000,
      new AbortController().signal,
      {
        replyToMessageId: item?.replyToMessageId,
        onAccepted: (messageId) => {
          accepted.push(messageId);
          return Promise.resolve();
        },
      },
    );
  strictEqual(await syncOutgoingOnce(host, "101", send), "sent");
  strictEqual(forms[0].get("message_thread_id"), "3");
  strictEqual(
    JSON.parse(String(forms[0].get("reply_parameters"))).message_id,
    7,
  );
  strictEqual((forms[0].get("voice") as File).type, "audio/ogg");
  deepStrictEqual(accepted, ["88"]);
  strictEqual(await syncOutgoingOnce(host, "101", send), "uncertain");
  deepStrictEqual(outcomes, ["sent", "uncertain"]);
  strictEqual(await syncOutgoingOnce(host, "101", send), "idle");
});
