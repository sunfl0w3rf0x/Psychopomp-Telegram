import { rejects, strictEqual } from "node:assert/strict";
import { join } from "node:path";
import {
  clonePinnedSource,
  inspect,
  install,
  installDockerPlugin,
  type InstallOptions,
  makeBackup,
  prepareHostSource,
  recoverPlugin,
  rehearseRestore,
  verifyBackup,
  verifyDockerHost,
  verifyFfmpeg,
  verifyPackage,
} from "./install-core.ts";

const codecOkay = () => Promise.resolve();
async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await new Deno.Command("git", {
    cwd,
    args,
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!result.success) throw new Error(new TextDecoder().decode(result.stderr));
  return new TextDecoder().decode(result.stdout).trim();
}
async function hash(path: string): Promise<string> {
  const bytes = await Deno.readFile(path);
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", copy)))
    .map((n) => n.toString(16).padStart(2, "0")).join("");
}
async function fixture() {
  const root = await Deno.makeTempDir({ prefix: "psychopomp-install-" });
  const source = join(root, "Psycheros ü source");
  const dataRoot = join(root, "Companion data ü");
  const entity = join(root, "Entity Core data");
  const packageRoot = join(root, "Installer package ü");
  await Deno.mkdir(join(source, "packages/psycheros/src"), { recursive: true });
  await Deno.mkdir(join(dataRoot, ".psycheros"), { recursive: true });
  await Deno.mkdir(entity);
  await Deno.mkdir(join(packageRoot, "payload/plugin/src"), {
    recursive: true,
  });
  await Deno.writeTextFile(
    join(source, "packages/psycheros/src/main.ts"),
    "export {};\n",
  );
  await Deno.writeTextFile(
    join(source, "packages/psycheros/deno.json"),
    JSON.stringify({ version: "1.1.6" }),
  );
  await Deno.writeTextFile(join(source, "host.txt"), "base\n");
  await Deno.writeTextFile(
    join(dataRoot, ".psycheros", "psycheros.db"),
    "synthetic db",
  );
  await Deno.writeTextFile(join(entity, "memory.txt"), "synthetic memory");
  await Deno.writeTextFile(
    join(packageRoot, "payload/plugin/plugin.json"),
    JSON.stringify({
      id: "psychopomp",
      version: "0.3.0-rc.15",
      apiVersion: 3,
      enabled: false,
    }),
  );
  await Deno.writeTextFile(
    join(packageRoot, "payload/plugin/src/plugin.ts"),
    "export default { version: '0.3.0-rc.15' };\n",
  );
  await Deno.writeFile(
    join(packageRoot, "payload/plugin.zip"),
    new Uint8Array([1, 2, 3]),
  );
  await git(source, "init", "-q");
  await git(source, "add", ".");
  await git(
    source,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@localhost",
    "commit",
    "-q",
    "-m",
    "base",
  );
  const baseCommit = await git(source, "rev-parse", "HEAD");
  await Deno.writeTextFile(join(source, "host.txt"), "compatible\n");
  await git(source, "add", ".");
  await git(
    source,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@localhost",
    "commit",
    "-q",
    "-m",
    "patch",
  );
  const compatibleTree = await git(source, "rev-parse", "HEAD^{tree}");
  const patch = await git(source, "diff", "--binary", baseCommit, "HEAD");
  await Deno.writeTextFile(
    join(packageRoot, "payload/compatibility.patch"),
    patch + "\n",
  );
  await git(source, "reset", "--hard", baseCommit);
  const files: Record<string, string> = {};
  for (
    const name of [
      "payload/compatibility.patch",
      "payload/plugin.zip",
      "payload/plugin/plugin.json",
      "payload/plugin/src/plugin.ts",
    ]
  ) {
    files[name] = await hash(join(packageRoot, name));
  }
  await Deno.writeTextFile(
    join(packageRoot, "release.json"),
    JSON.stringify({
      release: "0.3.0-rc.15",
      hostVersion: "1.1.6",
      baseCommit,
      compatibleTree,
      files,
    }),
  );
  const options: InstallOptions = { source, dataRoot, packageRoot };
  return {
    root,
    source,
    dataRoot,
    entity,
    packageRoot,
    options,
    baseCommit,
    compatibleTree,
  };
}

