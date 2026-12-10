/** Reproducible runtime-only ZIP for Psycheros's same-ID plugin installer. */
import JSZip from "npm:jszip@3";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(
  await Deno.readTextFile(join(root, "plugin.json")),
) as { id: string; version: string; enabled: boolean };
if (
  manifest.id !== "psychopomp" || manifest.enabled !== false ||
  !/^0\.3\.0-rc\.[1-9][0-9]*$/.test(manifest.version)
) {
  throw new Error("Expected a disabled Psychopomp release candidate manifest");
}
const zip = new JSZip();
const timestamp = new Date("1980-01-01T00:00:00.000Z");
const add = (path: string, content: string) =>
  zip.file(path, content.replaceAll("\r\n", "\n"), {
    date: timestamp,
    createFolders: false,
  });
add("plugin.json", await Deno.readTextFile(join(root, "plugin.json")));
const sourceFiles: string[] = [];
for await (const entry of Deno.readDir(join(root, "src"))) {
  if (
    entry.isFile && entry.name.endsWith(".ts") &&
    !entry.name.endsWith("_test.ts")
  ) sourceFiles.push(entry.name);
}
sourceFiles.sort();
for (const name of sourceFiles) {
  add(`src/${name}`, await Deno.readTextFile(join(root, "src", name)));
}
const bytes = await zip.generateAsync({
  type: "uint8array",
  compression: "DEFLATE",
  compressionOptions: { level: 9 },
  platform: "UNIX",
});
const output = join(root, "dist", `psychopomp-${manifest.version}.zip`);
await Deno.mkdir(dirname(output), { recursive: true });
await Deno.writeFile(output, bytes);
const digestInput = new Uint8Array(bytes.length);
digestInput.set(bytes);
const hash = Array.from(
  new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      digestInput,
    ),
  ),
).map((value) => value.toString(16).padStart(2, "0")).join("");
console.log(
  `${output}\nSHA-256 ${hash}\n${sourceFiles.length} runtime modules`,
);
