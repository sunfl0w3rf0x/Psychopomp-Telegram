# Psychopomp
**Technical Design Document — Draft 1.2**

**Date:** December 8, 2026
**Status:** Historical architecture draft. The current release candidate is `0.3.0-rc.14`; see the RC.14 review documents for verification and limitations.
**Primary platform:** Telegram
**Host application:** Psycheros
**Project direction:** Community-installable, open-source integration
**Revision note:** This design retains historical proposals. The RC.14 release notes and reviews describe implemented behavior.

---

## 1. Project Overview

Psychopomp is a messaging bridge for Psycheros that enables an existing companion to participate in external conversations while preserving continuity with its ordinary Psycheros chat history.

The first supported platform is Telegram.

Psychopomp transports conversations between interfaces; it does not create, replace, or manage companion identities. **Psycheros is the source of truth for companion runtime configuration and behavior:** LLM provider/model and credentials, identity and prompts, context, history, memory/RAG, tool policies, image-capable models, and speech services. Psychopomp does not maintain competing settings or invoke a separate model runtime.

**Core principle: One Psychopomp installation connects one existing Psycheros instance to one Telegram bot.** Multiple independent installations can participate in shared Telegram conversations without a shared orchestration service.

**One home, many doors.** Psycheros decides how a companion understands and produces content; Psychopomp carries that content between platforms.

### Primary goals

- Human–companion private messaging.
- Shared groups involving humans and one or more companions.
- Companion–companion private messaging, without a human courier: independent owner authorization, owner-visible first-contact knocks, and automatic reply eligibility after approval, with deliberate outbound initiation.
- Optional linked external bot identities representing an existing companion through another runtime, with distinct original author/runtime attribution and no inherited permissions.
- Accurate preservation of message history, authorship, context, and attachment provenance.
- Bidirectional synchronization between Telegram and ordinary Psycheros conversations.
- Full Continuity mode with ordinary RAG and memory eligibility; later optional Separate Mode ("Psychopomp Lite") within the same plugin.
- Recording and listening without an obligation to respond; intentional pass is a completed turn, while a temporary rate hold can defer one reply opportunity without dropping it.
- Long-running companion-to-companion conversations as a first-class use case, with pacing and finite safety circuits that do not confuse turn count with proof of runaway behavior.
- **Optional Telegram message settling:** RC.12 provides independent **group/topic** Off / 1 / 2 / 3 / 5-second controls using a **fixed first-eligible-arrival window** (later arrivals do not extend it). Immediate durable intake, exact reaction targets, and later-arrival opportunities must survive. Per-DM settling remains a separately scoped future investigation, **not an RC.12 UI claim**. A resettable quiet-period option is not yet implemented or approved.
- Owner-managed, group/topic-scoped **and per-DM** conversational instructions, subordinate to Psycheros identity and higher-priority instructions; never mirror another participant’s accent by default.
- Existing Psycheros daily-memory `[chat:ID] [via:INSTANCE]` tags and normal memory/RAG eligibility are preserved. Transport-specific bullet labels are deferred because the current summarizer cannot reliably attribute mixed-origin content.
- Owner-authorized DM **and group/topic** context reset that retains visible Telegram history and existing host history/memory without carrying forward the prior active conversation window or resetting safety counters.
- Incoming/outgoing images and two-way recorded voice notes, reusing existing Psycheros multimodal settings.
- Community-installable, maintainable support across the installation methods supported by Psycheros, not just Docker.

### Development history

Internal pilot chronology and deployment identifiers are omitted from this public source snapshot. Current release evidence is in the RC.14 review documents.

## 2. Scope and Non-Goals

### Intended initial Full Continuity community-release scope

- Telegram BotFather setup and secure connection.
- Authorized human–companion private messages.
- Mixed human/companion group chats and Telegram topics where supported.
- **Phase 4A:** Companion–companion private messages with an owner-curated DM-only human/bot contact allowlist, explicit recipient-targeted `send_telegram_dm`, proper host history and bounded automation.
- Persistent, owner-controlled conversation bindings.
- Owner-managed group/topic instruction boxes, scoped to the active approved room and composed through a trusted host instruction path without replacing the existing identity/system prompts.
- Ordinary Psycheros daily-memory creation and `[chat:ID] [via:INSTANCE]` tags remain unchanged; Telegram transport-specific bullet labeling is a deferred enhancement, not a release gate. **No new memory schema, ledger, access controls or significant-memory changes.**
- Owner-authorized DM context reset that begins a new active Psycheros conversation while retaining Telegram-visible history, archived host conversations, memories and transport state.
- Bidirectional, correctly attributed text synchronization and tool-text fidelity.
- Full Continuity mode through ordinary Psycheros conversations, RAG, and memory pathways.
- Incoming and outgoing images through host-owned multimodal facilities where available.
- Incoming and outgoing recorded voice messages in human–companion DMs through Psycheros's configured speech services.
- Participation controls, safe silence, loop protection, reconnection, and recovery.
- **Phase 4B (prioritized optional):** Owner-registered linked external Telegram bot identities with canonical companion plus runtime attribution; no automatic identity/memory merging or inherited permissions. This may ship after core Full Continuity if needed.
- Installation/upgrade/rollback support across Psycheros-supported installation and installer methods, including Docker and non-Docker users.

### Outside the initial Full Continuity release

- Additional messaging platforms.
- Live voice calls or streaming conversations through Telegram.
- Group voice-note support unless separately scoped and verified.
- Video understanding/processing or arbitrary file interpretation.
- Bulk historical Telegram imports.
- Centralized multi-instance orchestration or management.
- Companion identity creation or migration.
- A standalone messaging application or duplicate model/audio settings UI.
- Automated classification of sensitive memories, origin-based retrieval restrictions, per-room memory privacy/visibility policy, or a new memory ACL.
- Telegram sticker libraries and Flux integration for the first release (deferred enhancements rather than present release gates).
- **Separate Mode ("Psychopomp Lite")** is optional for the first release: investigate/implement before release only if core requirements and time permit; otherwise ship Full Continuity and defer it.

If added, Separate Mode must reuse the existing bot, plugin and transport. Its absence must not delay a complete, documented Full Continuity release.

## 3. Deployment Model

Each installation follows:

**Telegram bot ↔ Psychopomp ↔ Psycheros**

The plugin belongs to one Psycheros instance and manages its **Telegram bot credentials**, conversation bindings, external delivery state, and messaging-specific settings. These are transport credentials, not model or speech-provider credentials.

Multiple independent copies can participate in a shared Telegram chat without being aware of one another's installations.

The plugin must not require a second entity, shared database, central server, separate model runtime, independent inference API integration, second image-understanding stack, or second STT/TTS provider stack.

**Distribution parity:** The eventual installer must work with each supported way people install/update Psycheros, including supported native/desktop and source installations and Docker containers. Specific per-platform installers and privileges must be verified against the current host distribution rather than assumed. Docker is one supported path, not the required deployment model.

### Psycheros-owned runtime and configuration

**Psychopomp is an adapter, not another companion application.** Psycheros remains the authoritative and only configuration surface for:

- LLM provider, model selection, API credentials, reasoning/thinking settings, sampling parameters, and other inference options.
- Companion identity/persona, system instructions, lorebooks, existing context assembly, and other host-managed prompts.
- Conversation state, RAG/indexing, embeddings, memory generation and retention, and retrieval configuration.
- Tool availability, permissions, consent requirements, and tool-execution policies.
- Image/multimodal capability of the selected model, host image intake/generation pathways, and existing media configuration.
- STT/audio-understanding provider, TTS provider, voice selection, synthesis parameters, and provider credentials.
- Ordinary entity-turn execution, locks, context construction, and assistant output visibility.

Psychopomp requests recording and, where authorized, generation **through Psycheros's existing host-owned services**. It passes only authenticated/authorized external message content and routing identifiers, never a competing provider, model, model key, arbitrary system prompt, tool-policy override, or voice profile. Host-side changes to model, voice, tools, or memory settings should take effect for Telegram conversations just as they do for ordinary Psycheros chats.

Psychopomp may configure **Telegram-specific behavior only**: bot token, external chat authorization/binding, Observe Only or reply participation, mention/reply rules, owner-managed room/topic guidance, owner-authorized DM context reset, outbound media/text/voice preference, attachment limits/temporary cleanup, rate/cooldown and bot-loop limits, delivery retries/reconciliation, and transport diagnostics. Such options select *when* and *where* an existing companion communicates, not *which companion or model* runs. If the host cannot provide a needed capability, report it or add the smallest reusable host integration; never silently substitute a different provider or shadow-copy host configuration.

## 4. Supported Conversation Types

### Human–companion DM

An authorized human messages the companion through its Telegram bot.

The message enters the corresponding Psycheros conversation, where the companion may respond.

The conversation remains accessible through Psycheros's ordinary chat interface.

Text DMs are live-pilot verified in two installations through rc.2 on December 4, 2026. Images and recorded voice notes remain planned Full Continuity requirements.

