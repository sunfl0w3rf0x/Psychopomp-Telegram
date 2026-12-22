# Psychopomp RC.15 community installer preview

This preview installs **both** the disabled Psychopomp plugin and its matching Psycheros 1.1.6 host changes. It never creates a companion or asks for a speech provider. Voice transport is **synthetically verified; real speech-provider and Telegram playback testing is pending**.

## Supported routes

| Route | This preview does | Still needs platform acceptance |
| --- | --- | --- |
| Windows source/Deno | Checks package, exact Git revision, backup, FFmpeg/Opus; installs host and plugin | Real existing-install rehearsal; PowerShell 5.1 wrapper has a synthetic check |
| macOS source/Deno | Same shared Deno installer via `install.sh` | Run on macOS with real permissions and an existing installation |
| Linux source/Deno | Same shared Deno installer via `install.sh` | Run on supported Linux distributions and service setups |
| Docker named-volume deployment | Builds a separately tagged patched image; offline helper backs up and installs plugin on stopped volumes | Patched image build and owner volume rehearsal; synthetic volume tests do not prove a full image cutover |
| Launcher-v2 managed source (Windows/macOS) | **No in-place patching** | Its source updater uses a hard reset; use the separate source/Deno route below until a launcher adapter exists |

Only the **exact** Psycheros 1.1.6 upstream commit `58b06cfaa32dfdffe0fd1dde8b8131db414f620e` or a clean source tree matching this package's patched tree is accepted. Newer versions, other custom forks, and partially patched source stop before installation. A source checkout and its **existing data directory** are separate: `PSYCHEROS_DATA_DIR` selects the latter; without it Psycheros uses `packages/psycheros` in the checkout. Entity Core data may be elsewhere. Check your own service configuration before proceeding.

An existing RC.14 / Psycheros 1.1.3 patched checkout is **not** a clean 1.1.6 checkout. Keep it intact. Use `clone-host --source <new empty directory>` to fetch the exact pinned public source separately. First rehearse the full application upgrade against restored copies of the existing Psycheros and Entity Core data, with Telegram disabled and no production credentials. Check database migrations, conversations, memories, plugin state, and restart behavior there. The installer verifies files and backup integrity, but it cannot prove every 1.1.3-to-1.1.6 data migration or service configuration. Only after a successful owner-controlled rehearsal should you preflight/install against the new source and the **same existing data root** during a stopped-state cutover. Keep the old source, backups, container, and rollback data. `clone-host` never overwrites an existing directory.

## What is in the package

`install.ps1` and `install.sh` call one Deno `install-core.ts`. `release.json` contains SHA-256 hashes for every payload file and the exact before/after host Git tree. `payload/compatibility.patch` is the **single cumulative RC.15 patch**; `payload/plugin.zip` is the disabled, source-verified plugin ZIP; `payload/plugin/` contains its verified runtime files for a state-preserving offline install. No tokens, identity, memory, or companion data are packaged.

Prerequisites: Deno 2, Git, FFmpeg with `libopus` encode and Ogg/Opus decode support, and write access to the selected checkout and data directory. On Windows, install Git for Windows and a reputable FFmpeg build with `ffmpeg.exe` on PATH. On macOS, Homebrew `brew install ffmpeg` is one option; on Linux, use your distribution's supported FFmpeg package. The installer performs an actual synthetic encode/decode round trip. No STT/TTS account is required to install.

## Native Windows installation

First locate the existing Psycheros **repository root**, the directory that contains `packages/psycheros`, its runtime data root, and the actual Entity Core data directory. From this extracted installer directory in PowerShell 5.1 or later:

```powershell
# For an RC.14/launcher-managed source, make a separate exact pinned checkout first:
.\install.ps1 clone-host --source 'C:\path\Psycheros-psychopomp-rc15'
```

Use that new path as `--source` in every following command when you cloned it.

```powershell
.\install.ps1 preflight --source 'C:\path\Psycheros' --data-root 'C:\path\psycheros-data'
```

Review the printed plan. Stop the Psycheros service using the manager that actually runs it (Task Scheduler, launcher, or your own process supervisor) and confirm no second Telegram poller uses the same bot. Do not patch a launcher-managed checkout; the supported alternative is a separate pinned source checkout with the existing `PSYCHEROS_DATA_DIR` and Entity Core data paths after the launcher service and autostart are stopped. Do not run both routes at once.

Create a **new**, stopped-state backup on another disk or directory. The command copies `.psycheros`, Entity Core data, and a source `.env` when present; it writes and verifies SHA-256 for every copied file. Substitute the paths you actually use:

