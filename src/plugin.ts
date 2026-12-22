import { createDmHandler } from "./bridge.ts";
import {
  createTelegramTransport,
  splitTelegramText,
  TelegramApiError,
  telegramBotId,
  TelegramNotSentError,
} from "./telegram.ts";
import {
  createPsycherosHost,
  type PsycherosExternalConversationService,
} from "./psycheros.ts";
import { renderTelegramSettings } from "./settings.ts";
import { syncOutgoingOnce } from "./outbound.ts";
import {
  isBlockedHumanDm,
  markDiscoveredGroupUnavailable,
  rememberDiscoveredDm,
  rememberDiscoveredGroup,
} from "./discovery.ts";
import { filePollingProgress, type PollingProgress } from "./progress.ts";
import { createSettingsRoutes, TOKEN_KEY } from "./settings-routes.ts";
import type { TelegramText } from "./telegram.ts";
import { groupTurnLimits } from "./group-limits.ts";
import { roomInstructionsForTurn } from "./group-instructions.ts";
import { dmInstructionsForTurn } from "./dm-instructions.ts";
import {
  dmReactionTool,
  groupReactionTool,
  setReactionRuntime,
} from "./reactions.ts";
import { privateContacts } from "./private-contacts.ts";
import { privateDmPolicy } from "./private-dm-policy.ts";
import { sendTelegramDmTool, setSendDmRuntime } from "./send-dm-tool.ts";
import { voluntaryDestinations, destinationGuidance } from "./destinations.ts";
import {
  sendTelegramPhotoTool,
  setSendPhotoRuntime,
} from "./send-photo-tool.ts";
import {
  sendTelegramVoiceTool,
  setSendVoiceRuntime,
} from "./send-voice-tool.ts";

interface DevelopmentRuntime {
  participation: "observe-only";
  token?: string;
  request: typeof fetch;
  reportFailure: (error: unknown) => void;
  /** Synthetic opt-in until real transport configuration is reviewed. */
  outbound?: boolean;
  progress?: PollingProgress;
  sendIntervalMs?: number;
  pollRetryMs?: number;
}

// The synthetic request seam keeps the plugin offline until transport setup is reviewed.
export interface PluginServices {
  statePath: string;
  externalConversations?: PsycherosExternalConversationService;
  psychopompDevelopment?: DevelopmentRuntime;
  env?: { get(name: string): string | undefined };
  writeSecret?: (name: string, value: string) => Promise<void>;
  readSecrets?: () => Promise<Record<string, string>>;
}

let run: { controller: AbortController; done: Promise<void> } | undefined;
let promptServices: PluginServices | undefined;
let lastFailure: string | undefined;
export interface BridgeStatus {
  polling: "idle" | "starting" | "running" | "reconnecting" | "stopped";
  outbound: "idle" | "running" | "reconnecting" | "needs-review" | "stopped";
  lastError?: string;
  lastErrorAt?: string;
}
let status: BridgeStatus = { polling: "idle", outbound: "idle" };

export function getLastFailure(): string | undefined {
  return lastFailure;
}

export function getBridgeStatus(): BridgeStatus {
  return { ...status };
}