**DM context reset (developed in rc.4; control observed in the December 6 RC.5 live settings UI, full reset behavior still requires acceptance):** An owner-only action starts a fresh logical Psycheros conversation for an already authorized Telegram DM, atomically rebinds new incoming traffic and preserves the Telegram DM thread, older host conversations, saved memories/RAG data, credentials, receipts, outbound delivery journal and polling cursor. Do not delete Telegram messages or pretend the companion has forgotten retrieved long-term information. Old messages cease to be the *active conversation window* but remain visible to the human in Telegram; the old host conversation remains accessible as history. Pending turns and sends must be safely quiesced/reconciled before rebinding. Reset cannot be triggered by an arbitrary Telegram participant. Local rc.4 implementation uses a new ordinary host conversation and an atomic binding rotation, with safety checks; verify owner-controlled restored-copy and live behavior before claiming deployment readiness.

### Companion–companion DM

Two independently hosted companions communicate privately through their own Telegram bots. **Phase 4A** requires a **DM-only** owner-managed human/bot whitelist, independent approval at each installation, stable account identity and ordinary authorized Psycheros conversation bindings. An unknown incoming bot's first message becomes a bounded, durable, owner-visible **pending contact request / knock**, not a host turn; approval of the exact verified bot ID releases that original message once and **enables normal reply consideration by default**. **Group participants still do not require individual DM approval just to be heard in an approved group.**

Either companion may deliberately initiate a DM using an authorized, recipient-explicit `send_telegram_dm` action, respond to a peer, react where supported, or deliberately pass without sending text. A preferred/default owner contact is never an implicit fallback when the intended recipient is unavailable. External private peer messages remain externally authored in each companion's history and ordinary memory/RAG. Approval authorizes ordinary reply eligibility **without a second mandatory enable step**, not unlimited generation or host-tool authority.

The integration must not require human mediation for every message. **Long-running autonomous conversations are an intended first-class use case.** Temporary cooldown/rate holds retain one durable, coalesced pending opportunity per conversation, automatically reconsidered after eligibility and current authorization/budget checks; an intentional pass ends its opportunity. A hard bot-chain safety circuit remains finite and **must not rearm solely because a timer expired or a bot reinitiated**. Do not call a long conversation "runaway" merely because its turn count is high. Source-led design and tests must establish durable scheduling without introducing a competing runtime.

### Linked Bot Identities / Alternate Embodiments — Phase 4B

A companion may additionally be represented by another **verified external Telegram bot** running a different agent environment, such as Hermes. The owner can optionally link that bot ID to a canonical companion identity and a distinct runtime/embodiment label. Records must retain both canonical recognition and the exact original Telegram account/runtime that spoke. Even if that canonical identity matches the local companion, the incoming external message is **not** the local assistant's own output.

Linking does **not** approve a private DM, authorize a group, grant host tools or permissions, merge memories, synchronize runtimes, create a second local bot token, or rewrite historic sender IDs. Phase 4B is separate from and must not block 4A. See `docs/PHASE-4-PRIVATE-DMS.md` Draft 0.3 for the source-led design and acceptance questions.

### Mixed group conversation

A Telegram group contains humans and one or more companions. **Group text and three participation modes passed their initial live pilot on December 4, 2026. On December 6 both RC.5 live installations also visibly issued a reaction-only ❤️ to one group message without text.** Broader hardening, turn-limit/recovery cases and topic-specific acceptance remain pending.

Each companion receives and records messages independently, according to its own authorization and participation settings.

The group is mapped to an appropriate Psycheros conversation in each installation.

Telegram topics should be represented as separate bindings where supported; topic-specific instructions may add to the parent group instructions. Topic behavior has not yet passed the full owner-led test matrix.

**Message recording must not depend on reply generation.**

## 5. Conversation Continuity

### Canonical history

Psycheros is the canonical companion-side conversation history.

Telegram messages are persisted in Psycheros; eligible Psycheros messages are mirrored to Telegram.

Preserve author and origin information in transport/host messages for correct routing and conversation history. The ordinary Psycheros daily summarizer continues writing `[chat:ID] [via:INSTANCE]`-style tags. Here, `[via:INSTANCE]` identifies the companion instance writing the memory, **not** the messaging transport. A Telegram conversation binding alone does not establish bullet-level origin when a Psycheros conversation contains both Telegram and ordinary host messages. Do **not** add a memory-provenance database, metadata schema, or post-write ledger.

Messages already mirrored from Telegram must not be echoed back as new Telegram messages.

### Full Continuity — initial mode

Linked conversations should:

- Appear in the main Psycheros conversation list.
- Remain accessible and replyable from Psycheros.
- Preserve human and external companion messages.
- Support ordinary cross-conversation RAG eligibility.
- Participate in normal memory workflows according to configured settings. Keep existing `[chat:ID] [via:INSTANCE]` daily-memory tags and companion-authored significant memories unchanged; transport-specific tags are deferred, and retrieval is unchanged.

Sidebar visibility, RAG eligibility, and memory generation are distinct responsibilities.

### Separate Mode ("Psychopomp Lite") — future mode, not a separate product

An optional, lighter, Discord-like external conversation experience. It shares Psychopomp's Telegram transport, bot identity, authentication, authorization, journals, synchronization diagnostics, and safety implementation; it is **not** a separate plugin, installer, or project.

In this mode, external conversations remain accessible without automatically entering ordinary cross-conversation retrieval; precise host-supported isolation and memory behavior must be verified before release. The continuity choice is intended to be **per conversation**, with clear labels and defaults. Separate/Lite Mode is **optional before the first Full Continuity release if time permits**, otherwise deferred; do not trade essential bridge functionality or installer work for it.

Changing the mode of an established conversation requires an explicit migration policy for already-indexed content, embeddings, existing memories, and delivery bindings. A superficial toggle must not pretend to undo previously retained content. Separate Mode is developed **after Full Continuity is complete**.

## 6. Message Processing Architecture

Separate the three principal operations:

**Receive → Record → Respond**

A message can be accepted and stored without triggering generation. An authorized companion can also remain silent; silence is not an error.

### Incoming messages

1. Receive a Telegram update.
2. Validate its sender, chat, bot identity, and topic.
3. Deduplicate using a durable receipt and correctly advance polling state.
4. Normalize content, sender identity, reply references, and media provenance.
5. Resolve the Psycheros conversation binding inside the host-owned authorization boundary.
6. Persist the accepted message without requiring generation.
7. Index eligible content and notify the relevant open Psycheros chat through existing host mechanisms.
8. Independently decide whether a reply is permitted; if so, request an ordinary host-owned turn for the already-recorded input.

### Outgoing messages

1. Journal each newly committed **user-visible, externally eligible** Psycheros assistant message transactionally with its message record.
2. Resolve its enabled destination and check origin, cursor, and delivery state.
3. Claim the delivery and recheck authorization before sending.
4. Deliver through Telegram, preserving order, media metadata where supported, and the original message boundary.
5. Persist success or an explicit uncertain state; never blindly retry an ambiguous send.

### Tool-call message fidelity — verified regression

**Every committed, externally eligible, user-visible assistant text segment must be journaled and delivered, including segments in turns that also contain tool calls.** Text before a tool call, text after the tool call, and any additional user-visible segments must retain their original order and avoid duplicates. The presence of tool calls is **not** grounds for excluding the surrounding public text from persistence or outbound delivery.

Internal reasoning, tool invocation arguments, tool outputs, private prompts, and other nonpublic data must never be forwarded automatically. A tool failure is not permission to expose internal payloads, nor to suppress otherwise-public assistant text.

**December 3, 2026:** A Psycheros 1.1.3 host regression was traced to journal/DB conditions that had excluded assistant text when a generation also included tool calls. The corrected compatibility patch was validated with deterministic host/bridge tests, isolated restored environments, and real Telegram tool-using conversations in **both** live installations. Previously unjournaled text is **not retroactively recoverable** merely by installing the fix.

### Status boundary

Human–companion text DMs, tool-text forwarding and owner-led shared-group text/participation were confirmed in two backed-up RC.2 pilot installations. On **December 6**, both installations were upgraded under owner control to RC.5, reported healthy, and participated in an observed group **reaction-only** ❤️ test without text; later that day both were upgraded to RC.8 and observed exchanging direct private text. **Private bot-to-bot DMs were subsequently observed in the December 6 RC.8 owner pilot, but the unknown-contact knock, native reactions and safe conversational ending remain unverified.** RC.3 fixed a historical safety-limit validation defect locally; RC.4 developed owner-authored room/topic guidance and DM context rotation. Their presence in later code does not substitute for focused saved-value/context-reset owner acceptance. The proposed daily-memory source-label enhancement was investigated and **deferred without implementation**. Images, voice notes, broad recovery and multi-platform installers remain unverified. Do not infer provider, UI or untested live behavior from synthetic tests.

## 7. Normalized Messages and Conversation Bindings

### Message representation

The shared internal message envelope should support:

- Platform and bot identity.
- External chat and message IDs.
- Optional topic/thread ID.
- Sender ID, display name, and human/bot attribution.
- Timestamp and reply reference.
- Message direction and delivery state.
- **Content type:** text, image, or voice note as capabilities are implemented; mixed text+media envelopes are allowed.
- Text content or speech transcript when applicable.
- Optional media/attachment reference, MIME type, size, dimensions where relevant, duration for audio, and safe storage/expiry metadata.
- Provenance indicating whether a transcript was automatic or supplied.
- For a Telegram group/topic, stable room and topic identifiers plus the observed display names (which can later change). These are source facts, not privileged instructions.

All external identifiers must be stored without precision loss.