```powershell
.\install.ps1 backup --source 'C:\path\Psycheros' --data-root 'C:\path\psycheros-data' --entity-core-data-root 'C:\path\entity-core-data' --backup-dir 'D:\backups\psychopomp-rc15-new' --service-stopped
.\install.ps1 verify-backup --backup-dir 'D:\backups\psychopomp-rc15-new'
.\install.ps1 restore-check --backup-dir 'D:\backups\psychopomp-rc15-new' --restore-dir 'D:\rehearsal\psychopomp-rc15-restored'
```

Restore that backup to **separate test directories**, verify the files and database there, and leave the original stopped. The `--restore-tested` flag is your confirmation that this rehearsal succeeded; a hash check alone does not prove an application-level restore. Then:

```powershell
.\install.ps1 install --source 'C:\path\Psycheros' --data-root 'C:\path\psycheros-data' --backup-dir 'D:\backups\psychopomp-rc15-new' --service-stopped --restore-tested --confirm
```

The installer patches only a clean pinned checkout, commits the compatibility change locally, and verifies the resulting Git tree. It installs the disabled plugin while copying its existing `state/` and other non-code plugin files forward. The prior plugin directory is retained under `.psycheros/plugin-backups`; plugin secrets remain in `.psycheros/plugin-secrets` and are never printed. If installation was interrupted, keep the service stopped and run `recover --data-root <same path>` before retrying.

For a manual source launch after moving away from launcher-managed or RC.14 source, keep the existing paths explicitly (use your real values):

```powershell
$env:PSYCHEROS_DATA_DIR = 'C:\path\psycheros-data'
$env:PSYCHEROS_ENTITY_CORE_DATA_DIR = 'C:\path\entity-core-data'
Set-Location 'C:\path\Psycheros-psychopomp-rc15\packages\psycheros'
deno task start
```

Use your existing service manager instead when it owns startup. Update only its source path and keep its data paths, port, and credentials. Confirm the old launcher task is stopped and cannot autostart before launching the new source.

## Native macOS and Linux

Use the same steps with `./install.sh` and POSIX paths. For example:

```sh
./install.sh clone-host --source "$HOME/Psycheros-psychopomp-rc15" # if the old source is RC.14 or launcher-managed
./install.sh preflight --source "$HOME/Psycheros" --data-root "$HOME/psycheros-data"
./install.sh backup --source "$HOME/Psycheros" --data-root "$HOME/psycheros-data" --entity-core-data-root "$HOME/entity-core-data" --backup-dir "$HOME/backups/psychopomp-rc15-new" --service-stopped
./install.sh verify-backup --backup-dir "$HOME/backups/psychopomp-rc15-new"
./install.sh restore-check --backup-dir "$HOME/backups/psychopomp-rc15-new" --restore-dir "$HOME/rehearsal/psychopomp-rc15-restored"
# After a separate restore rehearsal and service stop:
./install.sh install --source "$HOME/Psycheros" --data-root "$HOME/psycheros-data" --backup-dir "$HOME/backups/psychopomp-rc15-new" --service-stopped --restore-tested --confirm
```

Use the new clone path for every subsequent `--source` when applicable.

For `launchd`, `systemd --user`, or a system service, stop and disable automatic restart through that actual manager before backup/install, then start it only after verification. Keep ownership/permissions and environment variables the same. The script does not edit service definitions or request administrator privileges.

For a manual source launch: `PSYCHEROS_DATA_DIR=/existing/data PSYCHEROS_ENTITY_CORE_DATA_DIR=/existing/entity-data deno task start` from the newly patched `packages/psycheros` directory. Review your existing service definition before changing its source path.

## Docker with named Psycheros and Entity Core volumes

From a **separate clean pinned source checkout**, while existing containers and volumes remain untouched, build a new tagged image:

```sh
./install.sh docker-build --source /path/to/clean/Psycheros --tag psycheros:psychopomp-rc15-preview --confirm
```

This verifies the patch, applies it once to that checkout, builds a new image, then runs its FFmpeg/Opus and host-file check in a network-disabled helper container. It does **not** recreate or stop a running container. Record the new image ID. Inspect the existing container's actual volume names, mount destinations, port/network, environment sources, restart policy, and Compose/run definition without printing secrets. Stop only that container, prevent auto-restart, and make a fresh stopped-state backup. The helper below is a template for **named volumes mounted at the standard paths**; replace every name and path with the verified values. Do not run it against a live volume.

