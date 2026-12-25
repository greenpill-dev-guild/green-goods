import {
  encodeGardenJoinAuthorization,
  encodeGardenJoinCountAuthorization,
  encodeGardenJoinStewardAuthorization,
  type CreateGardenJoinRequestInput,
  type GardenJoinRequestAvailabilityResponse,
  type GardenJoinProofEnvelope,
  type GardenJoinRequestApiError,
  type GardenJoinRequestApiErrorCode,
  type GardenJoinRequestCountResponse,
  type GardenJoinRequestKind,
  type GardenJoinRequestQueueResponse,
  type GardenJoinRequestSelfResponse,
  type GardenJoinRequestStewardGrantResponse,
  type GardenJoinStewardGrantProof,
  type ResolveGardenJoinRequestInput,
} from "../../public-contracts/join-requests";
import type { MemberEmailApiErrorCode } from "../../public-contracts/member-emails";
import type { Address } from "../../types/domain";

const REQUEST_TIMEOUT_MS = 10_000;
const AVAILABILITY_ROUTE = "/public/features/garden-join-requests";
const STEWARD_GRANT_ROUTE = "/public/join-requests/steward-grant";

export class GardenJoinRequestTransportError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly errorCode?: GardenJoinRequestApiErrorCode | MemberEmailApiErrorCode,
    readonly outcomeUnknown = false
  ) {
    super(message);
    this.name = "GardenJoinRequestTransportError";
  }
}

export function gardenJoinRequestErrorMessage(error: unknown): {
  id: string;
  defaultMessage: string;
} {
  const errorCode = error instanceof GardenJoinRequestTransportError ? error.errorCode : undefined;

  switch (errorCode) {
    case "request_not_saved":
      return {
        id: "app.garden.joinRequest.error.notSaved",
        defaultMessage: "That didn’t go through. Please try again.",
      };
    case "already_member":
      return {
        id: "app.garden.joinRequest.error.alreadyMember",
        defaultMessage: "You are already a member of this garden.",
      };
    case "already_steward":
      return {
        id: "app.garden.joinRequest.error.alreadySteward",
        defaultMessage: "You already have steward access to this garden.",
      };
    case "signature_invalid":
    case "signature_expired":
      return {
        id: "app.garden.joinRequest.error.authorization",
        defaultMessage: "Please confirm it’s you with your wallet or passkey, then try again.",
      };
    case "idempotency_conflict":
    case "resolution_conflict":
      return {
        id: "app.garden.joinRequest.error.conflict",
        defaultMessage: "This changed or was already used. Check its status and try again.",
      };
    case "request_expired":
      return {
        id: "app.garden.joinRequest.error.expired",
        defaultMessage: "This expired. You can ask again.",
      };
    case "request_not_found":
      return {
        id: "app.garden.joinRequest.error.notFound",
        defaultMessage: "We couldn’t find this. It may have been withdrawn or already answered.",
      };
    case "open_joining_enabled":
      return {
        id: "app.garden.joinRequest.error.openJoining",
        defaultMessage: "This garden is open. Join it directly instead.",
      };
    case "garden_role_required":
      return {
        id: "app.garden.joinRequest.error.permission",
        defaultMessage: "You don’t have permission to change this.",
      };
    case "queue_full":
      return {
        id: "app.garden.joinRequest.error.queueFull",
        defaultMessage: "This garden’s queue is full right now. Please try again later.",
      };
    case "rate_limited":
      return {
        id: "app.garden.joinRequest.error.rateLimited",
        defaultMessage: "Too many attempts. Please try again later.",
      };
    case "chain_unsupported":
      return {
        id: "app.garden.joinRequest.error.unsupportedChain",
        defaultMessage: "This isn’t available on this network.",
      };
    case "request_withdrawn":
      return {
        id: "app.garden.joinRequest.error.withdrawn",
        defaultMessage: "This was already withdrawn.",
      };
    case "provider_unavailable":
    case "internal_error":
    case "origin_not_allowed":
      return {
        id: "app.garden.joinRequest.error.unavailable",
        defaultMessage: "This isn’t available right now. Please try again later.",
      };
    default:
      if (
        error instanceof GardenJoinRequestTransportError &&
        (error.status === undefined || error.status >= 500)
      ) {
        return {
          id: "app.garden.joinRequest.error.unavailable",
          defaultMessage: "This isn’t available right now. Please try again later.",
        };
      }
      return {
        id: "app.garden.joinRequest.error.generic",
        defaultMessage: "That didn’t go through. Please try again.",
      };
  }
}

function apiBaseUrl(): string {
  return (
    import.meta.env.VITE_API_BASE_URL ||
    (import.meta.env.DEV ? "http://localhost:3000" : "https://agent.greengoods.app")
  );
}

