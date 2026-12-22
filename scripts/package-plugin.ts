/** Reproducible runtime-only ZIP for Psycheros's same-ID plugin installer. */
import JSZip from "npm:jszip@3";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const provenance = JSON.parse(await Deno.readTextFile(
  join(root, "scripts", "rc15-source-manifest.json"),
)) as { sourceCommit: string; files: Record<string, string> };
if (provenance.sourceCommit !== "ff25b5340d0f2bf270a2ec8456f234b582c4ab51") {
  throw new Error("Unexpected RC.15 source provenance");
}
async function sha256(bytes: Uint8Array): Promise<string> {
  const input = new Uint8Array(bytes.length);
  input.set(bytes);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", input)))
    .map((value) => value.toString(16).padStart(2, "0")).join("");
}
const actualFiles = ["plugin.json"];
for await (const entry of Deno.readDir(join(root, "src"))) {
  if (!entry.isFile) throw new Error(`Unexpected source entry: ${entry.name}`);
  actualFiles.push(`src/${entry.name}`);
}
if (JSON.stringify(actualFiles.sort()) !== JSON.stringify(Object.keys(provenance.files).sort())) {
  throw new Error("Public plugin file inventory differs from the final RC.15 source");
}
for (const [name, expected] of Object.entries(provenance.files)) {
  const normalized = (await Deno.readTextFile(join(root, name))).replaceAll("\r\n", "\n");
  if (await sha256(new TextEncoder().encode(normalized)) !== expected) {
    throw new Error(`Public plugin file differs from the final RC.15 source: ${name}`);
  }
}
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
const hash = await sha256(bytes);
console.log(
  `${output}\nSHA-256 ${hash}\n${sourceFiles.length} runtime modules`,
);
