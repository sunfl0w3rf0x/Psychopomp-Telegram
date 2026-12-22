# Psychopomp `v0.3.0-rc.15` — community release candidate

**One home, many doors.** This candidate carries the final December 21 RC.15 plugin source and one cumulative compatibility patch for the exact Psycheros 1.1.6 upstream commit `58b06cfaa32dfdffe0fd1dde8b8131db414f620e`. The plugin is disabled by default. This file is a publication draft; the tag and release asset have not been published.

## Since RC.14

- Owner-authorized human, companion, group, and forum-topic Telegram conversations retain ordinary Psycheros identity, history, memory, and tools.
- Private-DM and group uncertain-delivery review offer guarded **Verified delivered** and **Skip after review** decisions without automatic retry.
- DM reset/rebind screens show actionable blockers and HTTP 409 feedback. Interrupted private turns have guarded owner review; deferred automatic replies can resume after safe reconciliation without replaying old generation.
- Native reactions and `pass` can end a reply opportunity. Companion farewell-loop guidance encourages a closing acknowledgment followed by reaction or pass; it is model-guided, not guaranteed.
- Voluntary `send_telegram_dm` supports allowlisted companion DMs, verified human DMs, and approved groups/topics with send-time policy checks. The new opaque `destination` selector is for approved destinations; legacy `recipient_id` is for approved companion contacts. Knowing a Telegram chat ID grants no permission. Already-authorized destinations do not require approval for each message.
- Text, explicit single-photo, and experimental recorded-voice transport continue to use durable journals, receipts, and uncertain-send protection.

## Compatibility and upgrade

The installer accepts only a clean checkout of pinned upstream 1.1.6 or the exact verified RC.15 compatible tree. Do not apply the patch to an RC.14 / 1.1.3 checkout or stack historical patches. RC.14 users need a separate pinned 1.1.6 source checkout and an owner-controlled restored-copy rehearsal of Psycheros and Entity Core data before any stopped-state cutover. Preserve the older source, container, volumes, plugin state, receipts, cursors, journals, configuration, and backups. The installer does not automatically stop services, start Telegram polling, or prove every old-data migration.

See the [installer guide](community-installer/README.md) for Windows PowerShell 5.1, macOS/Linux, and Docker named-volume steps, rollback, and recovery. Do not run two Telegram pollers for one bot.

## Integrity and build evidence

| Item | Identifier |
| --- | --- |
| Final plugin development commit | `ff25b5340d0f2bf270a2ec8456f234b582c4ab51` |
| Final host development commit | `1cb69998def0d076ebcdcdbcb36bfdc55fdd9a28` |
| Compatible host tree | `aac94c19367e4f5b7804deff8935d187134357fa` |
| Cumulative patch SHA-256 | `122abced387e1e643edbe621f9db067fa87dba2d36145c2a6fe867436df76e91` |
| Public disabled runtime ZIP SHA-256 | `9ed410ab495bc06dc2b6ad400333d375b9dbd3da790b46387253dc9f8fcdb549` |
| Complete community installer ZIP SHA-256 | `10de9bf5d0c3f35dbe5ab662ee1b1957541f8e444d3e22b72bca801a28fdf928` |

The public runtime ZIP contains the same 20 runtime files as the verified final development ZIP after CRLF-to-LF normalization, including a disabled manifest. Its raw entry and archive bytes differ because the public builder normalizes line endings and uses JSZip; the earlier PowerShell/.NET development ZIP SHA-256 is `0dcf8cb14e05c657670db470b9b89a9c00961e070053eff1a2d1c61ec3980c22`.

The isolated public installer suite passed 10 tests; one optional FFmpeg host smoke was ignored. With the pinned host import map, the full plugin suite passed **132**, failed **1**, and skipped **0**. The sole failure is `caption fallback distinguishes derived vision from human caption` in `src/image_host_test.ts`; the same fixture fails on the untouched prior development baseline. A focused host run passed **15/15** recovery, delivery, destination, and Flux-journal tests. The final development baseline previously passed 120 host bridge, 54 host memory, 15 Entity Core runner, and 128 filtered plugin tests in its controlled Linux environment. Those prior results are provenance; the broad host and memory suites were not rerun for this public packaging update. The initial public plugin run without the host import map failed to load 47 host-dependent tests; the correctly configured run above supersedes it.

## Known limits

Flux-generated images in the known affected path are not automatically journaled for Telegram; some media needs an explicit send action. Farewell closure depends on model behavior. Speech-provider and Telegram voice-playback acceptance across community setups remains incomplete. Native macOS/Linux and full Docker cutover acceptance remain owner/community work. An uncertain send may already have reached Telegram; review it before deciding, and never blindly retry. RC.14-to-RC.15 data migration and rollback must be rehearsed on copies.

The historical [RC.14 release notes](RELEASE_NOTES_RC14.md), tag, and asset remain unchanged.
