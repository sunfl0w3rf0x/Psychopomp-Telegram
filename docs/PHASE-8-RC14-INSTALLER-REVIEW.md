# Phase 8 RC.14 community installer review

This is an owner-reviewable **preview candidate**, not a deployed release. It bundles the disabled `0.3.0-rc.14` plugin and the one cumulative patch for upstream Psycheros `2b954d94bb0ead700895cd92b9ec04926d1452d5`. It does not include companion state or credentials.

## Supported routes and evidence

| Route | Implementation | Verification still needed |
| --- | --- | --- |
| Windows source/Deno | Shared installer plus PowerShell 5.1 wrapper; synthetic preflight, backup/restore and install tests | Owner rehearsal with a stopped copy of an existing installation |
| macOS source/Deno | POSIX wrapper and shared Deno core | Actual macOS permissions, launcher coexistence and service rehearsal |
| Linux source/Deno | POSIX wrapper and shared Deno core | Actual Linux service and permissions rehearsal |
| Docker named volumes | Separate patched image build command and stopped-volume plugin helper | Full image build and named-volume cutover on an owner-controlled copy |
| Windows/macOS launcher-v2 managed source | In-place patch refused; separate pinned source checkout with the same data paths documented | Launcher-to-source transition rehearsal; launcher updater must not manage the patched checkout |

The installer rejects unsupported or dirty host source, missing prerequisites, package tampering (including extra plugin files), stale backups, and an interrupted plugin swap. It verifies the exact patched Git tree. Backup/restore-check uses separate directories and file hashes; the owner must also confirm an application-level restore. The native installer preserves existing `.psycheros` state, Entity Core data, plugin state, secrets, and prior plugin code. It leaves service lifecycle, existing pollers, and configuration changes to the owner. The Docker path does not recreate a container or alter its port, network, environment, restart policy, or volumes.

## Verification

- Installer synthetic suite: **10 passed, 0 failed, 0 skipped**. This includes fresh install, upgrade/state preservation, dirty/unsupported source, tamper, stale backup, separate restore check, interruption recovery, Docker-style mounted state, pinned clone, launcher refusal, and missing prerequisites. One sandboxed Git-for-Windows clone attempt failed because its helper could not create a Windows object; the same suite passed outside that process sandbox.
- Installer source, tests and package builder: Deno type check passed with the isolated cached dependency directory.
- Existing plugin regression suite: **124 passed, 0 failed** in the Phase 8 development pass; unchanged after the packaging-only correction.
- Real FFmpeg/Opus host-path smoke: **1 passed, 0 failed**, using synthetic audio. `convertTelegramAudio` produced valid Ogg/Opus and decoded it; temporary files were removed.
- Windows PowerShell 5.1 packaged preflight: passed with synthetic state. Missing-Deno error path also produced the intended message.
- Network-disabled Docker bind-mount helper: passed with synthetic Psycheros and Entity Core data. This did not build or cut over a full patched image.
- POSIX shell syntax check: passed under Git Bash on Windows. No macOS or Linux execution occurred.
- Host `audio_test.ts`: **46 passed, 13 failed** on Windows. The same test-file blob and `DBClient.ensureDirectory` path behavior exist in pinned upstream, RC.13 and RC.14; the failures arise from Windows fixture directory handling. They are a known baseline limitation, not evidence of an RC.14 codec regression. A separate pinned-baseline test run was not performed.

## Compatibility and remaining acceptance

The package builder checks the unchanged RC.14 plugin ZIP and cumulative-patch hashes, exact RC.14 host commit and Git tree, then hashes every packaged file. It never stacks historical patches. Source upgrades from an earlier patched host use a separate clean pinned checkout and reuse the existing data directory after offline rehearsal. Voice-note transport is synthetically verified; real STT/TTS provider behavior and Telegram playback remain pending. macOS/Linux native runs, a full Docker image build and named-volume rehearsal, and launcher-managed transition are also pending. These are disclosed limits for a small, supervised community preview.

Owner acceptance: verify the ZIP hash; extract it to a separate directory; run `preflight`; stop the actual service and prevent duplicate pollers; make and rehearse a fresh backup of Psycheros and Entity Core data; install into a restored copy first; verify text, group/topic routing, reactions, photos and optional voice; then upgrade one real installation at a time with its own current backup. Keep old source, image, container, plugin backup and volumes. Never restore a pre-upgrade snapshot automatically after new Telegram traffic.