function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** Shared by the live poller and synthetic transport tests. */
export function createIncomingHandler(
  services: PluginServices,
  botId: string,
  loadPhoto?: (
    photo: NonNullable<TelegramText["photo"]>,
  ) => Promise<NonNullable<TelegramText["photo"]>>,
  loadVoice?: (
    voice: NonNullable<TelegramText["voice"]>,
  ) => Promise<NonNullable<TelegramText["voice"]>>,
): (message: TelegramText) => Promise<void> {
  if (!services.externalConversations) {
    throw new Error("Psychopomp needs the host external conversation service");
  }
  const handle = createDmHandler(
    createPsycherosHost(services.externalConversations),
  );
  const withPhoto = async (message: TelegramText): Promise<TelegramText> =>
    message.photo && loadPhoto
      ? {
        ...message,
        photo: await (async () => {
          const allowed = await services.externalConversations!
            .mayRecordTelegramPhoto?.({
              botId: message.botId,
              chatId: message.chatId,
              topicId: message.chatType ? message.topicId : undefined,
              senderId: message.senderId,
              senderKind: message.senderKind,
            });
          return allowed === false
            ? { ...message.photo!, failure: "unavailable" as const }
            : await loadPhoto(message.photo!);
        })(),
      }
      : message;
  const withVoice = async (message: TelegramText): Promise<TelegramText> =>
    message.voice && loadVoice
      ? {
        ...message,
        voice: await (async () => {
          const allowed = await services.externalConversations!
            .mayRecordTelegramPhoto?.({
              botId: message.botId,
              chatId: message.chatId,
              topicId: message.chatType ? message.topicId : undefined,
              senderId: message.senderId,
              senderKind: message.senderKind,
            });
          return allowed === false
            ? { ...message.voice!, failure: "unavailable" as const }
            : await loadVoice(message.voice!);
        })(),
      }
      : message;
  const withMedia = async (message: TelegramText) =>
    withVoice(await withPhoto(message));
  return async (message) => {
    if (message.chatType) {
      if (message.senderId === botId) return;
      await rememberDiscoveredGroup(services.statePath, message);
      await handle(await withMedia(message));
      return;
    }
    if (message.senderId !== message.chatId) return;
    if (message.senderIsBot) {
      await privateContacts(services.statePath).receive(
        message,
        async (botMessage, turnAllowed) => {
          const service = services.externalConversations!;
          botMessage = await withMedia(botMessage);
          let result = await service.recordTelegramDm({
            ...botMessage,
            ...(botMessage.photo ? { images: [botMessage.photo] } : {}),
            ...(botMessage.voice ? { voice: botMessage.voice } : {}),
          });
          if (
            result.reason === "unbound" && service.enableTelegramDm &&
            service.setTelegramDmParticipation
          ) {
            const key = { botId: botMessage.botId, chatId: botMessage.chatId };
            await service.enableTelegramDm(key, {
              title: `Telegram DM · ${botMessage.senderName}`,
            });
            await service.setTelegramDmParticipation(
              key,
              turnAllowed ? "active" : "observe-only",
            );
            // First approved contact can carry media before its binding exists.
            botMessage = await withMedia(botMessage);
            result = await service.recordTelegramDm({
              ...botMessage,
              ...(botMessage.photo ? { images: [botMessage.photo] } : {}),
              ...(botMessage.voice ? { voice: botMessage.voice } : {}),
            });
          }
          if (result.status === "ignored") {
            throw new Error(`Approved bot DM intake refused: ${result.reason}`);
          }
          if (
            turnAllowed && (result.status === "recorded" ||
              result.status === "duplicate")
          ) {
            const policy = privateDmPolicy(services.statePath);
            const decision = await policy.admit(
              botMessage.botId,
              botMessage.chatId,
              result.conversationId!,
              botMessage.messageId,
            );
            if (decision === "run") {
              await policy.dispatch(
                botMessage.botId,
                botMessage.chatId,
                botMessage.messageId,
                service,
              );
            }
          }
        },
      );
      return;
    }
    if (await isBlockedHumanDm(services.statePath, botId, message.chatId)) {
      return;
    }
    await rememberDiscoveredDm(services.statePath, message);
    const service = services.externalConversations!;
    const bindings =
      (await service.listTelegramDmSettings?.(botId))?.bindings ?? [];
    const bots =
      (await privateContacts(services.statePath).list(botId)).contacts;
    const humanIds = bindings.filter((b) =>
      b.enabled &&
      !bots.some((c) => c.accountId === b.chatId)
    ).map((b) => b.chatId);
    const policy = privateDmPolicy(services.statePath);
    if (await policy.exempt(botId, message.chatId, false, humanIds)) {
      await handle(await withMedia(message)); // Preserve the established primary-human path.
      return;
    }
    const prepared = await withMedia(message);
    const result = await service.recordTelegramDm({
      botId: message.botId,
      chatId: message.chatId,
      messageId: message.messageId,
      senderId: message.senderId,
      senderName: message.senderName,
      senderIsBot: message.senderIsBot,
      sentAt: message.sentAt,
      text: message.text,
      ...(prepared.photo ? { images: [prepared.photo] } : {}),
      ...(prepared.voice ? { voice: prepared.voice } : {}),
      replyToMessageId: message.replyToMessageId,
    });
    if (
      (result.status === "recorded" || result.status === "duplicate") &&
      result.conversationId
    ) {
      const decision = await policy.admit(
        botId,
        message.chatId,
        result.conversationId,
        message.messageId,
      );
      if (decision === "run") {
        await policy.dispatch(
          botId,
          message.chatId,
          message.messageId,
          service,
        );
      }
    }
  };
}

