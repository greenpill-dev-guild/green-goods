import { encodeGardenJoinStewardAuthorization } from "../../public-contracts/join-requests";
import type {
  MemberEmailAccountRequest,
  MemberEmailAccountResponse,
  MemberEmailNoticeRequest,
  MemberEmailNoticeResponse,
  MemberEmailReadRequest,
  MemberEmailReadResponse,
} from "../../public-contracts/member-emails";
import { PUBLIC_AGENT_ROUTES } from "../../public-contracts/routes";
import {
  usableStewardGrant,
  useJoinRequestCountGrantStore,
} from "../../stores/useJoinRequestCountGrantStore";
import { GardenJoinRequestTransportError, requestGardenJoinService } from "./transport";

/**
 * Adding a garden member by email, through the steward read grant kept from Hub sign-in
 * (PRD-1694), so a steward signs nothing more. Like the queue read, a grant the service refuses as
 * invalid or expired is forgotten and the call throws `MemberEmailGrantError("refused")`; with no
 * usable grant it throws `MemberEmailGrantError("none")`. Any other failure is thrown as it came:
 * the grant names no garden, so one garden's refusal says nothing about the others.
 */
export class MemberEmailGrantError extends Error {
  constructor(readonly reason: "none" | "refused") {
    super(
      reason === "none"
        ? "Sign in again to add people by email."
        : "Your Hub sign-in has expired. Sign in again to add people by email."
    );
    this.name = "MemberEmailGrantError";
  }
}

const isAddressLike = (value: unknown) =>
  typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);

/** One member-email call: a JSON POST carrying the steward read grant, answered `ok: true`. */
function postWithGrant<T>(path: string, input: object, token: string): Promise<T> {
  return requestGardenJoinService<T>(path, null, {
    method: "POST",
    body: JSON.stringify(input),
    headers: { Authorization: encodeGardenJoinStewardAuthorization(token) },
  });
}

function invalid(what: string): never {
  throw new GardenJoinRequestTransportError(`Invalid member ${what}.`);
}

async function withStewardGrant<T>(
  scope: string | null,
  call: (token: string) => Promise<T>
): Promise<T> {
  const grant = usableStewardGrant(
    useJoinRequestCountGrantStore.getState().stewardGrantByScope,
    scope
  );
  if (!scope || !grant) throw new MemberEmailGrantError("none");
  try {
    return await call(grant.token);
  } catch (error) {
    if (error instanceof GardenJoinRequestTransportError && error.status === 401) {
      useJoinRequestCountGrantStore.getState().forgetStewardGrant(scope, grant.token);
      throw new MemberEmailGrantError("refused");
    }
    throw error;
  }
}

/** The message id that says why an email could not be added, in the steward's words. */
export function memberEmailFailureId(failure: unknown): string {
  if (failure instanceof MemberEmailGrantError) return "admin.addMember.email.signInAgain";
  if (!(failure instanceof GardenJoinRequestTransportError)) return "admin.addMember.email.failed";
  switch (failure.errorCode) {
    case "account_not_ready":
      return "admin.addMember.email.notReady";
    case "invalid_email":
      return "admin.addMember.enterValidEntry";
    case "provider_unavailable":
    case "chain_unsupported":
      return "admin.addMember.email.unavailable";
  }
  if (failure.status === 429) return "admin.addMember.email.rateLimited";
  return failure.status === 503
    ? "admin.addMember.email.unavailable"
    : "admin.addMember.email.failed";
}

/** The account an email signs in with; the service sets one up when the email has none. */
export function resolveMemberEmailAccount(scope: string | null, input: MemberEmailAccountRequest) {
  return withStewardGrant(scope, async (token) => {
    const response = await postWithGrant<Extract<MemberEmailAccountResponse, { ok: true }>>(
      PUBLIC_AGENT_ROUTES.memberEmailAccount,
      input,
      token
    );
    if (!isAddressLike(response.address) || typeof response.created !== "boolean") {
      invalid("email account");
    }
    return response;
  });
}

/** Tell someone added by email that the add has landed; sent once per role and garden. */
export function sendMemberEmailNotice(scope: string | null, input: MemberEmailNoticeRequest) {
  return withStewardGrant(scope, async (token) => {
    const response = await postWithGrant<Extract<MemberEmailNoticeResponse, { ok: true }>>(
      PUBLIC_AGENT_ROUTES.memberEmailNotice,
      input,
      token
    );
    if (typeof response.sent !== "boolean") invalid("email notice");
    return response;
  });
}

/** The emails this garden's stewards may see, keyed by lower-cased address. */
export function readMemberEmails(scope: string | null, input: MemberEmailReadRequest) {
  return withStewardGrant(scope, async (token) => {
    const { emails } = await postWithGrant<Extract<MemberEmailReadResponse, { ok: true }>>(
      PUBLIC_AGENT_ROUTES.memberEmailRead,
      input,
      token
    );
    const valid =
      emails !== null &&
      typeof emails === "object" &&
      Object.entries(emails).every(
        ([address, email]) => isAddressLike(address) && typeof email === "string"
      );
    if (!valid) invalid("emails");
    return emails;
  });
}