Deno.test("fresh source install verifies hashes, patch tree, backup and state", async () => {
  const f = await fixture();
  try {
    strictEqual((await inspect(f.options, codecOkay)).host, "clean-upstream");
    strictEqual(await git(f.source, "rev-parse", "HEAD"), f.baseCommit);
    const backupDir = join(f.root, "verified backup");
    await makeBackup(f.dataRoot, backupDir, f.entity, f.source);
    await verifyBackup(backupDir, f.dataRoot);
    const restored = join(f.root, "separate restore copy");
    await rehearseRestore(backupDir, restored);
    strictEqual(
      await Deno.readTextFile(join(restored, "entity-core-state/memory.txt")),
      "synthetic memory",
    );
    const plan = await install({
      ...f.options,
      backupDir,
      serviceStopped: true,
      restoreTested: true,
      confirm: true,
    }, codecOkay);
    strictEqual(plan.plugin, "new");
    strictEqual(
      await git(f.source, "rev-parse", "HEAD^{tree}"),
      f.compatibleTree,
    );
    strictEqual(
      (await inspect(f.options, codecOkay)).plugin,
      "already-installed",
    );
    strictEqual(
      await Deno.readTextFile(join(f.entity, "memory.txt")),
      "synthetic memory",
    );
    strictEqual(
      await Deno.readTextFile(join(f.dataRoot, ".psycheros", "psycheros.db")),
      "synthetic db",
    );
  } finally {
    await Deno.remove(f.root, { recursive: true });
  }
});

Deno.test("RC.14 plugin upgrade preserves state and leaves previous code available", async () => {
  const f = await fixture();
  try {
    const old = join(f.dataRoot, ".psycheros/plugins/psychopomp");
    await Deno.mkdir(join(old, "state"), { recursive: true });
    await Deno.mkdir(join(old, "src"));
    await Deno.writeTextFile(
      join(old, "plugin.json"),
      JSON.stringify({
        id: "psychopomp",
        version: "0.3.0-rc.14",
        enabled: true,
      }),
    );
    await Deno.writeTextFile(join(old, "src/plugin.ts"), "old code");
    await Deno.writeTextFile(
      join(old, "state/receipts.json"),
      "synthetic receipts",
    );
    const backupDir = join(f.root, "backup");
    await makeBackup(f.dataRoot, backupDir, f.entity);
    strictEqual((await inspect(f.options, codecOkay)).plugin, "upgrade");
    await install({
      ...f.options,
      backupDir,
      serviceStopped: true,
      restoreTested: true,
      confirm: true,
    }, codecOkay);
    strictEqual(
      await Deno.readTextFile(join(old, "state/receipts.json")),
      "synthetic receipts",
    );
    const backups = join(f.dataRoot, ".psycheros/plugin-backups");
    const names: Deno.DirEntry[] = [];
    for await (const entry of Deno.readDir(backups)) names.push(entry);
    strictEqual(
      names.some((entry) => entry.name.startsWith("psychopomp-pre-")),
      true,
    );
  } finally {
    await Deno.remove(f.root, { recursive: true });
  }
});

Deno.test("modified, unsupported and tampered installations stop before writes", async () => {
  const f = await fixture();
  try {
    await Deno.writeTextFile(join(f.source, "host.txt"), "user changes\n");
    await rejects(() => inspect(f.options, codecOkay), /local modifications/);
    await git(f.source, "restore", "host.txt");
    await Deno.writeTextFile(join(f.source, "untracked.ts"), "export {};\n");
    await rejects(() => inspect(f.options, codecOkay), /local modifications/);
    await Deno.remove(join(f.source, "untracked.ts"));
    await Deno.writeTextFile(
      join(f.source, "packages/psycheros/deno.json"),
      JSON.stringify({ version: "1.2.0" }),
    );
    await rejects(() => inspect(f.options, codecOkay), /unsupported/);
    await git(f.source, "restore", "packages/psycheros/deno.json");
    await Deno.writeTextFile(
      join(f.packageRoot, "payload/plugin/src/plugin.ts"),
      "tampered",
    );
    await rejects(() => verifyPackage(f.packageRoot), /verification failed/);
    await Deno.writeTextFile(
      join(f.packageRoot, "payload/plugin/src/plugin.ts"),
      "export default { version: '0.3.0-rc.15' };\n",
    );
    await Deno.writeTextFile(
      join(f.packageRoot, "payload/plugin/src/unlisted.ts"),
      "unlisted file\n",
    );
    await rejects(() => verifyPackage(f.packageRoot), /unexpected plugin files/);
    strictEqual(await git(f.source, "rev-parse", "HEAD"), f.baseCommit);
  } finally {
    await Deno.remove(f.root, { recursive: true });
  }
});

