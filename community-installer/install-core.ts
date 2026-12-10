/** Offline Psychopomp RC.14 installer. Deno 2, no shell interpolation. */
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export interface ReleaseManifest {
  release: string;
  hostVersion: string;
  baseCommit: string;
  compatibleTree: string;
  files: Record<string, string>;
  hostFiles?: Record<string, string>;
}
export interface InstallOptions {
  source: string;
  dataRoot: string;
  packageRoot: string;
  backupDir?: string;
  serviceStopped?: boolean;
  restoreTested?: boolean;
  confirm?: boolean;
}
export type HostState = "clean-upstream" | "compatible";
export interface Plan {
  host: HostState;
  plugin: "new" | "upgrade" | "already-installed";
  source: string;
  dataRoot: string;
  pluginPath: string;
  release: string;
}

const utf8 = new TextDecoder();
const encoder = new TextEncoder();
function fail(message: string): never {
  throw new Error(message);
}
function safeRel(path: string): boolean {
  return !!path && !isAbsolute(path) && !path.includes("\\") &&
    path.split("/").every((part) => part && part !== "." && part !== "..");
}
async function exists(path: string): Promise<boolean> {
  try {
    await Deno.lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}
async function fileHash(path: string): Promise<string> {
  const file = await Deno.open(path, { read: true });
  const digest = createHash("sha256");
  const buffer = new Uint8Array(1024 * 1024);
  try {
    for (;;) {
      const count = await file.read(buffer);
      if (count === null) break;
      digest.update(buffer.subarray(0, count));
    }
    return digest.digest("hex");
  } finally {
    file.close();
  }
}
async function normalizedTextHash(path: string): Promise<string> {
  const text = await Deno.readTextFile(path);
  return createHash("sha256").update(text.replaceAll("\r\n", "\n")).digest(
    "hex",
  );
}
async function command(
  name: string,
  args: string[],
  cwd?: string,
): Promise<string> {
  let result: Deno.CommandOutput;
  try {
    result = await new Deno.Command(name, {
      args,
      cwd,
      stdout: "piped",
      stderr: "piped",
    }).output();
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      fail(`${name} was not found on PATH.`);
    }
    throw error;
  }
  if (!result.success) {
    const detail = utf8.decode(result.stderr).trim();
    const action = name === "git" && args[0] === "-c" ? args[2] : args[0];
    fail(
      `${name} could not complete ${action}: ${
        detail.slice(0, 400) || "exit " + result.code
      }`,
    );
  }
  return utf8.decode(result.stdout).trim();
}
async function git(source: string, ...args: string[]): Promise<string> {
  return await command("git", ["-c", "gc.auto=0", ...args], source);
}
async function loadManifest(root: string): Promise<ReleaseManifest> {
  const manifest = JSON.parse(
    await Deno.readTextFile(join(root, "release.json")),
  );
  if (
    !manifest || typeof manifest.release !== "string" ||
    !/^[0-9a-f]{40}$/.test(manifest.baseCommit) ||
    !/^[0-9a-f]{40}$/.test(manifest.compatibleTree) ||
    typeof manifest.files !== "object" || !manifest.files
  ) {
    fail("This installer package has invalid release metadata.");
  }
  return manifest;
}
export async function verifyPackage(root: string): Promise<ReleaseManifest> {
  const manifest = await loadManifest(root);
  for (const [name, expected] of Object.entries(manifest.files)) {
    if (
      !safeRel(name) || !/^[0-9a-f]{64}$/.test(expected) ||
      await fileHash(join(root, name)) !== expected
    ) {
      fail(`Installer package verification failed: ${name}`);
    }
  }
  const declaredPluginFiles = Object.keys(manifest.files)
    .filter((name) => name.startsWith("payload/plugin/"))
    .map((name) => name.slice("payload/plugin/".length)).sort();
  const actualPluginFiles = Object.keys(
    await hashTree(join(root, "payload/plugin")),
  ).sort();
  if (JSON.stringify(actualPluginFiles) !== JSON.stringify(declaredPluginFiles)) {
    fail("Installer package verification failed: unexpected plugin files.");
  }
  const plugin = JSON.parse(
    await Deno.readTextFile(join(root, "payload/plugin/plugin.json")),
  );
  if (
    plugin.id !== "psychopomp" || plugin.version !== manifest.release ||
    plugin.enabled !== false || plugin.apiVersion !== 3
  ) {
    fail("The included plugin is not the disabled matching release.");
  }
  return manifest;
}