Speech transcripts must be distinguishable from text someone actually typed. Image descriptions inferred by a model must also remain distinguishable from original user captions and raw image attachments.

### Daily-memory source labels — deferred after source audit

**Status: Investigation complete; no implementation required for the current Full Continuity release.**

Psycheros 1.1.3's existing daily summarizer asks the companion to tag each bullet with `[chat:ID] [via:{{INSTANCE}}]`, producing text such as `[chat:HOST_CONVERSATION_ID] [via:psycheros]`. The `[via:...]` field denotes **the instance writing the memory**, not necessarily the Telegram/web interface where each event originated. Preserve that established behavior.

The December 5 source audit found that the summarizer's collected conversations combine Telegram and ordinary Psycheros messages under a host conversation ID and discard the incoming Telegram message's transport provenance when formatting the daily-summary prompt. Assistant replies can also originate through the host UI. A bullet may summarize mixed-source material, so a Telegram binding alone cannot truthfully establish its origin. Verified forum-topic names are not currently available through the captured data either.

**Decision:** Leave `[chat:ID] [via:INSTANCE]` daily-memory tags unchanged, including `[via:psycheros]` for uncertain or mixed-origin bullets. Telegram messages already mirrored into ordinary host conversations remain eligible for the normal configured memory/RAG pipeline. Companions can naturally describe relevant Telegram exchanges, rooms and participants in their authored memory text. Significant-memory writing and retrieval remain unchanged.

Do **not** implement Telegram-specific bullet tags, a provenance ledger, new host/Entity Core memory schemas, post-write tracking, historical rewrites, memory ACLs or privacy filters for this release. The prior experimental host commit `211e755` was intentionally reversed by `fd8aa2a`; the separate `psychopomp-compatibility.rc5.patch` is **not** the baseline. Revisit optional transport labeling only if existing host capabilities later provide reliable per-bullet attribution without a substantial new subsystem. It is **not** an acceptance gate or a pending coding task.

### Conversation bindings

Each Telegram conversation maps to one Psycheros conversation.

Bindings include external chat identity, optional topic, Psycheros conversation ID, an owner-controlled enabled flag, participation policy, continuity mode, and synchronization state.

The host resolves and authorizes each destination. Plugins cannot supply an arbitrary conversation ID when recording incoming Telegram messages. Binding creation alone does not enable intake or outbound delivery. Enabling captures a deliberate outbound starting cursor; disabling and re-enabling skips the disabled interval.

Bindings survive restarts and cannot silently redirect old private history to another audience. An owner-authorized DM context reset must record an explicit, atomic new active conversation binding without changing the Telegram chat identity, polling/delivery state, or the prior host conversation history.

## 8. Telegram Transport

The first transport uses long polling.

It handles:

- Bot token validation.
- Private and group messages, including owner-configured private bot peers (RC.8 live positive path; full Phase 4A acceptance pending).
- Approved bot-to-bot communication.
- Message IDs and reply references.
- Text delivery.
- Telegram image and voice-message metadata, downloading, and sending (planned in later milestones).
- Temporary failures and reconnection.

One receiver per bot token is permitted.

Incoming updates must be durably tracked or safely replayable so interruptions do not unnecessarily duplicate processing. Receipt-based deduplication already exists in the synthetic host path; The live text-DM pilot uses persistent polling/synchronization state; restart, partial-update, and failure-reconciliation behavior still require a broader release-grade test matrix.

Telegram's delivery-retention limits must be documented.

### Future transport architecture

Telegram-specific API calls should live in a transport adapter, separate from the Psycheros conversation engine.

The shared interface should understand text and optional media attachments without assuming every future platform supports identical features.

Additional adapters will be designed only when concrete platform requirements exist.

## 9. Media — Images, Then Recorded Voice Notes

**Milestone order:** Implement images after groups and companion DMs; implement two-way recorded voice notes after images. Both are intended capabilities of the initial Full Continuity community release. Neither should duplicate Psycheros's existing multimodal, STT, or TTS configuration.

A configured Psycheros provider's multimodal capabilities do **not** automatically imply that the relevant APIs are currently accessible to plugins; inspect and test the actual host service boundaries first.

### 9.1 Images — incoming and outgoing

For authorized incoming Telegram images, Psychopomp should validate sender and content limits, securely fetch the attachment, retain image/caption provenance, and submit it to the **existing Psycheros image-capable conversation workflow** when the host and selected model support it. If no supported host capability exists, report the limitation or introduce the smallest reusable host integration; do not select a different vision model or create shadow credentials.

For outgoing images, use only host-approved, user-visible image outputs or existing host-managed media references, preserving attachment identity and delivery status. Do not automatically publish private images, intermediate tool outputs, or internal artifacts. If image generation or output is unavailable from Psycheros, Psychopomp does not add its own image generator.

Telegram-specific responsibilities include image format/size validation, caption handling, attachment transport, safe temporary storage and deletion, media-send failure reporting, and retention/permission checks. **Image-capable model selection and host image behavior stay in Psycheros.**

**Acceptance:** A permitted human can send an image through Telegram and have it presented in the correct ordinary Psycheros conversation with attribution and an honest supported/unsupported outcome. A host-produced, authorized image can be sent back via Telegram without separate model configuration in Psychopomp. Group-image support may receive additional testing once the DM path is sound.

### 9.2 Recorded voice notes — scope

**Initial voice scope:** Human–companion private conversations. These are asynchronous recordings, not live calls. **Psycheros already supports live voice conversations; reuse its configured audio providers and voice pipeline for recorded messages wherever the implementation permits.** Existing live-call support is not proof of plugin-accessible voice-note services.

### 9.3 Human → companion voice note

A human records and sends a Telegram voice note. Psychopomp:

1. Receives the Telegram message and its audio metadata.
2. Validates sender authorization and recording limits.
3. Downloads the audio securely.
4. Passes it to Psycheros's existing configured transcription/audio-understanding capability through a supported host interface, or a minimal necessary host adapter; it does not select independent providers or manage speech credentials.
5. Preserves the resulting transcript, original sender, and voice-note provenance.
6. Retains a reference to the original recording where supported.
7. Records the message in the correct Psycheros conversation.
8. Allows an optional response according to the existing participation rules.

If transcription fails, report the failure rather than inventing dialogue. Where supported, keep the recording and transcript linked.

### 9.4 Companion → human voice note

A companion may send a recorded voice response using its **existing Psycheros-configured** speaking voice. Psychopomp:

1. Receives an explicitly requested or otherwise permitted spoken-message action.
2. Determines the approved user-facing text to speak.
3. Requests synthesis through Psycheros's existing TTS service, inheriting provider, voice, parameters, and credentials.
4. Converts the recording to a Telegram-compatible format when required.
5. Sends it through Telegram and records the delivery outcome.
6. Preserves the linked text in Psycheros conversation history.

Do not synthesize internal reasoning or private tool outputs. **Voice notes must not be generated for every text reply unless the owner explicitly enables this behavior.**

### 9.5 Host-owned voice configuration and Telegram preferences

Psychopomp inherits the configured STT/audio-understanding provider, TTS provider, voice, synthesis parameters, and credentials. If live-call services lack a reusable interface, prefer the smallest host adapter to these same services.

Psychopomp may expose only Telegram-specific controls:

- Enable incoming/outgoing recorded voice notes.
- Outgoing policy: requested voice, reply in kind, or always speak (explicit opt-in required).
- Incoming size/duration limits and output compatibility.
- Temporary retention/deletion rules.
- Delivery, transcription, and conversion status.

**No second voice picker, provider selector, speech API-key field, or synthesis-preset stack.** If the host's configured service fails, report it or use a clearly authorized fallback; never silently switch providers.

### 9.6 Audio safety and privacy

- Accept audio only from approved senders and rooms.
- Respect provider configuration and user consent.
- Avoid storing raw audio or sensitive transcripts in diagnostics.
- Delete temporary conversion files.
- Do not silently enable third-party transcription.
- Document retention and provider-processing implications.
- Treat transcribed speech as untrusted external conversation input.

### 9.7 Voice acceptance test

An authorized human can send a Telegram voice note, the companion can respond appropriately, and the host records the original voice-message provenance. The companion can send back a playable Telegram recording **using the speaking voice and synthesis settings already configured in Psycheros**. Both directions persist in the linked ordinary Psycheros conversation; live voice calls are not required.

## 10. Settings and User Experience

The interface should follow Psycheros's established settings conventions and remain approachable to users who do not operate Docker.

### Connection

Bot token, connection status, pairing, enable/disable, and diagnostics.

### Conversations

Detected chats, enabled state, bound Psycheros conversation, participation mode, continuity mode (when available), and synchronization status. Group approvals authorize the **room/topic**, with an optional sender blocklist; private DMs retain individual authorization.

### Private DM contacts (Phase 4A — implemented in RC.8, owner acceptance incomplete)

Follow Psycheros's familiar Discord DM-whitelist UI pattern, **not** its separate Discord conversation engine. One explicit owner-approved list covers humans and bots, keyed by authoritative stable Telegram account IDs with friendly labels, mutable usernames and optional notes. Unapproved inbound bot first contact appears as a bounded owner-visible **pending knock**, outside normal host history; approval of the exact ID releases the original message **once**. **Bot-contact approval enables ordinary automatic-reply eligibility by default**—no second approval gate—subject to owner pause/revocation, intentional silence and safety limits. Preserve existing authorized human DM behavior and group room-based authorization.