Deno.test("backup detects stale data and install requires stopped, rehearsed state", async () => {
  const f = await fixture();
  try {
    const backupDir = join(f.root, "backup");
    await makeBackup(f.dataRoot, backupDir, f.entity);
    await rejects(
      () => install({ ...f.options, backupDir }, codecOkay),
      /stopped service/,
    );
    await Deno.writeTextFile(
      join(f.dataRoot, ".psycheros/psycheros.db"),
      "new receipt",
    );
    await rejects(
      () =>
        install({
          ...f.options,
          backupDir,
          serviceStopped: true,
          restoreTested: true,
          confirm: true,
        }, codecOkay),
      /changed since this backup/,
    );
    strictEqual(await git(f.source, "rev-parse", "HEAD"), f.baseCommit);
  } finally {
    await Deno.remove(f.root, { recursive: true });
  }
});

Deno.test("interrupted plugin swap recovers previous code without deleting state", async () => {
  const f = await fixture();
  try {
    const pluginPath = join(f.dataRoot, ".psycheros/plugins/psychopomp");
    const backups = join(f.dataRoot, ".psycheros/plugin-backups");
    const old = join(backups, "psychopomp-pre-rc14-synthetic");
    const stage = join(
      f.dataRoot,
      ".psycheros/plugins/.psychopomp-stage-synthetic",
    );
    await Deno.mkdir(join(old, "state"), { recursive: true });
    await Deno.mkdir(stage, { recursive: true });
    await Deno.writeTextFile(join(old, "state/receipts.json"), "accepted");
    await Deno.writeTextFile(
      join(backups, "psychopomp-install.pending.json"),
      JSON.stringify({ old, stage, pluginPath }),
    );
    strictEqual((await recoverPlugin(f.dataRoot)).includes("recovered"), true);
    strictEqual(
      await Deno.readTextFile(join(pluginPath, "state/receipts.json")),
      "accepted",
    );
    strictEqual(
      await Deno.readTextFile(join(stage, "state/receipts.json"))
        .then(() => true, () => false),
      false,
    );
  } finally {
    await Deno.remove(f.root, { recursive: true });
  }
});

Deno.test("container path verifies patched files and preserves mounted volume state", async () => {
  const f = await fixture();
  try {
    const manifestPath = join(f.packageRoot, "release.json");
    const manifest = JSON.parse(await Deno.readTextFile(manifestPath));
    await Deno.writeTextFile(join(f.source, "host.txt"), "base\n");
    manifest.hostFiles = { "host.txt": await hash(join(f.source, "host.txt")) };
    await Deno.writeTextFile(manifestPath, JSON.stringify(manifest));
    await verifyDockerHost(f.source, f.packageRoot, codecOkay);
    await Deno.writeTextFile(join(f.source, "host.txt"), "base\r\n");
    await verifyDockerHost(f.source, f.packageRoot, codecOkay);
    await Deno.writeTextFile(join(f.source, "host.txt"), "base\n");
    const backupDir = join(f.root, "docker backup");
    await makeBackup(f.dataRoot, backupDir, f.entity);
    strictEqual(
      await installDockerPlugin({
        ...f.options,
        backupDir,
        serviceStopped: true,
        restoreTested: true,
        confirm: true,
      }, codecOkay),
      "new",
    );
    strictEqual(
      await installDockerPlugin(f.options, codecOkay),
      "already-installed",
    );
    strictEqual(
      await Deno.readTextFile(join(f.dataRoot, ".psycheros/psycheros.db")),
      "synthetic db",
    );
    await Deno.writeTextFile(join(f.source, "host.txt"), "wrong image");
    await rejects(
      () => verifyDockerHost(f.source, f.packageRoot, codecOkay),
      /host-file verification failed/,
    );
  } finally {
    await Deno.remove(f.root, { recursive: true });
  }
});

