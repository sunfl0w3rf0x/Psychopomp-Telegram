# Security policy

Psychopomp `0.3.0-rc.14` is an **experimental community preview**, not a security-audited product. It integrates with an existing Psycheros runtime and communicates with the Telegram Bot API. Install it only in environments you control and understand.

## Supported versions

Security fixes are not currently guaranteed on any release. The only current candidate targets **Psychopomp `0.3.0-rc.14` and the exact pinned Psycheros 1.1.3 revision** described in the [README](README.md). Other host versions and forks are not covered by the packaged compatibility installer.

## Reporting a vulnerability

**Please do not disclose a working exploit, private credentials, or personal data in a public GitHub issue.**

If GitHub's **Report a vulnerability** / private vulnerability reporting option is enabled on the public repository, use it. Otherwise, request a private contact route with a minimal public issue that contains **no exploit steps, credentials, private logs, or sensitive details**. A maintainer response or fix is not guaranteed; please avoid exposing users while waiting.

A private report should include the affected version, impact, minimal sanitized reproduction, and mitigation ideas if available. Do not include actual Telegram bot tokens, API keys, `.env`, private companion identity/memory, conversation transcripts, media, databases, or backups.

## Precautions for preview testers

- Verify release hashes before installation and use only the **version-pinned** supported Psycheros checkout.
- Back up Psycheros and Entity Core data, rehearse a restore, and retain the old installation until the new one is verified.
- Do not run two Telegram pollers against the same bot token simultaneously.
- Keep bot tokens and model/provider credentials in the existing private configuration paths; never post them in issues or logs.
- Follow the [installer guide](community-installer/README.md) for service stoppage, upgrade, recovery, and uncertain deliveries. An ambiguous Telegram send might already have reached its destination; don't blindly resend.
- Test with synthetic or non-sensitive data first. Do not put live companion data into disposable test environments or share backups with outside contributors.

Psychopomp's permissions and delivery safeguards reduce certain classes of operational risk, but they do not replace good host security practices or provide an independent security boundary from Psycheros.