Quote each complete `--mount` argument when a local path contains spaces. On Windows Docker Desktop, supply the absolute Windows bind path accepted by your Docker CLI; verify the resulting mount before any write.

```sh
docker run --rm --network none --entrypoint deno \
  --mount type=volume,source=YOUR_PSYCHEROS_VOLUME,target=/data/.psycheros \
  --mount type=volume,source=YOUR_ENTITY_CORE_VOLUME,target=/entity \
  --mount type=bind,src=/absolute/installer,dst=/pkg,readonly \
  --mount type=bind,src=/absolute/backup-parent,dst=/backup \
  psycheros:psychopomp-rc15-preview run -A /pkg/install-core.ts backup \
  --data-root /data --entity-core-data-root /entity \
  --backup-dir /backup/rc15-new --service-stopped
```

Restore both volume backups to **newly named test volumes** and check application startup offline with no Telegram token or network. Only after that rehearsal, run the same network-disabled helper/mounts with `install-docker-plugin --source /app --data-root /data --backup-dir /backup/rc15-new --service-stopped --restore-tested --confirm` in place of `backup ...`. It verifies the image's patched host files and codec, checks the fresh volume backup, and replaces plugin code while preserving plugin state. Do not use the normal same-ID plugin ZIP installer for this upgrade: its backup does not automatically carry the old `state/` into the new directory.

Create a **separately named** candidate container from your reviewed Compose/run specification, using the original volumes, port, network, environment sources, and restart policy. Keep the prior container and image stopped and intact. Never run two pollers for one bot. Bind-mounted or nonstandard layouts require manual adaptation and rehearsal; the template must not be copied blindly. No cleanup command deletes old containers, volumes, images, or backups.

## After installation

Start only the intended Psycheros service. In **Settings → Plugins**, inspect Psychopomp, configure the Telegram bot token privately, then enable the disabled plugin when ready. Use its owner settings to approve the intended DMs/groups and choose participation modes. Verified human DMs and approved groups/topics can appear as opaque `destination` choices for voluntary `send_telegram_dm` messages. The legacy `recipient_id` argument remains for approved companion contacts; it is not an unrestricted Telegram chat ID. No per-message owner approval is needed for already-authorized destinations, but send-time permissions and participation limits still apply. A voluntary message starts a new exchange; an automatic reply follows an eligible inbound message. Native reaction and `pass` can end a companion DM reply opportunity without sending another text response. Farewell-loop guidance is model-guided and is not guaranteed to stop every loop. Test ordinary text before optional photos, reactions, or voice. Image generation and speech providers are **not** needed for text installation checks.

### Review and reset controls

For an uncertain private or group delivery, open Psychopomp's owner delivery review. Compare the journal's non-sensitive destination, message type, attempt time, and receipt/failure metadata with Telegram before choosing **Verified delivered** or **Skip after review**. Neither action sends again. An ambiguous send may already have reached Telegram; never retry it blindly. Interrupted private turns have a separate guarded owner review. Reconcile only after checking committed output, effects, and deliveries; the review must preserve pending inbound messages. The DM reset view reports blockers such as unfinished turns, unclaimed inputs, and uncertain deliveries. Resolve each blocker through its review workflow, then refresh eligibility. A 409 response means the server refused the reset; it is not permission to clear journals or cursors. Old conversations, memories, and receipts remain part of the host state after a successful rebind.

If startup fails, stop the service before inspecting source, plugin backup, and logs. A missing FFmpeg, wrong host revision, dirty Git checkout, stale backup, or pending install marker has a specific installer error. An `uncertain` Telegram delivery may already have reached Telegram; inspect it before any manual resend. **Do not automatically restore a pre-upgrade backup after newer Telegram traffic**, because that would roll back receipts, cursors, and the delivery journal. Preserve current state and reconcile first. Uninstall by disabling the plugin, stopping its service, and retaining the plugin/state/backups; do not delete companion data or reset the host source automatically.

### Community check and private bug reports

On an installation you own, check: install/upgrade and restart; one human DM and approved group/topic text turn; Observe Only records without replying; a native reaction; a single photo in each direction; a recorded voice note in each direction **only if working speech services are already configured**; pause and uncertain-send behavior. Voice quality and real Telegram playback remain pending acceptance.

Report OS and architecture, installation route, Psycheros/installer version, Deno/Git/FFmpeg versions, preflight result, stage of failure, and a sanitized error or journal status. Never attach bot tokens, API keys, `.env`, private audio, sensitive transcripts, identity, memories, raw volume archives, or full unredacted logs.
