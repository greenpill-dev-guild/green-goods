import { outstandingRequirements } from "@green-goods/shared/modules/agent-reporting";
import { channelControl, channelOfRealm } from "./channels";
import { readControl } from "./controls";
import { lifecycleState } from "./coordinator/draft-commit";
import type { ConversationWriter } from "./coordinator/writer";
import { inTransaction } from "./database";
import { DraftContentUnavailableError, type DraftRecord, loadDraft } from "./drafts";
import { type ClaimedJob, enqueueJob } from "./jobs";
import { filesInProgress } from "./media-intake";
import { conversationRealm, participantWriter } from "./notify";
import { MAY_HAVE_ARRIVED } from "./outbox";
import { openPrompt } from "./prompts";
import type { ReportingCore } from "./runtime";
import type { JobOutcome } from "./worker";

/**
 * The wait for a report's photo. An upload that never finishes, or a photo sent to another chat,
 * leaves the bot with nothing to answer, so a chat that goes quiet at that question hears once
 * what the report is waiting for, how to send it and how long the report is kept. STATUS says
 * the same at any time. After that the report waits in silence until it is answered or expires.
 */

/**
 * How long a chat stays quiet before it is reminded: the ten minutes the reporting settings give
 * a person everywhere else they are waited for (a signing link, a wallet, an account recovery).
 * The two minutes after which a check says "still confirming" are for waits on the network.
 */
const REMIND_AFTER_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * The outbox drops the reminder if the chat writes before it is sent, or if a send of it may have
 * arrived; a STATUS answer always goes.
 */
const REMINDER = "report.evidenceWaiting";
const STATUS_ANSWER = "report.statusWaiting";

/** Starts the wait as the photo is asked for. Asking again starts another; only one ever speaks. */
export function watchEvidenceWait(core: ReportingCore, draftId: string): void {
  watchUntil(core, draftId, core.clock.now() + REMIND_AFTER_MS);
}

function watchUntil(core: ReportingCore, draftId: string, at: number): void {
  enqueueJob(core, {
    kind: "remind_evidence",
    subjectId: draftId,
    dedupeKey: `evidence-wait:${draftId}:${at}`,
    runAfter: at,
  });
}

/**
 * How many photos the report's open question still waits for; none while a file sent for it is
 * being processed, or once the report is asked something else or is no longer being filled in.
 */
function photosAwaited(core: ReportingCore, draft: DraftRecord): number {
  const prompt = openPrompt(core, draft.conversationId);
  if (prompt?.kind !== "evidence" || prompt.subjectId !== draft.id) return 0;
  if (lifecycleState(draft) !== "collecting" || filesInProgress(core, draft.id)) return 0;
  const need = outstandingRequirements(draft.content, draft.snapshot).find(
    (requirement) => requirement.kind === "evidence"
  );
  return need ? need.minimum - need.have : 0;
}

/**
 * Says what a report waiting for its photo waits for, after `lead` when there is one. False, and
 * nothing said, when it is not waiting for a photo.
 */
export function sayEvidenceWait(
  writer: ConversationWriter,
  draft: DraftRecord,
  lead?: string
): boolean {
  const { core } = writer;
  const count = photosAwaited(core, draft);
  if (count === 0) return false;
  const telegram = channelOfRealm(conversationRealm(core, draft.conversationId)) === "telegram";
  const waiting = writer.text(REMINDER, {
    count,
    how: writer.text(telegram ? "report.sendPhotosTelegram" : "report.sendPhotos"),
    days: Math.floor(core.settings.inactiveDraftRetentionMs / DAY_MS),
  });
  if (lead) writer.reply({ text: `${lead} ${waiting}` }, STATUS_ANSWER);
  else writer.reply({ text: waiting }, REMINDER);
  return true;
}

/**
 * What became of telling the chat what this report waits for, by the reminder or STATUS: `told` once
 * a message has gone out, may have, or been given up on, `sending` while one is still on its way.
 * One dropped before any send could have reached the chat told nobody.
 */
