/** Deterministic, complete RC.14 community installer bundle. */
import JSZip from "npm:jszip@3";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const host = Deno.env.get("PSYCHEROS_DEV_CHECKOUT");
if (!host) {
  throw new Error(
    "Set PSYCHEROS_DEV_CHECKOUT to the isolated RC.14 host checkout",
  );
}
const expectedHost = "48e1490d1b6f8306816d5b3496645e91ca2fdd64";
const expectedTree = "7ddd6bd4b36cbbae41b3dac5a343eae098e637cb";
const baseCommit = "2b954d94bb0ead700895cd92b9ec04926d1452d5";
const patchHash =
  "f836d75356e37779afd911b3f77d9340038ada67bc0c84f13daa55ef3074e2a2";
const pluginHash =
  "0a1b50be301290d47ccdbd6988faf9a5ff25e56602332d4898c797caee4f55b9";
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
  await git("rev-parse", "HEAD") !== expectedHost ||
  await git("rev-parse", "HEAD^{tree}") !== expectedTree ||
  await git("status", "--porcelain")
) {
  throw new Error(
    "The isolated RC.14 host checkout differs from the verified candidate",
  );
}
const release = "0.3.0-rc.14";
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
    "patches/psycheros/1.1.3-2b954d9-phase6/psychopomp-compatibility.rc14.patch",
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
  throw new Error("The RC.14 plugin ZIP has unexpected runtime files");
}
for (const name of pluginNames) {
  await addBytes(
    `payload/plugin/${name}`,
    await pluginArchive.files[name].async("uint8array"),
  );
}
if (
  files["payload/compatibility.patch"] !== patchHash ||
  files["payload/plugin.zip"] !== pluginHash
) {
  throw new Error("The RC.14 patch or plugin ZIP hash changed");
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
      hostVersion: "1.1.3",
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
