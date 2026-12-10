import { strictEqual } from "node:assert/strict";
import { renderTelegramSettings } from "./settings.ts";

Deno.test("safety settings expose the supported range and local save feedback", async () => {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-safety-ui-" });
  try {
    const html = await renderTelegramSettings(root);
    strictEqual(
      html.includes(
        'id="pp-installation-hourly" type="number" min="1" max="500"',
      ),
      true,
    );
    strictEqual(
      html.includes('id="pp-group-safety-save-status" role="status"'),
      true,
    );
    strictEqual(
      html.includes("status.textContent = 'Safety limits saved'"),
      true,
    );
    strictEqual(html.includes("individual human or bot IDs"), false);
    strictEqual(
      html.includes("Non-blocked participants can be recorded"),
      true,
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