/** Encode and decode real synthetic audio; do not accept a version string alone. */
export async function verifyFfmpeg(executable = "ffmpeg"): Promise<void> {
  const temp = await Deno.makeTempDir({ prefix: "psychopomp-opus-check-" });
  try {
    const wav = new Uint8Array(44 + 32_000);
    const view = new DataView(wav.buffer);
    wav.set(encoder.encode("RIFF"));
    view.setUint32(4, wav.length - 8, true);
    wav.set(encoder.encode("WAVEfmt "), 8);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 16_000, true);
    view.setUint32(28, 32_000, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    wav.set(encoder.encode("data"), 36);
    view.setUint32(40, 32_000, true);
    for (let i = 0; i < 16_000; i++) {
      view.setInt16(
        44 + i * 2,
        Math.round(Math.sin(i * 2 * Math.PI * 440 / 16_000) * 1200),
        true,
      );
    }
    const input = join(temp, "tone.wav");
    const opus = join(temp, "tone.ogg");
    const decoded = join(temp, "decoded.wav");
    await Deno.writeFile(input, wav);
    await command(executable, [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      input,
      "-c:a",
      "libopus",
      opus,
    ]);
    const bytes = await Deno.readFile(opus);
    if (
      bytes.length < 47 || utf8.decode(bytes.subarray(0, 4)) !== "OggS" ||
      !utf8.decode(bytes.subarray(0, 128)).includes("OpusHead")
    ) {
      fail("FFmpeg did not create an Ogg/Opus voice note.");
    }
    await command(executable, [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      opus,
      "-ac",
      "1",
      "-ar",
      "16000",
      "-acodec",
      "pcm_s16le",
      decoded,
    ]);
    const roundTrip = await Deno.readFile(decoded);
    if (
      roundTrip.length < 30_000 ||
      utf8.decode(roundTrip.subarray(0, 4)) !== "RIFF"
    ) {
      fail("FFmpeg could not decode the test voice note.");
    }
  } finally {
    await Deno.remove(temp, { recursive: true });
  }
}

async function inspectHostSource(
  source: string,
  root: string,
  manifest: ReleaseManifest,
): Promise<HostState> {
  if (
    basename(source).toLowerCase() === "source" &&
    await exists(join(dirname(source), "config.json")) &&
    await exists(join(dirname(source), "data"))
  ) {
    fail(
      "This is launcher-managed source. Its updater can replace patched files. Use clone-host in a separate directory with the existing data root.",
    );
  }
  if (
    !await exists(join(source, ".git")) ||
    !await exists(join(source, "packages/psycheros/src/main.ts"))
  ) {
    fail(
      "Choose the root of a Psycheros source checkout, not a package or launcher folder.",
    );
  }
  const top = await git(source, "rev-parse", "--show-toplevel");
  if (resolve(top).toLowerCase() !== source.toLowerCase()) {
    fail("The selected directory is not the Git checkout root.");
  }
  const version = JSON.parse(
    await Deno.readTextFile(join(source, "packages/psycheros/deno.json")),
  ).version;
  if (version !== manifest.hostVersion) {
    fail(
      `Psycheros ${version} is unsupported; this package requires ${manifest.hostVersion}.`,
    );
  }
  if (await git(source, "status", "--porcelain", "--untracked-files=no")) {
    fail(
      "Psycheros source has local modifications or a partial patch. No files were changed.",
    );
  }
  const head = await git(source, "rev-parse", "HEAD");
  const tree = await git(source, "rev-parse", "HEAD^{tree}");
  const state: HostState = tree === manifest.compatibleTree
    ? "compatible"
    : head === manifest.baseCommit
    ? "clean-upstream"
    : fail(
      "This Psycheros source revision is unsupported. Keep your data and use the exact 1.1.3 checkout.",
    );
  if (state === "clean-upstream") {
    await git(
      source,
      "apply",
      "--check",
      join(root, "payload/compatibility.patch"),
    );
  }
  return state;
}

