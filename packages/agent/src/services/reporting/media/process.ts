import type { ReportingCatalog } from "../catalog";
import { readControl } from "../controls";
import { inTransaction } from "../database";
import { type ClaimedJob, enqueueJob } from "../jobs";
import type { PrivateMediaStore } from "../media-store";
import { modelMeter, modelProcessingOn } from "../model-spend";
import type { OpenAIConfig } from "../openai-responses";
import type { ReportingCore } from "../runtime";
import type { InboundMediaFetcher, InboundMediaReference } from "../transport";
import type { JobOutcome } from "../worker";
import type { AudioTools } from "./audio";
import { applyProcessedAsset, giveUpOnAsset, type Limitation } from "./commit";
import { loadReadableDraft } from "../drafts";
import { type DetectedType, detectType } from "./detect";
import type { DocumentTools } from "./documents";
import { extractFromMedia, type MediaExtraction, type MediaSource } from "./extract";
import { ImageRejectedError, sanitizeImage } from "./image";
import { MAX_FILE_BYTES, overStoredBytes } from "./quota";
import { LocalToolError } from "./subprocess";
import { readCsv, readWorkbook } from "./tables";
import { hearVoiceNote } from "./voice";

/**
 * The durable media job. It fetches bounded bytes through the transport, identifies them from the
 * bytes, keeps the original private, adds sanitized photos as candidate evidence and, when model
 * processing is on, proposes field values with exact sources. Each step records its result on the
 * asset so a retry resumes rather than repeats; draft changes commit only on the current revision.
 * Unsupported, encrypted or oversized files get a clear limitation and never cost the draft. A file
 * over its sender's limits (quota.ts) is refused before it is downloaded.
 */
export interface MediaDeps {
  core: ReportingCore;
  media: PrivateMediaStore;
  fetcher: InboundMediaFetcher;
  tools: DocumentTools;
  audio: AudioTools;
  catalog: ReportingCatalog;
  /** `transcriptionModel` is present only when a transcription model is pinned. */
  openai: (OpenAIConfig & { transcriptionModel?: string | null }) | null;
}

interface AssetRow {
  id: string;
  sanitized_object_ciphertext: string | null;
  sanitized_digest: string | null;
  conversation_id: string;
  participant_id: string | null;
  draft_id: string | null;
  source_entry_id: string;
  provider_ref_ciphertext: string | null;
  private_object_ciphertext: string | null;
  state: string;
}

const TERMINAL = new Set(["ready", "failed", "unsupported", "deleted", "needs_clarification"]);
const done: JobOutcome = { status: "done" };

function setAsset(core: ReportingCore, id: string, fields: Record<string, string | number | null>) {
  const columns = Object.keys(fields).map((key) => `${key} = $${key}`);
  core.db
    .query(`UPDATE media_assets SET ${columns.join(", ")}, updated_at = $now WHERE id = $id`)
    .run({ ...fields, id, now: core.clock.now() });
}