Deno.test("host-only preparation is idempotent and rejects a broken patch", async () => {
  const f = await fixture();
  try {
    strictEqual(
      await prepareHostSource(f.source, f.packageRoot),
      "clean-upstream",
    );
    strictEqual(
      await prepareHostSource(f.source, f.packageRoot, true),
      "clean-upstream",
    );
    strictEqual(
      await prepareHostSource(f.source, f.packageRoot, true),
      "compatible",
    );
    await git(f.source, "reset", "--hard", f.baseCommit);
    const patchPath = join(f.packageRoot, "payload/compatibility.patch");
    await Deno.writeTextFile(patchPath, "not a patch\n");
    const manifestPath = join(f.packageRoot, "release.json");
    const manifest = JSON.parse(await Deno.readTextFile(manifestPath));
    manifest.files["payload/compatibility.patch"] = await hash(patchPath);
    await Deno.writeTextFile(manifestPath, JSON.stringify(manifest));
    await rejects(
      () => prepareHostSource(f.source, f.packageRoot),
      /could not complete apply/,
    );
    strictEqual(await git(f.source, "rev-parse", "HEAD"), f.baseCommit);
  } finally {
    await Deno.remove(f.root, { recursive: true });
  }
});

Deno.test("pinned host clone creates a separate checkout and never replaces existing source", async () => {
  const f = await fixture();
  try {
    const target = join(f.root, "New Psycheros ü source");
    await clonePinnedSource(target, f.packageRoot, f.source);
    strictEqual(await git(target, "rev-parse", "HEAD"), f.baseCommit);
    strictEqual(
      await Deno.readTextFile(join(f.dataRoot, ".psycheros/psycheros.db")),
      "synthetic db",
    );
    await rejects(
      () => clonePinnedSource(target, f.packageRoot, f.source),
      /existing checkout is never replaced/,
    );
  } finally {
    await Deno.remove(f.root, { recursive: true });
  }
});

Deno.test("launcher-managed checkout is refused before its updater can overwrite a patch", async () => {
  const f = await fixture();
  try {
    const launcher = join(f.root, "Psycheros launcher data");
    await Deno.mkdir(join(launcher, "data"), { recursive: true });
    await Deno.writeTextFile(join(launcher, "config.json"), "{}");
    const managed = join(launcher, "source");
    await Deno.rename(f.source, managed);
    await rejects(
      () => inspect({ ...f.options, source: managed }, codecOkay),
      /launcher-managed source/,
    );
    strictEqual(await git(managed, "rev-parse", "HEAD"), f.baseCommit);
  } finally {
    await Deno.remove(f.root, { recursive: true });
  }
});

Deno.test("missing FFmpeg or companion database stops preflight without changing source", async () => {
  const f = await fixture();
  try {
    await rejects(
      () => verifyFfmpeg("missing-psychopomp-ffmpeg"),
      /was not found on PATH/,
    );
    await rejects(() =>
      inspect(f.options, () =>
        verifyFfmpeg(
          "missing-psychopomp-ffmpeg",
        )), /was not found on PATH/);
    const oldPath = Deno.env.get("PATH");
    try {
      Deno.env.set("PATH", f.root);
      await rejects(() => inspect(f.options, codecOkay),
        /git was not found on PATH/);
    } finally {
      if (oldPath === undefined) Deno.env.delete("PATH");
      else Deno.env.set("PATH", oldPath);
    }
    await Deno.remove(join(f.dataRoot, ".psycheros/psycheros.db"));
    await rejects(
      () => inspect(f.options, codecOkay),
      /no existing Psycheros database/,
    );
    strictEqual(await git(f.source, "rev-parse", "HEAD"), f.baseCommit);
  } finally {
    await Deno.remove(f.root, { recursive: true });
  }
});
