import type { Address, PublicApiError } from "./funding-types";

/**
 * Adding a garden member by email, from the Hub's Add Members.
 *
 * The agent turns an email into that person's Green Goods account: the Openfort embedded wallet
 * the email signs in with, and the Kernel account it owns, which is the address the garden adds.
 * It keeps the email encrypted so the garden's stewards can see who a member is, and sends the
 * person a notice once the add has landed. Every route takes the steward read grant
 * (`Authorization: GG-JoinSteward <token>`) and asks the chain on each call whether the caller
 * stewards or owns the garden, so a grant never reaches a garden its holder does not steward.
 *
 * Who sees an email: the stewards and owners of a garden the email was added to, and only while
 * the person holds a role there. A link from an email to a garden that the person never joined,
 * or has left, is dropped once its grace period ends, and the email goes with its last link.
 */

export type MemberEmailRole =
  | "owner"
  | "steward"
  | "evaluator"
  | "gardener"
  | "funder"
  | "community";

export const MEMBER_EMAIL_ROLES: readonly MemberEmailRole[] = [
  "owner",
  "steward",
  "evaluator",
  "gardener",
  "funder",
  "community",
];

export type MemberEmailLocale = "en" | "es" | "pt";

/** The most addresses one read may ask about: a garden's member list, one page of it. */
export const MEMBER_EMAIL_READ_LIMIT = 200;

/** RFC 5321's limit on a forward path. */
export const MEMBER_EMAIL_MAX_LENGTH = 254;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The email as the agent keeps and looks it up: trimmed and lower-cased. `null` when the text is
 * not an email address, so the Hub and the agent agree on what counts as one.
 */
export function normalizeMemberEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > MEMBER_EMAIL_MAX_LENGTH) return null;
  return EMAIL_PATTERN.test(email) ? email : null;
}

export type MemberEmailApiErrorCode =
  | PublicApiError["errorCode"]
  /** No steward read grant came with the request, or the service no longer honours it. */
  | "grant_required"
  /** The caller does not steward or own this garden. */
  | "garden_role_required"
  /** The chain does not show this address holding the role, so no notice goes out. */
  | "role_not_held"
  /** The email has an account that has no wallet yet; it gets one at its first sign-in. */
  | "account_not_ready"
  | "chain_unsupported";

export type MemberEmailApiError = Omit<PublicApiError, "errorCode"> & {
  errorCode: MemberEmailApiErrorCode;
};

/** `POST PUBLIC_AGENT_ROUTES.memberEmailAccount`: the account an email signs in with. */
export type MemberEmailAccountRequest = {
  chainId: number;
  garden: Address;
  email: string;
};

export type MemberEmailAccountResponse =
  | {
      ok: true;
      /** The Kernel account the email's wallet owns: the address the garden adds. */
      address: Address;
      /** True when this call set the account up; false when the email already had one. */
      created: boolean;
    }
  | MemberEmailApiError;

/** `POST PUBLIC_AGENT_ROUTES.memberEmailNotice`: tell the person they were added. */
export type MemberEmailNoticeRequest = {
  chainId: number;
  garden: Address;
  address: Address;
  role: MemberEmailRole;
  locale: MemberEmailLocale;
};

export type MemberEmailNoticeResponse =
  | {
      ok: true;
      /** False when this person already had the notice for this role in this garden. */
      sent: boolean;
    }
  | MemberEmailApiError;

/** `POST PUBLIC_AGENT_ROUTES.memberEmailRead`: the emails the garden's stewards may see. */
export type MemberEmailReadRequest = {
  chainId: number;
  garden: Address;
  /** At most `MEMBER_EMAIL_READ_LIMIT`. */
  addresses: Address[];
};

export type MemberEmailReadResponse =
  | {
      ok: true;
      /** Lower-cased address to email, only for addresses with an email this garden may see. */
      emails: Record<string, string>;
    }
  | MemberEmailApiError;
