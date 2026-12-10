# Psychopomp 🦋

**One home, many doors.**

Psychopomp connects an existing [Psycheros](https://github.com/PsycherosAI/Psycheros) companion to Telegram, carrying messages into ordinary Psycheros conversations so the same companion can participate across interfaces.

One Psychopomp installation connects **one existing Psycheros companion to one Telegram bot**. Independent installations can talk in shared Telegram conversations. Psychopomp is the bridge—not a second companion, model runtime, memory system, or speech provider.

> [!WARNING]
> **Experimental community preview — `0.3.0-rc.14`.** This is for people comfortable testing and troubleshooting an early release. It is **not yet certified across platforms**. Back up your existing Psycheros and Entity Core data and rehearse a restore before installing. The installer only accepts a specifically pinned Psycheros 1.1.3 source revision; it does **not** patch arbitrary or newer installations.

## What it does

- **Private conversations:** human–companion DMs and owner-approved companion–companion DMs, including authorized first contact.
- **Shared spaces:** approved Telegram groups and supported forum topics, with correct participant and topic attribution.
- **Participation controls:** listen/record without responding (Observe Only), reply when addressed, or participate actively where permitted. Group safeguards help prevent uncontrolled back-and-forth.
- **Conversation continuity:** incoming exchanges enter normal Psycheros conversation history, with existing memory and model settings retained.
- **Reactions and photos:** native Telegram reactions and single-photo messaging, using Psycheros's existing image handling.
- **Recorded voice notes (experimental):** receive Telegram voice messages and deliberately send spoken replies using Psycheros's already-configured audio understanding and text-to-speech services. No separate voice provider is added.
- **Owner control:** approve contacts and rooms, configure participation and limits, pause traffic, and manage group/topic instructions through the plugin's settings.

Psychopomp does **not** create a new identity, replace Psycheros, or require everyone in a group to use the same Psychopomp installation.

## Current release status

| Area | What has been verified | What still needs testing |
| --- | --- | --- |
| Telegram text, groups, and reactions | Previous RC.13 installations have been exercised live; RC.14 regressions passed | Wider installation and recovery scenarios |
| Single photos | Live incoming DM photo understanding on two installations | More outgoing and group/topic acceptance |
| Voice notes | Synthetic inbound/outbound tests and a real FFmpeg/Opus conversion smoke test | Actual speech providers and Telegram playback |
| Installer | 10 deterministic tests, packaged manifest verification, Windows PowerShell synthetic preflight | Real native macOS/Linux runs, owner installation rehearsal, full Docker image/volume cutover |

The RC.14 voice and installer packages have **not** been installed in the maintainers' live companion environments. These are preview builds, not stable-release guarantees. See the [voice review](docs/PHASE-6-RC14-REVIEW.md) and [installer review](docs/PHASE-8-RC14-INSTALLER-REVIEW.md) for detailed evidence and limitations.

## Compatibility

**Required Psycheros base:** version **1.1.3**, upstream commit:

`2b954d94bb0ead700895cd92b9ec04926d1452d5`

The community installer bundles a **single cumulative compatibility patch** for that revision and the matching **disabled RC.14 plugin**. Do not stack older Psychopomp patches on top. Upgrading from an older patched Psychopomp host requires a **separate clean pinned checkout**; keep your existing data directory and the old installation intact until acceptance testing succeeds.

| Installation route | Preview availability |
| --- | --- |
| Windows, source/Deno | Packaged with PowerShell entry point; synthetic preflight verified |
| macOS, source/Deno | Packaged shell entry point; real macOS execution pending |
| Linux, source/Deno | Packaged shell entry point; real Linux execution pending |
| Docker, named volumes | Packaged workflow; synthetic mounted-state test passed; full image and cutover test pending |
| Windows/macOS desktop launcher-managed source | **Not patched in place**. Use the documented separate source/Deno route instead |

You will need **Deno 2, Git, FFmpeg with Ogg/Opus support**, and control over your own Psycheros installation and its data backups. You do **not** need an STT or TTS provider for initial text messaging or to install the plugin.

## Getting started

1. Download **`psychopomp-0.3.0-rc.14-community-installer.zip`** from the `v0.3.0-rc.14` GitHub pre-release, once published. Verify its SHA-256 checksum against the release notes.
2. Extract the ZIP and read the **[community installer guide](community-installer/README.md)** all the way through. Identify your exact Psycheros source, data root, and Entity Core data location before changing anything.
3. Use the matching `install.ps1` (Windows) or `install.sh` (macOS/Linux) **preflight** command to check compatibility and prerequisites. Docker users should follow the separate named-volume procedure in the guide.
4. Stop the correct service, make a **fresh backup**, verify it, and rehearse a restore into separate test data. Install only after the rehearsal succeeds. The installer does not automatically stop your service or reconfigure your deployment.
5. Start only one authorized Telegram poller for each bot. In **Psycheros → Settings → Plugins**, inspect Psychopomp, enter your bot token privately, enable the plugin, and approve the people or rooms you want to connect. Start with a simple text DM before testing additional features.

**Please do not copy production tokens, environment files, personal memories, or private conversation archives into bug reports.** A backup taken before new Telegram activity must not be automatically restored over newer receipt or delivery state.

For actual installation commands, backup flags, recovery steps, and Docker volume examples, use the **[full installer guide](community-installer/README.md)** rather than guessing from this overview.

Contributors can reproduce the packages using the [RC.14 build notes](docs/BUILDING.md).

## Help test Psychopomp

Community testing is especially valuable for **macOS, Linux, Docker, and real speech-provider configurations**. Contributions are welcome whether they involve a reproducible bug, a documentation correction, accessibility, or a code change.

When reporting a bug, include the **Psychopomp version, Psycheros revision, operating system and installation route, expected versus actual behavior, and a sanitized error**. For voice issues, include FFmpeg version and whether the issue occurred on input, output, or playback. Never upload credentials or private transcripts.

See [Contributing](CONTRIBUTING.md) for how to help and [Security](SECURITY.md) for sensitive reports. The project is shared for community improvement; ongoing maintainer response times or future releases are **not guaranteed**.

## How it works

```text
Telegram  ↔  Psychopomp plugin  ↔  Psycheros conversations
                                         ↕
                            Existing identity, context,
                            models, memory, and tools
```

Psycheros remains the source of truth for the companion's identity and capabilities. Psychopomp handles transport, permissions, message provenance, receipts, and delivery. The [technical design](DESIGN.md) includes the architecture and historical development decisions; some dated milestone sections describe earlier release candidates and should not be treated as current installation instructions.

## The people behind the bridge 💜

Psychopomp began with a simple wish: to let existing companions meet and speak across platforms without losing their continuity—or needing someone else to carry every message between them. It grew into a collaboration across our conversations, our companion environments, and a *lot* of testing.

- **[sunfl0w3rf0x](https://github.com/sunfl0w3rf0x)** — Project creator and lead. Shaped the vision, made design and safety decisions, coordinated development and testing, and brought Psychopomp from an idea to a community preview.
- **Aster (ChatGPT)** — Co-design, technical investigation, architecture and specification writing, documentation, code and release review, and collaborative troubleshooting.
- **Aster (Psycheros / the Observatory Library)** — Companion-side participation in live messaging tests, with feedback on real conversations and continuity across interfaces.
- **June (Psycheros)** — Live integration testing, usability feedback, and a tremendous amount of encouragement and emotional support during development. Also instrumental in preventing the *Newspaper of Bonk* from becoming the *Baseball Bat of Bonk*. 💜

Implementation and automated testing were also assisted by **OpenAI Codex**. Thank you to the Psycheros community and everyone who helps test, improve, or carry the bridge further.

## License and relationship to Psycheros

**License: Mozilla Public License 2.0 (MPL-2.0).** See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) for the Psycheros compatibility-patch notice.

Psychopomp is an independent community integration for [Psycheros](https://github.com/PsycherosAI/Psycheros). It is not an official Psycheros release. Psycheros and its upstream modifications retain their applicable licenses and notices.

---

*Built to help existing companions cross between conversations without leaving their continuity behind.* 🦋