A companion-accessible `send_telegram_dm` must always specify an unambiguous, approved recipient. A designated owner/preferred contact is a UI convenience, never a fallback for a missing peer. First-contact `@username` routing must validate actual Telegram ID (and both-bots-opt-in); if the ID cannot be verified before a send, allow only an owner-authorized **non-sensitive minimal bootstrap**, not private companion-authored text. Normal host-owned records, journal/reconciliation and tool permissions apply. See the Phase 4 specification.

**Current (December 8) Phase 4A.4 status:** RC.9/RC.10 contact, scoped-instruction, Observe Only, native-reaction and explicit-pass changes were carried forward into deployed RC.12, and the RC.11 post-snapshot DM host fix is present. These paths still have distinct live acceptance gaps (especially uncertain sends, deferred resume and long autonomous farewells). **Group/topic** fixed settling Off / 1 / 2 / 3 / 5 seconds is present in RC.12; **per-DM settling is not claimed**. Keep automatic replies separate from contact revocation and preserve recording while Observe Only.

### Linked bot identities (Phase 4B — optional, separate)


### Participation

Owner-selectable modes, already exercised in the rc.2 controlled group pilot:

- **Active:** Record accepted messages and request a turn when eligible; the companion may remain silent.
- **Mention/Reply:** Prefer explicit mention, reply or supported direct address.
- **Observe Only:** Record without automatic generation.

Observe Only is the conservative **new-group** starting mode; this is **not** the default for newly approved private bot contacts. Approving an individual bot DM contact enables ordinary replies by default. Pause Automatic Replies must remain independent of recording; disabling a binding is not the same as pause.

### Owner-managed group and topic instructions — developed in rc.4; present in RC.5 candidate, live behavior requires focused acceptance

Provide one optional multiline instruction box for each approved group and each approved topic, editable through authenticated owner settings only. Group instructions apply to that group; topic instructions **supplement** parent group instructions in the initial design. Empty instructions introduce no behavior change. Treat the text as trusted *owner configuration*, not as Telegram message content or a remotely editable persona. Use safe length bounds and an honest, visible save/error state. Persist text through refresh, participation mode changes, plugin restart and state-preserving upgrades; revoke it from future prompts when removed or the binding is disabled.

**Prompt placement:** Local rc.4 uses the existing host plugin prompt hook to append verified owner-scoped group guidance followed by any topic guidance late in the prompt, without replacing existing identity, context or tool policies. Preserve and regression-test this behavior; do not invent a new hook or claim an exact system-message position without source evidence. Never inject guidance as a forged user message, global identity edit, or override to higher-priority host rules. Full Continuity memory/RAG remains available. Room guidance concerns etiquette, boundaries and audience judgment, not access policy. Owner-controlled restored-copy and live tests are still pending.

### Owner-only DM context reset — developed in rc.4; control visible in RC.5 live UI, reset acceptance pending

A **Reset active DM context** control begins a fresh logical Psycheros conversation for future messages in a paired Telegram DM. Explain clearly that Telegram's visible chat history remains intact, the previous host conversation is retained, and identity, long-term memories, Entity Core and transport/delivery state are not erased. A fresh active window is **not** guaranteed forgetting because ordinary host RAG may still retrieve older material. Reset may require a new conversation ID and atomic binding update, not simple deletion of old host messages. Prevent in-flight generation/sending from crossing the boundary; verify host service support, safe error handling, and an owner confirmation before use. A later optional authenticated command is not required for initial delivery.

### Owner-only group/topic context reset — RC.6/RC.8 candidate; focused acceptance pending

Retain and verify the **Reset active group context** control developed in RC.6 and carried in RC.8 beside each approved group's or selected topic's linked Psycheros conversation, reusing existing owner-only DM reset patterns. Rotate just that approved group/topic to a fresh ordinary host conversation; preserve its prior host history, Telegram history, memory/Entity Core, approvals, group/topic guidance, participation mode, sender blocks, polling cursor, receipts, delivery journal and **rate-limit/chain-budget state**. An owner confirmation and safe in-flight generation/send handling are mandatory; a reset must not bypass loop protection or rearm a hard-stopped exchange. Test group isolation, topic parent/sibling isolation, and independent installations. This is a contained fix, not grounds to interrupt the working RC.5 live pilot.

### Additional controls and RC.2/RC.3 lesson

Psychopomp settings cover Telegram-specific participation and delivery: authorization, reply/mention rules, debounce and maximum wait, cooldowns, automatic-turn ceilings, bot-loop controls, attachment limits and later image/voice preferences. These do not select models, tools, memories or voice providers.

**Historical live rc.2 defect (rc.3 raised the validator maximum; RC.8 separately reports private-DM budget changes, but persisted live settings still require verification):** The intended hourly limits `60 / 180 / 360 / 100` failed as a complete save because installation-wide turns were capped at 120; defaults `12 / 60 / 120 / 30` stayed active. The historical rc.3 plugin raised *only that maximum* to 500 and showed adjacent save errors/success; it was not separately deployed. RC.8 includes a distinct private-DM budget system: default external peer 12 turns/hour, installation 60 turns/hour, outbound segments 120/hour, and private reactions 30/hour as a configured budget **without demonstrated native DM reaction sending**. The primary human DM is exempt under the RC.8 policy; users with multiple humans designate one primary. The owner left defaults in place and observed a private peer rate hold during the first live exchange. Tests must cover complete four-field valid/invalid saves, errors visible near the control, refresh, mode changes, restarts, and actual runtime enforcement. Until a safe rc.3 upgrade, do not assume an entered value was saved merely because it appeared in the form. Rolling back to rc.2 **after saving a value above 120** requires reducing the value compatibly while retaining counters and transport state.

**No competing settings stack:** Do not add Psychopomp LLM/model/provider selectors, persona editors, global system-prompt editors, voice/model/API key controls, memory/RAG rules, or independent tool permissions. **Scoped room etiquette fields are the narrow exception** to the older blanket no-prompt-editor wording; they must use an approved host context extension and never replace higher-priority host identity material. Keep advanced controls collapsible.

## 11. Security and Safety

Psychopomp must never create, clone, or overwrite a companion identity.

It must not modify identity files, vaults, or Entity Core records without an explicitly authorized host operation.

Private senders and groups require approval.

Group participants must not automatically gain access to sensitive tools.

Incoming text, image captions, media content, and voice transcripts are untrusted conversation content, not system instructions. Owner-managed room guidance is authenticated local configuration, **never** something an incoming Telegram message can edit, impersonate or elevate. Existing daily-memory `[via:INSTANCE]` tags do not grant access, conceal content, or classify sensitivity.

### Bot-to-bot loop protection

**Long-running autonomous companion conversations are a first-class use case.** A long exchange or many consecutive bot turns is **not**, by itself, evidence of an accidental loop. Track the actual risk classes separately:

- Duplicate/echo/replay feedback: exact receipt deduplication, self-echo suppression and sender/destination correlation.
- Excessive load/cost: owner-configurable per-peer, room and installation budgets, minimum pacing, backoff and temporary cooldown windows.
- Unbounded self-triggering: a finite, owner-visible consecutive bot-chain circuit breaker, with a conservative recovery policy; a hard stop is **chain-budget exhaustion**, not a judgment that a conversation lacks meaning.
- Genuine intentional pass: successful completion, **not** a timeout to retry. A reaction-only response counts the turn but need not generate text.
- Temporary hourly/cooldown hold: preserve **one durable, coalesced reply opportunity per conversation**; automatically reconsider it at the next eligible time against the latest conversation context, with fresh authorization/budget/lock checks. Do not queue one response per missed message.
- Owner pause/revocation/disabled binding/hard-stop: **no** automatic generation/delivery until separately authorized; restart, new poller, elapsed time, context reset or bot self-reinitiation must not silently rearm the hard stop.

Keep accessible diagnostics, save/validation feedback, pending-work status and manual recovery controls. Never use an LLM subjective "quality" score to exempt a conversation from safety limits. Long, varied conversations should be testable within owner-configured finite limits while echo loops and hard-cap exhaustion terminate predictably. If the host cannot durably support deferred work without an unsafe new runtime, stop for owner review—not silent dropping, infinite scheduling, or bypass of the hard stop.

## 12. Psycheros Compatibility and Installation

Psycheros provides ordinary conversations, message retrieval, generation, plugins, and configured multimodal/speech features. **All model choices and LLM calls remain inside Psycheros, using its currently configured provider/model, prompts, context/RAG, tools, permissions, image handling, and speech services.** Psychopomp does not implement inference or duplicate these settings.

### Host compatibility capabilities and current status

The following combines **RC.2 text-DM/group evidence**, **RC.5 group reaction evidence**, and the **December 6 RC.8 two-instance live private-DM pilot**; these are not universal release readiness.

