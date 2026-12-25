import type { Address, PublicApiError } from "./core";

export {
  buildGardenJoinProofMessage,
  decodeGardenJoinAuthorization,
  decodeGardenJoinCountAuthorization,
  decodeGardenJoinStewardAuthorization,
  encodeGardenJoinAuthorization,
  encodeGardenJoinCountAuthorization,
  encodeGardenJoinStewardAuthorization,
  buildGardenJoinStewardGrantMessage,
} from "./join-request-auth";
export {
  validateGardenJoinProofEnvelope,
  validateGardenJoinStewardGrantProof,
} from "./join-request-proof";

export const GARDEN_JOIN_REQUEST_DEFAULT_PAGE_SIZE = 25;
export const GARDEN_JOIN_REQUEST_MAX_PAGE_SIZE = 100;
export const GARDEN_JOIN_REQUEST_DISPLAY_NAME_MAX_LENGTH = 80;
export const GARDEN_JOIN_REQUEST_NOTE_MAX_LENGTH = 500;
export const GARDEN_JOIN_REQUEST_REASON_MAX_LENGTH = 500;

export type GardenJoinRequestState = "pending" | "welcomed" | "declined";
export type GardenJoinRequestKind = "garden_membership" | "steward_access";
export type GardenJoinRequestedVia = "garden_detail" | "admin_access" | "account_profile";
export type GardenJoinProofAction =
  | "create"
  | "read_self"
  | "list"
  | "welcome"
  | "decline"
  | "withdraw";

export type GardenJoinRequestApiErrorCode =
  | PublicApiError["errorCode"]
  | "signature_invalid"
  | "signature_expired"
  | "garden_role_required"
  | "request_not_found"
  | "request_not_saved"
  | "already_member"
  | "already_steward"
  | "open_joining_enabled"
  | "idempotency_conflict"
  | "resolution_conflict"
  | "request_expired"
  | "request_withdrawn"
  | "queue_full"
  | "chain_unsupported";

export type GardenJoinRequestApiError = Omit<PublicApiError, "errorCode"> & {
  errorCode: GardenJoinRequestApiErrorCode;
};

export type GardenJoinProofEnvelope = {
  version: 1;
  chainId: number;
  gardenAddress: Address;
  accountAddress: Address;
  action: GardenJoinProofAction;
  /** Omitted on legacy membership proofs; present kinds are part of the signed message. */
  kind?: GardenJoinRequestKind;
  nonce: `0x${string}`;
  issuedAt: number;
  expiresAt: number;
  signature: `0x${string}`;
  requestId?: string;
  cursor?: string;
  expectedRevision?: number;
  factory?: Address;
  factoryData?: `0x${string}`;
  /** Explicit, signed permission for own status reads until this proof expires. */
  readSelf?: { audience: string; content: CreateGardenJoinRequestInput };
};

/**
 * A steward's one signature, made at Hub sign-in, that the service trades for a steward read grant
 * (`GardenJoinRequestStewardGrant`). It names no garden: the grant reads any garden's queue, and
 * the service checks the account's role in that garden on every read.
 */
export type GardenJoinStewardGrantProof = {
  version: 1;
  chainId: number;
  /** The Hub origin the steward signed on; the service accepts only the origin that sends it. */
  origin: string;
  accountAddress: Address;
  nonce: `0x${string}`;
  issuedAt: number;
  expiresAt: number;
  signature: `0x${string}`;
  factory?: Address;
  factoryData?: `0x${string}`;
};

export type GardenJoinProofContent = {
  displayName?: string;
  note?: string | null;
  reason?: string;
  requestedVia?: GardenJoinRequestedVia;
  state?: GardenJoinRequestState;
  limit?: number;
};

export type CreateGardenJoinRequestInput = {
  kind?: GardenJoinRequestKind;
  displayName: string;
  note?: string | null;
  requestedVia: GardenJoinRequestedVia;
};

export type ResolveGardenJoinRequestInput =
  | { action: "welcome"; expectedRevision: number }
  | { action: "decline"; expectedRevision: number; reason: string };

export type GardenJoinRequestSelfRecord = {
  id: string;
  kind: GardenJoinRequestKind;
  state: GardenJoinRequestState;
  revision: number;
  requestedVia: GardenJoinRequestedVia;
  requestedAt: string;
  expiresAt: string;
  resolvedAt?: string;
  reason?: string;
  canAskAgain: boolean;
};

export type GardenJoinRequestQueueItem = GardenJoinRequestSelfRecord & {
  accountAddress: Address;
  displayName: string;
  note?: string;
};

export type GardenJoinRequestSelfResponse = {
  ok: true;
  request: GardenJoinRequestSelfRecord | null;
};

/**
 * A read of how many requests wait in one garden, issued with a signed queue read so a badge never
 * has to ask for a signature. It reads nothing else, and the service checks the account's role on
 * every use.
 */
export type GardenJoinRequestCountGrant = {
  token: string;
  /** Seconds since the epoch. */
  expiresAt: number;
};

/**
 * What a steward's sign-in signature earns: reading the queue and the count of any garden the
 * account stewards, without another signature, until it expires. The service checks the role on
 * chain at every read, so a grant held by an account that is not a steward there reads nothing.
 */
export type GardenJoinRequestStewardGrant = GardenJoinRequestCountGrant;

export type GardenJoinRequestStewardGrantResponse = {
  ok: true;
  grant: GardenJoinRequestStewardGrant;
};

export type GardenJoinRequestQueueResponse = {
  ok: true;
  items: GardenJoinRequestQueueItem[];
  nextCursor?: string;
  rateLimitedRecently: boolean;
  /** Older services omit this field. */
  countGrant?: GardenJoinRequestCountGrant;
};

export type GardenJoinRequestCountResponse = {
  ok: true;
  /** Pending requests of every kind in the garden. */
  waiting: number;
};

export type GardenJoinRequestAvailabilityResponse = {
  ok: true;
  enabled: boolean;
  /** Older services omit this field and support garden_membership only. */
  supportedKinds?: GardenJoinRequestKind[];
  /** Whether stewards can add members by email; older services omit it, meaning no. */
  memberEmails?: boolean;
};

export type GardenJoinValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: GardenJoinRequestApiError };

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