async function loadOriginal(
  deps: MediaDeps,
  asset: AssetRow & { participant_id: string }
): Promise<Uint8Array | Limitation | null> {
  const { core } = deps;
  if (asset.private_object_ciphertext) {
    const key = core.keyring.open(
      asset.private_object_ciphertext,
      `media_assets.private:${asset.id}`
    );
    return deps.media.get(key, `private:${asset.id}`);
  }
  if (!asset.provider_ref_ciphertext) return "media.fetchFailed";
  const reference = JSON.parse(
    core.keyring.open(asset.provider_ref_ciphertext, `media_assets.provider_ref:${asset.id}`)
  ) as InboundMediaReference & { providerRealm?: string };
  if ((reference.declaredSize ?? 0) > MAX_FILE_BYTES) return "media.tooLarge";
  // A file whose size the provider leaves out is taken for the largest one allowed.
  if (overStoredBytes(core, asset.participant_id, reference.declaredSize ?? MAX_FILE_BYTES))
    return "media.storageFull";
  const realm = (
    core.db
      .query("SELECT provider_realm FROM conversations WHERE id = $id")
      .get({ id: asset.conversation_id }) as { provider_realm: string }
  ).provider_realm;
  const { bytes } = await deps.fetcher.fetch(realm, reference, {
    maxBytes: MAX_FILE_BYTES,
    timeoutMs: 30_000,
  });
  if (bytes.byteLength > MAX_FILE_BYTES) return "media.tooLarge";
  // The declared size is only the provider's word, so what arrived is held to the cap too.
  if (overStoredBytes(core, asset.participant_id, bytes.byteLength)) return "media.storageFull";
  const stored = await deps.media.put(bytes, `private:${asset.id}`);
  // A channel can be paired, or a different file can land, while storage is busy.
  const kept = inTransaction(core.db, () => {
    const current = openAsset(core, asset.id);
    const stale = !current || !!current.private_object_ciphertext;
    if (stale || overStoredBytes(core, current.participant_id, stored.size)) {
      // No asset will own this object. Let the cleanup worker retry a failed deletion,
      // even if the participant or draft was purged while the write was in flight.
      enqueueJob(core, {
        kind: "purge_private_content",
        subjectId: asset.id,
        dedupeKey: `discard:${asset.id}:${core.ids.id()}`,
        payload: {
          scope: "discarded_media",
          object: core.keyring.seal(stored.key, `discarded_media:${asset.id}`),
        },
      });
      return stale ? null : false;
    }
    setAsset(core, asset.id, {
      private_object_ciphertext: core.keyring.seal(stored.key, `media_assets.private:${asset.id}`),
      source_digest: stored.digest,
      source_size: stored.size,
      state: "inspecting",
    });
    return true;
  });
  if (!kept) return kept === null ? null : "media.storageFull";
  return bytes;
}

function limitationFor(core: ReportingCore, detected: DetectedType): Limitation | null {
  if (detected.kind === "unsupported") {
    // Known containers that are protected, active or oversized are named as unreadable files.
    return detected.reason === "unknown_format" || detected.reason === "legacy_office"
      ? "media.unsupported"
      : "media.unreadable";
  }
  if (detected.kind === "video") return "media.unsupported";
  if (detected.kind === "audio")
    return readControl(core, "voice").enabled ? null : "media.voiceOff";
  if (
    (detected.kind === "pdf" || detected.kind === "docx") &&
    !readControl(core, "documents").enabled
  )
    return "media.documentsOff";
  return null;
}

/** Prepares bounded Office/PDF content while keeping spreadsheet values anchored to native cells. */
async function sourceFor(
  deps: MediaDeps,
  participantId: string,
  detected: DetectedType,
  bytes: Uint8Array,
  warnings: string[]
): Promise<MediaSource | Limitation> {
  if (detected.kind === "xlsx" || detected.kind === "csv") {
    const read = detected.kind === "xlsx" ? await readWorkbook(bytes) : readCsv(bytes);
    if (!read.ok)
      return read.reason === "unreadable" || read.reason === "empty"
        ? "media.unreadable"
        : "media.tooLarge";
    const { excluded } = read.table;
    if (excluded.hiddenSheets.length || excluded.hiddenRows || excluded.hiddenColumns)
      warnings.push("hidden_content_excluded");
    warnings.push(...read.table.warnings);
    if (detected.kind === "xlsx" && deps.openai && modelProcessingOn(deps.core, participantId)) {
      // PDF charts can reveal values from hidden cells even when those cells are not printed.
      // Keep native visible-cell reading whenever hidden content exists or documents are paused.
      if (
        readControl(deps.core, "documents").enabled &&
        !warnings.includes("hidden_content_excluded")
      ) {
        try {
          const pdf = await deps.tools.convertToPdf(bytes, "xlsx");
          const inspected = await deps.tools.inspectPdf(pdf);
          if (inspected.ok) {
            warnings.push("converted_from_xlsx");
            return {
              kind: "table",
              table: read.table,
              preview: { bytes: pdf, pages: inspected.pages },
            };
          }
        } catch (error) {
          if (!(error instanceof LocalToolError)) throw error;
        }
      }
      warnings.push("spreadsheet_visuals_not_read");
    }
    return { kind: "table", table: read.table };
  }
  let pdf = detected.kind === "pdf" ? bytes : null;
  if (detected.kind === "docx") {
    try {
      pdf = await deps.tools.convertToPdf(bytes, "docx");
      warnings.push("converted_from_docx");
    } catch (error) {
      // Without LibreOffice in the image the file is read below as native Word text instead.
      if (!(error instanceof LocalToolError && error.reason === "unavailable")) throw error;
    }
  }
  if (pdf) {
    const inspected = await deps.tools.inspectPdf(pdf);
    if (!inspected.ok)
      return inspected.reason === "too_many_pages" ? "media.pdfTooLong" : "media.unreadable";
    return {
      kind: "document",
      bytes: pdf,
      filename: "attachment.pdf",
      mime: "application/pdf",
      pages: inspected.pages,
    };
  }
  // Native Word text only: embedded pictures and charts are not read on this path.
  warnings.push("docx_visuals_not_read");
  return {
    kind: "document",
    bytes,
    filename: "attachment.docx",
    mime: detected.kind === "docx" ? detected.mime : "",
    pages: null,
  };
}