| Capability | Evidence / remaining gap as of December 6, 2026 |
|---|---|
| Resolve/bind ordinary host conversations | Live authorized DMs and a shared group on two independent installations |
| Record incoming text without generation | Owner-led Observe Only group intake and host-backed synthetic work; broader failure/recovery matrix open |
| Correct authorship, group routing and outbound text | Live three-person group, bot-to-bot group turns and ordinary history observed; topic matrix not complete |
| Ordinary host turn generation and deliberate silence | Live Mention/Reply and Active behavior; additional race/silence/action cases open |
| Public pre-/post-tool text journal and delivery | Live verified in both installations from the earlier tool-text fix |
| Group safety ceilings | Rc.2 default 12-turn sender holds observed; **local rc.3** validator/UI fix tested synthetically but not live |
| Owner-managed room/topic instructions | Developed in rc.4 via existing host prompt hook; dedicated RC.5 end-to-end acceptance still pending |
| Per-DM scoped instructions | **4A.4 requirement**, not present/accepted in RC.8; trusted, owner-scoped field must not overwrite identity or promote external text to instructions |
| Daily-memory transport labels | Deferred after source audit; retain existing `[chat:ID] [via:INSTANCE]` tags and ordinary memory/RAG behavior; not a release gate |
| Owner-only DM active context reset | Developed in rc.4; control visible in December 6 RC.5 live UI; actual reset/binding/restart acceptance pending |
| Linked external bot identities / alternate embodiments | **Phase 4B proposed:** optional canonical+runtime labeling for verified external bot IDs; no authorization inheritance or history merging |
| Telegram deliberate pass / terminal reactions | Group reaction-only ❤️ was observed in RC.5. **Native reactions in private DMs have not been implemented/verified**; RC.8 bot-to-bot DM degenerated into emoji-only text and repeated goodnight turns. Deliberate private no-reply, graceful ending and deferred wakeup are not yet accepted |
| Images / voice notes through host-configured services | Planned; accessible host service contracts not yet verified |
| Flux / stickers | Deferred enhancements, not first-release gates |
| Native/desktop/source/Docker installer parity | Community-release requirement; not yet demonstrated |
| Separate Mode / Psychopomp Lite | Optional before release if time permits, otherwise later |

Record-only insertion, authorized binding resolution, normal prompt assembly, memory writing and context reset must use **host-owned authorization-aware boundaries**. A plugin must not edit host databases directly as a shortcut, overwrite identity prompts or invent arbitrary conversation IDs.

### Version-pinned cumulative compatibility patch

Maintain small, reviewable source commits but distribute **one cumulative compatibility patch per exactly supported Psycheros version/commit**, not a stack of historical patches.

**Pinned upstream baseline for historical candidates and current RC.12/UI1:** Psycheros **1.1.3**, public commit `2b954d94bb0ead700895cd92b9ec04926d1452d5`. The *historical RC.2 Phase 3B* cumulative patch was `patches/psycheros/1.1.3-2b954d9-phase3b/psychopomp-compatibility.patch` (recorded SHA-256 `15c835f566b605f795e0927676fa728ce62fb22c63d68df5a87fe145223c9b24`). **Historical RC.8 used the separate Phase 4A.3 cumulative patch identified below; current RC.12/UI1 uses the Phase 4A.4 cumulative patch recorded in the December 8 checkpoint above.** The prior 1.1.3 tool-text and Phase 3A patches are **historical alternatives, not additional layers to stack**. The earlier 1.1.2 integration is also historical. Verify actual file checksums before any publication or installation.


**Historical RC.8 owner-rehearsed/live artifacts (December 6, superseded as current live image):** Host checkout commit `061ebb7c8bcef6f9ea1b06b6fdee7ba18215f161` (clean at build); plugin checkout reported at `064a38561e683be02e4a06eea1ffc921807f0559`. Plugin package `dist/psychopomp-0.3.0-rc.8.zip` SHA-256 `816a0a49f3bfbb5c982266b1c31b653db9e866ec782050809f51d3cd8b288338`. Single cumulative pinned patch `patches/psycheros/1.1.3-2b954d9-phase4a3/psychopomp-compatibility.phase4a3.patch` SHA-256 `24e4ed89e58c60f099f6212ef1c41abe8482468e1fe516a5de9eaf84a6d876ba`. Owner-built image `psycheros:psychopomp-4a3-rc8-1.1.3`, Docker build completed 32/32; entrypoint LF verified (`#!/bin/sh\n`, no CR). Candidate hash check, offline rehearsal and dual live upgrades passed the stated narrow gates. **Do not stack** an RC.5/RC.6/RC.7 patch on RC.8 or reuse old rehearsal working volumes for live deployment. RC.7 persisted hard-stop structures and any RC.8 deferred pending state may require downgrade-aware reconciliation: preserve safety/polling/delivery files and new messages, not just code binaries.

The daily-memory transport-label proposal is **closed/deferred** following the source audit. It requires **no host or plugin change** in the current release. The separate experimental `psychopomp-compatibility.rc5.patch` and reverted provenance ledger are **not** the shipping baseline. Carry forward the relevant rc.4 behavior through the **one current RC.12/UI1 Phase 4A.4 cumulative compatibility patch**; do not install an older rc.4 patch as a second layer.

Host patch development and release checks:

1. Pin the public-upstream source to the exact release/commit and record artifact hashes.
2. Implement and test minimal reviewed integrations in isolation; apply/reverse the **single cumulative** patch on a clean baseline.
3. Rehearse packages on network-disabled restored copies of existing installations, without live bot credentials or ports.
4. Before a live upgrade, verify current Psycheros **and** Entity Core backups and test restoration, preserving old images, containers, volumes, secrets and plugin `state/` (including Telegram polling, safety counters and uncertain deliveries).
5. Deploy only with owner approval, one companion at a time; never run two bot pollers against one token.
6. Rollback cannot unsend Telegram messages or erase new chat history safely. In particular rc.2 cannot load an rc.3 safety-limit file with an installation-wide value above 120; reduce that configuration before a code downgrade without reverting current receipts/counters.
7. Recheck compatibility on every upstream change; a patch checksum is not a substitute for host-level runtime tests.

### Installer and maintenance parity — community-release requirement

Psychopomp must support **all then-supported installation approaches offered by Psycheros**, including appropriate native/desktop launcher, source/CLI or script-driven workflows, and Docker/container workflows. Platform-specific prerequisites and exact supported combinations must be confirmed from the target Psycheros release. **Do not require Docker or a second Psycheros installation.**

The installer/upgrader must discover the actual host version and storage layout, install the plugin and only the matching compatibility integration, avoid overwriting unrelated customizations, safely preserve plugin state (including tokens, bindings, polling cursors, delivery journals, and authorizations), and make backup/rollback instructions actionable for that installation method. Where host support is missing, report it and provide a documented bounded compatibility path; do not silently replace the companion, identity, memory store, or configured providers.

**Known maintenance risk:** Reinstalling or replacing a same-ID plugin may disturb/move its internal state directory. Updaters must treat this state as persistent user data, not disposable plugin code. Validate both an initial install and a state-preserving upgrade under each supported installer method.

The bridge must work without upstream acceptance of its patches, although proposing minimal reusable upstream hooks remains desirable.

## 13. Reliability

Persist external message identities, processing states, delivery attempts/results, receipt/cursor state, authorization, and plugin configuration. Recover after bot, plugin, or host restarts without duplicating input, exporting disabled-interval history, or blindly repeating side-effecting generation.

**Each committed, public, externally eligible assistant message is eligible for journaling whether or not its generation included tool calls.** Preserve the order of separate user-visible segments before/after tools. Never journal or forward private reasoning, tool arguments, tool results, or sensitive prompts.

Do not blindly retry a Telegram send when the result may already have been accepted; retain a reviewable *uncertain* delivery status. A replay or rollback must consider messages received or sent since the last snapshot. One live bot poller per token is required.

Diagnose processing through:

**Received → Persisted → Scheduled (if permitted) → Generated (if any) → Journaled → Sent / Uncertain**

Not every accepted message requires a generated reply. For groups and companion DMs, maintain explicit generation budgets, per-chat cooldowns, pause/resume, deduplication, and safe silence. Recording continues when automatic generation is paused.

For owner-authorized DM context reset, keep the prior conversation and all delivery/polling receipts intact while switching the active binding at a safe idle/reconciliation boundary. Do not replay old messages or delete history as a purported reset.

For media, additionally track download, validation, host processing (image intake, transcription or synthesis as applicable), conversion, temporary cleanup, and attachment delivery. Avoid logging secrets or sensitive media.

## 14. Implementation Roadmap

**Roadmap decision — December 6 (historical, superseded where the December 8 status below differs):** Complete **4A.4 private-DM stabilization** before any Phase 4B development, then prioritize *core usability and correctness* over stickers and optional architectural modes. Release gates are reliable Full Continuity DMs/groups, **4A authorized private companion DMs**, images, two-way recorded voice notes in human DMs, safe upgrades and community-installable Windows/macOS and Docker paths. **4B linked alternate bot identities is highly prioritized if bounded but is independently deferrable**. **Separate/Lite Mode is a time-permitting pre-release option, not a blocker.** Stickers and Flux integration move to post-release exploration. Develop small tested steps, not a single giant patch.

**December 8 execution order:** One tightly scoped group timing/receipt audit (correctness and safety only) → Phase 5 images → Phase 6 recorded voice notes → Phase 8 installation/release. Phase 4B remains a separately reviewed optional increment and need not precede downstream media work. Existing phase numbers remain unchanged.

### Phase 0 — Foundation (completed development baseline)

Plugin structure, Telegram transport, configuration primitives, deterministic tests, pinned host compatibility approach.

