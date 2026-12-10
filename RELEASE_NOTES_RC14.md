# Psychopomp `v0.3.0-rc.14` — experimental community preview 🦋

**One home, many doors.** Psychopomp connects existing Psycheros companions to Telegram without creating a second companion or model runtime.

This first community installer preview packages the **disabled RC.14 plugin and one matching Psycheros host compatibility patch**. It is intended for supervised testing, issue reporting, forks, and contributions—not unattended production upgrades.

## Included

- Human–companion and authorized companion–companion private DMs.
- Approved groups and supported forum topics, participation modes, limits, and conversation history continuity.
- Reactions and single-photo messages.
- Experimental incoming and outgoing recorded Telegram voice notes using Psycheros's existing audio and speech settings.
- Cross-platform installer entry points for Windows PowerShell, macOS/Linux shell, and a Docker named-volume workflow.
- Preflight compatibility checks, package integrity verification, backup/restore checks, and recoverability safeguards.

## Compatibility and testing

**Required upstream Psycheros:** `1.1.3` at `2b954d94bb0ead700895cd92b9ec04926d1452d5`. Unsupported or dirty source trees are rejected; launcher-managed source must not be patched in place.

- Installer tests: **10 passed**.
- Plugin regressions: **124 passed**.
- Real FFmpeg/Opus synthetic host-path smoke: **1 passed**.
- Package manifest and all 19 original plugin files verified against RC.14.
- Windows PowerShell 5.1 synthetic preflight passed; real macOS/Linux native execution and full Docker image-and-volume cutover remain unverified.
- Real STT/TTS provider and Telegram voice-playback acceptance remain pending.
- Legacy host audio test suite has 13 Windows fixture-path failures (46 passes), documented in the review; do not treat the full suite as green.

Earlier RC.13 features were used in two live installations. **RC.14 and its installer have not been installed in those live environments.**

## Download and integrity

**Release asset:** `psychopomp-0.3.0-rc.14-community-installer.zip`

**SHA-256:**

```text
1f0f048046a79dd79ea8fae4b4466ee50d00807fbb0e648df827fb42b21bfd10
```

Verify the downloaded file against this checksum before opening it. Do not substitute the historical plugin-only RC.14 ZIP for the complete community installer.

## Before installing

Read the [community installer guide](community-installer/README.md) in full. Confirm your Psycheros source revision, locate your actual runtime/Entity Core data, run preflight, create a new stopped-state backup, and rehearse recovery on separate data. Then enable the plugin deliberately in Psycheros's Plugins settings, configure your Telegram bot token privately, and test text messaging before other features.

## Help improve Psychopomp

Please report sanitized issues, especially from macOS, Linux, Docker, and existing speech-provider installations. Documentation fixes, compatibility research, tests, and forks are welcome. The project is shared for community improvement, and the original maintainer cannot guarantee continued active development.

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), the [voice review](docs/PHASE-6-RC14-REVIEW.md), and the [installer review](docs/PHASE-8-RC14-INSTALLER-REVIEW.md).
