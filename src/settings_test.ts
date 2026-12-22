import { rememberDiscoveredDm, rememberDiscoveredGroup } from "./discovery.ts";
import { renderTelegramSettings } from "./settings.ts";

Deno.test("settings fragment escapes names and leaves chat toggles off until host state loads", async () => {
  const statePath = await Deno.makeTempDir({ prefix: "psychopomp-settings-" });
  try {
    await rememberDiscoveredDm(statePath, {
      updateId: 1,
      botId: "123",
      chatId: "456",
      messageId: "7",
      senderId: "456",
      senderName: '<script>alert("x")</script>',
      senderIsBot: false,
      sentAt: 1700000000,
      text: "hello",
    });
    const html = await renderTelegramSettings(statePath);
    const inlineScript = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    if (!inlineScript) throw new Error("Settings script missing");
    new Function(inlineScript);
    if (
      !html.includes('id="pp-dm-turn-review-status"') ||
      !html.includes("Close reviewed turn and resume latest") ||
      !html.includes("/api/plugins/psychopomp/reconcile-dm-turn")
    ) {
      throw new Error("Interrupted private turn review control missing");
    }
    if (
      !html.includes('class="pp-reset-blockers" role="status"') ||
      !html.includes("Server refused reset (HTTP ") ||
      !html.includes("Review held delivery")
    ) {
      throw new Error("DM reset feedback and blocker links missing");
    }
    if (html.includes('<script>alert("x")</script>')) {
      throw new Error("Untrusted display name was not escaped");
    }
    if (!html.includes("&lt;script&gt;")) throw new Error("Chat name missing");
    if (!html.includes('class="pp-toggle" type="checkbox" disabled')) {
      throw new Error("Toggle must wait for authoritative host state");
    }
    if (!html.includes("Create a new Psycheros conversation")) {
      throw new Error("Expected default new-conversation choice");
    }
    if (
      !html.includes("Change conversation / Reset context") ||
      !html.includes(
        "row.querySelector('.pp-reset-dm').disabled = !data.active || !binding",
      ) ||
      !html.includes("Dismiss request") || !html.includes("Block intake") ||
      !html.includes("Blocked human DM accounts") ||
      !html.includes('id="pp-bound-dm-template"') ||
      !html.includes("existingConversationId")
    ) {
      throw new Error("RC.15 recovery and human DM controls missing");
    }
    if (
      !html.includes('class="pp-conversation-id" hidden') ||
      !html.includes("conversation_peek") ||
      !html.includes("Instructions for this DM") ||
      !html.includes("discardDeferredDm")
    ) {
      throw new Error("Private DM lookup and guidance controls missing");
    }
    if (
      !html.includes("toggle.checked = contact.state === 'approved'") ||
      !html.includes("Contact access and revocation") ||
      !html.includes("pp-dm-reaction-activity") ||
      !html.includes("@media (max-width: 600px)")
    ) {
      throw new Error("Private contact mobile controls or diagnostics missing");
    }
    if (
      !html.includes('<details id="pp-delivery-details">') ||
      !html.includes("click to inspect")
    ) {
      throw new Error("Delivery inspection control is missing");
    }
  } finally {
    await Deno.remove(statePath, { recursive: true });
  }
});

Deno.test("group settings render room approval and blocklist without participant checkboxes", async () => {
  const statePath = await Deno.makeTempDir({
    prefix: "psychopomp-group-settings-",
  });
  try {
    await rememberDiscoveredGroup(statePath, {
      updateId: 1,
      botId: "123",
      chatId: "-456",
      topicId: "1",
      chatType: "supergroup",
      chatTitle: "<img src=x onerror=alert(1)>",
      messageId: "7",
      senderId: "42",
      senderName: "<script>bad</script>",
      senderIsBot: false,
      senderKind: "human",
      sentAt: 1_700_000_000,
      text: "not saved in discovery",
    });
    const html = await renderTelegramSettings(statePath);
    if (
      html.includes("<img src=x onerror=alert(1)>") ||
      html.includes("<script>bad</script>") ||
      html.includes("not saved in discovery")
    ) {
      throw new Error("Group display or body escaped incorrectly");
    }
    if (
      !html.includes("&lt;img src=x onerror=alert(1)&gt;") ||
      !html.includes('class="pp-group-toggle" type="checkbox" disabled') ||
      !html.includes("Automatic replies start in Observe Only") ||
      !html.includes("Optional sender blocklist") ||
      !html.includes("Reapprove this existing room") ||
      !html.includes("Reset active group context") ||
      !html.includes("PsychopompSettings.resetGroup(this)") ||
      !html.includes('class="settings-input pp-group-settling" disabled') ||
      !["0", "1000", "2000", "3000", "5000"].every((ms) =>
        html.includes(`<option value="${ms}">`)
      ) ||
      !html.includes("Current legacy timing") ||
      html.includes("pp-group-debounce") ||
      html.includes("pp-group-max-wait") ||
      html.includes("Save approved participants") ||
      html.includes("pp-group-participants")
    ) {
      throw new Error("Group approval UI missing");
    }
    const inlineScript = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    if (!inlineScript) throw new Error("Settings script missing");
    if (!inlineScript.includes("if (!confirm(")) {
      throw new Error("Group reset confirmation missing");
    }
    new Function(inlineScript);
    if (!inlineScript.includes(".split(/[,\\s]+/)")) {
      throw new Error("Rendered blocklist ID parser is incorrect");
    }
  } finally {
    await Deno.remove(statePath, { recursive: true });
  }
});
