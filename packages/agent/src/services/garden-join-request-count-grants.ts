import { timingSafeEqual } from "node:crypto";
import type { Address } from "@green-goods/shared/public-contracts";
import type { GardenJoinRequestCountGrant } from "@green-goods/shared/public-contracts/join-requests";
import {
  GARDEN_JOIN_REQUEST_RETENTION_MS,
  type GardenJoinRequestCipher,
} from "./garden-join-requests";

// As long as a request can wait unanswered. Using a grant never extends it; only a signed queue
// read issues a new one, so each browser proves the steward is present at least this often.
const COUNT_GRANT_LIFETIME_SECONDS = GARDEN_JOIN_REQUEST_RETENTION_MS / 1000;

/** Whose read a grant carries. The role is left out: the chain answers that on every read. */
type GardenJoinRequestCountGrantSubject = {
  chainId: number;
  gardenAddress: Address;
  accountAddress: Address;
};

/** A steward read grant names no garden: the role read decides which gardens it reads. */
type GardenJoinRequestStewardGrantSubject = {
  chainId: number;
  accountAddress: Address;
};

/**
 * What a verified token allows. A count grant reads one garden's waiting total and nothing else;
 * a steward grant also reads names and notes, in any garden where the account is a steward.
 */
export type GardenJoinRequestGrantSubject =
  | ({ scope: "count" } & GardenJoinRequestCountGrantSubject)
  | ({ scope: "steward_read" } & GardenJoinRequestStewardGrantSubject);

export type GardenJoinRequestCountGrants = {
  issue(subject: GardenJoinRequestCountGrantSubject, nowMs: number): GardenJoinRequestCountGrant;
  issueStewardRead(
    subject: GardenJoinRequestStewardGrantSubject,
    nowMs: number
  ): GardenJoinRequestCountGrant;
  /** `scope` is what the caller's authorization prefix says the token is; each has its own key. */
  verify(
    token: string | null,
    nowMs: number,
    scope: GardenJoinRequestGrantSubject["scope"]
  ): GardenJoinRequestGrantSubject | undefined;
};

type CountGrantPayload = GardenJoinRequestCountGrantSubject & { version: 1; expiresAt: number };
type StewardGrantPayload = GardenJoinRequestStewardGrantSubject & {
  version: 2;
  scope: "steward_read";
  expiresAt: number;
};

/**
 * Tokens that let a steward's browser read join requests without a signature. Each is signed with
 * the join-request key under its own label, so rotating that key ends every grant, and no server
 * state is kept. A count grant (version 1) comes with a signed queue read and reveals one garden's
 * waiting total. A steward grant (version 2) comes from the one signature made at Hub sign-in and
 * reads any garden's queue, names and notes included; a stolen one reads only what the account
 * that earned it may read, for as long as it keeps its role.
 */
export function createGardenJoinRequestCountGrants(
  cipher: Pick<GardenJoinRequestCipher, "countGrantKey" | "stewardGrantKey">
): GardenJoinRequestCountGrants {
  const keyFor = (scope: GardenJoinRequestGrantSubject["scope"]) =>
    scope === "count" ? cipher.countGrantKey : cipher.stewardGrantKey;
  function sign(payload: CountGrantPayload | StewardGrantPayload): GardenJoinRequestCountGrant {
    const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const mac = keyFor(payload.version === 1 ? "count" : "steward_read")(encoded);
    return { token: `${encoded}.${mac}`, expiresAt: payload.expiresAt };
  }
  return {
    issue(subject, nowMs) {
      const expiresAt = Math.floor(nowMs / 1000) + COUNT_GRANT_LIFETIME_SECONDS;
      return sign({ version: 1, ...subject, expiresAt });
    },
    issueStewardRead(subject, nowMs) {
      const expiresAt = Math.floor(nowMs / 1000) + COUNT_GRANT_LIFETIME_SECONDS;
      return sign({
        version: 2,
        scope: "steward_read",
        chainId: subject.chainId,
        accountAddress: subject.accountAddress,
        expiresAt,
      });
    },
    verify(token, nowMs, scope) {
      const [payload, signature, extra] = token?.split(".") ?? [];
      if (!payload || !signature || extra !== undefined) return undefined;
      const supplied = Buffer.from(signature);
      const expected = Buffer.from(keyFor(scope)(payload));
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        return undefined;
      }
      const grant = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as
        | CountGrantPayload
        | StewardGrantPayload;
      if (grant.expiresAt <= Math.floor(nowMs / 1000)) return undefined;
      if (grant.version === 1 && scope === "count") {
        return {
          scope: "count",
          chainId: grant.chainId,
          gardenAddress: grant.gardenAddress,
          accountAddress: grant.accountAddress,
        };
      }
      if (grant.version === 2 && grant.scope === "steward_read" && scope === "steward_read") {
        return {
          scope: "steward_read",
          chainId: grant.chainId,
          accountAddress: grant.accountAddress,
        };
      }
      return undefined;
    },
  };
}
