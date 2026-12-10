import {
  listDiscoveredDms,
  listDiscoveredGroups,
  markDiscoveredGroupUnavailable,
  rememberDiscoveredDm,
  rememberDiscoveredGroup,
} from "./discovery.ts";
import { createTelegramTransport } from "./telegram.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

Deno.test("synthetic Telegram updates discover DMs without enabling them", async () => {
  const statePath = await Deno.makeTempDir({ prefix: "psychopomp-discovery-" });
  const controller = new AbortController();
  const updates = [
    {
      update_id: 1,
      message: {
        chat: { id: 111, type: "private" },
        message_id: 4,
        from: { id: 111, first_name: "Synthetic", is_bot: false },
        date: 1700000000,
        text: "hi",
      },
    },
    {
      update_id: 2,
      message: {
        chat: { id: 222, type: "private" },
        message_id: 5,
        from: { id: 222, first_name: "Second", is_bot: false },
        date: 1700000001,
        text: "hello",
      },
    },
  ];
  const request = () =>
    Promise.resolve(
      new Response(JSON.stringify({ ok: true, result: updates })),
    );
  try {
    const transport = createTelegramTransport(
      "123:synthetic",
      request as typeof fetch,
    );
    let seen = 0;
    await transport.poll(async (message) => {
      await rememberDiscoveredDm(statePath, message);
      if (++seen === 2) controller.abort();
    }, controller.signal);
    assertEquals(
      (await listDiscoveredDms(statePath)).map((row) => row.chatId),
      ["222", "111"],
    );
    assertEquals((await listDiscoveredDms(statePath))[0].displayName, "Second");
  } finally {
    await Deno.remove(statePath, { recursive: true });
  }
});

Deno.test("group suspension requires a fresh update before owner reapproval", async () => {
  const statePath = await Deno.makeTempDir({
    prefix: "psychopomp-group-discovery-",
  });
  const message = {
    updateId: 1,
    botId: "123",
    chatId: "-456",
    topicId: "1",
    chatType: "supergroup" as const,
    chatTitle: "Room",
    messageId: "7",
    senderId: "42",
    senderName: "Member",
    senderIsBot: false,
    senderKind: "human" as const,
    sentAt: 1_700_000_000,
    text: "Private body",
  };
  try {
    await rememberDiscoveredGroup(statePath, message);
    await markDiscoveredGroupUnavailable(statePath, "123", "-456", "1");
    assertEquals((await listDiscoveredGroups(statePath))[0].unavailable, true);
    await rememberDiscoveredGroup(statePath, {
      ...message,
      updateId: 2,
      messageId: "8",
    });
    const discovered = (await listDiscoveredGroups(statePath))[0];
    assertEquals(discovered.unavailable, false);
    assertEquals(JSON.stringify(discovered).includes("Private body"), false);
  } finally {
    await Deno.remove(statePath, { recursive: true });
  }
});