/** The asset a media job is for while it can still be processed: not settled, and on a report. */
function openAsset(
  core: ReportingCore,
  id: string
): (AssetRow & { draft_id: string; participant_id: string }) | null {
  const asset = core.db
    .query("SELECT * FROM media_assets WHERE id = $id")
    .get({ id }) as AssetRow | null;
  if (!asset || TERMINAL.has(asset.state)) return null;
  const { draft_id, participant_id } = asset;
  return draft_id && participant_id ? { ...asset, draft_id, participant_id } : null;
}

function processedAsset(core: ReportingCore, asset: NonNullable<ReturnType<typeof openAsset>>) {
  const cause = core.db
    .query("SELECT inbox_event_id FROM source_entries WHERE id = $id")
    .get({ id: asset.source_entry_id }) as { inbox_event_id: string };
  return {
    id: asset.id,
    conversationId: asset.conversation_id,
    participantId: asset.participant_id,
    draftId: asset.draft_id,
    sourceEntryId: asset.source_entry_id,
    sourceEventId: cause.inbox_event_id,
  };
}

/**
 * Processes one file. Whatever keeps failing, the sender hears of it: once the job's last attempt
 * is spent the file is settled as one that could not be used, so it is answered and the files
 * sent after it are not left waiting for it.
 */
export async function processMedia(deps: MediaDeps, job: ClaimedJob): Promise<JobOutcome> {
  const { core } = deps;
  let outcome: JobOutcome;
  try {
    outcome = await processOpenAsset(deps, job);
  } catch (error) {
    const errorCode = error instanceof Error ? error.name : "media_failed";
    outcome = { status: "retry", errorCode, delayMs: 30_000 };
  }
  if (outcome.status === "done") return outcome;
  return {
    ...outcome,
    onParked: () => {
      const asset = openAsset(core, job.subjectId);
      if (asset) giveUpOnAsset(core, processedAsset(core, asset));
    },
  };
}

