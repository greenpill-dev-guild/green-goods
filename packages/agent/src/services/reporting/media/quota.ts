import type { ClaimedJob } from "../jobs";
import type { ReportingCore } from "../runtime";

/**
 * How many files one person may have in the Agent (Afo, 2026-12-25, PRD-1089). A person is
 * everyone behind one participant, so files from two linked chats count together. A file over a
 * limit keeps its record and settles as unusable without being downloaded, and the chat is told
 * once per window. The notice is the one for messages over their limit, so a chat that meets both
 * limits hears it once.
 */

/** The largest file taken. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Files of one person still to be processed, voice notes held for consent included. */
export const MAX_FILES_WAITING = 10;
/** Originals kept for one person; deleting a report's private content frees its share. */
export const MAX_STORED_BYTES = 100 * 1024 * 1024;
/** How often a chat is told it is over a limit. */
export const LIMIT_NOTICE_WINDOW_MS = 10 * 60 * 1000;

/** Whether a file arrived with its sender's allowance of waiting files already taken. */
export function overWaitingFiles(job: ClaimedJob): boolean {
  // A job without the count was queued before files were counted, or requeues a held voice note.
  const { waitingAhead } = job.payload;
  return typeof waitingAhead === "number" && waitingAhead >= MAX_FILES_WAITING;
}

/** Whether storing this many more bytes would take a person past what is kept for them. */
export function overStoredBytes(
  core: ReportingCore,
  participantId: string,
  additional: number
): boolean {
  const row = core.db
    .query(
      `SELECT COALESCE(SUM(source_size), 0) AS stored FROM media_assets
       WHERE participant_id = $participant AND private_object_ciphertext IS NOT NULL`
    )
    .get({ participant: participantId }) as { stored: number };
  return row.stored + additional > MAX_STORED_BYTES;
}

/** Whether a chat was already told, within the window, that it is over a limit. */
export function toldOfLimit(core: ReportingCore, conversationId: string): boolean {
  return (
    core.db
      .query(
        `SELECT 1 FROM delivery_outbox WHERE conversation_id = $conversation
           AND reply_kind = 'intake.limited' AND created_at > $since LIMIT 1`
      )
      .get({
        conversation: conversationId,
        since: core.clock.now() - LIMIT_NOTICE_WINDOW_MS,
      }) !== null
  );
}