export async function prepareHostSource(
  source: string,
  packageRoot: string,
  confirm = false,
): Promise<HostState> {
  const root = resolve(packageRoot);
  const checkout = resolve(source);
  const manifest = await verifyPackage(root);
  const state = await inspectHostSource(checkout, root, manifest);
  if (state === "clean-upstream" && confirm) {
    await git(
      checkout,
      "apply",
      "--index",
      join(root, "payload/compatibility.patch"),
    );
    await git(
      checkout,
      "-c",
      "user.name=Psychopomp Installer",
      "-c",
      "user.email=installer@localhost",
      "commit",
      "-m",
      `Apply Psychopomp ${manifest.release} compatibility`,
    );
    if (
      await git(checkout, "rev-parse", "HEAD^{tree}") !==
        manifest.compatibleTree
    ) {
      fail(
        "Host patch tree verification failed. Inspect this source before building or starting.",
      );
    }
  }
  return state;
}

/** New checkout only; never rewrites an existing RC.13 or custom source. */
export async function clonePinnedSource(
  target: string,
  packageRoot: string,
  repoUrl = "https://github.com/PsycherosAI/Psycheros.git",
): Promise<void> {
  const dest = resolve(target);
  if (await exists(dest)) {
    fail(
      "Choose a new source directory; an existing checkout is never replaced.",
    );
  }
  const manifest = await verifyPackage(resolve(packageRoot));
  await Deno.mkdir(dirname(dest), { recursive: true });
  await command("git", [
    "clone",
    "--filter=blob:none",
    "--no-checkout",
    "--",
    repoUrl,
    dest,
  ]);
  await git(dest, "checkout", "--detach", manifest.baseCommit);
  if (await git(dest, "rev-parse", "HEAD") !== manifest.baseCommit) {
    fail("The fetched checkout did not match the pinned Psycheros commit.");
  }
  await inspectHostSource(dest, resolve(packageRoot), manifest);
}

export async function verifyDockerHost(
  source: string,
  packageRoot: string,
  checkCodec = verifyFfmpeg,
): Promise<void> {
  const manifest = await verifyPackage(resolve(packageRoot));
  if (!manifest.hostFiles || Object.keys(manifest.hostFiles).length === 0) {
    fail("This package lacks container host-file hashes.");
  }
  const version = JSON.parse(
    await Deno.readTextFile(join(source, "packages/psycheros/deno.json")),
  ).version;
  if (version !== manifest.hostVersion) {
    fail("This container has the wrong Psycheros version.");
  }
  for (const [name, hash] of Object.entries(manifest.hostFiles)) {
    if (
      !safeRel(name) || await normalizedTextHash(join(source, name)) !== hash
    ) {
      fail(`Container host-file verification failed: ${name}`);
    }
  }
  await checkCodec();
}

