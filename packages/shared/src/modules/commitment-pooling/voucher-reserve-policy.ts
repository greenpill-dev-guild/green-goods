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
import type { VoucherReservePolicy } from "./voucher-console";

const MAX_UINT = (1n << 256n) - 1n;
const POLICY_KIND = "green-goods:voucher-reserve-policy";
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const POLICY_CACHE_LIMIT = 16;
/** Policy bytes by the digest they matched: the same digest always names the same bytes. */
const policyBytes = new Map<string, Uint8Array>();

export async function defaultFetchPolicy(reference: string): Promise<Uint8Array> {
  const response = await fetch(reference, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Reserve policy fetch failed: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export interface PolicyTerms {
  /** The issuance ceiling: the most the issuer means to issue. */
  ceiling: bigint;
  /**
   * The reward allowance ceiling: the most promised rewards may be allowed to draw from the
   * reserve, a separate number from issuance. Null while the policy doesn't state one, and Raise
   * Allowance stays refused until it does (ruling 5).
   */
  allowanceCeiling: bigint | null;
}

const decimal = (value: unknown) =>
  typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) ? BigInt(value) : null;
const finite = (value: bigint | null): value is bigint =>
  value !== null && value > 0n && value < MAX_UINT;

/**
 * The policy document, version 1: `{ version: 1, kind: "green-goods:voucher-reserve-policy",
 * chainId: 100, token, issuer, decimals, ceiling, allowanceCeiling? }`. Each ceiling is a decimal
 * string in the token's base units (12 vouchers of a 6-decimal token is "12000000"), and
 * `decimals` must equal the token's, so a document written in whole vouchers can't pass for one
 * in base units. Anything else is no policy.
 */
export function parseVoucherReservePolicy(
  raw: unknown,
  asset: { token: Address; issuer: Address; decimals: number }
): PolicyTerms | null {
  if (!raw || typeof raw !== "object") return null;
  const doc = raw as Record<string, unknown>;
  const ceiling = decimal(doc.ceiling);
  const allowanceCeiling =
    doc.allowanceCeiling === undefined ? null : decimal(doc.allowanceCeiling);
  if (
    doc.version !== 1 ||
    doc.kind !== POLICY_KIND ||
    doc.chainId !== 100 ||
    typeof doc.token !== "string" ||
    !same(doc.token, asset.token) ||
    typeof doc.issuer !== "string" ||
    !same(doc.issuer, asset.issuer) ||
    doc.decimals !== asset.decimals ||
    !finite(ceiling) ||
    (doc.allowanceCeiling !== undefined && !finite(allowanceCeiling))
  )
    return null;
  return { ceiling, allowanceCeiling };
}

/** Fetches the pinned policy, checks its bytes against the pinned digest, then its contents. */
export async function readVoucherReservePolicy(
  pin: ServiceLiveRoute["assets"][number]["reservePolicy"],
  asset: { token: Address; issuer: Address; decimals: number },
  fetchPolicy: (reference: string) => Promise<Uint8Array>
): Promise<{ policy: VoucherReservePolicy; read: PolicyTerms | null }> {
  if (!pin) return { policy: { state: "missing" }, read: null };
  const unreadable = {
    policy: { state: "unreadable", reference: pin.reference },
    read: null,
  } as const;
  try {
    if (!pin.reference.startsWith("https://")) throw new Error("Reserve policy is not HTTPS");
    // A pinned digest names exact bytes, so bytes that matched it once are kept by digest.
    const bytes = policyBytes.get(pin.digest) ?? (await fetchPolicy(pin.reference));
    if (!same(keccak256(bytes), pin.digest)) throw new Error("Reserve policy digest mismatch");
    if (policyBytes.size >= POLICY_CACHE_LIMIT)
      policyBytes.delete(policyBytes.keys().next().value!);
    policyBytes.set(pin.digest, bytes);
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
