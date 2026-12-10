import { strictEqual } from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const upstream = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");

Deno.test({
  name:
    "host conversation_peek resolves exact ID or title query, not title as ID",
  ignore: !upstream,
  async fn() {
    const { conversationPeekTool } = await import(
      pathToFileURL(
        join(upstream!, "packages/psycheros/src/tools/conversation-peek.ts"),
      ).href
    );
    const { DBClient } = await import(
      pathToFileURL(join(upstream!, "packages/psycheros/src/db/client.ts")).href
    );
    const root = await Deno.makeTempDir();
    const db = new DBClient(join(root, "synthetic.db"));
    try {
      const conversation = db.createConversation(
        "Telegram DM · Synthetic Peer",
      );
      const ctx = {
        toolCallId: "synthetic-call",
        conversationId: "current",
        db,
      } as never;
      const byId = await conversationPeekTool.execute!({
        conversation_id: conversation.id,
      }, ctx);
      strictEqual(byId.isError, false);
      strictEqual(byId.content.includes(conversation.id), true);
      const titleAsId = await conversationPeekTool.execute!({
        conversation_id: conversation.title,
      }, ctx);
      strictEqual(titleAsId.isError, true);
      const byTitle = await conversationPeekTool.execute!({
        query: "Synthetic Peer",
      }, ctx);
      strictEqual(byTitle.isError, false);
      strictEqual(byTitle.content.includes(conversation.id), true);
    } finally {
      db.close();
      await Deno.remove(root, { recursive: true });
    }
  },
});
