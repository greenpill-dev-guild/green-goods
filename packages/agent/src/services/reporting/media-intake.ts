import type { ConversationWriter } from "./coordinator/writer";
import type { DraftRecord } from "./drafts";
import { enqueueJob } from "./jobs";
import { MAX_FILES_WAITING } from "./media/quota";
import type { ReportingCore } from "./runtime";
import type { InboundMediaReference } from "./transport";

/**
 * Records inbound attachments as private assets and schedules their processing, and answers each
 * batch of them once it is processed. Nothing is downloaded or interpreted here: the processing
 * job fetches bounded bytes, validates the actual format and only then adds sanitized evidence to
 * the draft. The declared type is a hint only.
 */
type AssetKind = "image" | "pdf" | "docx" | "xlsx" | "csv" | "audio" | "video" | "unsupported";

function declaredAssetKind(mime: string | undefined): AssetKind {
  const type = (mime ?? "").toLowerCase().split(";")[0]?.trim() ?? "";
  if (["image/jpeg", "image/png", "image/webp"].includes(type)) return "image";
  if (type === "application/pdf") return "pdf";
  if (type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    return "docx";
  if (type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "xlsx";
  if (type === "text/csv" || type === "text/comma-separated-values") return "csv";
  if (type.startsWith("audio/")) return "audio";
  if (type.startsWith("video/")) return "video";
  return "unsupported";
}

/** An asset `a` still being processed: neither used nor refused, with its job still to run. */
const IN_PROGRESS = `(a.state IN ('received','inspecting','converting','extracting') AND EXISTS (
  SELECT 1 FROM processing_jobs j WHERE j.subject_id = a.id AND j.kind = 'process_media'
    AND j.state IN ('pending','leased')))`;

/**
 * An asset `a` its batch waits for: one in progress, or a voice note held for its consent. A file
 * left behind by a job that ended is not waited for, since nothing would ever settle it.
 */
export const FILE_AWAITED = `(a.state = 'quarantined' OR ${IN_PROGRESS})`;

/**
 * Whether files sent for a draft are still being processed: received, with their processing job
 * still to run. A voice note held for its own consent is not, and nor is a file whose processing
 * gave up, so neither can keep a report from its summary for good.
 */
export function filesInProgress(core: ReportingCore, draftId: string): boolean {
  return (
    core.db
      .query(`SELECT 1 FROM media_assets a WHERE a.draft_id = $draft AND ${IN_PROGRESS} LIMIT 1`)
      .get({ draft: draftId }) !== null
  );
}

/**
 * The one acknowledgement for a batch of files, said once none of the draft's files is still to
 * be processed: how many photos the report took, the activity's limit when it had no room for
 * some, a photo it already had, and whether other files were read or only kept. Every file it
 * covers is marked answered.
 */
export function acknowledgeFiles(
  core: ReportingCore,
  writer: ConversationWriter,
  draft: DraftRecord
): void {
  const files = core.db
    .query(
      `SELECT id, asset_kind, state, sanitized_digest, processing_manifest FROM media_assets
       WHERE draft_id = $draft AND acknowledged_at IS NULL`
    )
    .all({ draft: draft.id }) as Array<{
    id: string;
    asset_kind: string;
    state: string;
    sanitized_digest: string | null;
    processing_manifest: string;
  }>;
  core.db
    .query(
      "UPDATE media_assets SET acknowledged_at = $now WHERE draft_id = $draft AND acknowledged_at IS NULL"
    )
    .run({ draft: draft.id, now: core.clock.now() });
  const used = files.filter((file) => file.state === "ready");
  const photos = used.filter((file) => file.asset_kind === "image");
  const notAdded = photos.filter(
    (photo) => !draft.content.evidence.some((item) => item.assetId === photo.id)
  );
  const added = photos.length - notAdded.length;
  // A photo already in the report under another file is a repeat, not one left out.
  const repeated = notAdded.some((photo) =>
    draft.content.evidence.some((item) => item.sanitizedDigest === photo.sanitized_digest)
  );
  const leftOut = notAdded.some(
    (photo) =>
      photo.sanitized_digest !== null &&
      !draft.content.evidence.some((item) => item.sanitizedDigest === photo.sanitized_digest)
  );
  const maximum = draft.snapshot?.definition.media.maxImageCount ?? null;
  const said = [
    ...(added === 1 ? [writer.text("media.photoAdded")] : []),
    ...(added > 1 ? [writer.text("media.photosAdded", { count: added })] : []),
    // Only when nothing was added: beside "2 photos added" a repeat needs no explaining.
    ...(repeated && added === 0 ? [writer.text("media.photoRepeated")] : []),
    ...(leftOut && maximum !== null ? [writer.text("report.photosKept", { maximum })] : []),
  ];
  if (said.length > 0) writer.reply({ text: said.join(" ") }, "media.photosAdded");
  // A voice note's words were shown back as it was heard.
  const documents = used.filter((file) => !["image", "audio"].includes(file.asset_kind));
  if (documents.length > 0) {
    // Without an extraction (model processing off or unavailable) a file was only kept.
    const read = documents.some(
      (file) => (JSON.parse(file.processing_manifest) as { model?: string | null }).model
    );
    writer.say(read ? "media.fileRead" : "media.fileKept");
  }
}

/**
 * Answers a batch whose last waiting file was settled outside the media job, as a voice note is
 * when its transcription is declined, once no file of the draft is still to be processed.
 */
export function settleFileBatch(
  core: ReportingCore,
  writer: ConversationWriter,
  draft: DraftRecord
): void {
  const waiting = core.db
    .query(`SELECT 1 FROM media_assets a WHERE a.draft_id = $draft AND ${FILE_AWAITED} LIMIT 1`)
    .get({ draft: draft.id });
  if (!waiting) acknowledgeFiles(core, writer, draft);
}

/** How many of a person's files, across every chat linked to them, are still to be processed. */
export function filesWaiting(core: ReportingCore, participantId: string): number {
  const row = core.db
    .query(
      `SELECT count(*) AS waiting FROM media_assets a
       WHERE a.participant_id = $participant AND ${FILE_AWAITED}`
    )
    .get({ participant: participantId }) as { waiting: number };
  return row.waiting;
}

/** A turn transfers these slots to media_assets when it consumes its inbox event. */
export function inboxFilesWaiting(
  core: ReportingCore,
  participantId: string | null,
  subjectId: string | null
): number {
  const row = core.db
    .query(
      `SELECT COALESCE(SUM(waiting_files), 0) AS waiting FROM inbox_events
     WHERE waiting_files > 0 AND state IN ('pending','quarantined')
       AND (expires_at IS NULL OR expires_at > $now)
       AND (channel_subject_id = $subject OR channel_subject_id IN (
         SELECT channel_subject_id FROM channel_bindings WHERE participant_id = $participant
           AND status IN ('provisional','active','suspended')))`
    )
    .get({ participant: participantId, subject: subjectId, now: core.clock.now() }) as {
    waiting: number;
  };
  return row.waiting;
}

export function recordMediaIntake(
  core: ReportingCore,
  input: {
    conversationId: string;
    participantId: string;
    draftId: string | null;
    sourceEntryId: string;
    media: readonly InboundMediaReference[];
  }
): number {
  const now = core.clock.now();
  let queued = 0;
  const waiting = filesWaiting(core, input.participantId);
  for (const [ordinal, reference] of input.media.entries()) {
    const id = core.ids.id();
    // Files in earlier messages may have joined the queue since intake.
    const refused = reference.waitingLimitReached || waiting + queued >= MAX_FILES_WAITING;
    const inserted = core.db
      .query(
        `INSERT OR IGNORE INTO media_assets
           (id, conversation_id, participant_id, draft_id, source_entry_id, ordinal, provider_ref_ciphertext,
            declared_mime, asset_kind, state, acknowledged_at, created_at, updated_at)
         VALUES ($id, $conversation, $participant, $draft, $source, $ordinal, $ref, $mime, $kind, $state, $ack, $now, $now)`
      )
      .run({
        id,
        conversation: input.conversationId,
        participant: input.participantId,
        draft: input.draftId,
        source: input.sourceEntryId,
        ordinal,
        ref: core.keyring.seal(JSON.stringify(reference), `media_assets.provider_ref:${id}`),
        mime: reference.declaredMime ?? null,
        kind: declaredAssetKind(reference.declaredMime),
        state: refused ? "unsupported" : "received",
        ack: refused ? now : null,
        now,
      });
    if (refused || !inserted.changes) continue;
    enqueueJob(core, {
      kind: "process_media",
      subjectId: id,
      dedupeKey: `media:${input.sourceEntryId}:${ordinal}`,
    });
    queued++;
  }
  return queued;
}