async function inspectPluginState(
  dataRoot: string,
  manifest: ReleaseManifest,
): Promise<Plan["plugin"]> {
  const pluginPath = join(dataRoot, ".psycheros", "plugins", "psychopomp");
  if (!await exists(pluginPath)) return "new";
  const current = JSON.parse(
    await Deno.readTextFile(join(pluginPath, "plugin.json")),
  );
  if (current.id !== "psychopomp") {
    fail("The existing plugin directory is not Psychopomp.");
  }
  if (current.version !== manifest.release) return "upgrade";
  for (
    const name of Object.keys(manifest.files).filter((name) =>
      name.startsWith("payload/plugin/")
    )
  ) {
    const rel = name.slice("payload/plugin/".length);
    if (
      !await exists(join(pluginPath, rel)) ||
      await fileHash(join(pluginPath, rel)) !== manifest.files[name]
    ) {
      fail(
        "The installed plugin has the candidate version but different code. Review it manually.",
      );
    }
  }
  return "already-installed";
}

export async function installDockerPlugin(
  options: InstallOptions,
  checkCodec = verifyFfmpeg,
): Promise<Plan["plugin"]> {
  const root = resolve(options.packageRoot);
  const dataRoot = resolve(options.dataRoot);
  const manifest = await verifyPackage(root);
  await verifyDockerHost(resolve(options.source), root, checkCodec);
  if (!await exists(join(dataRoot, ".psycheros", "psycheros.db"))) {
    fail(
      "The mounted Psycheros data volume has no database. No new companion will be created.",
    );
  }
  const state = await inspectPluginState(dataRoot, manifest);
  if (state === "already-installed") return state;
  if (
    !options.serviceStopped || !options.restoreTested || !options.confirm ||
    !options.backupDir
  ) {
    fail(
      "Docker plugin installation needs a stopped container, verified volume backup, restore rehearsal, and confirmation.",
    );
  }
  await verifyBackup(options.backupDir, dataRoot);
  await installPluginFiles(dataRoot, root, manifest, state);
  return state;
}

export async function inspect(
  options: InstallOptions,
  checkCodec = verifyFfmpeg,
): Promise<Plan> {
  const root = resolve(options.packageRoot);
  const source = resolve(options.source);
  const dataRoot = resolve(options.dataRoot);
  const manifest = await verifyPackage(root);
  const host = await inspectHostSource(source, root, manifest);
  if (!await exists(join(dataRoot, ".psycheros", "psycheros.db"))) {
    fail(
      "The selected data directory has no existing Psycheros database. No companion will be created.",
    );
  }
  await checkCodec();
  const pluginPath = join(dataRoot, ".psycheros", "plugins", "psychopomp");
  const plugin = await inspectPluginState(dataRoot, manifest);
  return {
    host,
    plugin,
    source,
    dataRoot,
    pluginPath,
    release: manifest.release,
  };
}

