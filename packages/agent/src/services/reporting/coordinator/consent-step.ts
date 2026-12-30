import { grantConsent, withdrawConsent } from "../consent";
import { deleteOpenReports } from "../deletion";
import { forgetGoal } from "../dialogue-goal";
import { enqueueJob } from "../jobs";
import { purgeShedEvents, readInboxPayload, releaseQuarantine } from "../inbox";
import { settleFileBatch } from "../media-intake";
import { endRecognition } from "../recognition";
import { forgetLastReports } from "../suggestions";
import { audit, ensureParticipant } from "../participants";
import { closeConversationPrompt, resolvePrompt } from "../prompts";
import { parseCommand } from "./commands";
import { commitLifecycle, EDITABLE_STATES, lifecycleState } from "./draft-commit";
import type { TurnWriter } from "./writer";

/**
 * First contact and consent. Before processing consent the agent reads only enough of a message
 * to recognize the answer to its notice; everything else stays quarantined and expires with the
 * pre-consent window. STOP and DELETE withdraw consent for existing participants even while
 * intake is paused, and withdrawal reaches the dispatch boundary through the paused grants and the
 * consent checks made before every send.
 */
export function sendConsentNotice(writer: TurnWriter): void {
  const { core, ctx } = writer;
  const processors = ctx.modelSwitchOn ? writer.text("consent.processors") : "";
  writer.ask(
    {
      subjectKind: "consent",
      resourceId: ctx.subjectId,
      resourceRevision: null,
      kind: "processing_consent",
      options: [
        { id: "agree", label: writer.text("consent.agree"), value: "agree" },
        { id: "decline", label: writer.text("consent.decline"), value: "decline" },
      ],
    },
    () =>
      writer.text("consent.notice", {
        processors,
        version: core.settings.noticeVersion,
        // How long a message sent before the answer is held, as the notice states it (RESR-88).
        hours: Math.round(core.settings.preConsentRetentionMs / (60 * 60 * 1000)),
      })
  );
  core.db
    .query(
      "UPDATE channel_subjects SET notice_version = $version, notice_sent_at = $now WHERE id = $id"
    )
    .run({ id: ctx.subjectId, version: core.settings.noticeVersion, now: core.clock.now() });
}

function purgeQuarantined(writer: TurnWriter): void {
  writer.core.db
    .query(
      `UPDATE inbox_events SET payload_ciphertext = NULL, state = 'expired'
       WHERE channel_subject_id = $subject AND state = 'quarantined' AND id <> $current`
    )
    .run({ subject: writer.ctx.subjectId, current: writer.ctx.event.id });
}

/** The commands among the messages held for this person until they answered the notice. */
function heldCommands(writer: TurnWriter): string[] {
  const rows = writer.core.db
    .query(
      `SELECT id, payload_ciphertext FROM inbox_events
       WHERE channel_subject_id = $subject AND state = 'quarantined' AND id <> $current`
    )
    .all({ subject: writer.ctx.subjectId, current: writer.ctx.event.id }) as Array<{
    id: string;
    payload_ciphertext: string | null;
  }>;
  return rows.flatMap((row) => {
    const command = parseCommand(readInboxPayload(writer.core, row)?.text);
    return command ? [command.kind] : [];
  });
}

export function answerConsent(writer: TurnWriter, answer: "agree" | "decline"): void {
  const { core, ctx } = writer;
  if (ctx.prompt?.kind === "processing_consent") resolvePrompt(core, ctx.prompt.id);
  if (answer === "decline") {
    purgeQuarantined(writer);
    purgeShedEvents(core, ctx.subjectId);
    forgetGoal(core, ctx.conversationId);
    writer.say("consent.declined");
    audit(core, "consent_declined", { kind: "channel_subject", id: ctx.subjectId });
    return;
  }
  const binding = ensureParticipant(core, ctx.subjectId, ctx.message.locale ?? null);
  grantConsent(core, {
    subjectId: ctx.subjectId,
    participantId: binding.participantId,
    purpose: "processing",
    sourceEventId: ctx.event.id,
  });
  // Someone who came to review is not asked about work they did: the held REVIEW answers next.
  const cameToReview = heldCommands(writer).includes("review");
  releaseQuarantine(core, ctx.subjectId);
  // Later replies in this turn address the newly consented participant.
  writer.ctx.binding = binding;
  writer.say(cameToReview ? "consent.grantedPlain" : "consent.granted");
  audit(core, "consent_granted", { kind: "participant", id: binding.participantId });
}

