# Phase 5 single-photo RC.13 candidate

This is an isolated, disabled development candidate based on RC.12/UI1. It has
not been installed or tested with a real Telegram bot, companion, vision model,
or image generator. The owner-provided acceptance specification is
`docs/PHASE-5-IMAGES.md` Draft 0.3. The pinned host source is Psycheros 1.1.3 at
`2b954d94bb0ead700895cd92b9ec04926d1452d5`; its Phase 5 changes belong
in one cumulative patch from that revision.

## Incoming

Psychopomp recognizes one Telegram `photo` message and its caption as one
receipt. It chooses a bounded `PhotoSize`, calls Telegram `getFile`, downloads
from the Bot API file endpoint with time and size limits, and passes bytes and
the Telegram file IDs to the existing external-conversation service. The host
checks format and decode limits, writes the original atomically to its image
library, and stores the normal `[USER_IMAGE]` history marker with the same
external receipt. Replays reuse that receipt. The existing DM or group/topic
binding, authorization, participation, settling, and claimed-turn rules apply.
The claimed image's actual bytes reach the configured native multimodal model
as an `image_url` part. A non-multimodal profile uses the existing captioner
when enabled; the marker distinguishes its derived description from the
person's caption. Unsupported or failed media gets an explicit unavailable
marker. Observe Only retains the history row without scheduling a reply.

## Outgoing

An explicitly selected `send_telegram_photo` tool call in a claimed Telegram
turn may name only a generated image path from the same conversation. The host
creates an assistant public message and an ordinary external public journal
row in one transaction. Psychopomp claims that row, reads the host-managed
file, and sends one `sendPhoto` with the bound DM, group, or topic, caption,
thread, and reply target. A confirmed Telegram message ID is recorded through
the existing delivery receipt. An ambiguous send stays uncertain and is not
blindly retried. Intermediate generated images are not published automatically.

## Compatibility and limits

No database schema or existing state migration is required. The new host
service methods are necessary for image-library ingestion, exact claimed
native vision, same-conversation public image selection, and journaled photo
delivery; the plugin never writes the host database or library directly.
Install the disabled plugin only with the corresponding cumulative host patch
applied to a clean pinned upstream checkout. Existing RC.12/UI1 artifacts are
unchanged.

The cumulative patch is
`patches/psycheros/1.1.3-2b954d9-phase5/psychopomp-compatibility.rc13.patch`,
SHA-256 `809de7c8831b8d3e01d8eb91f9ac8912a2e14f5c1a291551610ad9217a78d285`.
The host source commit is `2a0546979c224d1f0132bd905ab1a29cb49a55f8`.
Applying it forward to a temporary index loaded from the pinned upstream
commit produced the exact RC.13 host tree
`6d6e904d3e9b1523994c254049050b4f1d97ae48`.
The disabled distribution is `dist/psychopomp-0.3.0-rc.13.zip`, SHA-256
`e3a3bbd4903916bd14793178c0900920000e1a8eeb99e5000b7a1b099ebd4741`.

The complete Psychopomp synthetic suite passed **116/116**, including seven
image tests, the existing group timing/safety tests, and installer upgrades
through RC.12. Five selected Psycheros test modules passed **25/25** at
runtime. Those older host tests were run with `--no-check` because the
`plugins/external-conversations_test.ts` mock lacks the already-required
`rotateTelegramDmContext` method; the six changed host modules passed strict
`deno check` separately. `sqlite-vec` was unavailable, so host-backed tests
used the existing in-memory vector fallback. No live Telegram or provider
integration was tested.

Albums are not grouped in this slice: each `media_group_id` member retains its
own Telegram message ID and is treated as an individual photo receipt. Image
documents, `sendMediaGroup`, multiple images in one model request, provider
image-count negotiation, and image editing remain out of scope. Native pixels
are added only for the claimed image; an earlier photo included in a later
group settled text snapshot is represented by its durable marker. Image model
capability and real Telegram `sendPhoto` acceptance still require owner-run
rehearsal. There is no guarantee that a configured model will understand an
image merely because it accepts an image content part.

## Owner-run acceptance

Use the existing PowerShell 5.1 milestone toolkit with new stopped-state
backups and separate restored copies of each installation. Verify the new
host patch applies to clean pinned source and the disabled plugin installs
without replacing RC.12/UI1 artifacts. With synthetic credentials in the
offline copies, check health, history, settings, receipts, journal, and
rollback. For a later owner-controlled live pilot, enable one installation at
a time and try a captioned human DM photo, group photo, forum-topic photo,
Observe Only recording, and one explicit generated-image share to each route.
Confirm the actual model input mode and Telegram message ID, then repeat for
the other installation. If any step fails, stop that pilot, retain the
uncertain delivery record, and restore using the established one-at-a-time
rollback process.