async function copyTree(source: string, dest: string): Promise<void> {
  const stat = await Deno.lstat(source);
  if (stat.isSymlink) {
    fail(`A linked state path needs manual review: ${source}`);
  }
  if (stat.isFile) {
    await Deno.mkdir(dirname(dest), { recursive: true });
    await Deno.copyFile(source, dest);
    return;
  }
  if (!stat.isDirectory) fail(`Unsupported state entry: ${source}`);
  await Deno.mkdir(dest, { recursive: true });
  for await (const item of Deno.readDir(source)) {
    await copyTree(join(source, item.name), join(dest, item.name));
  }
}
async function hashTree(
  root: string,
  prefix = "",
): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for await (const item of Deno.readDir(root)) {
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    const path = join(root, item.name);
    const stat = await Deno.lstat(path);
    if (stat.isSymlink) {
      fail(`A linked backup entry needs manual review: ${path}`);
    }
    if (stat.isDirectory) Object.assign(found, await hashTree(path, rel));
    else if (stat.isFile) found[rel] = await fileHash(path);
  }
  return found;
}
export async function makeBackup(
  dataRoot: string,
  backupDir: string,
  entityCoreRoot?: string,
  source?: string,
): Promise<void> {
  if (!entityCoreRoot || !await exists(resolve(entityCoreRoot))) {
    fail(
      "Provide the existing Entity Core data directory for a complete backup.",
    );
  }
  const dest = resolve(backupDir);
  if (await exists(dest)) {
    fail(
      "Choose a new empty backup directory; existing backups are never overwritten.",
    );
  }
  const state = join(resolve(dataRoot), ".psycheros");
  if (!await exists(state)) {
    fail("No Psycheros state was found at the selected data directory.");
  }
  if (
    relative(resolve(dataRoot), dest) === "" ||
    (!relative(resolve(dataRoot), dest).startsWith("..") &&
      !isAbsolute(relative(resolve(dataRoot), dest)))
  ) {
    fail("Keep the backup outside the Psycheros data directory.");
  }
  await Deno.mkdir(dest, { recursive: true });
  await copyTree(state, join(dest, "psycheros-state"));
  if (entityCoreRoot) {
    await copyTree(resolve(entityCoreRoot), join(dest, "entity-core-state"));
  }
  if (
    source &&
    await exists(join(resolve(source), "packages", "psycheros", ".env"))
  ) {
    await copyTree(
      join(resolve(source), "packages", "psycheros", ".env"),
      join(dest, "psycheros-env"),
    );
  }
  const files = await hashTree(dest);
  await Deno.writeTextFile(
    join(dest, "backup.json"),
    JSON.stringify(
      {
        format: 1,
        createdAt: new Date().toISOString(),
        dataRoot: resolve(dataRoot),
        entityCoreRoot: entityCoreRoot ? resolve(entityCoreRoot) : null,
        includesEntityCore: !!entityCoreRoot,
        files,
      },
      null,
      2,
    ),
  );
  await verifyBackup(dest);
}
export async function verifyBackup(
  dir: string,
  currentDataRoot?: string,
): Promise<void> {
  const path = resolve(dir);
  const manifest = JSON.parse(
    await Deno.readTextFile(join(path, "backup.json")),
  );
  if (
    manifest.format !== 1 || !manifest.files ||
    !manifest.files["psycheros-state/psycheros.db"]
  ) {
    fail("The backup is incomplete or its format is unsupported.");
  }
  for (
    const [name, expected] of Object.entries(manifest.files) as [
      string,
      string,
    ][]
  ) {
    if (
      !safeRel(name) || !/^[0-9a-f]{64}$/.test(expected) ||
      await fileHash(join(path, name)) !== expected
    ) fail(`Backup verification failed: ${name}`);
  }
  if (currentDataRoot) {
    if (manifest.dataRoot !== resolve(currentDataRoot)) {
      fail("This backup belongs to a different Psycheros data directory.");
    }
    const current = await hashTree(
      join(resolve(currentDataRoot), ".psycheros"),
    );
    const saved = Object.fromEntries(
      Object.entries(manifest.files)
        .filter(([name]) => name.startsWith("psycheros-state/"))
        .map(([name, hash]) => [name.slice("psycheros-state/".length), hash]),
    );
    if (
      JSON.stringify(Object.entries(current).sort()) !==
        JSON.stringify(Object.entries(saved).sort())
    ) {
      fail(
        "Psycheros state changed since this backup. Stop the service and make a fresh backup.",
      );
    }
    if (manifest.includesEntityCore) {
      if (!manifest.entityCoreRoot || !await exists(manifest.entityCoreRoot)) {
        fail("The Entity Core data directory from this backup is unavailable.");
      }
      const currentEntityCore = await hashTree(manifest.entityCoreRoot);
      const savedEntityCore = Object.fromEntries(
        Object.entries(manifest.files)
          .filter(([name]) => name.startsWith("entity-core-state/"))
          .map((
            [name, hash],
          ) => [name.slice("entity-core-state/".length), hash]),
      );
      if (
        JSON.stringify(Object.entries(currentEntityCore).sort()) !==
          JSON.stringify(Object.entries(savedEntityCore).sort())
      ) {
        fail(
          "Entity Core state changed since this backup. Make a fresh backup.",
        );
      }
    }
  }
}