async function processOpenAsset(deps: MediaDeps, job: ClaimedJob): Promise<JobOutcome> {
  const { core } = deps;
  let asset = openAsset(core, job.subjectId);
  if (!asset) return done;

  let bytes: Uint8Array | Limitation | null;
  try {
    bytes = await loadOriginal(deps, asset);
  } catch {
    if (job.attempts < job.maxAttempts)
      return { status: "retry", errorCode: "media_fetch", delayMs: 20_000 };
    bytes = "media.fetchFailed";
  }
  if (bytes === null) return done;
  asset = openAsset(core, job.subjectId);
  if (!asset) return done;
  const detected = typeof bytes === "string" ? null : detectType(bytes);
  const warnings: string[] = [];
  let limitation: Limitation | null =
    typeof bytes === "string" ? bytes : limitationFor(core, detected as DetectedType);
  let evidence: { digest: string } | null = null;
  let source: MediaSource | null = null;
  let transcript: { text: string; model: string } | null = null;

  if (!limitation && detected && typeof bytes !== "string") {
    try {
      if (
        detected.kind === "image" &&
        asset.sanitized_object_ciphertext &&
        asset.sanitized_digest
      ) {
        // A retry after a concurrent draft change reuses the image it already sanitized.
        const key = core.keyring.open(
          asset.sanitized_object_ciphertext,
          `media_assets.sanitized:${asset.id}`
        );
        evidence = { digest: asset.sanitized_digest };
        source = {
          kind: "image",
          bytes: await deps.media.get(key, `sanitized:${asset.id}`),
          mime: "image/jpeg",
        };
      } else if (detected.kind === "image") {
        const clean = await sanitizeImage(bytes);
        const stored = await deps.media.put(clean.bytes, `sanitized:${asset.id}`);
        inTransaction(core.db, () =>
          setAsset(core, asset.id, {
            sanitized_object_ciphertext: core.keyring.seal(
              stored.key,
              `media_assets.sanitized:${asset.id}`
            ),
            sanitized_digest: stored.digest,
            sanitized_mime: clean.mime,
            detected_type: detected.mime,
            asset_kind: "image",
          })
        );
        evidence = { digest: stored.digest };
        source = { kind: "image", bytes: clean.bytes, mime: clean.mime };
      } else if (detected.kind === "audio") {
        inTransaction(core.db, () =>
          setAsset(core, asset.id, { detected_type: detected.mime, asset_kind: "audio" })
        );
        const heard = await hearVoiceNote(
          deps,
          {
            id: asset.id,
            conversationId: asset.conversation_id,
            participantId: asset.participant_id,
            sourceEntryId: asset.source_entry_id,
          },
          {
            bytes,
            mime: detected.mime,
            locale: participantLocale(core, asset.participant_id),
            lastAttempt: job.attempts >= job.maxAttempts,
          }
        );
        // A held note waits for the voice consent answer, which requeues it.
        if (heard.kind === "held") return done;
        if (heard.kind === "retry")
          return { status: "retry", errorCode: "transcription", delayMs: 30_000 };
        if (heard.kind === "limitation") limitation = heard.limitation;
        else {
          transcript = { text: heard.text, model: heard.model };
          source = { kind: "transcript", text: heard.text };
        }
      } else {
        const prepared = await sourceFor(deps, asset.participant_id, detected, bytes, warnings);
        if (typeof prepared === "string") limitation = prepared;
        else source = prepared;
        inTransaction(core.db, () =>
          setAsset(core, asset.id, {
            detected_type: "mime" in detected ? detected.mime : detected.kind,
            asset_kind: detected.kind,
          })
        );
      }
    } catch (error) {
      if (error instanceof ImageRejectedError) limitation = "media.unreadable";
      else if (error instanceof LocalToolError)
        limitation = error.reason === "unavailable" ? "media.documentsOff" : "media.unreadable";
      else throw error;
    }
  }

  const modelOn = Boolean(deps.openai) && modelProcessingOn(core, asset.participant_id);
  let extraction: MediaExtraction | null = null;
  if (!limitation && source && modelOn && deps.openai) {
    const draft = loadReadableDraft(core, asset.draft_id);
    const inputs = draft?.snapshot?.definition.inputs ?? [];
    try {
      extraction = await extractFromMedia(
        deps.openai,
        source,
        {
          locale: participantLocale(core, asset.participant_id),
          actionTitle: draft?.snapshot?.definition.title ?? null,
          inputs,
        },
        AbortSignal.timeout(45_000),
        modelMeter(core, asset.participant_id)
      );
    } catch {
      // A transcript is used in full even when no details could be proposed from it.
      if (source.kind !== "transcript") warnings.push("extraction_unavailable");
    }
  }
  return applyProcessedAsset(
    core,
    async (garden) => (garden ? deps.catalog.eligibleActions(garden, core.clock.now()) : null),
    processedAsset(core, asset),
    { limitation, evidence, extraction, transcript, warnings }
  );
}

function participantLocale(core: ReportingCore, participantId: string): string {
  const row = core.db
    .query("SELECT locale FROM participants WHERE id = $id")
    .get({ id: participantId }) as { locale: string | null } | null;
  return row?.locale ?? "en";
}