export function start(services: PluginServices): void {
  promptServices = services;
  const runtime = services.psychopompDevelopment;
  if (run) return;
  if (runtime && runtime.participation !== "observe-only") {
    throw new Error("Only observe-only intake is implemented");
  }
  const token = runtime?.token ?? services.env?.get(TOKEN_KEY);
  if (!token) return;
  if (!services.externalConversations) {
    throw new Error("Psychopomp needs the host external conversation service");
  }

  const controller = new AbortController();
  const signal = controller.signal;
  const transport = createTelegramTransport(token, runtime?.request ?? fetch, {
    sendIntervalMs: runtime?.sendIntervalMs,
  });
  setReactionRuntime({
    botId: transport.botId,
    statePath: services.statePath,
    signal,
    service: services.externalConversations,
    send: (chatId, messageId, emoji, actionSignal, beforeSend) =>
      transport.sendReaction(
        chatId,
        messageId,
        emoji,
        actionSignal,
        beforeSend,
      ),
  });
  setSendDmRuntime({
    botId: transport.botId,
    statePath: services.statePath,
    signal,
    service: services.externalConversations,
  });
  setSendPhotoRuntime({
    botId: transport.botId,
    signal,
    service: services.externalConversations,
  });
  setSendVoiceRuntime({
    botId: transport.botId,
    signal,
    service: services.externalConversations,
  });
  const handle = createIncomingHandler(
    services,
    transport.botId,
    (photo) => transport.loadPhoto(photo, signal),
    (voice) => transport.loadVoice(voice, signal),
  );
  const outboundEnabled = runtime ? runtime.outbound === true : true;
  if (
    outboundEnabled &&
    (!services.externalConversations.claimTelegramDmDelivery ||
      !services.externalConversations.maySendTelegramDmDelivery ||
      !services.externalConversations.finishTelegramDmDelivery)
  ) throw new Error("Psychopomp needs host outbound delivery methods");
  const reportFailure = (message: string, error: unknown) => {
    lastFailure = message;
    status.lastError = message;
    status.lastErrorAt = new Date().toISOString();
    if (runtime?.reportFailure) runtime.reportFailure(error);
    else console.error(`[Psychopomp] ${message}`);
  };
  lastFailure = undefined;
  status = {
    polling: "starting",
    outbound: outboundEnabled ? "running" : "idle",
  };
  const progress = runtime?.progress ??
    (runtime?.token ? undefined : filePollingProgress(services.statePath));
  const done = (async () => {
    let failures = 0;
    let pausedBindingsReconciled = false;
    while (!signal.aborted) {
      status.polling = failures > 0 ? "reconnecting" : "starting";
      try {
        if (!pausedBindingsReconciled) {
          await privateContacts(services.statePath).reconcilePausedBindings(
            transport.botId,
            services.externalConversations!,
          );
          pausedBindingsReconciled = true;
        }
        await transport.poll(
          handle,
          signal,
          progress,
          () => {
            status.polling = "running";
            failures = 0;
          },
          async (control) => {
            if (!services.externalConversations!.suspendTelegramGroup) {
              throw new Error(
                "Psychopomp needs host group suspension capability",
              );
            }
            await services.externalConversations!.suspendTelegramGroup!(
              control.botId,
              control.chatId,
              control.topicId,
            );
            await markDiscoveredGroupUnavailable(
              services.statePath,
              control.botId,
              control.chatId,
              control.topicId,
            );
          },
        );
        if (!signal.aborted) throw new Error("Polling ended unexpectedly");
      } catch (error) {
        if (signal.aborted) break;
        if (
          error instanceof TelegramApiError &&
          (error.status === 409 || error.status === 401 ||
            error.status === 403)
        ) {
          status.polling = "stopped";
          status.outbound = "stopped";
          reportFailure(
            error.status === 409
              ? "Telegram polling conflict: another poller or webhook may be active"
              : `Telegram rejected bot access (HTTP ${error.status})`,
            error,
          );
          controller.abort();
          break;
        }
        status.polling = "reconnecting";
        reportFailure(
          error instanceof TelegramApiError
            ? `${error.message}; polling will retry`
            : "Incoming processing interrupted; polling will retry",
          error,
        );
        failures++;
        await waitForRetry(
          runtime?.pollRetryMs ??
            Math.min(30_000, 1_000 * 2 ** Math.min(failures - 1, 5)),
          signal,
        );
      }
    }
    if (signal.aborted) status.polling = "stopped";
  })();
  const outbound = outboundEnabled
    ? (async () => {
      let failures = 0;
      let preferGroup = false;
      let interruptedHeld = false;
      while (!signal.aborted) {
        try {
          if (!interruptedHeld) {
            await services.externalConversations!
              .holdInterruptedTelegramGroupDeliveries?.(transport.botId);
            interruptedHeld = true;
          }
          await privateContacts(services.statePath).reconcileProbes(
            transport.botId,
            services.externalConversations!,
          );
          const dm = async () => {
            const host = services.externalConversations!;
            let selectedSequence: number | undefined;
            if (host.peekTelegramDmDelivery) {
              const excluded: string[] = [];
              while (excluded.length <= 200) {
                const peek = await host.peekTelegramDmDelivery(
                  transport.botId,
                  excluded,
                );
                if (!peek) return "idle" as const;
                const bots = (await privateContacts(services.statePath)
                  .list(transport.botId)).contacts;
                const bindings = (await host.listTelegramDmSettings?.(
                  transport.botId,
                ))?.bindings ?? [];
                const humanIds = bindings.filter((b) =>
                  b.enabled &&
                  !bots.some((c) => c.accountId === b.chatId)
                )
                  .map((b) => b.chatId);
                const exempt = await privateDmPolicy(services.statePath).exempt(
                  transport.botId,
                  peek.chatId,
                  bots.some((c) => c.accountId === peek.chatId),
                  humanIds,
                );
                const admitted = exempt ||
                  await privateDmPolicy(services.statePath)
                    .reserveOutput(
                      transport.botId,
                      peek.sequence,
                      (peek.photoPath || peek.voicePath)
                        ? 1
                        : splitTelegramText(peek.content).length,
                    );
                if (admitted) {
                  selectedSequence = peek.sequence;
                  break;
                }
                excluded.push(peek.chatId);
              }
              if (selectedSequence === undefined) return "idle" as const;
            }
            return await syncOutgoingOnce(
              {
                claimTelegramDmDelivery: (id) =>
                  host.claimTelegramDmDelivery!(id, selectedSequence),
                maySendTelegramDmDelivery: (id, seq) =>
                  host.maySendTelegramDmDelivery!(id, seq),
                finishTelegramDmDelivery: (seq, state, reason) =>
                  host.finishTelegramDmDelivery!(seq, state, reason),
              },
              transport.botId,
              async (chatId, text, _topicId, item) => {
                const host = services.externalConversations!;
                const contacts = privateContacts(services.statePath);
                if (item?.probeUsername) {
                  if (
                    !await contacts.allowedProbe(
                      transport.botId,
                      chatId,
                      item.probeUsername,
                    )
                  ) {
                    throw new TelegramNotSentError(
                      "Contact probe authorization changed",
                    );
                  }
                  await transport.sendContactProbe(
                    item.probeUsername,
                    chatId,
                    signal,
                    {
                      beforeSend: () =>
                        contacts.allowedProbe(
                          transport.botId,
                          chatId,
                          item.probeUsername!,
                        ),
                      onAccepted: (messageId, acceptedChatId) =>
                        host.recordTelegramDmPart?.(
                          transport.botId,
                          item.sequence,
                          0,
                          messageId,
                          acceptedChatId,
                        ) ??
                          Promise.resolve(),
                    },
                  );
                  await contacts.reconcileProbes(transport.botId, host);
                  return;
                }
                if (!await contacts.allowedDelivery(transport.botId, chatId)) {
                  throw new TelegramNotSentError(
                    "Private contact authorization changed",
                  );
                }
                if (item?.voicePath) {
                  if (!host.readTelegramVoiceDelivery) {
                    throw new TelegramNotSentError(
                      "Host voice service unavailable",
                    );
                  }
                  const voice = await host.readTelegramVoiceDelivery(
                    transport.botId,
                    item.sequence,
                  );
                  await transport.sendVoice(
                    chatId,
                    "",
                    voice.bytes,
                    voice.durationMs,
                    signal,
                    {
                      replyToMessageId: item.replyToMessageId,
                      beforeSend: () =>
                        contacts.allowedDelivery(transport.botId, chatId),
                      onAccepted: (messageId, acceptedChatId) =>
                        host.recordTelegramDmPart?.(
                          transport.botId,
                          item.sequence,
                          0,
                          messageId,
                          acceptedChatId,
                        ) ?? Promise.resolve(),
                    },
                  );
                  return;
                }
                if (item?.photoPath) {
                  if (!host.readTelegramPhotoDelivery) {
                    throw new TelegramNotSentError(
                      "Host photo service unavailable",
                    );
                  }
                  const photo = await host.readTelegramPhotoDelivery(
                    transport.botId,
                    item.sequence,
                  );
                  await transport.sendPhoto(
                    chatId,
                    "",
                    photo.bytes,
                    photo.caption,
                    signal,
                    {
                      replyToMessageId: item.replyToMessageId,
                      beforeSend: () =>
                        contacts.allowedDelivery(
                          transport.botId,
                          chatId,
                        ),
                      onAccepted: (messageId, acceptedChatId) =>
                        host.recordTelegramDmPart?.(
                          transport.botId,
                          item.sequence,
                          0,
                          messageId,
                          acceptedChatId,
                        ) ??
                          Promise.resolve(),
                    },
                  );
                  return;
                }
                await transport.sendDmText(chatId, text, signal, {
                  beforePart: () =>
                    contacts.allowedDelivery(
                      transport.botId,
                      chatId,
                    ),
                  onAccepted: host.recordTelegramDmPart
                    ? (partIndex, messageId, acceptedChatId) =>
                      host.recordTelegramDmPart!(
                        transport.botId,
                        item!.sequence,
                        partIndex,
                        messageId,
                        acceptedChatId,
                      )
                    : undefined,
                });
              },
            );
          };
          const groups = async () => {
            const groupHost = services.externalConversations!;
            if (
              !groupHost.claimTelegramGroupDelivery ||
              !groupHost.maySendTelegramGroupDelivery ||
              !groupHost.recordTelegramGroupPart
            ) return "idle" as const;
            if (
              !groupHost.peekTelegramGroupDelivery ||
              !groupHost.setTelegramGroupOutboundPaused
            ) {
              throw new Error(
                "Compatible group output safety service unavailable",
              );
            }
            const peek = await groupHost.peekTelegramGroupDelivery(
              transport.botId,
            );
            if (peek) {
              const admitted = await groupTurnLimits(services.statePath)
                .reserveOutput({
                  botId: transport.botId,
                  chatId: peek.chatId,
                  topicId: peek.topicId,
                  sequence: peek.sequence,
                  segments: (peek.photoPath || peek.voicePath)
                    ? 1
                    : splitTelegramText(peek.content).length,
                });
              if (!admitted) {
                await groupHost.setTelegramGroupOutboundPaused({
                  botId: transport.botId,
                  chatId: peek.chatId,
                  topicId: peek.topicId,
                }, true);
                return "idle" as const;
              }
            }
            return await syncOutgoingOnce(
              {
                claimTelegramDmDelivery: async (id) => {
                  const claimed = await groupHost.claimTelegramGroupDelivery!(
                    id,
                  );
                  if (claimed && claimed.sequence !== peek?.sequence) {
                    await groupHost.finishTelegramDmDelivery!(
                      claimed.sequence,
                      "uncertain",
                      "Group output changed after capacity reservation; no send attempted",
                    );
                    return null;
                  }
                  return claimed;
                },
                maySendTelegramDmDelivery: (id, seq) =>
                  services.externalConversations!
                    .maySendTelegramGroupDelivery!(id, seq),
                finishTelegramDmDelivery: (seq, state, reason) =>
                  services.externalConversations!.finishTelegramDmDelivery!(
                    seq,
                    state,
                    reason,
                  ),
              },
              transport.botId,
              (chatId, text, topicId, item) => {
                if (!item) throw new Error("Missing group delivery receipt");
                if (item.voicePath) {
                  return (async () => {
                    if (!groupHost.readTelegramVoiceDelivery) {
                      throw new TelegramNotSentError(
                        "Host voice service unavailable",
                      );
                    }
                    const voice = await groupHost.readTelegramVoiceDelivery(
                      transport.botId,
                      item.sequence,
                    );
                    await transport.sendVoice(
                      chatId,
                      topicId ?? "",
                      voice.bytes,
                      voice.durationMs,
                      signal,
                      {
                        replyToMessageId: item.replyToMessageId,
                        beforeSend: () =>
                          groupHost.maySendTelegramGroupDelivery!(
                            transport.botId,
                            item.sequence,
                          ),
                        onAccepted: (messageId) =>
                          groupHost.recordTelegramGroupPart!(
                            transport.botId,
                            item.sequence,
                            0,
                            messageId,
                          ),
                      },
                    );
                  })();
                }
                if (item.photoPath) {
                  return (async () => {
                    if (!groupHost.readTelegramPhotoDelivery) {
                      throw new TelegramNotSentError(
                        "Host photo service unavailable",
                      );
                    }
                    const photo = await groupHost.readTelegramPhotoDelivery(
                      transport.botId,
                      item.sequence,
                    );
                    await transport.sendPhoto(
                      chatId,
                      topicId ?? "",
                      photo.bytes,
                      photo.caption,
                      signal,
                      {
                        replyToMessageId: item.replyToMessageId,
                        beforeSend: () =>
                          groupHost.maySendTelegramGroupDelivery!(
                            transport.botId,
                            item.sequence,
                          ),
                        onAccepted: (messageId) =>
                          groupHost.recordTelegramGroupPart!(
                            transport.botId,
                            item.sequence,
                            0,
                            messageId,
                          ),
                      },
                    );
                  })();
                }
                return transport.sendGroupText(
                  chatId,
                  topicId ?? "",
                  text,
                  signal,
                  {
                    replyToMessageId: item.replyToMessageId,
                    beforePart: () =>
                      services.externalConversations!
                        .maySendTelegramGroupDelivery!(
                          transport.botId,
                          item.sequence,
                        ),
                    onAccepted: (partIndex, telegramMessageId) =>
                      services.externalConversations!
                        .recordTelegramGroupPart!(
                          transport.botId,
                          item.sequence,
                          partIndex,
                          telegramMessageId,
                        ),
                  },
                );
              },
            );
          };
          let fromGroup = preferGroup;
          const first = preferGroup ? await groups() : await dm();
          if (first === "idle") fromGroup = !preferGroup;
          const result = first === "idle"
            ? (preferGroup ? await dm() : await groups())
            : first;
          preferGroup = !preferGroup;
          failures = 0;
          status.outbound = "running";
          if (result === "uncertain" || result === "failed") {
            status.outbound = "needs-review";
            const message = result === "failed"
              ? "Telegram rejected a reply; inspect delivery activity"
              : "Telegram reply outcome is uncertain; inspect delivery activity";
            reportFailure(message, new Error(message));
            if (fromGroup) continue;
            return;
          }
          if (result === "idle") {
            await waitForRetry(250, signal);
          }
        } catch (error) {
          if (signal.aborted) {
            break;
          }
          // A failed claim remains pending; a claimed row remains 'sending'
          // and cannot be claimed again. A retry therefore never resends it.
          status.outbound = "reconnecting";
          reportFailure(
            "Outgoing observer interrupted; retrying without resending claimed replies",
            error,
          );
          failures++;
          await waitForRetry(
            runtime?.pollRetryMs ??
              Math.min(30_000, 1_000 * 2 ** Math.min(failures - 1, 5)),
            signal,
          );
        }
      }
    })()
    : Promise.resolve();
  const groupTurns = services.externalConversations.runDueTelegramGroupTurn
    ? (async () => {
      while (!signal.aborted) {
        try {
          const result = await services.externalConversations!
            .runDueTelegramGroupTurn!(
              transport.botId,
              undefined,
              (claim) => groupTurnLimits(services.statePath).reserve(claim),
            );
          if (result === "uncertain") {
            reportFailure(
              "Group turn outcome needs review",
              new Error("Group turn uncertain"),
            );
          }
          await waitForRetry(result === "idle" ? 500 : 100, signal);
        } catch (error) {
          if (signal.aborted) break;
          reportFailure("Group turn scheduler interrupted; retrying", error);
          await waitForRetry(1000, signal);
        }
      }
    })()
    : Promise.resolve();
  const privateTurns = (async () => {
    while (!signal.aborted) {
      try {
        const result = await privateDmPolicy(services.statePath).runDue(
          transport.botId,
          services.externalConversations!,
          async (chatId) => {
            const bot = (await privateContacts(services.statePath)
              .list(transport.botId)).contacts.find((c) =>
                c.accountId === chatId
              );
            return !bot || bot.state === "approved";
          },
          async (chatId) => {
            const bots = (await privateContacts(services.statePath)
              .list(transport.botId)).contacts;
            const bindings = (await services.externalConversations!
              .listTelegramDmSettings?.(transport.botId))?.bindings ?? [];
            const humanIds = bindings.filter((b) =>
              b.enabled &&
              !bots.some((c) => c.accountId === b.chatId)
            ).map((b) => b.chatId);
            return await privateDmPolicy(services.statePath).exempt(
              transport.botId,
              chatId,
              bots.some((c) => c.accountId === chatId),
              humanIds,
            );
          },
        );
        if (result === "uncertain") {
          reportFailure(
            "Private DM turn outcome needs review",
            new Error("Private DM turn uncertain"),
          );
        }
        await waitForRetry(result === "idle" ? 500 : 100, signal);
      } catch (error) {
        if (signal.aborted) break;
        reportFailure("Private DM scheduler interrupted; retrying", error);
        await waitForRetry(1000, signal);
      }
    }
  })();
  run = {
    controller,
    done: Promise.all([done, outbound, groupTurns, privateTurns]).then(
      () => {},
    ),
  };
}

