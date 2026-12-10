import { strictEqual } from "node:assert/strict";
import { dirname, delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyFfmpeg } from "./install-core.ts";

const ffmpeg = Deno.env.get("PSYCHOPOMP_TEST_FFMPEG");
const host = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");
Deno.test({
  name: "real FFmpeg and host adapter round-trip synthetic Ogg/Opus, cleaning temporary files",
  ignore: !ffmpeg || !host,
  async fn() {
    await verifyFfmpeg(ffmpeg!);
    const oldPath = Deno.env.get("PATH");
    const oldTemp = Deno.env.get("TEMP");
    const temp = await Deno.makeTempDir({ prefix: "psychopomp-real-codec-" });
    try {
      Deno.env.set("PATH", dirname(ffmpeg!) + delimiter + (oldPath ?? ""));
      Deno.env.set("TEMP", temp);
      const module = await import(pathToFileURL(join(host!, "packages/psycheros/src/plugins/telegram-voice.ts")).href);
      const audio = await import(pathToFileURL(join(host!, "packages/psycheros/src/audio/mod.ts")).href);
      const pcm = new Uint8Array(32_000);
      const view = new DataView(pcm.buffer);
      for (let i = 0; i < 16_000; i++) {
        view.setInt16(i * 2, Math.round(Math.sin(i * 2 * Math.PI * 440 / 16_000) * 1200), true);
      }
      const wav = audio.pcm16ToWavAt(pcm, 16_000);
      const opus = await module.convertTelegramAudio(wav, "to-opus");
      strictEqual(module.isOggOpus(opus), true);
      const decoded = await module.convertTelegramAudio(opus, "to-wav");
      strictEqual(audio.isWav(decoded), true);
      strictEqual(audio.wavSampleRate(decoded), 16_000);
      strictEqual(audio.wavDurationMs(decoded) >= 900, true);
      const leftovers = [];
      for await (const entry of Deno.readDir(temp)) leftovers.push(entry.name);
      strictEqual(leftovers.length, 0);
    } finally {
      if (oldPath === undefined) Deno.env.delete("PATH");
      else Deno.env.set("PATH", oldPath);
      if (oldTemp === undefined) Deno.env.delete("TEMP");
      else Deno.env.set("TEMP", oldTemp);
      await Deno.remove(temp, { recursive: true });
    }
  },
});
