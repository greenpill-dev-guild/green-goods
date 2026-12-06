/**
 * The issuer's published reserve policy (PRD-1600 ruling 5): its allowance ceiling and the terms
 * it rests on, pinned by HTTPS reference and keccak256 digest on the voucher route's asset. The
 * read checks the fetched bytes against the digest, then the document against the reserve.
 *
 * @module modules/commitment-pooling/voucher-reserve-policy
 */

import { keccak256 } from "viem";
import type { Address } from "../../types/domain";
import { logger } from "../app/logger";
import type { ServiceLiveRoute } from "./service-access-live-config";
import type { VoucherReservePolicy, VoucherReturnBasis } from "./voucher-console";

const MAX_UINT = (1n << 256n) - 1n;
const POLICY_KIND = "green-goods:voucher-reserve-policy";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export async function defaultFetchPolicy(reference: string): Promise<Uint8Array> {
  const response = await fetch(reference, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Reserve policy fetch failed: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export interface PolicyTerms {
  ceiling: bigint;
  terms: { version: bigint; returns: VoucherReturnBasis };
}

const decimal = (value: unknown) =>
  typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) ? BigInt(value) : null;

/**
 * The policy document, version 1: `{ version: 1, kind: "green-goods:voucher-reserve-policy",
 * chainId: 100, token, issuer, ceiling, terms: { revision, returns: { kind, of } } }`, with the
 * ceiling and revision as decimal strings in the token's units. Anything else is no policy.
 */
export function parseVoucherReservePolicy(
  raw: unknown,
  asset: { token: Address; issuer: Address }
): PolicyTerms | null {
  if (!raw || typeof raw !== "object") return null;
  const doc = raw as Record<string, unknown>;
  const terms = doc.terms as Record<string, unknown> | undefined;
  const returns = terms?.returns as Record<string, unknown> | undefined;
  const ceiling = decimal(doc.ceiling);
  const revision = decimal(terms?.revision);
  const of = returns?.of;
  if (
    doc.version !== 1 ||
    doc.kind !== POLICY_KIND ||
    doc.chainId !== 100 ||
    typeof doc.token !== "string" ||
    !same(doc.token, asset.token) ||
    typeof doc.issuer !== "string" ||
    !same(doc.issuer, asset.issuer) ||
    ceiling === null ||
    ceiling === 0n ||
    ceiling >= MAX_UINT ||
    revision === null ||
    revision === 0n ||
    (returns?.kind !== "usable-hours" && returns?.kind !== "access-days") ||
    typeof of !== "number" ||
    !Number.isInteger(of) ||
    of <= 0
  )
    return null;
  return { ceiling, terms: { version: revision, returns: { kind: returns.kind, of } } };
}

/** Fetches the pinned policy, checks its bytes against the pinned digest, then its contents. */
export async function readVoucherReservePolicy(
  pin: ServiceLiveRoute["assets"][number]["reservePolicy"],
  asset: { token: Address; issuer: Address },
  fetchPolicy: (reference: string) => Promise<Uint8Array>
): Promise<{ policy: VoucherReservePolicy; read: PolicyTerms | null }> {
  if (!pin) return { policy: { state: "missing" }, read: null };
  const unreadable = {
    policy: { state: "unreadable", reference: pin.reference },
    read: null,
  } as const;
  try {
    if (!pin.reference.startsWith("https://")) throw new Error("Reserve policy is not HTTPS");
    const bytes = await fetchPolicy(pin.reference);
    if (!same(keccak256(bytes), pin.digest)) throw new Error("Reserve policy digest mismatch");
    const read = parseVoucherReservePolicy(JSON.parse(new TextDecoder().decode(bytes)), asset);
    if (!read) throw new Error("Reserve policy document is malformed");
    return {
      policy: { state: "published", reference: pin.reference, digest: pin.digest },
      read,
    };
  } catch (error) {
    logger.warn("Voucher reserve policy is unreadable", { error, reference: pin.reference });
    return unreadable;
  }
}
