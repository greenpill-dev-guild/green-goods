import type {
  Action,
  ApproximateWorkLocation,
  Domain,
  WorkUploadConsent,
} from "../../types/domain";

export interface WorkMetadataPayloadInput {
  uploadConsent?: WorkUploadConsent;
  title: string;
  feedback: string;
  actionUID: number;
  timeSpentMinutes?: number;
  details?: Record<string, unknown>;
  /** Already rounded to the published precision. */
  location?: ApproximateWorkLocation;
  tags?: string[];
  audioNoteCids: string[];
  submittedAt: string;
  /** The photos and videos, one per CID in the attestation's media list, in its order. */
  attachments: Array<{ cid: string; type: string }>;
  /** The documents, which publish beside the media list rather than in it. */
  documents?: Array<{ cid: string; type: string; name: string; size: number }>;
  clientWorkId?: string;
  /** Identity carried on a legacy draft; v2 metadata falls back to it. */
  draftClientWorkId?: string;
  domain?: Domain | null;
  actionSlug?: string;
}

export type WorkMetadataVersion = "work_metadata_v2" | "work_metadata";

/**
 * What v2 metadata names of the Action a work reports. Empty when the Action is not at hand, its
 * domain is unknown or it has no slug, so that work keeps the legacy shape.
 */
export function workActionFields(action: Pick<Action, "domain" | "slug"> | null | undefined): {
  domain?: Domain;
  actionSlug?: string;
} {
  if (!action || action.domain === null || action.domain === undefined || !action.slug) return {};
  return { domain: action.domain, actionSlug: action.slug };
}

/**
 * The Work metadata JSON exactly as publication uploads it: v2 when a known domain, an Action slug
 * and the work's own identity are supplied, the legacy shape otherwise. Key order is part of the
 * contract because uploaders hash the serialized payload to decide whether an earlier upload can be
 * reused.
 */
export function buildWorkMetadataPayload(input: WorkMetadataPayloadInput): {
  payload: Record<string, unknown>;
  version: WorkMetadataVersion;
} {
  const details = Object.fromEntries(
    Object.entries(input.details ?? {}).filter(([key]) => key !== "_location")
  );
  const optional = {
    ...(input.uploadConsent ? { uploadConsent: input.uploadConsent } : {}),
    ...(input.location ? { location: input.location } : {}),
  };
  const v2ClientWorkId = input.clientWorkId ?? input.draftClientWorkId;
  const isV2 =
    input.domain !== null &&
    input.domain !== undefined &&
    input.actionSlug !== undefined &&
    v2ClientWorkId !== undefined;
  const payload: Record<string, unknown> = isV2
    ? {
        schemaVersion: "work_metadata_v2" as const,
        domain: input.domain,
        actionSlug: input.actionSlug,
        timeSpentMinutes: input.timeSpentMinutes ?? 0,
        details,
        ...optional,
        ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
        ...(input.audioNoteCids.length > 0 ? { audioNoteCids: input.audioNoteCids } : {}),
        clientWorkId: v2ClientWorkId,
        submittedAt: input.submittedAt,
      }
    : {
        details,
        ...optional,
        timeSpentMinutes: input.timeSpentMinutes,
        ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
        ...(input.audioNoteCids.length > 0 ? { audioNoteCids: input.audioNoteCids } : {}),
        ...(input.clientWorkId ? { clientWorkId: input.clientWorkId } : {}),
      };
  Object.assign(payload, {
    title: input.title,
    feedback: input.feedback,
    actionUID: input.actionUID,
    submittedAt: input.submittedAt,
    attachments: input.attachments,
    // Last and only when present, so work without documents keeps its earlier payload and hash.
    ...(input.documents && input.documents.length > 0 ? { documents: input.documents } : {}),
  });
  return { payload, version: isV2 ? "work_metadata_v2" : "work_metadata" };
}
