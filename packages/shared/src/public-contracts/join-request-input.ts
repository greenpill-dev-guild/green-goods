import type {
  CreateGardenJoinRequestInput,
  GardenJoinRequestApiError,
  GardenJoinRequestApiErrorCode,
  GardenJoinValidationResult,
  ResolveGardenJoinRequestInput,
} from "./join-requests";

export const GARDEN_JOIN_REQUEST_DISPLAY_NAME_MAX_LENGTH = 80;
export const GARDEN_JOIN_REQUEST_NOTE_MAX_LENGTH = 500;
export const GARDEN_JOIN_REQUEST_REASON_MAX_LENGTH = 500;

function error(
  message: string,
  field?: string,
  errorCode: GardenJoinRequestApiErrorCode = "invalid_request"
): GardenJoinRequestApiError {
  return {
    ok: false,
    errorCode,
    message,
    ...(field ? { fieldErrors: { [field]: message } } : {}),
  };
}

function normalizeDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/\s+/g, " ");
  return normalized.length > 0 && normalized.length <= GARDEN_JOIN_REQUEST_DISPLAY_NAME_MAX_LENGTH
    ? normalized
    : null;
}

function normalizeOptionalText(value: unknown, maxLength: number): string | null | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/\r\n/g, "\n");
  return normalized.length > 0 && normalized.length <= maxLength ? normalized : null;
}

function isSafeNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function validateCreateGardenJoinRequest(
  input: unknown
): GardenJoinValidationResult<CreateGardenJoinRequestInput> {
  const candidate = input as Partial<CreateGardenJoinRequestInput> | null;
  if (!candidate || typeof candidate !== "object") {
    return { ok: false, error: error("Invalid request body.") };
  }
  if (
    candidate.kind !== undefined &&
    candidate.kind !== "garden_membership" &&
    candidate.kind !== "steward_access"
  ) {
    return { ok: false, error: error("Invalid request kind.", "kind") };
  }
  const displayName = normalizeDisplayName(candidate.displayName);
  if (!displayName) {
    return {
      ok: false,
      error: error(
        `Display name is required and must be ${GARDEN_JOIN_REQUEST_DISPLAY_NAME_MAX_LENGTH} characters or fewer.`,
        "displayName"
      ),
    };
  }
  const note = normalizeOptionalText(candidate.note, GARDEN_JOIN_REQUEST_NOTE_MAX_LENGTH);
  if (note === null) {
    return {
      ok: false,
      error: error(
        `Note must be ${GARDEN_JOIN_REQUEST_NOTE_MAX_LENGTH} characters or fewer.`,
        "note"
      ),
    };
  }
  const kind = candidate.kind ?? "garden_membership";
  if (
    !candidate.requestedVia ||
    (kind === "garden_membership"
      ? candidate.requestedVia !== "garden_detail"
      : candidate.requestedVia !== "admin_access" && candidate.requestedVia !== "account_profile")
  ) {
    return { ok: false, error: error("Invalid request source.", "requestedVia") };
  }
  return {
    ok: true,
    value: {
      ...(candidate.kind ? { kind: candidate.kind } : {}),
      displayName,
      ...(note ? { note } : {}),
      requestedVia: candidate.requestedVia,
    },
  };
}

export function validateResolveGardenJoinRequest(
  input: unknown
): GardenJoinValidationResult<ResolveGardenJoinRequestInput> {
  const candidate = input as Partial<ResolveGardenJoinRequestInput> | null;
  if (!candidate || typeof candidate !== "object") {
    return { ok: false, error: error("Invalid request body.") };
  }
  if (!isSafeNonNegativeInteger(candidate.expectedRevision)) {
    return { ok: false, error: error("Expected revision is required.", "expectedRevision") };
  }
  if (candidate.action === "welcome") {
    return { ok: true, value: { action: "welcome", expectedRevision: candidate.expectedRevision } };
  }
  if (candidate.action === "decline") {
    const reason = normalizeOptionalText(
      "reason" in candidate ? candidate.reason : undefined,
      GARDEN_JOIN_REQUEST_REASON_MAX_LENGTH
    );
    if (!reason) {
      return {
        ok: false,
        error: error(
          `Reason is required and must be ${GARDEN_JOIN_REQUEST_REASON_MAX_LENGTH} characters or fewer.`,
          "reason"
        ),
      };
    }
    return {
      ok: true,
      value: { action: "decline", expectedRevision: candidate.expectedRevision, reason },
    };
  }
  return { ok: false, error: error("Resolution action must be welcome or decline.", "action") };
}