/** Restore to a fresh isolated directory, never over an installation. */
export async function rehearseRestore(
  backupDir: string,
  destination: string,
): Promise<void> {
  const source = resolve(backupDir);
  const dest = resolve(destination);
  if (await exists(dest)) {
    fail("Choose a new empty directory for the restore check.");
  }
  const rel = relative(source, dest);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
    fail("Keep the restore check outside the backup directory.");
  }
  await verifyBackup(source);
  await copyTree(source, dest);
  await verifyBackup(dest);
}

export async function install(
  options: InstallOptions,
  checkCodec = verifyFfmpeg,
): Promise<Plan> {
  const plan = await inspect(options, checkCodec);
  if (plan.host === "compatible" && plan.plugin === "already-installed") {
    return plan;
  }
  if (
    !options.serviceStopped || !options.restoreTested || !options.confirm ||
    !options.backupDir
  ) {
    fail(
      "Installation needs a stopped service, a verified backup and restore rehearsal, and explicit confirmation. See README.",
    );
  }
  await verifyBackup(options.backupDir, plan.dataRoot);
  const manifest = await loadManifest(options.packageRoot);
  if (plan.host === "clean-upstream") {
    await git(
      plan.source,
      "apply",
      "--index",
      join(options.packageRoot, "payload/compatibility.patch"),
    );
    await git(
      plan.source,
      "-c",
      "user.name=Psychopomp Installer",
      "-c",
      "user.email=installer@localhost",
      "commit",
      "-m",
      `Apply Psychopomp ${manifest.release} compatibility`,
    );
    if (
      await git(plan.source, "rev-parse", "HEAD^{tree}") !==
        manifest.compatibleTree
    ) {
      fail(
        "Host patch tree verification failed. Keep the service stopped and inspect the source before restarting.",
      );
    }
  }
  await installPluginFiles(
    plan.dataRoot,
    options.packageRoot,
    manifest,
    plan.plugin,
  );
  return plan;
}

async function installPluginFiles(
  dataRoot: string,
  packageRoot: string,
  manifest: ReleaseManifest,
  plugin: Plan["plugin"],
): Promise<void> {
  if (plugin === "already-installed") return;
  const pluginPath = join(dataRoot, ".psycheros", "plugins", "psychopomp");
  const pluginParent = dirname(pluginPath);
  await Deno.mkdir(pluginParent, { recursive: true });
  const stage = join(pluginParent, `.psychopomp-stage-${crypto.randomUUID()}`);
  const backups = join(dataRoot, ".psycheros", "plugin-backups");
  await Deno.mkdir(backups, { recursive: true });
  const old = join(
    backups,
    `psychopomp-pre-${manifest.release}-${crypto.randomUUID()}`,
  );
  const marker = join(backups, "psychopomp-install.pending.json");
  if (await exists(marker)) {
    fail(
      "An earlier install needs recovery. Run the recover command before retrying.",
    );
  }
  await copyTree(join(packageRoot, "payload/plugin"), stage);
  if (plugin === "upgrade") {
    for await (const entry of Deno.readDir(pluginPath)) {
      if (entry.name === "plugin.json" || entry.name === "src") continue;
      await copyTree(
        join(pluginPath, entry.name),
        join(stage, entry.name),
      );
    }
  }
  for (
    const name of Object.keys(manifest.files).filter((name) =>
      name.startsWith("payload/plugin/")
    )
  ) {
    const rel = name.slice("payload/plugin/".length);
    if (await fileHash(join(stage, rel)) !== manifest.files[name]) {
      fail(`Staged plugin verification failed: ${rel}`);
    }
  }
  await Deno.writeTextFile(
    marker,
    JSON.stringify({ old, stage, pluginPath }, null, 2),
  );
  try {
    if (plugin === "upgrade") await Deno.rename(pluginPath, old);
    await Deno.rename(stage, pluginPath);
    await Deno.remove(marker);
  } catch (error) {
    if (!await exists(pluginPath) && await exists(old)) {
      await Deno.rename(old, pluginPath);
      await Deno.remove(marker);
    }
    throw error;
  }
}