/** STOP or DELETE from a consented participant. */
export function withdrawProcessing(writer: TurnWriter, mode: "stop" | "delete"): void {
  const { core, ctx } = writer;
  withdrawConsent(core, ctx.subjectId, ["processing", "voice"], `chat:${mode}`);
  purgeShedEvents(core, ctx.subjectId);
  closeConversationPrompt(core, ctx.conversationId);
  forgetGoal(core, ctx.conversationId);
  if (mode === "delete") {
    // Sent after STOP, it also covers what was held unread since.
    purgeQuarantined(writer);
    if (ctx.binding) deleteOpenReports(core, ctx.binding.participantId);
  }
  const cancelled =
    mode === "stop" && ctx.draft && EDITABLE_STATES.has(lifecycleState(ctx.draft))
      ? commitLifecycle(core, ctx.draft, [{ type: "CANCEL" }], { participantAction: true }).refused
          .length === 0
      : false;
  if (ctx.binding) {
    endRecognition(core, ctx.binding.participantId);
    forgetLastReports(core, ctx.binding.participantId);
    core.db
      .query(
        `UPDATE execution_grants SET state = 'paused', version = version + 1, updated_at = $now
         WHERE participant_id = $participant AND state = 'active'`
      )
      .run({ participant: ctx.binding.participantId, now: core.clock.now() });
    // STOP removes the cancelled report's private content; DELETE removes all private content, a
    // report already being sent as soon as its outcome is known.
    if (mode === "delete") {
      enqueueJob(core, {
        kind: "purge_private_content",
        subjectId: ctx.binding.participantId,
        dedupeKey: `purge:participant:${ctx.binding.participantId}:${ctx.event.id}`,
        payload: { scope: "participant" },
      });
    } else if (cancelled && ctx.draft) {
      enqueueJob(core, {
        kind: "purge_private_content",
        subjectId: ctx.draft.id,
        dedupeKey: `purge:draft:${ctx.draft.id}`,
        payload: { scope: "draft" },
      });
    }
  }
  writer.say(mode === "stop" ? "consent.stopped" : "consent.deleted");
  audit(core, `consent_withdrawn_${mode}`, { kind: "channel_subject", id: ctx.subjectId });
}

/**
 * The answer to the separate voice-note question. Agreeing records voice consent and requeues the
 * notes held for it; declining leaves them untranscribed, and nothing from them leaves the Agent.
 */
export function answerVoiceConsent(writer: TurnWriter, answer: string): void {
  const { core, ctx } = writer;
  if (ctx.prompt?.kind === "voice_consent") resolvePrompt(core, ctx.prompt.id);
  const binding = ctx.binding;
  if (!binding) return;
  const held = core.db
    .query(
      `SELECT id FROM media_assets WHERE participant_id = $participant AND asset_kind = 'audio'
       AND state = 'quarantined'`
    )
    .all({ participant: binding.participantId }) as Array<{ id: string }>;
  const now = core.clock.now();
  if (answer !== "agree") {
    core.db
      .query(
        `UPDATE media_assets SET state = 'unsupported', updated_at = $now
         WHERE participant_id = $participant AND asset_kind = 'audio' AND state = 'quarantined'`
      )
      .run({ participant: binding.participantId, now });
    writer.say("voice.declined");
    // Files that waited with the notes are answered now: no job will reach the batch's end.
    if (ctx.draft) settleFileBatch(core, writer, ctx.draft);
    audit(core, "voice_consent_declined", { kind: "participant", id: binding.participantId });
    return;
  }
  grantConsent(core, {
    subjectId: ctx.subjectId,
    participantId: binding.participantId,
    purpose: "voice",
    sourceEventId: ctx.event.id,
  });
  for (const { id } of held) {
    core.db
      .query("UPDATE media_assets SET state = 'received', updated_at = $now WHERE id = $id")
      .run({ id, now });
    enqueueJob(core, {
      kind: "process_media",
      subjectId: id,
      dedupeKey: `media:voice:${id}:${ctx.event.id}`,
    });
  }
  writer.say("voice.granted");
  audit(core, "voice_consent_granted", { kind: "participant", id: binding.participantId });
}
