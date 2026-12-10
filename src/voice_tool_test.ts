import { strictEqual } from "node:assert/strict";
import {
  sendTelegramVoiceTool,
  setSendVoiceRuntime,
} from "./send-voice-tool.ts";

Deno.test("public voice action requires a claimed Telegram turn and queues once", async () => {
  let calls = 0;
  const controller = new AbortController();
  setSendVoiceRuntime({
    botId: "101",
    signal: controller.signal,
    service: {
      queueTelegramPublicVoice: async (
        input: {
          botId: string;
          conversationId: string;
          replyToMessageId?: string;
        },
      ) => {
        calls++;
        strictEqual(input.botId, "101");
        strictEqual(input.conversationId, "synthetic-conversation");
        strictEqual(input.replyToMessageId, "7");
        return {
          sequence: 1,
          created: true,
          path: "/audio/entity/11111111-1111-1111-1111-111111111111.ogg",
          durationMs: 1000,
        };
      },
    } as never,
  });
  try {
    const ctx = {
      conversationId: "synthetic-conversation",
      toolCallId: "voice-tool-1",
      telegramReactionTarget: {
        kind: "dm" as const,
        messageId: "7",
      },
      externalTurnAllowed: () => true,
    };
    strictEqual(sendTelegramVoiceTool.visibleIn(ctx), true);
    const result = await sendTelegramVoiceTool.execute(
      { text: "Speak now" },
      ctx,
    );
    strictEqual("endExternalTurn" in result && result.endExternalTurn, true);
    strictEqual(
      "metadata" in result && result.metadata.audio.text,
      "Speak now",
    );
    strictEqual(calls, 1);
    const refused = await sendTelegramVoiceTool.execute({ text: "Hidden" }, {
      ...ctx,
      externalTurnAllowed: () => false,
    });
    strictEqual("isError" in refused && refused.isError, true);
    strictEqual(calls, 1);
    controller.abort();
    strictEqual(sendTelegramVoiceTool.visibleIn(ctx), false);
  } finally {
    setSendVoiceRuntime();
  }
});
