import { listDiscoveredDms, listDiscoveredGroups } from "./discovery.ts";

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Plugin-owned fragment inside Psycheros's standard settings frame. */
export async function renderTelegramSettings(
  statePath: string,
): Promise<string> {
  const chats = await listDiscoveredDms(statePath);
  const groups = await listDiscoveredGroups(statePath);
  const renderDmRow = (
    chat: { botId: string; chatId: string; displayName: string },
  ) => `
    <div class="pp-chat" data-bot-id="${escapeHtml(chat.botId)}"
      data-chat-id="${escapeHtml(chat.chatId)}"
      data-title="${escapeHtml(`Telegram DM · ${chat.displayName}`)}">
      <div class="pp-chat-heading">
        <div><strong>${escapeHtml(chat.displayName)}</strong>
          <span class="pp-chat-id">Chat ${escapeHtml(chat.chatId)}</span></div>
        <label class="toggle-label" title="Allow this chat into the conversation">
          <input class="pp-toggle" type="checkbox" disabled
            aria-label="Enable ${escapeHtml(chat.displayName)}"
            onchange="PsychopompSettings.toggle(this)">
          <span class="toggle-slider"></span>
        </label>
      </div>
      <div class="pp-chat-choice">
        <label>Conversation
          <select class="settings-input pp-conversation" disabled>
            <option value="">Create a new Psycheros conversation</option>
          </select>
        </label>
        <a class="pp-open" hidden>Open conversation</a>
        <small class="pp-conversation-id" hidden></small>
      </div>
      <button type="button" class="pp-reset-dm" onclick="PsychopompSettings.resetDm(this)" disabled>Change conversation / Reset context</button>
      <small>Choose a fresh conversation or an unbound ordinary conversation for future messages. This enables the DM; old history, receipts, and memories stay in place. Review unfinished turns and deliveries first.</small>
      <span class="pp-reset-status" role="status"></span>
      <div class="pp-reset-blockers" role="status"></div>
      <a class="pp-previous" hidden>Previous conversation</a>
      <div class="pp-request-actions">
        <button type="button" class="pp-dismiss-dm" onclick="PsychopompSettings.humanDmRequest(this, 'dismiss')">Dismiss request</button>
        <button type="button" class="pp-block-dm" onclick="PsychopompSettings.humanDmRequest(this, 'block')">Block intake</button>
      </div>
      <details><summary>Instructions for this DM</summary>
        <p class="settings-note">Owner guidance for this private conversation. Companion identity and host instructions take priority.</p>
        <textarea class="settings-input pp-dm-guidance-text" maxlength="2000" rows="3"></textarea>
        <button type="button" class="pp-dm-guidance-save" onclick="PsychopompSettings.saveDmGuidance(this)" disabled>Save DM guidance</button>
        <span class="pp-dm-guidance-status" role="status"></span>
      </details>
      <label>Participation
        <select class="settings-input pp-mode" disabled
          aria-label="Participation for ${escapeHtml(chat.displayName)}"
          onchange="PsychopompSettings.setMode(this)">
          <option value="observe-only">Observe Only</option>
          <option value="active">Active · reply</option>
        </select>
      </label>
      <p class="pp-chat-status" aria-live="polite">Loading settings…</p>
    </div>`;
  const rows = chats.map(renderDmRow).join("");
  const groupRows = groups.map((group) => `
    <div class="pp-group" data-bot-id="${escapeHtml(group.botId)}"
      data-chat-id="${escapeHtml(group.chatId)}"
      data-topic-id="${escapeHtml(group.topicId)}">
      <div class="pp-chat-heading"><div><strong>${
    escapeHtml(group.title)
  }</strong>
        <span class="pp-chat-id">${escapeHtml(group.chatType)} ${
    escapeHtml(group.chatId)
  } ·
          ${
    group.topicId ? `topic ${escapeHtml(group.topicId)}` : "whole chat"
  }</span></div>
        <label class="toggle-label"><input class="pp-group-toggle" type="checkbox" disabled
          aria-label="Enable group ${escapeHtml(group.title)}"
          onchange="PsychopompSettings.saveGroup(this)"><span class="toggle-slider"></span></label>
      </div>
      <p class="settings-note">Enabling this room/topic accepts its human and bot messages by default. Automatic replies start in Observe Only.</p>
      <label class="pp-group-reapproval" hidden><input type="checkbox">
        Reapprove this existing room for all non-blocked participants</label>
      <details><summary>Optional sender blocklist</summary>
        <p class="settings-note">Enter stable Telegram account IDs, separated by commas or spaces. Empty means nobody is blocked here. Private DM access is separate.</p>
        <label>Blocked human IDs <input class="settings-input pp-blocked-humans" type="text"></label>
        <label>Blocked bot IDs <input class="settings-input pp-blocked-bots" type="text"></label>
        <button type="button" class="pp-group-save" onclick="PsychopompSettings.saveGroup(this)" disabled>Save blocklist</button>
      </details>
      <label>Conversation <select class="settings-input pp-group-conversation" disabled>
        <option value="">Create a new Psycheros conversation</option></select></label>
      <a class="pp-group-open" hidden>Open group conversation</a>
      <button type="button" class="pp-reset-group" onclick="PsychopompSettings.resetGroup(this)" disabled>Reset active group context</button>
      <small>Starts a fresh Psycheros conversation for future messages in this room/topic. The previous conversation and long-term memories remain; safety limits are unchanged.</small>
      <span class="pp-group-reset-status" role="status"></span>
      <a class="pp-group-previous" hidden>Previous conversation</a>
      <details class="pp-room-guidance"><summary>Owner guidance for this room/topic</summary>
        <p class="settings-note">Trusted guidance for this approved conversation. Topics also inherit guidance from an approved whole-group binding. This does not change memory or tool permissions.</p>
        <textarea class="settings-input pp-room-guidance-text" rows="4" maxlength="2000" disabled></textarea>
        <button type="button" class="pp-room-guidance-save" onclick="PsychopompSettings.saveRoomGuidance(this)" disabled>Save room guidance</button>
        <span class="pp-room-guidance-status" role="status"></span>
      </details>
      <label class="pp-group-pause-label"><input class="pp-group-pause" type="checkbox" disabled
        onchange="PsychopompSettings.pauseGroup(this)">
        Pause outgoing group text while choosing a reply target</label>
      <label>Automatic participation
        <select class="settings-input pp-group-mode" disabled onchange="PsychopompSettings.saveGroupTurnPolicy(this)">
          <option value="observe-only">Observe Only</option>
          <option value="mention-reply">Direct reply / identity mention</option>
          <option value="active">Active · eligible group text</option>
        </select></label>
      <label><input class="pp-group-turn-pause" type="checkbox" disabled
        onchange="PsychopompSettings.saveGroupTurnPolicy(this)"> Pause automatic replies; keep recording</label>
      <label><input class="pp-group-bot-replies" type="checkbox" disabled
        onchange="PsychopompSettings.saveGroupTurnPolicy(this)"> Allow bot senders in this approved room to trigger eligible automatic turns</label>
      <label>Message settling
        <select class="settings-input pp-group-settling" disabled
          onchange="PsychopompSettings.saveGroupTurnPolicy(this)">
          <option value="0">Off · no added delay</option>
          <option value="1000">1 second</option>
          <option value="2000">2 seconds</option>
          <option value="3000">3 seconds</option>
          <option value="5000">5 seconds</option>
        </select></label>
      <small>Starts with the first eligible message. Later messages are recorded immediately and do not extend the wait. Direct replies wait too.</small>
      <details class="pp-group-turn-limits"><summary>Automatic turn limits</summary>
        <label>Bot cooldown (ms) <input class="pp-group-bot-cooldown" type="number" min="0" max="60000" value="5000"></label>
        <label>Consecutive bot turn budget <input class="pp-group-bot-budget" type="number" min="1" max="20" value="6"></label>
        <button type="button" onclick="PsychopompSettings.saveGroupTurnPolicy(this)">Save turn limits</button>
      </details>
      <p class="pp-group-status" aria-live="polite">Loading settings…</p>
    </div>`).join("");

  return `<section class="theme-section">
    <h2 class="theme-section-title">Telegram chats</h2>
    <p class="theme-section-desc">Psychopomp uses Psycheros's own model, context,
      tools, and voice settings. The token is stored in Psycheros's plugin secrets.</p>
    <label>Telegram bot token
      <input id="pp-token" class="settings-input" type="password"
        autocomplete="off" placeholder="Paste token to configure or rotate">
    </label>
    <button type="button" onclick="PsychopompSettings.saveToken()">Save bot token</button>
    <p id="pp-token-status" class="settings-note" aria-live="polite"></p>
    <p id="pp-bridge-status" class="settings-note" aria-live="polite"></p>
    <p class="theme-section-desc">Chats appear after they message your bot.
      Enable each one to let its messages enter a Psycheros conversation.
      A new ordinary conversation is created by default. Observe Only does not
      generate replies. Reopen this page to see newly discovered chats.</p>
    <div id="pp-chat-list">${
    rows ||
    '<p class="settings-note">No private chats discovered yet.</p>'
  }</div>
    <template id="pp-bound-dm-template">${
    renderDmRow({ botId: "", chatId: "", displayName: "" })
  }</template>
    <details><summary>Blocked human DM accounts</summary>
      <p class="settings-note">Psychopomp blocks intake for this bot. This does not block the account on Telegram. Unblocking permits a future message to appear as a new request.</p>
      <ol id="pp-blocked-human-dms"></ol>
    </details>
    <h3>Private DM contacts</h3>
    <label>Primary human
      <select id="pp-primary-human" class="settings-input"></select>
    </label>
    <button type="button" onclick="PsychopompSettings.savePrimaryHuman()">Save primary human</button>
    <span id="pp-primary-human-status" role="status"></span>
    <p class="settings-note">The selected approved human DM keeps its existing unrestricted conversation rate. Other approved private DMs use the limits below. Changing this choice leaves conversations and history in place.</p>
    <details><summary>Other private DM safety</summary>
      <label>Turns per contact per hour <input id="pp-dm-sender-hourly" type="number" min="1" max="120" value="12"></label>
      <label>Turns across external DMs per hour <input id="pp-dm-installation-hourly" type="number" min="1" max="500" value="60"></label>
      <label>Outbound text segments per hour <input id="pp-dm-outbound-hourly" type="number" min="1" max="500" value="120"></label>
      <label>Native reactions per hour <input id="pp-dm-reaction-hourly" type="number" min="1" max="120" value="30"></label>
      <button type="button" onclick="PsychopompSettings.savePrivateSafety()">Save external DM limits</button>
      <span id="pp-dm-safety-status" role="status"></span>
      <ol id="pp-dm-deferred"></ol>
      <span id="pp-dm-turn-review-status" role="status"></span>
    </details>
    <details><summary>Private reaction activity · <span id="pp-dm-reaction-count">loading</span></summary>
      <p class="settings-note">Uncertain reactions may already appear in Telegram. Review before marking an outcome; they are never resent automatically.</p>
      <ol id="pp-dm-reaction-activity"></ol>
    </details>
    <p class="settings-note">Bot contacts use their numeric Telegram ID. Unknown bots stay outside companion history until approved; approval releases the first message once.</p>
    <details><summary>Add an outbound bot contact</summary>
      <p class="settings-note">Enter the bot's numeric account ID obtained from a trusted source and its current @username. The username is an unverified route. Psychopomp sends only a neutral verification message first and holds any companion text until Telegram confirms the same numeric ID.</p>
      <label>Numeric bot ID <input id="pp-new-contact-id" class="settings-input" type="text"></label>
      <label>Current @username <input id="pp-new-contact-username" class="settings-input" type="text"></label>
      <label>Friendly label <input id="pp-new-contact-label" class="settings-input" type="text"></label>
      <button type="button" onclick="PsychopompSettings.addOutboundContact()">Add contact</button>
    </details>
    <div id="pp-private-contacts"></div>
    <p id="pp-contact-status" class="settings-note" role="status"></p>
    <details><summary>First-contact verification activity</summary>
      <p class="settings-note">A sending or uncertain probe is never retried automatically. If its outcome is unclear, inspect Telegram before initiating another verification. No companion text is sent to an unverified route.</p>
      <ol id="pp-probe-activity"></ol>
    </details>
    <h4>Pending contact requests</h4>
    <div id="pp-pending-knocks"></div>
    <h3>Groups and topics</h3>
    <p class="settings-note">Groups are disabled until you approve a room/topic. Non-blocked participants can be recorded; private DMs still require separate approval.
      Open its linked conversation for a deliberate local host turn; your local prompt is not sent to Telegram.
      Only the assistant's public text is eligible for group delivery.</p>
    <div id="pp-group-list">${
    groupRows ||
    '<p class="settings-note">No group or topic discovered yet.</p>'
  }</div>
    <details id="pp-group-safety">
      <summary>Automatic turn safety · <span id="pp-group-safety-status">loading</span></summary>
      <p class="settings-note">Hourly limits apply to every automatic group turn, including silent turns.
        A denied turn is recorded for review and never retried automatically. These limits do not
        remove messages from the ordinary conversation.</p>
      <label>Turns per sender per hour <input id="pp-sender-hourly" type="number" min="1" max="120" value="12"></label>
      <label>Turns across this installation per hour <input id="pp-installation-hourly" type="number" min="1" max="500" value="60"></label>
      <label>Outbound text segments per hour <input id="pp-outbound-hourly" type="number" min="1" max="500" value="120"></label>
      <label>Native reactions per hour <input id="pp-reaction-hourly" type="number" min="1" max="120" value="30"></label>
      <button type="button" onclick="PsychopompSettings.saveGroupSafety()">Save safety limits</button>
      <span id="pp-group-safety-save-status" role="status"></span>
      <ol id="pp-group-turn-holds"></ol>
      <ol id="pp-group-output-holds"></ol>
    </details>
    <details id="pp-group-delivery-details">
      <summary id="pp-group-delivery-summary">Group output and delivery review · loading</summary>
      <p class="settings-note">To send a native reply, pause outgoing text before the host turn,
        choose a target for each pending public message, then resume. A missing or cross-topic
        target is refused. An uncertain send may already be on Telegram; inspect the chat before
        marking it delivered or skipping it. Neither decision resends text.</p>
      <ol id="pp-group-pending"></ol>
      <ol id="pp-group-issues"></ol>
    </details>
    <details id="pp-group-reactions">
      <summary id="pp-group-reaction-summary">Native reactions · loading</summary>
      <p class="settings-note">An uncertain reaction may already be visible in Telegram.
        It is not retried automatically. Inspect the group, then mark what you observed.
        Neither review choice sends a reaction.</p>
      <ol id="pp-group-reaction-activity"></ol>
    </details>
    <p id="pp-settings-error" class="settings-note" role="alert"></p>
    <details id="pp-delivery-details">
      <summary id="pp-delivery-summary">Delivery activity · loading</summary>
      <p class="settings-note">Unresolved deliveries appear first, followed by recent activity (up to 30 records).
        An uncertain reply may have reached Telegram; it will not be sent again automatically.</p>
      <p id="pp-delivery-review-status" role="status"></p>
      <ol id="pp-delivery-activity"></ol>
    </details>
  </section>
  <style>
    .pp-chat { padding: 1rem; border: 1px solid var(--c-border); border-radius: 10px; margin: .8rem 0; }
    .pp-group { padding: 1rem; border: 1px solid var(--c-border); border-radius: 10px; margin: .8rem 0; }
    .pp-chat-heading { display: flex; justify-content: space-between; gap: 1rem; align-items: center; }
    .pp-chat-id { display: block; color: var(--c-fg-subtle); font-size: .85em; }
    .pp-chat-choice { display: flex; flex-wrap: wrap; gap: 1rem; align-items: end; margin-top: .8rem; }
    .pp-chat-choice label { flex: 1; min-width: 220px; }
    .pp-conversation { display: block; width: 100%; margin-top: .3rem; }
    .pp-mode { display: block; margin-top: .4rem; }
    .pp-chat-status { color: var(--c-fg-subtle); margin: .5rem 0 0; font-size: .9em; }
    #pp-private-contacts .pp-chat { min-width: 0; overflow-wrap: anywhere; }
    .pp-contact-actions { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; margin: .75rem 0; }
    .pp-contact-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); gap: .75rem; margin: .75rem 0; }
    .pp-contact input, .pp-chat textarea { min-width: 0; max-width: 100%; box-sizing: border-box; }
    .pp-contact-access { margin-top: .75rem; }
    @media (max-width: 600px) { .pp-contact-actions { display: grid; grid-template-columns: 1fr; } }
    #pp-delivery-details { margin-top: 1rem; padding: .8rem; border: 1px solid var(--c-border); border-radius: 10px; }
    #pp-group-delivery-details { margin-top: 1rem; padding: .8rem; border: 1px solid var(--c-border); border-radius: 10px; }
    #pp-delivery-details > summary { cursor: pointer; font-weight: 600; }
    #pp-delivery-activity li { margin: .5rem 0; }
    #pp-delivery-activity details > summary { cursor: pointer; }
  </style>
  <script>
    window.PsychopompSettings = {
      async addOutboundContact() {
        const accountId = document.getElementById('pp-new-contact-id').value.trim();
        const username = document.getElementById('pp-new-contact-username').value.trim();
        const label = document.getElementById('pp-new-contact-label').value.trim();
        if (!confirm('Authorize outbound private messaging to numeric bot ID ' +
          accountId + ' after Telegram verifies its route?')) return;
        await this.privateContact(accountId, 'add', { username, label });
      },
      async privateContact(accountId, action, details = {}) {
        if ((action === 'approve' || action === 'revoke') &&
          !confirm((action === 'approve' ? 'Approve' : 'Revoke') +
            ' private bot contact ' + accountId + '?')) return false;
        const status = document.getElementById('pp-contact-status');
        status.textContent = 'Saving private contact…';
        try {
          const response = await fetch('/api/plugins/psychopomp/private-contact', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accountId, action, ...details }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Contact update failed');
          await this.load();
          status.textContent = 'Private contact updated';
          return true;
        } catch (error) {
          status.textContent = error.message;
          return false;
        }
      },
      async load() {
        const root = document.getElementById('pp-chat-list');
        if (!root) return;
        try {
          const response = await fetch('/api/plugins/psychopomp/chats');
          if (!response.ok) throw new Error('Could not load Telegram settings');
          const data = await response.json();
          const contactList = document.getElementById('pp-private-contacts');
          const knockList = document.getElementById('pp-pending-knocks');
          contactList.replaceChildren();
          knockList.replaceChildren();
          const dmSafety = data.privateSafety;
          const primary = document.getElementById('pp-primary-human');
          primary.replaceChildren();
          const none = document.createElement('option');
          none.value = ''; none.textContent = 'No primary human selected';
          primary.append(none);
          for (const chat of data.chats || []) {
            if (!(data.bindings || []).some(b => b.chatId === chat.chatId && b.enabled) ||
              (data.privateContacts || []).some(c => c.accountId === chat.chatId)) continue;
            const option = document.createElement('option');
            option.value = chat.chatId;
            option.textContent = chat.displayName + ' · ' + chat.chatId;
            primary.append(option);
          }
          primary.value = dmSafety?.primary?.accountId || '';
          document.getElementById('pp-dm-sender-hourly').value = dmSafety?.config?.senderHourlyLimit ?? 12;
          document.getElementById('pp-dm-installation-hourly').value = dmSafety?.config?.installationHourlyLimit ?? 60;
          document.getElementById('pp-dm-outbound-hourly').value = dmSafety?.config?.outboundSegmentsHourlyLimit ?? 120;
          document.getElementById('pp-dm-reaction-hourly').value = dmSafety?.config?.reactionHourlyLimit ?? 30;
          document.getElementById('pp-dm-safety-status').textContent = dmSafety
            ? dmSafety.attempts + '/' + dmSafety.config.installationHourlyLimit +
              ' external turns · ' + dmSafety.outboundSegments + '/' +
              dmSafety.config.outboundSegmentsHourlyLimit + ' text segments' +
              (dmSafety.outboundSegments >= dmSafety.config.outboundSegmentsHourlyLimit &&
                dmSafety.outboundNextEligibleAt ?
                ' · text capacity after ' +
                  new Date(dmSafety.outboundNextEligibleAt).toLocaleString() : '')
            : 'Configure a bot first';
          const deferred = document.getElementById('pp-dm-deferred');
          deferred.replaceChildren();
          for (const hold of dmSafety?.deferred || []) {
            const item = document.createElement('li');
            item.textContent = 'Chat ' + hold.chatId + ' · ' +
              (hold.state === 'pending' ? 'deferred reply pending; next eligible ' +
                new Date(hold.dueAt).toLocaleString() :
                hold.state === 'dispatching' ? 'turn outcome being reconciled' :
                'uncertain turn; owner review needed');
            if (hold.state === 'pending') {
              const binding = (data.bindings || []).find(b => b.chatId === hold.chatId);
              const button = document.createElement('button');
              button.type = 'button';
              button.textContent = 'Discard pending reply';
              button.disabled = !binding || binding.conversationId !== hold.conversationId ||
                (binding.enabled && binding.participation === 'active');
              button.title = button.disabled ? 'Pause or set this DM to Observe Only first' : '';
              button.onclick = () => this.discardDeferredDm(hold.chatId, hold.conversationId);
              item.append(' ', button);
            }
            if (hold.state === 'uncertain') {
              const entry = (data.dmTurnReviews || []).find(r =>
                r.chatId === hold.chatId && r.messageId === hold.messageId &&
                r.latestMessageId === hold.latestMessageId);
              const review = entry?.review;
              const evidence = document.createElement('p');
              evidence.textContent = review
                ? 'Original input ' + hold.messageId + ' · latest input ' +
                  hold.latestMessageId + ' · host ' + review.state +
                  ' · attributed assistant rows ' + review.attributedAssistantRows +
                  ' (snapshot matches ' + review.snapshotMatchedRows + ')' +
                  ' · assistant tool-call rows ' + review.assistantToolCallRows +
                  ' · possible tool-result rows since input ' + review.possibleToolRows +
                  ' · public journal rows ' + review.journaledAssistantRows +
                  ' · recorded newer inputs ' + review.recordedThroughLatest +
                  ' · unclaimed through latest ' + review.unclaimedThroughLatest +
                  ' · outstanding output ' + review.outputBlockers +
                  (review.inFlight ? ' · generation still running' : '') +
                  (!review.eligibleBinding ? ' · enable Active participation before review' : '') +
                  (review.newerRecorded ? ' · newer input arrived; refresh' : '') +
                  (review.otherUnfinished ? ' · another unfinished turn' : '')
                : (entry?.error || 'Host review evidence unavailable.');
              item.append(evidence);
              const guidance = document.createElement('p');
              guidance.textContent = 'Inspect the conversation and any tool effects before closing the original turn. This never reruns that generation or deletes recorded messages. Older unclaimed inputs are marked superseded by this explicit decision; at most one reply opportunity remains for the latest input. Resolve held deliveries separately.';
              item.append(guidance);
              if (review) {
                const open = document.createElement('a');
                open.href = '/c/' + encodeURIComponent(hold.conversationId);
                open.textContent = 'Inspect conversation';
                item.append(open);
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = 'Close reviewed turn and resume latest';
                button.disabled = !review.canClose;
                button.onclick = () => this.recoverInterruptedDm(hold);
                item.append(' ', button);
              }
            }
            deferred.append(item);
          }
          if (!deferred.children.length) deferred.textContent =
            'No deferred private replies.';
          const dmReactionActivity = document.getElementById('pp-dm-reaction-activity');
          dmReactionActivity.replaceChildren();
          document.getElementById('pp-dm-reaction-count').textContent =
            (data.dmReactions || []).filter(r => r.state === 'uncertain' ||
              r.state === 'sending').length + ' need review';
          for (const reaction of data.dmReactions || []) {
            const item = document.createElement('li');
            item.textContent = reaction.state + ' · ' + reaction.emoji +
              ' · chat ' + reaction.chatId + ' · message #' +
              reaction.telegramMessageId + ' · ' +
              (reaction.finishedAt || reaction.createdAt) +
              (reaction.reason ? ' · ' + reaction.reason : '');
            if (reaction.state === 'uncertain' || reaction.state === 'sending') {
              for (const [outcome, label] of [['sent', 'Mark observed'],
                ['failed', 'Skip unconfirmed']]) {
                const button = document.createElement('button');
                button.type = 'button'; button.textContent = label;
                button.onclick = () => this.reconcileReaction(
                  reaction.actionId, outcome, 'dm');
                item.append(' ', button);
              }
            }
            dmReactionActivity.append(item);
          }
          for (const chat of data.chats || []) {
            const binding = (data.bindings || []).find(b => b.chatId === chat.chatId);
            const row = document.createElement('p');
            row.textContent = chat.displayName + ' · human ID ' + chat.chatId +
              ' · ' + (binding?.enabled ? 'approved' : 'not approved') +
              (dmSafety?.primary?.accountId === chat.chatId ?
                ' · primary human (unrestricted rate)' :
                binding?.enabled ? ' · external DM limits' : '') +
              ' · controls above';
            contactList.append(row);
          }
          for (const contact of data.privateContacts || []) {
            const row = document.createElement('div');
            row.className = 'pp-chat pp-contact';
            row.dataset.chatId = contact.accountId;
            const summary = document.createElement('p');
            summary.textContent = (contact.label || contact.displayName) +
              ' · bot ID ' + contact.accountId + ' · ' + contact.state +
              (contact.username ? ' · @' + contact.username : '') +
              (contact.verified ? ' · identity verified' :
                ' · identity unverified') +
              (contact.routeBlocked ? ' · route mismatch; owner review needed' : '') +
              (contact.reachable ? ' · reachable' : ' · route unconfirmed');
            row.append(summary);
            const contactBinding = (data.bindings || []).find(b =>
              b.chatId === contact.accountId);
            if (contactBinding && !contactBinding.stale) {
              const lookup = document.createElement('p');
              lookup.className = 'settings-note';
              lookup.textContent = 'Psycheros conversation ID: ' +
                contactBinding.conversationId +
                ' · use this as conversation_id in conversation_peek, or search the title with query.';
              const openConversation = document.createElement('a');
              openConversation.href = '/c/' + encodeURIComponent(contactBinding.conversationId);
              openConversation.textContent = 'Open conversation';
              row.append(lookup, openConversation);
            }
            if (contact.state === 'approved' || contact.state === 'paused') {
              const actions = document.createElement('div');
              actions.className = 'pp-contact-actions';
              const label = document.createElement('label');
              label.textContent = 'Automatic replies ';
              const toggle = document.createElement('input');
              toggle.type = 'checkbox';
              toggle.checked = contact.state === 'approved';
              toggle.setAttribute('aria-label', 'Automatic replies for bot ' +
                contact.accountId);
              toggle.onchange = async () => {
                toggle.disabled = true;
                const saved = await this.privateContact(contact.accountId,
                  toggle.checked ? 'resume' : 'pause');
                if (!saved) { toggle.checked = !toggle.checked; toggle.disabled = false; }
              };
              label.append(toggle);
              const note = document.createElement('small');
              note.textContent = 'Off records messages without automatic replies.';
              actions.append(label, note);
              row.append(actions);
              const access = document.createElement('details');
              access.className = 'pp-contact-access';
              const accessLabel = document.createElement('summary');
              accessLabel.textContent = 'Contact access and revocation';
              const warning = document.createElement('p');
              warning.className = 'settings-note';
              warning.textContent = 'Revoking stops intake and sending. History remains.';
              const revoke = document.createElement('button');
              revoke.type = 'button'; revoke.textContent = 'Revoke contact';
              revoke.onclick = () => this.privateContact(contact.accountId, 'revoke');
              access.append(accessLabel, warning, revoke);
              row.append(access);
            }
            const fields = document.createElement('div');
            fields.className = 'pp-contact-fields';
            const label = document.createElement('input');
            label.className = 'settings-input';
            label.value = contact.label || '';
            label.setAttribute('aria-label', 'Friendly label for bot ' + contact.accountId);
            const notes = document.createElement('input');
            notes.className = 'settings-input';
            notes.value = contact.notes || '';
            notes.setAttribute('aria-label', 'Owner notes for bot ' + contact.accountId);
            const save = document.createElement('button');
            save.type = 'button';
            save.textContent = 'Save label and notes';
            save.onclick = () => this.privateContact(contact.accountId, 'update',
              { label: label.value, notes: notes.value });
            fields.append(label, notes);
            row.append(fields, save);
            const binding = (data.bindings || []).find(b => b.chatId === contact.accountId);
            if (binding?.enabled && !binding.stale) {
              const details = document.createElement('details');
              const heading = document.createElement('summary');
              heading.textContent = 'Instructions for this DM';
              const guidance = document.createElement('textarea');
              guidance.className = 'settings-input pp-dm-guidance-text';
              guidance.maxLength = 2000;
              guidance.rows = 3;
              guidance.value = (data.dmInstructions || []).find(g =>
                g.chatId === contact.accountId)?.text || '';
              const saveGuidance = document.createElement('button');
              saveGuidance.type = 'button';
              saveGuidance.textContent = 'Save DM guidance';
              saveGuidance.onclick = () => this.saveDmGuidance(saveGuidance);
              const guidanceStatus = document.createElement('span');
              guidanceStatus.className = 'pp-dm-guidance-status';
              guidanceStatus.setAttribute('role', 'status');
              details.append(heading, guidance, saveGuidance, guidanceStatus);
              row.append(details);
            }
            if (!contact.verified) {
              const route = document.createElement('input');
              route.className = 'settings-input';
              route.value = contact.username ? '@' + contact.username : '';
              route.setAttribute('aria-label', 'Unverified username route for bot ' +
                contact.accountId);
              const saveRoute = document.createElement('button');
              saveRoute.type = 'button';
              saveRoute.textContent = 'Save corrected route';
              saveRoute.onclick = () => this.privateContact(contact.accountId,
                'route', { username: route.value });
              row.append(route, saveRoute);
            }
            contactList.append(row);
          }
          for (const pending of data.outboundPending || []) {
            const row = document.createElement('div');
            row.className = 'pp-chat';
            const summary = document.createElement('p');
            summary.textContent = 'Held outbound text for bot ID ' +
              pending.accountId + ' · ' + pending.state +
              ' · no companion text has been sent while verification is pending';
            const discard = document.createElement('button');
            discard.type = 'button';
            discard.textContent = 'Discard held text';
            discard.onclick = () => this.privateContact(pending.accountId,
              'discard-held');
            row.append(summary, discard);
            contactList.append(row);
          }
          const probeActivity = document.getElementById('pp-probe-activity');
          probeActivity.replaceChildren();
          for (const probe of data.probeActivity || []) {
            const row = document.createElement('li');
            row.textContent = 'Verification #' + probe.sequence + ' · ' +
              probe.username + ' · expected ID ' + probe.expectedChatId +
              ' · ' + probe.state + (probe.acceptedChatId
                ? ' · Telegram returned ID ' + probe.acceptedChatId :
                ' · no accepted ID recorded');
            probeActivity.append(row);
          }
          if (!probeActivity.children.length) probeActivity.textContent =
            'No first-contact verification attempts.';
          if (!contactList.children.length) contactList.textContent =
            'No approved bot contacts. Existing human DM settings are above.';
          for (const knock of data.pendingKnocks || []) {
            const row = document.createElement('div');
            row.className = 'pp-chat';
            const summary = document.createElement('p');
            summary.textContent = knock.senderName + ' · bot ID ' +
              knock.accountId + (knock.username ? ' · @' + knock.username : '') +
              ' · ' + knock.state + ' · ' +
              new Date(knock.sentAt * 1000).toLocaleString();
            const preview = document.createElement('blockquote');
            preview.textContent = knock.text;
            row.append(summary, preview);
            for (const action of ['approve', 'reject']) {
              if (knock.state === 'releasing' && action === 'reject') continue;
              const button = document.createElement('button');
              button.type = 'button';
              button.textContent = action === 'approve' && knock.state === 'releasing'
                ? 'Continue approval' : action[0].toUpperCase() + action.slice(1);
              button.onclick = () => this.privateContact(knock.accountId, action);
              row.append(button);
            }
            knockList.append(row);
          }
          if (!knockList.children.length) knockList.textContent =
            'No pending bot contact requests.';
          const safety = data.groupSafety;
          document.getElementById('pp-sender-hourly').value = safety?.config?.senderHourlyLimit ?? 12;
          document.getElementById('pp-installation-hourly').value = safety?.config?.installationHourlyLimit ?? 60;
          document.getElementById('pp-outbound-hourly').value = safety?.config?.outboundSegmentsHourlyLimit ?? 120;
          document.getElementById('pp-reaction-hourly').value = safety?.config?.reactionHourlyLimit ?? 30;
          document.getElementById('pp-group-safety-status').textContent = safety
            ? safety.installationAttempts + '/' + safety.config.installationHourlyLimit +
              ' turns · ' + safety.outboundSegments + '/' +
              safety.config.outboundSegmentsHourlyLimit + ' text segments · ' +
              safety.reactionAttempts + '/' + safety.config.reactionHourlyLimit + ' reactions this hour · ' +
              (safety.holds.length + safety.outputHolds.length) + ' recent holds'
            : 'configure a bot first';
          const holds = document.getElementById('pp-group-turn-holds');
          holds.replaceChildren();
          for (const hold of safety?.holds || []) {
            const item = document.createElement('li');
            item.textContent = new Date(hold.at).toLocaleString() + ' · chat ' + hold.chatId +
              (hold.topicId ? ' topic ' + hold.topicId : '') + ' · sender ' +
              hold.senderId + ' · ' + hold.reason + ' hourly limit';
            holds.append(item);
          }
          if (!holds.children.length) {
            const item = document.createElement('li');
            item.textContent = 'No automatic turns held by the hourly limits.';
            holds.append(item);
          }
          const outputHolds = document.getElementById('pp-group-output-holds');
          outputHolds.replaceChildren();
          for (const hold of safety?.outputHolds || []) {
            const item = document.createElement('li');
            item.textContent = 'Held output #' + hold.sequence + ' · chat ' + hold.chatId +
              (hold.topicId ? ' topic ' + hold.topicId : '') + ' · ' + hold.segments +
              ' segments · ' + new Date(hold.at).toLocaleString() +
              ' · raise the limit or wait, then resume group output';
            outputHolds.append(item);
          }
          const reactionActivity = document.getElementById('pp-group-reaction-activity');
          reactionActivity.replaceChildren();
          document.getElementById('pp-group-reaction-summary').textContent =
            'Native reactions · ' + (data.reactions || []).filter(r =>
              r.state === 'uncertain' || r.state === 'sending').length +
              ' need review · click to inspect';
          for (const reaction of data.reactions || []) {
            const item = document.createElement('li');
            item.textContent = reaction.state + ' · ' + reaction.emoji +
              ' · chat ' + reaction.chatId +
              (reaction.topicId ? ' topic ' + reaction.topicId : '') +
              ' · Telegram message #' + reaction.telegramMessageId +
              ' · ' + (reaction.finishedAt || reaction.createdAt) +
              (reaction.reason ? ' · ' + reaction.reason : '');
            if (reaction.state === 'uncertain' || reaction.state === 'sending') {
              const observed = document.createElement('button');
              observed.type = 'button';
              observed.textContent = 'Mark observed';
              observed.addEventListener('click', () =>
                this.reconcileReaction(reaction.actionId, 'sent'));
              const skipped = document.createElement('button');
              skipped.type = 'button';
              skipped.textContent = 'Skip unconfirmed';
              skipped.addEventListener('click', () =>
                this.reconcileReaction(reaction.actionId, 'failed'));
              item.append(' ', observed, ' ', skipped);
            }
            reactionActivity.append(item);
          }
          document.getElementById('pp-token-status').textContent = data.configured
            ? 'Bot token configured' + (data.active ? ' · bridge active' : ' · enable the plugin to start')
            : 'No bot token configured';
          const bridge = document.getElementById('pp-bridge-status');
          const transport = data.transport || {};
          bridge.textContent = data.active
            ? 'Bridge enabled · incoming ' + (transport.polling || 'unknown') +
              ' · outgoing ' + (transport.outbound || 'unknown')
            : 'Bridge disabled · no transport running';
          const activity = document.getElementById('pp-delivery-activity');
          activity.replaceChildren();
          const count = Number(data.issueCount || 0);
          document.getElementById('pp-delivery-summary').textContent =
            'Delivery activity · ' + count + ' need review · click to inspect';
          for (const delivery of data.activity || []) {
            const item = document.createElement('li');
            item.id = 'pp-dm-delivery-' + delivery.sequence;
            const details = document.createElement('details');
            const summary = document.createElement('summary');
            const label = {
              pending: 'Pending',
              sending: 'Sending · outcome may be uncertain after restart',
              sent: 'Confirmed delivered',
              failed: 'Failed · Telegram rejected',
              uncertain: 'Uncertain · check Telegram before recovery',
              skipped: 'Skipped',
            }[delivery.state] || delivery.state;
            summary.textContent = label + ' · ' +
              (delivery.attemptedAt
                ? 'attempted ' + new Date(delivery.attemptedAt).toLocaleString()
                : 'created ' + new Date(delivery.createdAt).toLocaleString());
            const description = document.createElement('p');
            description.textContent = 'Chat ' + delivery.chatId +
              (delivery.topicId ? ' · topic ' + delivery.topicId : '') +
              ' · delivery #' + delivery.sequence +
              ' · ' + (delivery.deliveryType || 'text') +
              ' · accepted parts ' + (delivery.acceptedParts ?? 0) +
              (delivery.finishedAt ? ' · resolved ' +
                new Date(delivery.finishedAt).toLocaleString() : '') +
              (delivery.failureKind ? ' · ' + delivery.failureKind : '') +
              (delivery.reason ? ' · ' + delivery.reason : '');
            details.append(summary, description);
            if (delivery.chatType === 'private' &&
              (delivery.state === 'uncertain' || delivery.state === 'failed')) {
              const explanation = document.createElement('p');
              explanation.textContent = 'Check the destination in Telegram first. Verified delivered records your confirmation; Skip after review closes this delivery without sending it. Neither action retries.';
              const reviewStatus = document.createElement('span');
              reviewStatus.setAttribute('role', 'status');
              for (const decision of ['confirmed', 'skip']) {
                if (decision === 'confirmed' && delivery.state === 'failed') continue;
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = decision === 'confirmed'
                  ? 'I verified it arrived' : 'Skip after review';
                button.onclick = () => this.reconcileDm(
                  delivery.sequence, delivery.chatId, decision, reviewStatus);
                details.append(button);
              }
              details.append(explanation, reviewStatus);
            }
            item.append(details);
            activity.append(item);
          }
          if (!data.activity?.length) {
            const item = document.createElement('li');
            item.textContent = 'No eligible deliveries recorded yet.';
            activity.append(item);
          }
          const pending = document.getElementById('pp-group-pending');
          const issues = document.getElementById('pp-group-issues');
          pending.replaceChildren();
          issues.replaceChildren();
          document.getElementById('pp-group-delivery-summary').textContent =
            'Group output · ' + (data.groupPending || []).length + ' pending · ' +
            (data.groupIssues || []).length + ' need review · click to inspect';
          for (const output of data.groupPending || []) {
            const row = document.createElement('li');
            const description = document.createElement('p');
            description.textContent = 'Chat ' + output.chatId +
              (output.topicId ? ' · topic ' + output.topicId : '') +
              ' · output #' + output.sequence + ' · ' + output.contentPreview;
            const picker = document.createElement('select');
            picker.className = 'settings-input';
            const normal = document.createElement('option');
            normal.value = '';
            normal.textContent = 'Send as ordinary group text';
            picker.append(normal);
            for (const target of (data.groupTargets || []).filter(t =>
              t.chatId === output.chatId && t.topicId === output.topicId)) {
              const option = document.createElement('option');
              option.value = target.messageId + ':' + target.partIndex;
              option.textContent = 'Reply to ' + target.label +
                ' · Telegram #' + target.telegramMessageId;
              picker.append(option);
            }
            picker.value = output.targetMessageId
              ? output.targetMessageId + ':' + output.targetPartIndex : '';
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = 'Save reply choice';
            const binding = (data.groupBindings || []).find(b =>
              b.chatId === output.chatId && b.topicId === output.topicId);
            button.disabled = !binding?.outboundPaused;
            button.onclick = () => this.saveReplyTarget(output.sequence, picker);
            row.append(description, picker, button);
            pending.append(row);
          }
          if (!pending.children.length) {
            const item = document.createElement('li');
            item.textContent = 'No pending group output.';
            pending.append(item);
          }
          for (const issue of data.groupIssues || []) {
            const row = document.createElement('li');
            const detail = (data.activity || []).find(a => a.sequence === issue.sequence);
            const description = document.createElement('p');
            description.textContent = 'Review output #' + issue.sequence +
              ' · chat ' + issue.chatId +
              (issue.topicId ? ' · topic ' + issue.topicId : '') +
              ' · ' + issue.contentPreview +
              (detail?.reason ? ' · ' + detail.reason : '') +
              (detail?.attemptedAt ? ' · attempted ' +
                new Date(detail.attemptedAt).toLocaleString() : '');
            row.append(description);
            if (issue.state === 'uncertain') for (const decision of ['confirmed', 'skip']) {
              const button = document.createElement('button');
              button.type = 'button';
              button.textContent = decision === 'confirmed'
                ? 'I verified it arrived' : 'Skip after review';
              button.onclick = () => this.reconcileGroup(issue.sequence, decision);
              row.append(button);
            }
            issues.append(row);
          }
          if (!issues.children.length) {
            const item = document.createElement('li');
            item.textContent = 'No group deliveries need review.';
            issues.append(item);
          }
          const error = document.getElementById('pp-settings-error');
          if (error) error.textContent = transport.lastError
            ? 'Last transport error (' +
              new Date(transport.lastErrorAt).toLocaleString() + '): ' +
              transport.lastError
            : (data.failure || '');
          for (const binding of data.bindings || []) {
            if (binding.botId !== data.botId ||
              [...root.querySelectorAll('.pp-chat')].some(row =>
                row.dataset.botId === binding.botId && row.dataset.chatId === binding.chatId)) continue;
            const row = document.getElementById('pp-bound-dm-template').content.firstElementChild.cloneNode(true);
            row.dataset.botId = binding.botId;
            row.dataset.chatId = binding.chatId;
            row.dataset.title = 'Telegram DM · ' + binding.chatId;
            row.querySelector('strong').textContent = 'Telegram chat ' + binding.chatId;
            row.querySelector('.pp-chat-id').textContent = 'Chat ' + binding.chatId;
            row.querySelector('.pp-toggle').setAttribute('aria-label', 'Enable Telegram chat ' + binding.chatId);
            row.querySelector('.pp-mode').setAttribute('aria-label', 'Participation for Telegram chat ' + binding.chatId);
            root.querySelector('p.settings-note')?.remove();
            root.append(row);
          }
          for (const row of root.querySelectorAll('.pp-chat')) {
            row.hidden = row.dataset.botId !== data.botId;
            if (row.hidden) continue;
            const binding = data.bindings.find(b =>
              b.botId === row.dataset.botId && b.chatId === row.dataset.chatId);
            const reset = (data.dmResetStatus || []).find(s =>
              s.chatId === row.dataset.chatId)?.status;
            const blockers = row.querySelector('.pp-reset-blockers');
            blockers.replaceChildren();
            if (binding && reset) {
              const reasons = [
                [reset.runningTurns, 'running generation or turn'],
                [reset.uncertainTurns, 'uncertain turn completion'],
                [reset.unclaimedInputs, 'unclaimed incoming message'],
                [reset.unsentOutputs, 'unsent public output'],
                [reset.sendingDeliveries, 'sending delivery'],
                [reset.uncertainDeliveries, 'uncertain delivery'],
              ].filter(([count]) => count > 0);
              if (reasons.length) {
                blockers.textContent = 'Reset blocked: ' + reasons.map(([count, name]) =>
                  count + ' ' + name + (count === 1 ? '' : 's')).join('; ') + '. ';
                if (reset.uncertainDeliveries) {
                  const link = document.createElement('a');
                  const issue = (data.activity || []).find(a => a.chatId === row.dataset.chatId &&
                    (a.state === 'uncertain' || a.state === 'failed') &&
                    a.chatType === 'private');
                  link.href = issue ? '#pp-dm-delivery-' + issue.sequence : '#pp-delivery-activity';
                  link.textContent = 'Review held delivery';
                  blockers.append(link);
                }
              } else if (reset.stale) {
                blockers.textContent = 'Deleted conversation; a fresh context can restore this authorized DM.';
              } else {
                blockers.textContent = 'No outstanding reset blockers reported.';
              }
            } else if (binding) {
              blockers.textContent = 'Reset status unavailable; the server will check safety before changing the binding.';
            }
            const toggle = row.querySelector('.pp-toggle');
            const mode = row.querySelector('.pp-mode');
            const select = row.querySelector('.pp-conversation');
            const status = row.querySelector('.pp-chat-status');
            const open = row.querySelector('.pp-open');
            const conversationId = row.querySelector('.pp-conversation-id');
            row.querySelector('.pp-reset-dm').disabled = !data.active || !binding;
            row.querySelector('.pp-request-actions').hidden = !!binding || !data.active;
            row.querySelector('.pp-dm-guidance-save').disabled = !data.active || !binding?.enabled || binding?.stale === true;
            row.querySelector('.pp-dm-guidance-text').value =
              (data.dmInstructions || []).find(g => g.chatId === row.dataset.chatId)?.text || '';
            if (binding) row.dataset.conversationId = binding.conversationId;
            row.dataset.stale = binding?.stale === true ? 'true' : 'false';
            conversationId.hidden = !binding || binding.stale;
            if (binding && !binding.stale) conversationId.textContent =
              'Psycheros conversation ID: ' + binding.conversationId +
              ' · use this as conversation_id in conversation_peek, or search the title with query.';
            toggle.checked = binding?.enabled === true;
            toggle.disabled = !data.active || binding?.stale === true;
            mode.value = binding?.participation || 'observe-only';
            mode.disabled = !data.active || !binding || binding.stale;
            select.replaceChildren();
            const fresh = document.createElement('option');
            fresh.value = '';
            fresh.textContent = 'Create a new Psycheros conversation';
            select.append(fresh);
            if (!binding) {
              for (const conversation of data.conversations) {
                const option = document.createElement('option');
                option.value = conversation.id;
                option.textContent = conversation.title;
                select.append(option);
              }
              select.disabled = !data.active;
              status.textContent = data.active ? 'Off · no conversation assigned' : 'Enable the plugin to manage chats';
              open.hidden = true;
            } else {
              fresh.textContent = 'Create a fresh Psycheros conversation';
              for (const conversation of data.conversations || []) {
                if (conversation.id === binding.conversationId ||
                  (data.bindings || []).some(b => b.conversationId === conversation.id) ||
                  (data.groupBindings || []).some(b => b.conversationId === conversation.id)) continue;
                const option = document.createElement('option');
                option.value = conversation.id;
                option.textContent = conversation.title;
                select.append(option);
              }
              select.disabled = !data.active;
              status.textContent = binding.stale
                ? 'Conversation was deleted · recovery needed'
                : binding.enabled ? 'On · ' + (binding.participation === 'active' ? 'replies allowed' : 'Observe Only') : 'Off · messages are ignored';
              open.hidden = binding.stale;
              if (!binding.stale) open.href = '/c/' + encodeURIComponent(binding.conversationId);
            }
          }
          const blocked = document.getElementById('pp-blocked-human-dms');
          blocked.replaceChildren();
          for (const item of data.blockedHumanDms || []) {
            const row = document.createElement('li');
            row.textContent = 'Account ' + item.chatId + ' ';
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = 'Unblock';
            button.onclick = () => this.humanDmRequest(item.chatId, 'unblock');
            row.append(button);
            blocked.append(row);
          }
          for (const row of document.querySelectorAll('#pp-group-list .pp-group')) {
            row.hidden = row.dataset.botId !== data.botId;
            if (row.hidden) continue;
            const binding = (data.groupBindings || []).find(b =>
              b.chatId === row.dataset.chatId && b.topicId === row.dataset.topicId);
            const discovered = (data.groups || []).find(g =>
              g.chatId === row.dataset.chatId && g.topicId === row.dataset.topicId);
            if (binding) row.dataset.conversationId = binding.conversationId;
            row.querySelector('.pp-reset-group').disabled = !data.active ||
              !binding?.enabled || binding?.stale === true ||
              binding?.needsReapproval === true || discovered?.unavailable === true;
            const toggle = row.querySelector('.pp-group-toggle');
            const select = row.querySelector('.pp-group-conversation');
            const status = row.querySelector('.pp-group-status');
            const open = row.querySelector('.pp-group-open');
            const pause = row.querySelector('.pp-group-pause');
            const policy = binding?.turnPolicy;
            const guidance = (data.groupInstructions || []).find(item =>
              item.chatId === row.dataset.chatId && item.topicId === row.dataset.topicId);
            row.querySelector('.pp-room-guidance-text').value = guidance?.text || '';
            row.querySelector('.pp-room-guidance-text').disabled = !binding?.enabled || binding?.stale === true;
            row.querySelector('.pp-room-guidance-save').disabled = !binding?.enabled || binding?.stale === true;
            row.querySelector('.pp-group-mode').value = policy?.mode || 'observe-only';
            row.querySelector('.pp-group-turn-pause').checked = policy?.paused === true;
            row.querySelector('.pp-group-bot-replies').checked = policy?.botReplies === true;
            const settling = row.querySelector('.pp-group-settling');
            const legacy = settling.querySelector('option[value="legacy"]');
            if (legacy) legacy.remove();
            const debounce = policy?.debounceMs ?? 0;
            const maximum = policy?.maxWaitMs ?? 0;
            row.dataset.legacyDebounce = debounce;
            row.dataset.legacyMaxWait = maximum;
            if (debounce === maximum && [0, 1000, 2000, 3000, 5000].includes(debounce)) {
              settling.value = String(debounce);
            } else {
              const option = document.createElement('option');
              option.value = 'legacy';
              option.textContent = 'Current legacy timing · ' + debounce +
                ' / ' + maximum + ' ms (choose a new setting to replace)';
              settling.append(option);
              settling.value = 'legacy';
            }
            for (const [selector, value] of [
              ['.pp-group-bot-cooldown', policy?.botCooldownMs ?? 5000],
              ['.pp-group-bot-budget', policy?.botBudget ?? 6],
            ]) row.querySelector(selector).value = value;
            for (const control of row.querySelectorAll('.pp-group-mode, .pp-group-turn-pause, .pp-group-bot-replies, .pp-group-settling, .pp-group-turn-limits input, .pp-group-turn-limits button')) {
              control.disabled = !data.active || !binding?.enabled || binding?.stale === true;
            }
            toggle.checked = binding?.enabled === true;
            pause.checked = binding?.outboundPaused === true;
            pause.disabled = !data.active || !binding?.enabled || binding?.stale === true;
            toggle.disabled = !data.active || binding?.stale === true || discovered?.unavailable === true;
            row.querySelector('.pp-group-save').disabled = !data.active || !binding?.enabled || discovered?.unavailable === true;
            row.querySelector('.pp-group-reapproval').hidden = !binding?.needsReapproval;
            row.querySelector('.pp-group-reapproval input').checked = false;
            row.querySelector('.pp-blocked-humans').value = (binding?.blockedSenders || [])
              .filter(p => p.senderKind === 'human').map(p => p.senderId).join(', ');
            row.querySelector('.pp-blocked-bots').value = (binding?.blockedSenders || [])
              .filter(p => p.senderKind === 'bot').map(p => p.senderId).join(', ');
            select.replaceChildren();
            const fresh = document.createElement('option');
            fresh.value = '';
            fresh.textContent = binding?.title || 'Create a new Psycheros conversation';
            select.append(fresh);
            if (!binding) for (const conversation of data.conversations || []) {
              const option = document.createElement('option');
              option.value = conversation.id;
              option.textContent = conversation.title;
              select.append(option);
            }
            select.disabled = !data.active || !!binding;
            status.textContent = binding?.stale ? 'Conversation deleted · recovery needed'
              : discovered?.unavailable ? 'Unavailable · wait for a new room/topic update, then review and re-enable'
              : binding?.needsReapproval ? 'Off · reapprove for all non-blocked room members before intake resumes'
              : binding?.enabled ? 'Enabled · ' + (policy?.mode === 'observe-only'
                ? 'Observe Only' : policy?.paused ? 'automatic replies paused'
                : policy?.mode === 'mention-reply' ? 'direct replies only'
                : 'Active group replies') +
                (policy?.botReplies ? ' · bot triggers allowed' : '') +
                (policy?.botAttempts >= policy?.botBudget ? ' · bot budget exhausted' : '') +
                (binding.outboundPaused ? ' · outbound paused' : '')
              : 'Off · no group messages enter context or leave Psycheros';
            open.hidden = !binding || binding.stale;
            if (!open.hidden) open.href = '/c/' + encodeURIComponent(binding.conversationId);
          }
        } catch (error) {
          const note = document.getElementById('pp-settings-error');
          if (note) note.textContent = error.message;
        }
      },
      async saveToken() {
        const input = document.getElementById('pp-token');
        const status = document.getElementById('pp-token-status');
        if (!input.value) return;
        try {
          const response = await fetch('/api/plugins/psychopomp/token', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: input.value }),
          });
          input.value = '';
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save token');
          await this.load();
        } catch (error) {
          input.value = '';
          status.textContent = error.message;
        }
      },
      async toggle(input) {
        const row = input.closest('.pp-chat');
        const status = row.querySelector('.pp-chat-status');
        const enabled = input.checked;
        input.disabled = true;
        status.textContent = 'Saving…';
        try {
          const selected = row.querySelector('.pp-conversation').value;
          const response = await fetch('/api/plugins/psychopomp/chats', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chatId: row.dataset.chatId,
              enabled,
              ...(enabled && selected ? { existingConversationId: selected } : {}),
            }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save chat');
          await this.load();
        } catch (error) {
          input.checked = !enabled;
          input.disabled = false;
          status.textContent = error.message;
        }
      },
      async humanDmRequest(input, action) {
        const chatId = typeof input === 'string' ? input :
          input.closest('.pp-chat').dataset.chatId;
        if (action === 'block' && !confirm('Block Psychopomp intake from account ' +
          chatId + ' for this bot? This does not block the account on Telegram.')) return;
        const status = document.getElementById('pp-settings-error');
        try {
          const response = await fetch('/api/plugins/psychopomp/human-dm-request', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId, action }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not update request');
          if (typeof input !== 'string') input.closest('.pp-chat').remove();
          await this.load();
        } catch (error) { status.textContent = error.message; }
      },
      async saveGroup(input) {
        const row = input.closest('.pp-group');
        const status = row.querySelector('.pp-group-status');
        const toggle = row.querySelector('.pp-group-toggle');
        const changedToggle = input === toggle;
        input.disabled = true;
        status.textContent = 'Saving…';
        try {
          if (toggle.checked && !row.querySelector('.pp-group-reapproval').hidden &&
              !row.querySelector('.pp-group-reapproval input').checked) {
            throw new Error('Confirm the wider room policy before reapproving');
          }
          const ids = (selector) => row.querySelector(selector).value.trim()
            .split(/[,\\s]+/).filter(Boolean);
          const selected = row.querySelector('.pp-group-conversation').value;
          const response = await fetch('/api/plugins/psychopomp/groups', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId: row.dataset.chatId,
              topicId: row.dataset.topicId, enabled: toggle.checked,
              authorizationModel: 'room-blocklist-v2',
              blockedHumanIds: ids('.pp-blocked-humans'),
              blockedBotIds: ids('.pp-blocked-bots'),
              acknowledgeAudienceChange: row.querySelector('.pp-group-reapproval input').checked,
              ...(selected ? { existingConversationId: selected } : {}),
            }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save group');
          await this.load();
        } catch (error) {
          if (changedToggle) toggle.checked = !toggle.checked;
          input.disabled = false;
          status.textContent = error.message;
        }
      },
      async pauseGroup(input) {
        const row = input.closest('.pp-group');
        const paused = input.checked;
        input.disabled = true;
        try {
          const response = await fetch('/api/plugins/psychopomp/group-outbound', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId: row.dataset.chatId,
              topicId: row.dataset.topicId, paused }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not pause group sends');
          await this.load();
        } catch (error) {
          input.checked = !paused;
          input.disabled = false;
          document.getElementById('pp-settings-error').textContent = error.message;
        }
      },
      async saveGroupTurnPolicy(input) {
        const row = input.closest('.pp-group');
        const status = row.querySelector('.pp-group-status');
        input.disabled = true;
        try {
          const settling = row.querySelector('.pp-group-settling').value;
          const debounce = settling === 'legacy'
            ? Number(row.dataset.legacyDebounce) : Number(settling);
          const maximum = settling === 'legacy'
            ? Number(row.dataset.legacyMaxWait) : Number(settling);
          const response = await fetch('/api/plugins/psychopomp/group-turn-policy', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId: row.dataset.chatId,
              topicId: row.dataset.topicId,
              mode: row.querySelector('.pp-group-mode').value,
              paused: row.querySelector('.pp-group-turn-pause').checked,
              botReplies: row.querySelector('.pp-group-bot-replies').checked,
              debounceMs: debounce,
              maxWaitMs: maximum,
              botCooldownMs: Number(row.querySelector('.pp-group-bot-cooldown').value),
              botBudget: Number(row.querySelector('.pp-group-bot-budget').value),
            }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save group participation');
          await this.load();
        } catch (error) {
          input.disabled = false;
          status.textContent = error.message;
        }
      },
      async saveRoomGuidance(button) {
        const row = button.closest('.pp-group');
        const status = row.querySelector('.pp-room-guidance-status');
        status.textContent = 'Saving…';
        try {
          const response = await fetch('/api/plugins/psychopomp/group-instructions', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId: row.dataset.chatId,
              topicId: row.dataset.topicId,
              text: row.querySelector('.pp-room-guidance-text').value }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save room guidance');
          await this.load();
          status.textContent = 'Room guidance saved';
        } catch (error) {
          status.textContent = error.message;
        }
      },
      async saveDmGuidance(button) {
        const row = button.closest('.pp-chat');
        const status = row.querySelector('.pp-dm-guidance-status');
        status.textContent = 'Saving…';
        try {
          const response = await fetch('/api/plugins/psychopomp/dm-instructions', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId: row.dataset.chatId,
              text: row.querySelector('.pp-dm-guidance-text').value }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save DM guidance');
          status.textContent = 'DM guidance saved';
        } catch (error) { status.textContent = error.message; }
      },
      async discardDeferredDm(chatId, expectedConversationId) {
        if (!confirm('Discard this pending automatic reply? Recorded messages and conversation history remain. New incoming messages may still receive replies.')) return;
        const status = document.getElementById('pp-dm-safety-status');
        try {
          const response = await fetch('/api/plugins/psychopomp/discard-deferred-dm', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId, expectedConversationId }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not discard pending reply');
          await this.load();
          status.textContent = result.discarded ? 'Pending reply discarded' : 'No pending reply remained';
        } catch (error) { status.textContent = error.message; }
      },
      async recoverInterruptedDm(hold) {
        const status = document.getElementById('pp-dm-turn-review-status');
        if (!confirm('I reviewed the original conversation, possible tool effects, and delivery journal. Close that old turn without rerunning it, retain all messages and receipts, and allow one reply opportunity for the latest recorded input?')) {
          status.textContent = 'Review cancelled; the held turn is unchanged.';
          return;
        }
        status.textContent = 'Recording private turn review…';
        try {
          const response = await fetch('/api/plugins/psychopomp/reconcile-dm-turn', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId: hold.chatId,
              expectedConversationId: hold.conversationId,
              messageId: hold.messageId, latestMessageId: hold.latestMessageId,
              reviewed: true }),
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(result.error ||
            'Server refused private turn review (HTTP ' + response.status + ')');
          await this.load();
          status.textContent = result.pending
            ? 'Old turn closed. One latest-input reply is eligible when authorized; earlier messages remain in history.'
            : 'Old turn closed. No later input needs a reply.';
        } catch (error) { status.textContent = error.message; }
      },
      async resetDm(button) {
        const row = button.closest('.pp-chat');
        const status = row.querySelector('.pp-reset-status');
        let submitted = false;
        try {
          const selected = row.querySelector('.pp-conversation');
          const existingConversationId = row.dataset.resetRequestId
            ? (row.dataset.resetSelectedConversationId || undefined)
            : (selected.value || undefined);
          const destination = existingConversationId
            ? 'the selected existing conversation' : 'a fresh conversation';
          if (!confirm((row.dataset.resetRequestId
            ? 'Retry the previous request for ' : 'Use ') + destination +
            ' for future messages in this DM? ' +
            'This enables the DM and keeps its participation mode. The old conversation, ' +
            'history, receipts and memories remain; old output is not resent.')) {
            status.textContent = 'Change cancelled; the binding is unchanged.';
            return;
          }
          if (!row.dataset.resetRequestId) {
            const bytes = new Uint8Array(16);
            crypto.getRandomValues(bytes);
            bytes[6] = (bytes[6] & 15) | 64;
            bytes[8] = (bytes[8] & 63) | 128;
            const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
            row.dataset.resetRequestId = [hex.slice(0,8), hex.slice(8,12),
              hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-');
            row.dataset.resetExpectedConversationId = row.dataset.conversationId;
            row.dataset.resetSelectedConversationId = existingConversationId || '';
          }
          const previousWasStale = row.dataset.stale === 'true';
          button.disabled = true;
          status.textContent = 'Changing DM conversation…';
          submitted = true;
          const response = await fetch('/api/plugins/psychopomp/reset-dm', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId: row.dataset.chatId,
              expectedConversationId: row.dataset.resetExpectedConversationId,
              requestId: row.dataset.resetRequestId,
              ...(row.dataset.resetSelectedConversationId
                ? { existingConversationId: row.dataset.resetSelectedConversationId }
                : {}) }),
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok) {
            delete row.dataset.resetRequestId;
            delete row.dataset.resetExpectedConversationId;
            delete row.dataset.resetSelectedConversationId;
            status.textContent = 'Server refused reset (HTTP ' + response.status + '): ' +
              (result.error || 'Could not reset DM context');
            await this.load().catch(() => {});
            return;
          }
          delete row.dataset.resetRequestId;
          delete row.dataset.resetExpectedConversationId;
          delete row.dataset.resetSelectedConversationId;
          await this.load().catch(() => {});
          const old = row.querySelector('.pp-previous');
          old.hidden = previousWasStale;
          if (!old.hidden) old.href = '/c/' + encodeURIComponent(result.previousConversationId);
          status.textContent = 'DM enabled in the selected conversation. Previous history retained.';
        } catch (error) {
          status.textContent = submitted
            ? 'Could not confirm the reset: ' + error.message +
              '. The original request ID is retained for a safe retry.'
            : 'Client-side reset error before submission: ' + error.message;
          await this.load().catch(() => {});
        } finally {
          button.disabled = false;
        }
      },
      async resetGroup(button) {
        const row = button.closest('.pp-group');
        const topic = row.dataset.topicId;
        const target = topic ? 'topic ' + topic + ' in this group' : 'this whole group';
        if (!confirm('Reset the active context for ' + target + '? Future messages will use a fresh Psycheros conversation. Previous history and long-term memories remain; approvals, delivery state, and safety limits stay in place.')) return;
        const status = row.querySelector('.pp-group-reset-status');
        row.dataset.resetRequestId ||= crypto.randomUUID();
        row.dataset.resetExpectedConversationId ||= row.dataset.conversationId;
        button.disabled = true;
        status.textContent = 'Resetting active group context…';
        try {
          const response = await fetch('/api/plugins/psychopomp/reset-group', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId: row.dataset.chatId,
              topicId: row.dataset.topicId,
              expectedConversationId: row.dataset.resetExpectedConversationId,
              requestId: row.dataset.resetRequestId }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not reset group context');
          delete row.dataset.resetRequestId;
          delete row.dataset.resetExpectedConversationId;
          await this.load();
          const old = row.querySelector('.pp-group-previous');
          old.href = '/c/' + encodeURIComponent(result.previousConversationId);
          old.hidden = false;
          status.textContent = 'Fresh active conversation created; previous conversation retained.';
        } catch (error) {
          status.textContent = error.message;
          await this.load().catch(() => {});
        }
      },
      async saveGroupSafety() {
        const status = document.getElementById('pp-group-safety-save-status');
        status.textContent = 'Saving…';
        try {
          const response = await fetch('/api/plugins/psychopomp/group-safety', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              senderHourlyLimit: Number(document.getElementById('pp-sender-hourly').value),
              installationHourlyLimit: Number(document.getElementById('pp-installation-hourly').value),
              outboundSegmentsHourlyLimit: Number(document.getElementById('pp-outbound-hourly').value),
              reactionHourlyLimit: Number(document.getElementById('pp-reaction-hourly').value),
            }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save safety limits');
          await this.load();
          status.textContent = 'Safety limits saved';
        } catch (error) {
          status.textContent = error.message;
        }
      },
      async savePrimaryHuman() {
        const status = document.getElementById('pp-primary-human-status');
        status.textContent = 'Saving…';
        try {
          const selected = document.getElementById('pp-primary-human').value;
          const response = await fetch('/api/plugins/psychopomp/primary-human', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ accountId: selected || null }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save primary human');
          await this.load(); status.textContent = 'Primary human saved';
        } catch (error) { status.textContent = error.message; }
      },
      async savePrivateSafety() {
        const status = document.getElementById('pp-dm-safety-status');
        status.textContent = 'Saving…';
        try {
          const response = await fetch('/api/plugins/psychopomp/private-dm-safety', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              senderHourlyLimit: Number(document.getElementById('pp-dm-sender-hourly').value),
              installationHourlyLimit: Number(document.getElementById('pp-dm-installation-hourly').value),
              outboundSegmentsHourlyLimit: Number(document.getElementById('pp-dm-outbound-hourly').value),
              reactionHourlyLimit: Number(document.getElementById('pp-dm-reaction-hourly').value),
            }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save external DM limits');
          await this.load(); status.textContent = 'External DM limits saved';
        } catch (error) { status.textContent = error.message; }
      },
      async reconcileReaction(actionId, outcome, kind = 'group') {
        try {
          const response = await fetch('/api/plugins/psychopomp/reaction-reconcile', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ actionId, outcome, kind }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not review reaction');
          await this.load();
        } catch (error) {
          document.getElementById('pp-settings-error').textContent = error.message;
        }
      },
      async saveReplyTarget(sequence, picker) {
        const [targetMessageId, partText] = picker.value.split(':');
        try {
          const response = await fetch('/api/plugins/psychopomp/group-reply-target', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sequence,
              targetMessageId: targetMessageId || null,
              partIndex: targetMessageId ? Number(partText) : 0 }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save reply target');
          await this.load();
        } catch (error) {
          document.getElementById('pp-settings-error').textContent = error.message;
        }
      },
      async reconcileDm(sequence, chatId, decision, status) {
        const meaning = decision === 'confirmed'
          ? 'I checked Telegram and verified that this delivery arrived.'
          : 'I reviewed this delivery and choose to close it without another send.';
        if (!confirm(meaning + ' This cannot be used to retry. Continue?')) {
          status.textContent = 'Review cancelled; delivery remains unchanged.';
          return;
        }
        status.textContent = 'Recording owner decision…';
        try {
          const response = await fetch('/api/plugins/psychopomp/dm-reconcile', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sequence, chatId, decision }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not review private delivery');
          status.textContent = result.reconciled
            ? 'Decision recorded; no message was sent.'
            : 'This decision was already recorded; no message was sent.';
          await this.load();
          document.getElementById('pp-delivery-review-status').textContent =
            status.textContent;
        } catch (error) {
          status.textContent = error.message;
          document.getElementById('pp-delivery-review-status').textContent =
            error.message;
        }
      },
      async reconcileGroup(sequence, decision) {
        try {
          const response = await fetch('/api/plugins/psychopomp/group-reconcile', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sequence, decision }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not reconcile delivery');
          await this.load();
        } catch (error) {
          document.getElementById('pp-settings-error').textContent = error.message;
        }
      },
      async setMode(input) {
        const row = input.closest('.pp-chat');
        const status = row.querySelector('.pp-chat-status');
        input.disabled = true;
        try {
          const response = await fetch('/api/plugins/psychopomp/mode', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chatId: row.dataset.chatId,
              participation: input.value }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not save mode');
          await this.load();
        } catch (error) {
          status.textContent = error.message;
          input.disabled = false;
        }
      },
    };
    PsychopompSettings.load();
  </script>`;
}
