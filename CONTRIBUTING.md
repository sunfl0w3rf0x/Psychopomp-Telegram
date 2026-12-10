# Contributing to Psychopomp 🦋

Thanks for helping make Psychopomp more useful and accessible to the Psycheros community!

Psychopomp is an **experimental community preview**, shared so that people can test it, report issues, improve its documentation, and build on the work. Development is currently limited, and the original maintainer cannot promise quick responses, reviews, or future releases. Forks and independent improvements are welcome under the project's final published license.

## Useful ways to help

- **Test installation** on Windows, macOS, Linux, and Docker—especially routes that haven't yet been exercised on a real platform.
- **Report reproducible bugs** in installation, upgrades, Telegram DMs, groups/topics, reactions, photos, recorded voice notes, restart, or recovery.
- **Improve documentation**: simplify setup instructions, explain host compatibility, and share sanitized platform-specific findings.
- **Contribute fixes**: keep changes small, include deterministic tests when possible, and explain any compatibility assumptions.
- **Improve accessibility and usability** without adding unnecessary providers, accounts, or setup steps.

## Before opening an issue

Check the [README](README.md), [community installer guide](community-installer/README.md), and [RC.14 installer review](docs/PHASE-8-RC14-INSTALLER-REVIEW.md). Please search existing issues first.

A useful bug report includes:

- Psychopomp release, Psycheros version/commit, platform/architecture, and installation route.
- Relevant Deno, Git, Docker, and FFmpeg versions (as applicable).
- Reproduction steps; what you expected; what actually happened.
- Whether the case involved a DM, group, or topic, plus message direction and participation mode.
- Sanitized error text or receipt/journal status; what changed after restarting, if relevant.

**Never share** bot tokens, API keys, `.env` files, private conversations, companion identity/memory files, personal photos, voice recordings, raw databases, volume backups, or full unredacted logs. A screenshot or minimal synthetic reproduction is preferable to private user data.

Please use a private channel for security vulnerabilities; see [SECURITY.md](SECURITY.md).

## Working on the code

1. Fork the public repository and use a separate development branch.
2. Read [DESIGN.md](DESIGN.md), especially its architectural boundaries, and the relevant phase reviews. Some design sections are historical; use the latest candidate/review for current behavior.
3. Keep development isolated from any live companion installation. Use synthetic audio, fake Telegram responses, fake model output, and temporary test databases. There is no need to create and discard companion identities.
4. Preserve the rule: **one existing Psycheros installation ↔ one Psychopomp plugin ↔ one Telegram bot**. Psycheros controls identity, memory, model/vision/speech providers, and credentials.
5. Keep changes scoped. Do not stack historical host patches; the exact pinned upstream revision uses one cumulative compatibility patch.
6. Run the relevant tests and document exactly what you did or did not verify. A synthetic pass is not real-platform or live-provider acceptance.
7. Open a pull request describing the change, associated issue (if any), tests, limitations, and any data or migration impact.

### Current technical baseline

- Psycheros **1.1.3**, pinned upstream commit `2b954d94bb0ead700895cd92b9ec04926d1452d5`.
- Psychopomp `0.3.0-rc.14` plugin, disabled by default.
- One cumulative RC.14 host compatibility patch under `patches/psycheros/1.1.3-2b954d9-phase6/`.
- Deno 2 for the installer/runtime; Git and FFmpeg with Ogg/Opus support are required by the installer.

For exact packaging, preflight, backup, upgrade, and restore expectations, see the [community installer guide](community-installer/README.md).
For archive reproduction, see [RC.14 build notes](docs/BUILDING.md).

## What should stay out of pull requests

Do not commit credentials, private companion state, personal chat logs, recordings, screenshots of sensitive conversations, actual backup archives, or generated development state. Avoid mass formatting, unrelated dependency upgrades, provider rewrites, or rearchitecting the host when a narrow change suffices.

## Community expectations

Be constructive and respectful toward other contributors, companion users, and their differing perspectives. It's fine to disagree about implementation choices; focus the discussion on behavior, evidence, compatibility, and safety. Please don't pressure other contributors to share private companion data to prove a bug.

If you take Psychopomp in a different direction, that's a valid use of open source. Clear credit and documented compatibility are appreciated.