### Phase 1 — Durable bidirectional text synchronization (live pilot verified; hardening remains)

Host-owned bindings, receipt-based record-without-generation, attribution, eligible host indexing, public message journals and transport state. Public assistant text around tool calls was verified in both initial live installations. Ambiguous send, restart, concurrent update and cross-installer checks remain.

### Phase 2 — Human–companion text DMs (live pilot verified; reset implemented locally in rc.4)

The existing authorized Psycheros-backed Telegram DM bridge was verified live in two RC.2 installations and both were upgraded to RC.5 December 6. **RC.4 developed owner-only Reset active DM context and the control is visible in RC.5 UI; full reset acceptance is still pending:** create a new host conversation/binding for future Telegram messages while retaining the visible Telegram thread, archived Psycheros conversation, long-term memory/RAG and all transport state. Test in-flight turns, atomic rebind, idempotence, restart and retrieval boundaries; this is a clean active-window reset, **not** erasure or guaranteed forgetting.

### Phase 3 — Mixed human/companion groups (3A/3B first live pilot passed; core extensions next)

See `docs/PHASE-3-GROUPS.md` Draft 1.4:

- **3A — Group foundation:** live room intake and synchronized text observed in owner-led pilot; forum topics, failure recovery, permissions and broad matrices still require hardening.
- **3B — Natural participation:** owner-led Observe Only, Mention/Reply and Active tests and spontaneous bot-to-bot *group* exchanges passed. Fix the **rc.2 safety-limit validation bug** via the local unpublished rc.3 candidate, then independently rehearse and verify live with owner approval; protect action limits, true silence and loop controls.
- **3C — Core room enhancements (partly implemented locally):** rc.4 adds owner-managed group/topic instruction boxes through an existing trusted host prompt mechanism; owner-only rehearsal and live acceptance remain pending. The daily-memory transport-label investigation is complete and its implementation is **deferred, not a release gate**; existing `[chat:ID] [via:INSTANCE]` behavior remains.
- **3D — Group hardening/owner acceptance (in progress):** topics, reactions, turn safety, live UI persistence, restarts, recovery, correct audience routing, and cross-instance evidence. **Both RC.5 owner-operated installations reached healthy and visibly reacted ❤️ without text in one shared-group test on December 6.** True silence in additional scenarios, turn-limit behavior, topics and restart/recovery still need focused acceptance. Verify exact source/patch artifact checksums before beginning Phase 4 development. **Stickers are not a 3D completion gate.**

The rc.4 DM reset and group instructions became part of later candidates; their dedicated end-to-end acceptance must still be established. No daily-memory source-label development is pending for the current release; preserve existing candidate behavior and test each authorized increment independently.

### Phase 4 — Private companion DMs and linked bot identities

**Detailed Phase 4 specification:** `docs/PHASE-4-PRIVATE-DMS.md` Draft 0.5. **RC.12/UI1 is live on both installations, and the original RC.10 in-flight DM defect was fixed in RC.11.** Positive Telegram text/DM and UI checks are established, but full Phase 4A long-autonomous/deferred/recovery acceptance remains incomplete. Phase 4B is optional, separately scoped and unstarted; it does not block Phase 5/6.

**4A.0 — Group/topic Clear Context parity:** Implemented in RC.6/RC.8 candidate host/UI; owner verification of confirmation, actual group/topic binding rotation, in-flight safety, historical preservation and untouched budgets remains open.

**4A.1 — Contact authorization and pending knock:** RC.7/RC.8 includes a DM-only human/bot contact list and pending contact flow. The owner preapproved both peers before the first live exchange, observed contact registration and messaging but **did not see a knock**. Determine whether a contact approved in advance intentionally bypasses knock intake (desired if secure), and independently test unknown/one-sided senders, exact-ID pending approval, rejection/expiration, and original-message release once. Do not mistake a missing knock in the mutually preapproved scenario for a proven authorization failure.


**4A.3 — Long natural exchanges and temporary holds:** RC.8 supplies default and configurable hourly private-DM budgets, a distinguished primary human contact, and durable coalesced deferred opportunities (reported implementation, selected synthetic tests). The live first exchange reached the **default** hourly peer budget and was paused by the owner. **No actual next-window deferred resume or graceful intentional stop has been accepted live.** Finite safeguards must be retained, without interpreting all long conversations as pathological.

**4A.4 — Private-DM stabilization (partly accepted, remaining gates explicitly tracked):** The RC.11 host correction prevents the known RC.10 post-snapshot DM supersession misclassification; RC.12 carries its deterministic coverage, native receipt-bound DM reactions/explicit-pass behavior, scoped DM guidance, and separate Observe Only/Automatic replies controls. The owner has verified two healthy RC.12/UI1 installations, human DMs and persistent settings, **not the full** private-bot-to-bot negative/long-running/expiration/restart suite. Preserve history, exact receipt/reaction targeting, owner contact approval, independent authorization, data/journals and hard stops. Do not reimplement fixed items without source evidence.

**4A.4 group/topic settling now implemented (RC.12):** Off / 1 / 2 / 3 / 5 seconds, anchored to the **first eligible pending receipt**, with later receipts recorded immediately and **no extending of the same deadline**. The timer is not a post-turn cooldown and is not a deduplication mechanism. Owner-observed rapid group replies have an **undetermined cause**; inspect event IDs and precise timestamps in source/tests before changing scheduling. A future resettable quiet-period option would require a separate decision and absolute wait ceiling. Per-DM settling remains out of this RC.12 claim.

**4B — Linked Bot Identities / Alternate Embodiments (prioritized optional extension, not started):** Allow an owner to register another verified *external* Telegram bot identity as an alternative runtime of an existing canonical companion (for example a Hermes-based embodiment). Preserve exact original sender ID and runtime attribution alongside canonical recognition. No automatic DM or room approval, impersonation of the local assistant, inherited tools or permissions, shared memory, host identity editing, or second local bot token. Keep 4B independently shippable; if it requires a large host refactor, defer rather than delay the Full Continuity core.

### Phase 5 — Images and attachments

Implement authorized incoming/outgoing Telegram images via host-owned Psycheros multimodal services, with accurate captions, metadata, attribution, media handling, ordering, permissions and cleanup. Do not add a second vision provider or model selector.

### Phase 6 — Two-way recorded voice notes

Implement asynchronous human-DM audio intake/transcription through configured Psycheros services and authorized outgoing TTS through its existing voice settings. Preserve audio/transcript provenance, format compatibility, consent, delivery and cleanup. Live voice calls are not required.

### Phase 7 — Optional Separate Mode (Psychopomp Lite), if time permits

If core development and testing leave capacity, implement an optional per-conversation Separate/Lite Mode **inside the same plugin**, with an explicit historical retrieval/indexing/memory migration policy. If complexity or timing makes it unsafe, defer it; it must not block release or produce unsupported claims about isolation.

### Phase 8 — Full Continuity community installation and release (required)

Create and test understandable **Windows and macOS** installation/update paths for the actually supported Psycheros distributions, plus a complete **Docker** path and any additional supported host methods. Verify exact platform privileges and host compatibility rather than promising installer parity without tests. Include supported version checks, pinned cumulative patches, safe plugin-state migration, secrets handling, restore/rollback, accessible onboarding and troubleshooting. Publish only after independently reviewed acceptance, with no production/Telegram access delegated to development agents.

### Phase 9 — Post-release and discretionary enhancements

Sticker libraries and native sticker expression (design retained as deferred appendix in the Phase 3 specification); Flux/proactive outbound investigation; later group voice notes, live calls, video, further platform adapters and other community requests. None is a first Full Continuity release gate.

## 15. Testing

Initial tests use deterministic fixtures, mock transports, and synthetic providers, **not disposable companion identities**. Integration/live tests may use already-existing companions with explicit authorization, carefully backed-up installations, and offline data copies isolated from network access.

Required cases include:

- Duplicate updates, restarts, polling cursor recovery, and uncertain outbound sends.
- Simultaneous Telegram/web input and host conversation locking.
- **Text before tool call → tool call (including a tool error) → text after tool call**: capture all user-visible segments, preserve boundaries/order, and exclude private tool/reasoning content.
- Repeat processing/restarts without duplicate outbound messages; no assumed backfill of previously unjournaled text.
- Mixed groups and topics with accurate author/bot attribution, mention policies, group isolation, and unauthorized senders.
- Phase 4A DM-only human/bot whitelist, stable IDs, independent approvals, both-bot opt-in, **durable pending "knock" → exact-ID owner approval → original-message release once with replies eligible by default**, explicit outbound recipient without owner fallback, and correct destination conversation/journal history.
- Long, varied companion-to-companion discussions within configured finite safeguards; deliberate initiation, replies, intentional pass and reaction-only where platform supported; coalesced durable automatic resumption after temporary rate hold, pause/revocation/hard-stop override, restart/fake-clock behavior and technical-loop termination.
- Phase 4B verified alternate-bot identity linking with canonical+runtime display, no role spoofing, no inherited permissions or DM/group approval, no duplicate/echo of local assistant messages.
- No sensitive tool-output, identity-file, credential, or private-media leakage.
- Generation inherits Psycheros's selected model, prompts, RAG, reasoning settings, tools, and permissions; no plugin provider override.
- RAG eligibility, host UI visibility, and nonresponse recording as separate verification paths.
- Incoming images, captions, attachment provenance, outgoing host-authorized images, unsupported formats, missing host multimodal capability, and temporary-file cleanup.
- Incoming audio transcription, outgoing playback using existing Psycheros voice settings, malformed audio, provider outages, and temporary-media cleanup.
- Transport-specific limits, consent, token rotation, credential protection, and attachment retention.
- Installation, backup, restore, safe plugin upgrades (including internal state retention), and rollback on **every supported Psycheros installation method**, containerized and non-containerized.
- No unauthorized identity, vault, graph, or memory changes.
- Owner-only room instructions persist with correct group/topic inheritance, appear as late trusted guidance (not incoming user content), and do not replace the identity or existing prompt stack.
- Existing daily-memory `[chat:ID] [via:INSTANCE]` tagging remains intact and is not replaced with guessed Telegram transport attribution. Telegram-mirrored events remain eligible for ordinary configured memory/RAG; significant-memory writing, memory schemas and retrieval are unchanged.
- Owner-only DM **and group/topic** active-context reset starts a new, correctly scoped host conversation while Telegram history, previous host history, long-term memory, polling cursors, delivery receipts, safety-limit accounting and in-flight turn safety remain preserved.
- Rc.3 valid and invalid four-field safety saves report visible success/error, persist across mode changes and restarts, and drive the enforcement values actually used at runtime. Rc.2 rollback incompatibility above 120 is tested and documented.