function telling(core: ReportingCore, draft: DraftRecord): "told" | "sending" | null {
  const { told, sending } = core.db
    .query(
      `SELECT MAX(o.state NOT IN ('pending','retry_wait','dispatching','suppressed')
                  OR (o.state = 'suppressed' AND ${MAY_HAVE_ARRIVED})) AS told,
              MAX(o.state IN ('pending','retry_wait','dispatching')) AS sending
       FROM delivery_outbox o JOIN work_drafts d ON d.id = $draft
       WHERE o.conversation_id = d.conversation_id AND o.reply_kind IN ($reminder, $status)
         AND o.created_at >= d.created_at`
    )
    .get({ draft: draft.id, reminder: REMINDER, status: STATUS_ANSWER }) as {
    told: number | null;
    sending: number | null;
  };
  if (told === 1) return "told";
  return sending === 1 ? "sending" : null;
}

/**
 * Since when the chat has left its open question unanswered: from its own last message or from
 * the question reaching it, whichever came later. `unsettled` while a message of its own is still
 * to be read, or the question still to be sent.
 */
function quietSince(
  core: ReportingCore,
  conversationId: string
): { at: number; unsettled: boolean } {
  const heard = core.db
    .query(
      `SELECT MAX(received_at) AS at, MAX(state = 'pending') AS unread FROM inbox_events
       WHERE conversation_id = $conversation AND kind = 'message'`
    )
    .get({ conversation: conversationId }) as { at: number | null; unread: number | null };
  const asked = core.db
    .query(
      `SELECT updated_at AS at, state IN ('pending','retry_wait','dispatching') AS unsent
       FROM delivery_outbox WHERE conversation_id = $conversation AND prompt_id = $prompt
       ORDER BY dispatch_seq DESC LIMIT 1`
    )
    .get({
      conversation: conversationId,
      prompt: openPrompt(core, conversationId)?.id ?? null,
    }) as { at: number; unsent: number } | null;
  return {
    at: Math.max(heard.at ?? 0, asked?.at ?? 0),
    unsettled: heard.unread === 1 || asked?.unsent === 1,
  };
}

/** Whether a photo can be asked for now: replies are going out, and the chat's channel takes reports. */
function canAsk(core: ReportingCore, conversationId: string): boolean {
  const channel = channelOfRealm(conversationRealm(core, conversationId));
  return (
    readControl(core, "outbound_messages").enabled &&
    (channel === null || readControl(core, channelControl(channel)).enabled)
  );
}

function reportOf(core: ReportingCore, draftId: string): DraftRecord | null {
  try {
    return loadDraft(core, draftId);
  } catch (error) {
    if (error instanceof DraftContentUnavailableError) return null;
    throw error;
  }
}

/**
 * Runs when a wait for a photo is up, and reads everything again before it speaks. A message since
 * then, or the question only now reaching the chat, moves the wait on. A photo that arrived but is
 * not read yet, a question still unsent, or replies or the channel being paused, look again later:
 * the chat is never told that what it sent has not come, nor reminded of a question it has not
 * been sent. Having spoken, it looks again until the reminder has gone out: one the
 * outbox dropped, because the chat wrote first, starts the wait over from that message.
 */
export function remindEvidence(core: ReportingCore, job: ClaimedJob): JobOutcome {
  return inTransaction(core.db, (): JobOutcome => {
    const draft = reportOf(core, job.subjectId);
    const now = core.clock.now();
    if (!draft || lifecycleState(draft) !== "collecting") return { status: "done" };
    const told = telling(core, draft);
    if (told === "told") return { status: "done" };
    const quiet = quietSince(core, draft.conversationId);
    if (quiet.at + REMIND_AFTER_MS > now) {
      watchUntil(core, draft.id, quiet.at + REMIND_AFTER_MS);
    } else if (
      told === "sending" ||
      quiet.unsettled ||
      filesInProgress(core, draft.id) ||
      !canAsk(core, draft.conversationId)
    ) {
      watchEvidenceWait(core, draft.id);
    } else {
      const writer = participantWriter(core, {
        participantId: draft.participantId,
        conversationId: draft.conversationId,
        dedupePrefix: `evidence-wait:${job.id}`,
      });
      if (writer && sayEvidenceWait(writer, draft)) watchEvidenceWait(core, draft.id);
    }
    return { status: "done" };
  });
}
