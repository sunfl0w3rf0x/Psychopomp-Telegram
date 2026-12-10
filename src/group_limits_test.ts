import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { GroupTurnLimits } from "./group-limits.ts";

Deno.test("plugin-owned hourly admission survives restart and records denied turns", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-group-limits-" });
  let now = 100_000;
  const claim = (senderId: string) => ({
    botId: "101",
    chatId: "-500",
    topicId: "1",
    senderId,
  });
  try {
    const first = new GroupTurnLimits(root, () => now);
    await first.configure({
      senderHourlyLimit: 1,
      installationHourlyLimit: 2,
      outboundSegmentsHourlyLimit: 2,
      reactionHourlyLimit: 1,
    });
    strictEqual(await first.reserve(claim("42")), true);
    strictEqual(await first.reserve(claim("42")), false);
    strictEqual(await first.reserve(claim("43")), true);
    const afterRestart = new GroupTurnLimits(root, () => now);
    strictEqual(await afterRestart.reserve(claim("44")), false);
    const output = (sequence: number, segments: number) => ({
      botId: "101",
      chatId: "-500",
      topicId: "1",
      sequence,
      segments,
    });
    strictEqual(await first.reserveOutput(output(1, 2)), true);
    strictEqual(await afterRestart.reserveOutput(output(1, 2)), true);
    strictEqual(await afterRestart.reserveOutput(output(2, 1)), false);
    const status = await afterRestart.status("101");
    strictEqual(status.installationAttempts, 2);
    strictEqual(status.outboundSegments, 2);
    strictEqual(status.outputHolds[0].sequence, 2);
    strictEqual(await first.reserveReaction("101", "reaction-a"), true);
    strictEqual(await afterRestart.reserveReaction("101", "reaction-a"), true);
    strictEqual(await afterRestart.reserveReaction("101", "reaction-b"), false);
    strictEqual((await afterRestart.status("101")).reactionAttempts, 1);
    deepStrictEqual(status.holds.map((row) => row.reason), [
      "sender",
      "installation",
    ]);
    now += 60 * 60 * 1000 + 1;
    strictEqual(await afterRestart.reserve(claim("42")), true);
    strictEqual((await afterRestart.status("101")).installationAttempts, 1);
    strictEqual(await afterRestart.reserveOutput(output(2, 1)), true);
    strictEqual(await afterRestart.reserveReaction("101", "reaction-b"), true);
    await Deno.writeTextFile(join(root, "group-turn-limits.json"), "broken");
    await Promise.resolve(afterRestart.reserve(claim("42"))).then(
      () => {
        throw new Error("Corrupt safety state did not fail closed");
      },
      () => {},
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("new plugin safety fields default without resetting existing counters", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-limits-upgrade-" });
  try {
    await Deno.writeTextFile(
      join(root, "group-turn-limits.json"),
      JSON.stringify({
        version: 1,
        config: { senderHourlyLimit: 2, installationHourlyLimit: 4 },
        attempts: [{ at: 100_000, botId: "101", senderId: "42" }],
        holds: [],
      }),
    );
    const limits = new GroupTurnLimits(root, () => 100_001);
    const status = await limits.status("101");
    strictEqual(status.installationAttempts, 1);
    strictEqual(status.config.senderHourlyLimit, 2);
    strictEqual(status.config.outboundSegmentsHourlyLimit, 120);
    strictEqual(status.config.reactionHourlyLimit, 30);
    strictEqual(await limits.reserveReaction("101", "synthetic-action"), true);
    strictEqual((await limits.status("101")).reactionAttempts, 1);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("owner's higher hourly limits persist and govern admission after restart", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-higher-limits-" });
  const config = {
    senderHourlyLimit: 60,
    installationHourlyLimit: 180,
    outboundSegmentsHourlyLimit: 360,
    reactionHourlyLimit: 100,
  };
  const claim = {
    botId: "101",
    chatId: "-500",
    topicId: "1",
    senderId: "42",
  };
  try {
    await new GroupTurnLimits(root, () => 100_000).configure(config);
    const restarted = new GroupTurnLimits(root, () => 100_000);
    deepStrictEqual((await restarted.status("101")).config, config);
    for (let i = 0; i < 60; i++) {
      strictEqual(await restarted.reserve(claim), true);
    }
    strictEqual(await restarted.reserve(claim), false);
    strictEqual((await restarted.status("101")).holds.at(-1)?.reason, "sender");
    for (let i = 0; i < 120; i++) {
      strictEqual(
        await restarted.reserve({ ...claim, senderId: String(100 + i) }),
        true,
      );
    }
    strictEqual(
      await restarted.reserve({ ...claim, senderId: "999" }),
      false,
    );
    strictEqual(
      (await restarted.status("101")).holds.at(-1)?.reason,
      "installation",
    );
    await Promise.resolve(restarted.configure({
      ...config,
      installationHourlyLimit: 501,
    })).then(
      () => {
        throw new Error("Out-of-range installation limit was accepted");
      },
      () => {},
    );
    deepStrictEqual((await restarted.status("101")).config, config);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