export async function recoverPlugin(dataRoot: string): Promise<string> {
  const marker = join(
    resolve(dataRoot),
    ".psycheros",
    "plugin-backups",
    "psychopomp-install.pending.json",
  );
  if (!await exists(marker)) return "No interrupted plugin install was found.";
  const record = JSON.parse(await Deno.readTextFile(marker));
  const expected = join(
    resolve(dataRoot),
    ".psycheros",
    "plugins",
    "psychopomp",
  );
  const pluginParent = dirname(expected);
  const backupRoot = join(resolve(dataRoot), ".psycheros", "plugin-backups");
  if (
    record.pluginPath !== expected ||
    dirname(String(record.old)) !== backupRoot ||
    !basename(String(record.old)).startsWith("psychopomp-pre-") ||
    dirname(String(record.stage)) !== pluginParent ||
    !basename(String(record.stage)).startsWith(".psychopomp-stage-")
  ) {
    fail("The recovery marker needs manual review.");
  }
  if (await exists(expected)) {
    fail(
      "A plugin is present; inspect it before removing the recovery marker.",
    );
  }
  if (await exists(record.old)) await Deno.rename(record.old, expected);
  else if (await exists(record.stage)) {
    await Deno.rename(record.stage, expected);
  } else {
    fail(
      "Neither the previous plugin nor the staged plugin was found. Inspect the backup directory.",
    );
  }
  await Deno.remove(marker);
  return "Plugin directory recovered. Keep the service stopped and verify state before retrying.";
}