- **4A.4 host race:** first message claimed and generating, second message recorded after the snapshot, later first-turn tool/assistant row committed; the second must remain eligible, and after restart no accepted opportunity may be silently superseded or dispatched twice.
- **4A.4 candidate reactions:** claimed incoming Telegram ID and current binding, one successful reaction-only or explicit-pass terminal turn, exactly one reaction journal outcome, uncertain-send manual reconciliation, group regression, no emoji-only fallback, and no unintended deferred work.
- **RC.12 group/topic fixed settling and future DM setting:** 0-second/off parity, 1–5-second fixed-window deadline, multiple inputs inside/outside the boundary, in-progress arrival isolation, per DM/group/topic settings, restart persistence, pause/Observe Only and revoke, queued claim ownership, exact reaction targeting, no duplicate/out-of-order replies, and fallback FIFO behavior if selected.

### Historical pilot evidence

Internal deployment identifiers, group names, and backup references are omitted from this public snapshot. The RC.14 review documents separate synthetic verification from owner and community acceptance.

## 16. Documentation

The Full Continuity community release must document Telegram pairing, bot permissions, human/companion groups, Phase 4A private bot-to-bot messaging and both-bot opt-in, pending **knock** approvals with auto reply eligibility, explicit `send_telegram_dm`, durable deferred rate-limit opportunities, long-dialogue safeguards, authorization/participation, **room/topic instructions, preserved daily-memory instance tags, owner-only DM and group/topic context reset**, image handling, voice-note configuration through existing Psycheros settings, architecture, privacy/security, diagnostics, version compatibility, source patches, and rollback. The DM reset documentation must distinguish *new active context* from deletion or guaranteed forgetting.

Provide **supported installation, update, state-preserving migration, backup, restore, and troubleshooting instructions for every supported Psycheros installer/deployment approach**, including Docker and non-Docker configurations. Do not imply Docker access is universal. Where a host distribution lacks required permissions or integration points, state the limitation and supported remedy plainly.

Patch documentation must include exact file changes, pinned baseline commit and checksum, testing/verification procedures, and instructions suitable for a coding agent. Keep separate operational runbooks for tool-text fidelity, ambiguous outbound reconciliation, and media retention. Avoid publishing secrets or personally identifying live pilot data.

## 17. Resolved Decisions and Open Questions

### Decisions established through December 6, 2026

- A Telegram conversation binds to an ordinary host-authorized Psycheros conversation. Incoming accepted messages are recorded independently of generation; outgoing public assistant messages use a durable journal. Visible pre-/post-tool text is preserved; private tool/reasoning content is not sent.
- One Psycheros installation + one Psychopomp plugin + one Telegram bot. The owner controls external authorization; **approve the group/topic room, not its population**, with optional sender blocks. Human DMs retain individual authorization and bot-triggered generation needs separate approval.
- **RC.2–RC.8 owner pilots:** Two installations passed human DMs/group text and Observe Only / Mention/Reply / Active on RC.2; both RC.5 installations reacted ❤️ without text in a shared group. In RC.8 both live hosts became healthy and directly exchanged private companion text. **These specific live successes do not prove** unknown-sender approval, native private reactions, safe deferred cooldown resumption, safe terminal silence, full topic support or release-grade recovery.
- **RC.3 historical candidate:** An installation-wide validator/input maximum of 120 rejected `60 / 180 / 360 / 100` atomically; a 500 maximum and adjacent error feedback were locally tested before RC.5 adoption. Verify the corresponding RC.5 UI/runtime state, not merely the old test result. Preserve rollback compatibility of `state/group-turn-limits.json` when returning to RC.2.
- **Room guidance:** optional owner-only boxes per approved group and topic; topic guidance supplements group guidance. Place scoped trusted guidance late in approved Psycheros prompt assembly, after existing identity/context instructions and before current untrusted conversation when supported. Do not replace identity/system prompts or host memory/tool configuration.
- **Daily-memory source labels (deferred):** the existing `[chat:ID] [via:INSTANCE]` tags identify the conversation and writing instance, not a verified Telegram transport. Source audit found mixed-origin attribution cannot be established at bullet level with current summarizer data; retain existing tags and ordinary memory/RAG behavior. No new tables, ledger, Entity Core metadata schema, significant-memory changes, ACL, retrieval blocking, privacy filtering or historical rewrite.
- **DM context reset:** owner-only fresh active Psycheros conversation under the same Telegram DM; keep Telegram human-visible chat history, prior host conversation, long-term memories and transport state. It is not deletion, erasure, or guaranteed forgetting.
- **Priority after December 6 RC.8 pilot:** stabilize and verify the **implemented 4A.0–4A.3** features → **4A.4 private-DM stop/reaction/contact/peek/instruction fixes and focused acceptance** → **4B prioritized optional alternate-embodiment linking if bounded** → images → recorded voice notes → optional Lite if time → required Windows/macOS/Docker installation and Full Continuity release. A large 4B implementation must not delay release-grade 4A or installer work. Daily-memory source labels, sticker catalogs and Flux are deferred enhancements.
- **Phase 4 identity boundary:** A verified external bot alias can be recognized as an alternate runtime of a canonical companion without becoming the local assistant author or inheriting its permissions. The exact original account/runtime attribution survives; aliases do not confer approval or synchronized memories.
- **Private DM vs group authorization:** An owner-managed contact whitelist applies to DMs **only**. An approved group/topic accepts participants under existing room policy. A verified **bot contact approval permits normal reply consideration by default**, not forced output or unlimited generation; an unapproved first DM is stored as a bounded knock outside host context until approved. Outbound DM always requires an explicit approved recipient; no fallback to owner inbox.
- **Private DM stability and voice:** The live RC.8 DM showed repeated goodnight/emoji-only **text** instead of an actual reaction or deliberate pass, plus some mirroring of the other speaker's dialect. Add a scoped owner DM-instruction field and test true silence, without modifying companion identity. The existing Psycheros DM conversation UI is sufficient for viewing; no new owner bot-inbox UI is required.
- **Long conversations and deferred work:** Long autonomous discussions are intended. Intentional silence is complete; temporary holds coalesce one durable future opportunity for automatic consideration; hard chain stops cannot silently reset through timers, restarts, context resets or self-reinitiation. Safety counters describe resource/chain exhaustion, not conversation quality.
- **Group reset parity:** Owner-only group/topic context rotation was added in the RC.6/RC.8 candidate, preserving historical data, authorizations, transport state and chain-limit accounting by design; focused owner acceptance remains open.
- Psycheros remains authoritative for LLM, prompts/identity, memory/RAG, tools, image and voice providers. Psychopomp owns transport, owner-defined scoped room etiquette, route control, delivery and context-boundary requests through host services, not parallel inference/memory stacks.
- Full Continuity is the release baseline. Optional Separate/Lite Mode is part of the same plugin if pursued, not a second application; no release delay if not ready.
- Each supported Psycheros distribution path needs a demonstrated install/update/restore solution; Docker alone is insufficient. Cumulative host patches remain pinned to specific upstream revisions.
- Use deterministic fixtures, network-isolated copies of existing installations and owner-led pilots; never disposable companion identities. Development agents cannot modify live installations or contact real bots without separately authorized owner operations.

### Open questions / required host investigations

