/** Deterministic, complete RC.15 community installer bundle. */
import JSZip from "npm:jszip@3";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const host = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");
if (!host) {
  throw new Error(
    "Set PSYCHEROS_DEV_CHECKOUT to the isolated final RC.15 host checkout",
  );
}
const expectedHost = "1cb69998def0d076ebcdcdbcb36bfdc55fdd9a28";
const expectedTree = "aac94c19367e4f5b7804deff8935d187134357fa";
const baseCommit = "58b06cfaa32dfdffe0fd1dde8b8131db414f620e";
const patchHash =
  "122abced387e1e643edbe621f9db067fa87dba2d36145c2a6fe867436df76e91";
const decoder = new TextDecoder();
async function git(...args: string[]) {
  const output = await new Deno.Command("git", {
    cwd: host,
    args,
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!output.success) throw new Error(decoder.decode(output.stderr));
  return decoder.decode(output.stdout).trim();
}
if (
  await git("rev-parse", "HEAD^{tree}") !== expectedTree ||
  await git("status", "--porcelain")
) {
  throw new Error(
    "The isolated RC.15 host checkout differs from the verified tree",
  );
}
await git("merge-base", "--is-ancestor", baseCommit, "HEAD");
const release = "0.3.0-rc.15";
const folder = join(repo, "dist", `psychopomp-${release}-community-installer`);
const archive = `${folder}.zip`;
try {
  await Deno.stat(folder);
  throw new Error("Installer folder already exists; preserve it");
} catch (e) {
  if (!(e instanceof Deno.errors.NotFound)) throw e;
}
try {
  await Deno.stat(archive);
  throw new Error("Installer ZIP already exists; preserve it");
} catch (e) {
  if (!(e instanceof Deno.errors.NotFound)) throw e;
}
await Deno.mkdir(join(folder, "payload", "plugin", "src"), { recursive: true });
const files: Record<string, string> = {};
const hostFiles: Record<string, string> = {};
async function digest(bytes: Uint8Array) {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", copy)))
    .map((n) => n.toString(16).padStart(2, "0")).join("");
}
async function add(name: string, source: string) {
  await addBytes(name, await Deno.readFile(source));
}
async function addBytes(name: string, bytes: Uint8Array) {
  await Deno.mkdir(dirname(join(folder, name)), { recursive: true });
  await Deno.writeFile(join(folder, name), bytes);
  files[name] = await digest(bytes);
}
for (
  const name of ["install-core.ts", "install.ps1", "install.sh", "README.md"]
) {
  const content = (await Deno.readTextFile(
    join(repo, "community-installer", name),
  )).replaceAll("\r\n", "\n");
  await addBytes(name, new TextEncoder().encode(content));
}
await add(
  "payload/compatibility.patch",
  join(
    repo,
    "patches/psycheros/1.1.6-58b06cf-rc15/psychopomp-compatibility.rc15.patch",
  ),
);
const pluginBytes = await Deno.readFile(
  join(repo, `dist/psychopomp-${release}.zip`),
);
await addBytes("payload/plugin.zip", pluginBytes);
const pluginArchive = await JSZip.loadAsync(pluginBytes);
const pluginNames = Object.keys(pluginArchive.files)
  .filter((name) => !pluginArchive.files[name].dir).sort();
if (
  !pluginNames.includes("plugin.json") || !pluginNames.includes("src/plugin.ts") ||
  pluginNames.some((name) =>
    name !== "plugin.json" && !/^src\/[a-z0-9-]+\.ts$/.test(name)
  )
) {
  throw new Error("The RC.15 plugin ZIP has unexpected runtime files");
}
for (const name of pluginNames) {
  await addBytes(
    `payload/plugin/${name}`,
    await pluginArchive.files[name].async("uint8array"),
  );
}
if (files["payload/compatibility.patch"] !== patchHash) {
  throw new Error("The RC.15 host patch hash changed");
}
for (const name of pluginNames) {
  const source = await Deno.readTextFile(join(repo, name));
  const packaged = await pluginArchive.files[name].async("string");
  if (packaged !== source.replaceAll("\r\n", "\n")) {
    throw new Error(`Plugin archive differs from verified public source: ${name}`);
  }
}
const pluginManifest = JSON.parse(await pluginArchive.files["plugin.json"].async("string"));
if (pluginManifest.version !== release || pluginManifest.enabled !== false) {
  throw new Error("The RC.15 plugin ZIP must be disabled and version matched");
}
const changed = (await git("diff", "--name-only", baseCommit, "HEAD"))
  .split(/\r?\n/).filter(Boolean);
for (const name of changed) {
  if (name === "packages/psycheros/Dockerfile") continue;
  if (
    !name.startsWith("packages/psycheros/") &&
    !name.startsWith("packages/plugin-api/")
  ) continue;
  const normalized = (await Deno.readTextFile(join(host, name)))
    .replaceAll("\r\n", "\n");
  hostFiles[name] = await digest(new TextEncoder().encode(normalized));
}
await Deno.writeTextFile(
  join(folder, "release.json"),
  JSON.stringify(
    {
      release,
      hostVersion: "1.1.6",
      pluginZipSha256: files["payload/plugin.zip"],
      verifiedDevelopmentHostCommit: expectedHost,
      sourcePluginCommit: "ff25b5340d0f2bf270a2ec8456f234b582c4ab51",
      baseCommit,
      compatibleTree: expectedTree,
      hostFiles: Object.fromEntries(
        Object.entries(hostFiles).sort(([a], [b]) => a.localeCompare(b)),
      ),
      files: Object.fromEntries(
        Object.entries(files).sort(([a], [b]) => a.localeCompare(b)),
      ),
    },
    null,
    2,
  ) + "\n",
);
const zip = new JSZip();
const date = new Date("1980-01-01T00:00:00.000Z");
for (const name of [...Object.keys(files), "release.json"].sort()) {
  zip.file(name, await Deno.readFile(join(folder, name)), {
    date,
    createFolders: false,
    unixPermissions: name === "install.sh" ? 0o755 : 0o644,
  });
}
const bytes = await zip.generateAsync({
  type: "uint8array",
  compression: "DEFLATE",
  compressionOptions: { level: 9 },
  platform: "UNIX",
});
await Deno.writeFile(archive, bytes);
console.log(
  `${archive}\nSHA-256 ${await digest(bytes)}\n${
    Object.keys(files).length
  } verified payload files`,
);