function parseArgs(args: string[]): Record<string, string | boolean> {
  const options: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (!key.startsWith("--")) fail(`Unexpected argument: ${key}`);
    const name = key.slice(2);
    if (["service-stopped", "restore-tested", "confirm"].includes(name)) {
      options[name] = true;
    } else {
      if (!args[i + 1]) fail(`Missing value for ${key}`);
      options[name] = args[++i];
    }
  }
  return options;
}
if (import.meta.main) {
  try {
    const [action, ...tail] = Deno.args;
    const args = parseArgs(tail);
    const root = dirname(fileURLToPath(import.meta.url));
    const options: InstallOptions = {
      source: String(args.source || Deno.env.get("PSYCHEROS_SRC_DIR") || ""),
      dataRoot: String(
        args["data-root"] || Deno.env.get("PSYCHEROS_DATA_DIR") || "",
      ),
      packageRoot: root,
      backupDir: args["backup-dir"] as string | undefined,
      serviceStopped: args["service-stopped"] === true,
      restoreTested: args["restore-tested"] === true,
      confirm: args.confirm === true,
    };
    if (action === "backup") {
      if (
        !options.serviceStopped || !options.backupDir || !options.dataRoot ||
        !args["entity-core-data-root"]
      ) {
        fail(
          "Backup needs --data-root, --entity-core-data-root, --backup-dir, and --service-stopped.",
        );
      }
      await makeBackup(
        options.dataRoot,
        options.backupDir,
        args["entity-core-data-root"] as string | undefined,
        options.source || undefined,
      );
      console.log(`Backup created and hashed: ${options.backupDir}`);
    } else if (action === "verify-backup") {
      if (!options.backupDir) fail("Provide --backup-dir.");
      await verifyBackup(options.backupDir);
      console.log(
        "Backup files and hashes verified. Rehearse restoration to a separate copy before installation.",
      );
    } else if (action === "restore-check") {
      if (!options.backupDir || !args["restore-dir"]) {
        fail("Provide --backup-dir and a new --restore-dir.");
      }
      await rehearseRestore(options.backupDir, String(args["restore-dir"]));
      console.log(
        "Backup restored and hashes verified in a separate directory. Confirm Psycheros can read the restored copy before claiming --restore-tested.",
      );
    } else if (action === "verify-codec") {
      await verifyFfmpeg();
      console.log(
        "FFmpeg encoded and decoded a synthetic Ogg/Opus voice note.",
      );
    } else if (action === "prepare-host") {
      if (!options.source) {
        fail("Provide --source for the clean pinned checkout.");
      }
      const state = await prepareHostSource(
        options.source,
        root,
        options.confirm,
      );
      console.log(
        `Host source: ${state}. ${
          options.confirm ? "Verified build source." : "No files changed."
        }`,
      );
    } else if (action === "clone-host") {
      if (!options.source) {
        fail("Provide a new --source directory for the pinned checkout.");
      }
      await clonePinnedSource(options.source, root);
      console.log(
        `Pinned Psycheros ${
          (await loadManifest(root)).hostVersion
        } source prepared at ${
          resolve(options.source)
        }. No existing source or data was changed.`,
      );
    } else if (action === "docker-build") {
      const tag = String(args.tag || "");
      if (
        !options.source || !options.confirm ||
        !/^[a-z0-9][a-z0-9._/-]*:[a-z0-9][a-z0-9._-]*$/.test(tag)
      ) {
        fail(
          "Docker build needs --source, a simple --tag, and --confirm. It does not touch running containers.",
        );
      }
      await prepareHostSource(options.source, root, true);
      await command("docker", [
        "build",
        "-f",
        join(options.source, "packages/psycheros/Dockerfile"),
        "-t",
        tag,
        options.source,
      ]);
      await command("docker", [
        "run",
        "--rm",
        "--network",
        "none",
        "--entrypoint",
        "deno",
        "--mount",
        `type=bind,src=${root},dst=/pkg,readonly`,
        tag,
        "run",
        "-A",
        "/pkg/install-core.ts",
        "verify-docker-host",
        "--source",
        "/app",
      ]);
      console.log(
        `Verified isolated image ${tag}. No companion volume or running container was changed.`,
      );
    } else if (action === "verify-docker-host") {
      if (!options.source) {
        fail("Provide --source for the extracted container source.");
      }
      await verifyDockerHost(options.source, root);
      console.log("Container host files and FFmpeg verified.");
    } else if (action === "install-docker-plugin") {
      if (!options.source || !options.dataRoot) {
        fail(
          "Provide --source and --data-root inside the isolated helper container.",
        );
      }
      const state = await installDockerPlugin(options);
      console.log(
        `Docker volume plugin: ${state}. Preserve the stopped prior container and backup.`,
      );
    } else if (action === "recover") {
      if (!options.dataRoot) fail("Provide --data-root.");
      console.log(await recoverPlugin(options.dataRoot));
    } else if (action === "preflight" || action === "install") {
      if (!options.source || !options.dataRoot) {
        fail(
          "Provide --source and --data-root (or their Psycheros environment variables).",
        );
      }
      const plan = action === "preflight"
        ? await inspect(options)
        : await install(options);
      console.log(`${plan.release}: host ${plan.host}; plugin ${plan.plugin}.`);
      console.log(
        `Source: ${plan.source}\nData: ${plan.dataRoot}\nPlugin: ${plan.pluginPath}`,
      );
      if (action === "preflight") {
        console.log(
          "No installation files were changed. Stop the service, back up and rehearse restore before installing.",
        );
      } else {console.log(
          "Installation files verified. Start only one poller; enable the plugin in Psycheros when ready.",
        );}
    } else {fail(
        "Use clone-host, preflight, backup, verify-backup, restore-check, install, recover, prepare-host, docker-build, verify-codec, verify-docker-host, or install-docker-plugin.",
      );}
  } catch (error) {
    console.error(
      `Psychopomp installer: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    Deno.exit(1);
  }
}