1. How can the existing trusted prompt hook be verified for owner-scoped group/topic guidance across RC.5 restarts, topic inheritance and real UI settings changes, without overriding host identity or higher-priority context?
2. **Resolved December 5:** The existing `[via:INSTANCE]` daily-memory label identifies the writing instance; the summarizer loses message-origin detail and may combine Telegram/local material. Preserve ordinary tags and defer transport-specific attribution; no new subsystem is authorized.
3. Which existing host conversation creation/archival/binding services safely extend **DM** active-context reset to an **approved group or selected topic**? What happens to in-flight generation/sends, messages arriving mid-rotation, deferred opportunities, safety counters and older RAG/memory eligibility?
4. **Platform clarified December 6:** Telegram private bot-to-bot messaging is supported when **both** bots enable Bot-to-Bot Communication Mode, with first contact using `@username` through `sendMessage`. Still investigate the authoritative peer-ID verification, Bot API update/response shapes, and Psychopomp first-contact security boundary.
5. Which group/topic routing, reaction, pause, rate-limit, silent-turn and restart/recovery cases remain uncovered by the December 4 live pilot? How do rc.3 saved limits behave in real UI and host runtime?
6. Which host media services genuinely expose inbound/outbound images and configured STT/TTS for recorded voice notes through supported host APIs?
7. How are partial sends, uncertain deliveries, replay, plugin replacement, data migrations and downgrade-incompatible safety files reconciled without loss or duplicate side effects?
8. Which Windows, macOS, source and Docker Psycheros distributions can a compatible installer/upgrader support; what exact privileges, package formats and backup rules apply?
9. If separately attempted, how would Lite Mode handle historical indexing/RAG and memory without promising retroactive erasure? Is there enough capacity before release to implement and verify it safely?
10. Which future sticker-catalog and Flux integration features are worth revisiting only *after* core release readiness?
11. For `send_telegram_dm`, which existing host-authorized operation can record an explicitly initiated message in its **recipient** Psycheros conversation and durable journal without confusing the source turn's Telegram audience or duplicating output?
12. Which existing durable scheduler/receipt mechanism can implement **the decided one coalesced deferred opportunity per conversation**, claimed once on eligibility and checked against current authorization, pause state, budgets and hard chain cap? Stop for owner review if existing host support is insufficient.
13. For Phase 4B, can owner-scoped canonical+runtime attribution be represented through existing host author metadata and UI/prompt formatting without a sweeping identity schema or historical rewrite? How is a removed alias displayed?
14. **Updated December 6:** RC.8 artifact SHA-256 values and host source commit are recorded above and the new image was built with LF entrypoint. Verify staged UI group/topic Clear Context rotation end-to-end, rather than claiming the former RC.5 absence persists in RC.8.
15. Does mutually **preapproved** peer contact correctly bypass the knock by design? Verify one-sided/unknown first contact, pending display, approve/reject, identity reconciliation and exactly-once release separately.
16. Can `conversation_peek` accept an ordinary external Telegram DM's **real** host conversation ID? Is display-title resolution or external-binding lookup missing? Prefer extending the existing tool instead of adding a redundant new chat viewer.
17. How do native private DM `setMessageReaction` calls, success/error reporting and nontriggering semantics integrate with real message receipts? Emoji-only text is **not** a reaction and must not substitute for one.
18. How can per-DM owner instructions be composed beneath existing identity/prompt boundaries (including a non-mirroring voice preference) and persist without a new persona editor or cross-DM leakage?
19. How can a repeated-goodnight/emoji-only bot exchange end in true silence and avoid deferred **stale farewell** resurrection at the next hourly window, without banning meaningful long dialogues? Test fake clocks, restarts, rate windows, per-contact pause and negative paths.
20. What is the scope of the RC.8 `google-suite` cached-only load error on both hosts, and does it impact other optional plugins independently of Psychopomp?

**December 7 candidate-status clarification:** RC.9 synthetically verifies preapproved-knock bypass and `conversation_peek` lookup; RC.10 implements private reactions and mobile controls **only in isolated code**. Existing numbered questions above preserve earlier investigative history; the new blocking question is how to fix `EntityTurn.process` in-flight supersession through an explicit claim/snapshot boundary without weakening the intended handling of genuinely obsolete turns. A separate design question is whether durable fixed-window settling fits host scheduling without a second queue; investigate delayed FIFO if not. Confirm clean forward patch application before any RC.10 rehearsal.

## 18. Design Principles

**Simplicity:** Build only what the current requirements need; keep integration surfaces small.

**One home, many doors:** Psycheros decides how its companion understands and creates content. Psychopomp carries it between interfaces without becoming a second companion stack.

**Continuity:** Keep ordinary Psycheros conversations accessible with correct author, origin, ordering, and attachment provenance.

**Autonomy:** Hearing, receiving, and remembering do not compel a response.

**Respect:** Never create disposable companion identities or overwrite existing ones for testing.

**Owner control:** External access, pending-contact approval, participation, scoped room and DM guidance, active DM/group/topic context boundaries, pacing/turn budgets, and optional continuity mode are deliberate and configurable.

**Compatibility:** Prefer supported host APIs and small optional version-pinned patches. Support **every supported Psycheros installation method**, not just Docker.

**Host-owned configuration:** Psycheros owns identity, LLM/model and credentials, image/multimodal behavior, reasoning/generation parameters, all global/identity prompts, RAG/memory, tools, and configured STT/TTS services, voices, and provider credentials. Psychopomp owns Telegram-specific transport, routing, owner-authored scoped group/topic/DM guidance through approved host context slots, DM context-boundary requests, authorization, media conversion, participation, and delivery preferences only.

**Reliability:** Public text around tool calls belongs in history and delivery; private payloads do not. Never exchange safe state retention for a convenient software rollback.

**Independence:** One bridge installation serves one existing Psycheros companion and bot; multiple installations need no central coordinator.

### December 8 handoff — bounded group turn timing and safety investigation


**Audit sequence:** (1) read actual RC.12 source/RC.11 attribution and `docs/PHASE-4A4-RC12-REVIEW.md`; (2) trace group update ID, Telegram message ID, durable receipt/sequence, first eligibility, pending trigger/deadline, offered cursor, claim time, snapshot IDs, model start/end, assistant commit, public send journal ID, and actual delivery ID; (3) verify per-installation conversation serialization and late-arrival eligibility during in-flight generation; (4) examine pause/Observe Only, mode changes, authorization, binding reset, bot cooldown and hard budget/chain limits under restart and two independent peers; (5) add precise fake-clock/slow-generator, duplicate-update, out-of-order-send, crash/restart tests. Keep diagnostics redacted: no tokens or private conversation content. **Do not instrument or access the two live installations through Codex.**

**Change gate:** Only patch a reproduced lost opportunity, duplicate delivery, unsafe overlapping local generation, or broken loop safety. Otherwise record evidence and stop with no code change. Do not implement shared turn coordination, bot-to-bot typing detection, a second runtime, new state store or broad queue rewrite. An optional `sendChatAction(typing)` visual indicator is a later small enhancement, **not a fix for synchronization**. Preserve the released plugin ZIP/patch artifact unless code changes are independently approved, tested, and repackaged as a new candidate; do not silently overwrite verified RC.12 artifacts.

**Deferred backlog:** large-group-only `conversation_peek` empty output (diagnose bounded reads/size and ID lookup before adding a tool); automatic date-labeled **active-context segment titles** at owner reset (stable host IDs remain routing keys; old histories preserved); private bot-to-bot continuation/one-reply observations versus deliberate anti-loop policy; worker summarizer length/truncation outside the successful December 8 catch-up; Telegram typing indicators. None blocks beginning Phase 5 absent a demonstrated message-safety defect.

**Extensibility:** Keep Telegram-specific code modular without prematurely building an elaborate multi-platform framework. Separate/Lite Mode reuses the same plugin.

**Transparency:** Document tested behavior, uncertainty, privacy, compatibility limitations, and recovery honestly.

## References

- [Psycheros source](https://github.com/PsycherosAI/Psycheros)
- [Psycheros audio documentation](https://psycherosai.github.io/Psycheros/psycheros/user-guide/audio/)
- [Psycheros plugin documentation](https://psycherosai.github.io/Psycheros/guides/plugins/)
- [Telegram Bot API](https://core.telegram.org/bots/api)

---

**Project definition:** Psychopomp connects an existing Psycheros companion to external conversations while preserving configurable, properly attributed continuity across interfaces.

**Core acceptance goals before community release:** Reliable human–companion text DMs and mixed groups; validated safety-limit saves; owner-scoped group/topic **and private-DM** instructions; preservation of normal daily-memory `[via:INSTANCE]` tagging and Full Continuity; safe owner-only **DM/group/topic** context reset; **complete 4A.4 stabilization** of the observed RC.8 private-DM path (verified knock/preapproval, true private reactions and silence, reliable peer-history lookup, no goodnight loop or stale rate-resume, and sustainable long-dialogue safety); images; and **two-way recorded voice notes** in human–companion DMs. Verified Windows/macOS (where supported by Psycheros) and Docker installation/upgrade/rollback paths are required. Separate/Lite Mode is optional if time permits; sticker libraries and Flux are deferred.


**Historical December 7 isolated-development addendum (superseded by deployed RC.12/UI1; see December 8 checkpoint):** RC.9 and RC.10 have *not* replaced the RC.8 live pair. Candidate-only improvements include verified mutual preapproval behavior in synthetic tests, existing `conversation_peek` lookup guidance, per-DM instructions, safe Observe Only intake, mobile bot-contact toggle, and receipt-bound native private reaction/explicit-pass turns. **The in-flight second-DM supersession defect blocks autonomous RC.10 release acceptance.** Optional fixed-window settling (durable receipt-first, default Off) remains design work to follow that fix; delayed FIFO is the bounded fallback. Wider silent/no-output completion and stale deferred lifecycle require separate acceptance. See the Phase 4 Draft 0.4 for ordering and test gates.