function collectionRoute(gardenAddress: Address): string {
  return `/public/gardens/${encodeURIComponent(gardenAddress.toLowerCase())}/join-requests`;
}

function scopedRoute(path: string, proof: GardenJoinProofEnvelope): string {
  return proof.kind ? `${path}?kind=${encodeURIComponent(proof.kind)}` : path;
}

function isCountGrant(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const { token, expiresAt } = value as { token?: unknown; expiresAt?: unknown };
  return typeof token === "string" && token.length > 0 && Number.isSafeInteger(expiresAt);
}

function assertQueueResponse(payload: object, kind: GardenJoinRequestKind): void {
  if (
    !("items" in payload) ||
    !Array.isArray(payload.items) ||
    !payload.items.every((record) => hasRequestKind(record, kind)) ||
    ("countGrant" in payload && !isCountGrant(payload.countGrant))
  ) {
    throw new Error("Invalid garden request queue.");
  }
}

function hasRequestKind(record: unknown, kind: GardenJoinRequestKind): boolean {
  return Boolean(
    record &&
      typeof record === "object" &&
      ("kind" in record ? record.kind : "garden_membership") === kind
  );
}

function assertSecureApiBaseUrl(baseUrl: string): void {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new GardenJoinRequestTransportError("The garden request service URL is invalid.");
  }
  const isLoopback =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
    throw new GardenJoinRequestTransportError(
      "The garden request service requires a secure HTTPS connection."
    );
  }
}