export async function stop(): Promise<void> {
  promptServices = undefined;
  const current = run;
  if (!current) return;
  current.controller.abort();
  try {
    await current.done;
  } finally {
    if (run === current) run = undefined;
    setReactionRuntime();
    setSendDmRuntime();
    setSendPhotoRuntime();
    setSendVoiceRuntime();
    status.polling = "stopped";
    if (status.outbound !== "needs-review") status.outbound = "stopped";
  }
}

export function settingsFragment(ctx: { statePath: string }): Promise<string> {
  return renderTelegramSettings(ctx.statePath);
}

export const routes = createSettingsRoutes(
  async (services) => {
    await stop();
    start(services);
  },
  getLastFailure,
  getBridgeStatus,
);

export const tools = [
  groupReactionTool,
  dmReactionTool,
  sendTelegramDmTool,
  sendTelegramPhotoTool,
  sendTelegramVoiceTool,
];

export const promptHooks = [{
  name: "telegram-room-guidance",
  maxChars: 6500,
  async run(context: { conversationId: string }): Promise<string | undefined> {
    const services = promptServices;
    if (!services?.externalConversations) return;
    const token = services.psychopompDevelopment?.token ??
      services.env?.get(TOKEN_KEY);
    if (!token) return;
    const botId = telegramBotId(token);
    const destinationText = destinationGuidance(await voluntaryDestinations(
      services.statePath, botId, services.externalConversations));
    let contextGuidance: string | undefined;
    if (services.externalConversations.listTelegramGroupSettings) {
      const groupGuidance = await roomInstructionsForTurn(
        services.statePath,
        botId,
        context.conversationId,
        await services.externalConversations.listTelegramGroupSettings(botId),
      );
      if (groupGuidance) contextGuidance = groupGuidance;
    }
    if (contextGuidance) return [contextGuidance, destinationText]
      .filter(Boolean).join("\n\n");
    if (!services.externalConversations.listTelegramDmSettings) return destinationText;
    const settings = await services.externalConversations
      .listTelegramDmSettings(botId);
    const companion = (await privateContacts(services.statePath).list(botId))
      .contacts.some((contact) => contact.accountId === settings.bindings.find(
        (binding) => binding.conversationId === context.conversationId &&
          binding.enabled && !binding.stale && binding.participation === "active"
      )?.chatId && contact.state === "approved");
    contextGuidance = await dmInstructionsForTurn(
      services.statePath,
      botId,
      context.conversationId,
      settings.bindings,
      companion,
    );
    return [contextGuidance, destinationText].filter(Boolean).join("\n\n") ||
      undefined;
  },
}];

export default {
  start,
  stop,
  routes,
  tools,
  promptHooks,
  settingsFragment,
};