async function request<T>(
  path: string,
  proof: GardenJoinProofEnvelope | null,
  init: RequestInit = {},
  baseUrl = apiBaseUrl()
): Promise<T> {
  assertSecureApiBaseUrl(baseUrl);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(proof ? { Authorization: encodeGardenJoinAuthorization(proof) } : {}),
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      if (controller.signal.aborted) throw error;
      payload = null;
    }
    if (!response.ok) {
      const failure = payload as Partial<
        Omit<GardenJoinRequestApiError, "errorCode"> & {
          errorCode: GardenJoinRequestApiErrorCode | MemberEmailApiErrorCode;
        }
      > | null;
      throw new GardenJoinRequestTransportError(
        failure?.message ?? "The garden request could not be completed.",
        response.status,
        failure?.errorCode,
        init.method !== "GET" &&
          response.status >= 500 &&
          failure?.errorCode !== "request_not_saved"
      );
    }
    if (!payload || typeof payload !== "object" || !("ok" in payload) || payload.ok !== true) {
      throw new Error("Invalid garden request response.");
    }
    const expectedKind = proof?.kind ?? "garden_membership";
    if (proof?.action === "create" || proof?.action === "read_self") {
      const record = "request" in payload ? payload.request : undefined;
      const emptyStatus = init.method === "GET" && record === null;
      if (
        !emptyStatus &&
        (!record ||
          typeof record !== "object" ||
          !("id" in record) ||
          typeof record.id !== "string" ||
          !("state" in record) ||
          !["pending", "welcomed", "declined"].includes(String(record.state)) ||
          !hasRequestKind(record, expectedKind))
      ) {
        throw new Error("Invalid garden request status.");
      }
    }
    if (proof?.action === "list") assertQueueResponse(payload, expectedKind);
    if (
      (proof?.action === "welcome" || proof?.action === "decline") &&
      (!("request" in payload) || !hasRequestKind(payload.request, expectedKind))
    ) {
      throw new Error("Invalid garden request resolution.");
    }
    if (!proof && path === AVAILABILITY_ROUTE) {
      if (
        !("enabled" in payload) ||
        typeof payload.enabled !== "boolean" ||
        ("supportedKinds" in payload &&
          (!Array.isArray(payload.supportedKinds) ||
            !payload.supportedKinds.every(
              (kind) => kind === "garden_membership" || kind === "steward_access"
            ))) ||
        ("memberEmails" in payload && typeof payload.memberEmails !== "boolean")
      ) {
        throw new Error("Invalid garden request availability.");
      }
    }
    return payload as T;
  } catch (error) {
    if (error instanceof GardenJoinRequestTransportError) throw error;
    throw new GardenJoinRequestTransportError(
      "The garden request service could not be reached.",
      undefined,
      undefined,
      init.method !== undefined && init.method !== "GET"
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

export const gardenJoinRequestTransport = {
  availability(baseUrl = apiBaseUrl()) {
    return request<GardenJoinRequestAvailabilityResponse>(
      AVAILABILITY_ROUTE,
      null,
      { method: "GET" },
      baseUrl
    );
  },

  create(
    gardenAddress: Address,
    input: CreateGardenJoinRequestInput,
    proof: GardenJoinProofEnvelope,
    baseUrl?: string
  ) {
    if ((input.kind ?? "garden_membership") !== (proof.kind ?? "garden_membership")) {
      return Promise.reject(
        new GardenJoinRequestTransportError(
          "Request kind does not match its authorization.",
          400,
          "invalid_request"
        )
      );
    }
    return request<GardenJoinRequestSelfResponse>(
      collectionRoute(gardenAddress),
      proof,
      { method: "POST", body: JSON.stringify(input) },
      baseUrl
    );
  },

  mine(gardenAddress: Address, proof: GardenJoinProofEnvelope, baseUrl?: string) {
    return request<GardenJoinRequestSelfResponse>(
      scopedRoute(`${collectionRoute(gardenAddress)}/me`, proof),
      proof,
      { method: "GET" },
      baseUrl
    );
  },

  withdraw(gardenAddress: Address, proof: GardenJoinProofEnvelope, baseUrl?: string) {
    return request<{ ok: true }>(
      scopedRoute(`${collectionRoute(gardenAddress)}/me`, proof),
      proof,
      { method: "DELETE" },
      baseUrl
    );
  },

  list(
    gardenAddress: Address,
    options: { limit: number; cursor?: string },
    proof: GardenJoinProofEnvelope,
    baseUrl?: string
  ) {
    const params = new URLSearchParams({ state: "pending", limit: String(options.limit) });
    if (options.cursor) params.set("cursor", options.cursor);
    if (proof.kind) params.set("kind", proof.kind);
    return request<GardenJoinRequestQueueResponse>(
      `${collectionRoute(gardenAddress)}?${params}`,
      proof,
      { method: "GET" },
      baseUrl
    );
  },

  /**
   * One queue page read with the steward read grant from Hub sign-in (PRD-1694): no signature.
   * The service still checks the account's role in this garden before it answers.
   */
  async listWithStewardGrant(
    gardenAddress: Address,
    options: { limit: number; cursor?: string; kind: GardenJoinRequestKind },
    token: string,
    baseUrl?: string
  ) {
    const params = new URLSearchParams({ state: "pending", limit: String(options.limit) });
    if (options.cursor) params.set("cursor", options.cursor);
    if (options.kind !== "garden_membership") params.set("kind", options.kind);
    const response = await request<GardenJoinRequestQueueResponse>(
      `${collectionRoute(gardenAddress)}?${params}`,
      null,
      { method: "GET", headers: { Authorization: encodeGardenJoinStewardAuthorization(token) } },
      baseUrl
    );
    assertQueueResponse(response, options.kind);
    return response;
  },

  /** Trade the steward's sign-in signature for a steward read grant. */
  async stewardGrant(proof: GardenJoinStewardGrantProof, baseUrl?: string) {
    const response = await request<GardenJoinRequestStewardGrantResponse>(
      STEWARD_GRANT_ROUTE,
      null,
      { method: "POST", body: JSON.stringify({ proof }) },
      baseUrl
    );
    if (!isCountGrant(response.grant)) {
      throw new GardenJoinRequestTransportError("Invalid steward read grant.");
    }
    return response.grant;
  },

  /**
   * The garden's waiting total, or one queue's with `kind`; an older service sends the total.
   * `grant` says which grant the token is: a garden's count grant or the steward read grant.
   */
  async count(
    gardenAddress: Address,
    token: string,
    options: { kind?: GardenJoinRequestKind; grant?: "count" | "steward" } = {},
    baseUrl?: string
  ) {
    const query = options.kind ? `?kind=${encodeURIComponent(options.kind)}` : "";
    const authorization =
      options.grant === "steward"
        ? encodeGardenJoinStewardAuthorization(token)
        : encodeGardenJoinCountAuthorization(token);
    const response = await request<GardenJoinRequestCountResponse>(
      `${collectionRoute(gardenAddress)}/count${query}`,
      null,
      { method: "GET", headers: { Authorization: authorization } },
      baseUrl
    );
    if (!Number.isSafeInteger(response.waiting) || response.waiting < 0) {
      throw new GardenJoinRequestTransportError("Invalid garden request count.");
    }
    return response;
  },

  resolve(
    gardenAddress: Address,
    requestId: string,
    input: ResolveGardenJoinRequestInput,
    proof: GardenJoinProofEnvelope,
    baseUrl?: string
  ) {
    return request<{
      ok: true;
      request: GardenJoinRequestQueueResponse["items"][number];
      pendingOnchainMembership?: boolean;
      pendingOnchainRole?: boolean;
    }>(
      `${collectionRoute(gardenAddress)}/${encodeURIComponent(requestId)}/resolve`,
      proof,
      { method: "POST", body: JSON.stringify(input) },
      baseUrl
    );
  },
};

/** The service's request, for the steward-grant calls kept beside this module (member emails). */
export { request as requestGardenJoinService };
