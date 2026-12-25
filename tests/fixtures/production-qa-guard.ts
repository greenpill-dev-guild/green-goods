// The checks a production QA case passes before any upload, queue admission or signature. An
// approved write case carries Afo's approval as a private file (never in Git): the case, its chain,
// garden, signer role and address, its limits and how many broadcasts it may make. A run claims a
// broadcast before it signs, so a repeated or duplicated job is refused until the earlier attempt
// is reconciled. A case signs nothing but its sends unless the approval names the signature. Claims are kept per write target (case, chain, garden, signer), so a renewed or
// replaced approval still sees an earlier attempt that was never reconciled.
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";

export const WITHDRAWAL_ID = "ADM-067";

export type GuardCode =
  | "not-approved"
  | "expired"
  | "wrong-target"
  | "wrong-chain"
  | "wrong-garden"
  | "wrong-signer"
  | "over-limit"
  | "no-fee-estimate"
  | "duplicate"
  | "signature-not-approved";

export class GuardRefusal extends Error {
  constructor(
    readonly code: GuardCode,
    message: string
  ) {
    super(`${code}: ${message}`);
    this.name = "GuardRefusal";
  }
}

/**
 * A signature a case may make besides its sends, named exactly: EIP-712 typed data for one contract
 * and primary type on the case's chain, or a Sign-In with Ethereum message for one host.
 */
export type ApprovedSignature =
  | { kind: "typedData"; verifyingContract: string; primaryType: string }
  | { kind: "siwe"; domain: string };

/** What the page asked to sign, as the signer read it from the request. */
export type SignatureRequest =
  | { kind: "typedData"; chainId: number; verifyingContract: string; primaryType: string }
  | { kind: "siwe"; domain: string };

/** One case of Afo's approval, as the private approval file records it. */
export interface ApprovedCase {
  caseId: string;
  machine: string;
  origin: string;
  chainId: number;
  gardenAddress: string;
  /**
   * The QA wallet the case signs with, or "passkey" for the QA passkey's smart account, whose
   * UserOperations the passkey gate lets through (tests/fixtures/qa-passkey-gate.ts).
   */
  signerRole: "gardener" | "steward" | "evaluator" | "passkey";
  signerAddress: string;
  maxBroadcasts: number;
  /** ADM-067 only. The approved vault must also match the live Octant registry. */
  withdrawalVault?: string;
  /** ADM-202 authorizes only this QA account's newly granted Steward hat and its restoration. */
  stewardRoleCycle?: { recipient: string; restoreNewStewardRole: boolean };
  /** PWA-162 steward cleanup of a previously role-free QA applicant after PWA-051. */
  soleGardenerReset?: { recipient: string };
  /** ADM-215 grant and restoration of precisely the two designated QA Gardener hats. */
  memberBatch?: { recipients: string[]; ens: string; restoreNewGardenerRoles: boolean };
  /** The largest network fee the signer may accept for one broadcast, in wei. */
  maxFeeWei: string;
  /** Signatures this case may make besides its sends; none when absent. */
  signatures?: ApprovedSignature[];
  /**
   * The App's profile photo messages this case may sign ("set" to save a photo, "clear" to remove
   * it), each once, in this order; none when absent. They are signatures, never broadcasts.
   */
  profileAvatar?: ("set" | "clear")[];
  /** Specific garden request signatures permitted for this QA case. */
  joinProofs?: {
    kind: "garden_membership" | "steward_access";
    action: "list" | "read_self" | "create" | "welcome" | "decline" | "withdraw";
  }[];
}

export interface Approval {
  id: string;
  approvedBy: string;
  approvedAt: string;
  expiresAt: string;
  cases: ApprovedCase[];
  /**
   * Afo's consent for the QA accounts to accept the App's upload Terms of Use ("Before You Share")
   * when a fresh QA browser asks before an upload. Without it a write case that meets the terms
   * stops as Blocked.
   */
  acceptUploadTerms?: boolean;
}

/** What the run observed in the browser and the wallet just before the first write. */
export interface Observed {
  caseId: string;
  machine: string;
  origin: string;
  chainId: number;
  gardenAddress: string;
  signerAddress: string;
  signerRole?: ApprovedCase["signerRole"];
  /**
   * The wallet's fee estimate for the broadcast about to be signed, in wei ("0" when sponsored).
   * Without one the approved maximum cannot be checked, so the preflight refuses.
   */
  feeWei?: string;
}

/** How a claimed attempt ended: a broadcast with its hash, or nothing sent. */
export type Reconciliation = { hash: string } | { nothingSent: true };

interface ClaimRecord {
  caseId?: string;
  jobId: string;
  approvalId?: string;
  claimedAt?: string;
  reconciled?: unknown;
  signedHash?: string;
}

function reconciliationOf(value: unknown): Reconciliation | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(record.hash)) {
    return { hash: record.hash };
  }
  if (record.nothingSent === true) return { nothingSent: true };
  return null;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function assertApprovalCurrent(approval: Approval, now = new Date()): void {
  if (!(Date.parse(approval.expiresAt) > now.getTime())) {
    throw new GuardRefusal("expired", `approval ${approval.id} expired at ${approval.expiresAt}`);
  }
}

/** Returns the approved case the observation matches, or throws the first refusal. */
export function preflight(approval: Approval, observed: Observed, now = new Date()): ApprovedCase {
  const entries = approval.cases.filter((c) => c.caseId === observed.caseId);
  if (!entries.length) {
    throw new GuardRefusal("not-approved", `${observed.caseId} is not in approval ${approval.id}`);
  }
  assertApprovalCurrent(approval, now);
  const matching = entries.filter(
    (entry) =>
      same(entry.signerAddress, observed.signerAddress) &&
      (observed.signerRole === undefined || entry.signerRole === observed.signerRole)
  );
  if (matching.length !== 1) {
    throw new GuardRefusal(
      "wrong-signer",
      "This case needs one unambiguous grant for the observed signer and role"
    );
  }
  const [approved] = matching;
  if (approved.machine !== observed.machine || approved.origin !== observed.origin) {
    throw new GuardRefusal(
      "wrong-target",
      `approved for ${approved.origin} on ${approved.machine}, observed ${observed.origin} on ${observed.machine}`
    );
  }
  if (approved.chainId !== observed.chainId) {
    throw new GuardRefusal(
      "wrong-chain",
      `approved chain ${approved.chainId}, the app or wallet is on ${observed.chainId}`
    );
  }
  if (!same(approved.gardenAddress, observed.gardenAddress)) {
    throw new GuardRefusal("wrong-garden", "the selected garden is not the approved garden");
  }
  if (observed.feeWei === undefined || !/^\d+$/.test(observed.feeWei)) {
    throw new GuardRefusal(
      "no-fee-estimate",
      "the wallet gave no fee estimate for this broadcast, so the approved maximum fee cannot be checked"
    );
  }
  if (BigInt(observed.feeWei) > BigInt(approved.maxFeeWei)) {
    throw new GuardRefusal(
      "over-limit",
      `fee ${observed.feeWei} wei is above the approved ${approved.maxFeeWei} wei`
    );
  }
  return approved;
}

/**
 * Returns the approved signature a request matches, or refuses. Typed data must be on the case's
 * chain, for the named contract and primary type; a sign-in message must be for the named host.
 */
export function approvedSignature(
  approved: ApprovedCase,
  request: SignatureRequest
): ApprovedSignature {
  const match = (approved.signatures ?? []).find((allowed) =>
    allowed.kind === "typedData" && request.kind === "typedData"
      ? request.chainId === approved.chainId &&
        same(allowed.verifyingContract, request.verifyingContract) &&
        allowed.primaryType === request.primaryType
      : allowed.kind === "siwe" && request.kind === "siwe"
        ? allowed.domain.toLowerCase() === request.domain.toLowerCase()
        : false
  );
  if (!match) {
    const what =
      request.kind === "typedData"
        ? `${request.primaryType} for ${request.verifyingContract} on chain ${request.chainId}`
        : `a sign-in for ${request.domain}`;
    throw new GuardRefusal("signature-not-approved", `${approved.caseId} may not sign ${what}`);
  }
  return match;
}

const requestCreationCases = ["ADM-139", "ADM-217"];

function broadcastTarget(chainId: number, garden: string, signer: string) {
  return [chainId, garden, signer].join("-").toLowerCase();
}

function broadcastDirectory(ledgerDir: string, caseId: string, target: string) {
  if (caseId === WITHDRAWAL_ID) return withdrawalLedger(ledgerDir);
  return join(
    ledgerDir,
    requestCreationCases.includes(caseId) ? "protocol-request" : caseId,
    target
  );
}

const claimNumber = (name: string) => Number(name.match(/^claim-(\d+)\.json$/)?.[1] ?? 0);

function claimFiles(dir: string) {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => claimNumber(name) > 0)
        .sort((left, right) => claimNumber(left) - claimNumber(right))
    : [];
}

function readClaims(dir: string, files: string[], caseId?: string): ClaimRecord[] {
  return files.map((name) => ({
    caseId,
    ...JSON.parse(readFileSync(join(dir, name), "utf8")),
  }));
}

function legacyRequestClaims(ledgerDir: string, target: string, caseId: string) {
  const dir = join(ledgerDir, caseId, target);
  return readClaims(dir, claimFiles(dir), caseId);
}

/** Read the case's receipts, including claims made before the Request cases shared a ledger. */
export function readBroadcastClaims(
  ledgerDir: string,
  caseId: string,
  chainId: number,
  garden: string,
  signer: string
) {
  const target = broadcastTarget(chainId, garden, signer);
  const dir = broadcastDirectory(ledgerDir, caseId, target);
  const claims = readClaims(dir, claimFiles(dir));
  const caseClaims = requestCreationCases.includes(caseId)
    ? [
        ...legacyRequestClaims(ledgerDir, target, caseId),
        ...claims.filter((claim) => claim.caseId === caseId),
      ]
    : claims;
  return caseClaims.map(({ jobId, reconciled }) => ({
    jobId,
    outcome: reconciliationOf(reconciled),
  }));
}

/**
 * Claims the next broadcast before signing. Both protocol Request cases reserve in the same
 * target folder so concurrent workers cannot claim two creations for the same job.
 * Before claiming:
 * - any claim that is not reconciled (with a broadcast hash or as nothing sent) refuses the job,
 *   whichever approval made it;
 * - only claims reconciled with a hash, under this approval, use up its maxBroadcasts. A claim
 *   reconciled as nothing sent leaves the allowance as it was, so the attempt can be retried.
 */
export function claimBroadcast(
  ledgerDir: string,
  approval: Approval,
  approved: ApprovedCase,
  jobId: string
): string {
  const { caseId } = approved;
  const target = broadcastTarget(approved.chainId, approved.gardenAddress, approved.signerAddress);
  const dir = broadcastDirectory(ledgerDir, caseId, target);
  mkdirSync(dir, { recursive: true });
  const files = claimFiles(dir);
  const requestCreation = requestCreationCases.includes(caseId);
  const claims = readClaims(dir, files, caseId);
  if (requestCreation) {
    for (const legacyCase of requestCreationCases) {
      claims.push(...legacyRequestClaims(ledgerDir, target, legacyCase));
    }
  }
  let used = 0;
  for (const prior of claims) {
    const outcome = reconciliationOf(prior.reconciled);
    if (!outcome) {
      throw new GuardRefusal(
        "duplicate",
        `${prior.caseId} was claimed by job ${prior.jobId} and is not reconciled`
      );
    }
    // Each case creates one record per job, even if the grant covers several jobs.
    if ((caseId === "ADM-046" || requestCreation) && prior.jobId === jobId && "hash" in outcome) {
      throw new GuardRefusal(
        "duplicate",
        `This job already broadcast its ${prior.caseId} creation`
      );
    }
    if (
      "hash" in outcome &&
      (caseId === WITHDRAWAL_ID || (prior.caseId === caseId && prior.approvalId === approval.id))
    )
      used++;
  }
  if (used >= (approved.caseId === WITHDRAWAL_ID ? 1 : approved.maxBroadcasts)) {
    throw new GuardRefusal(
      "over-limit",
      `${approved.caseId} already sent its ${approved.maxBroadcasts} approved broadcast(s) under approval ${approval.id}`
    );
  }
  const next = claimNumber(files.at(-1) ?? "") + 1;
  const claim = join(dir, `claim-${next}.json`);
  let fd: number;
  try {
    fd = openSync(claim, "wx");
  } catch (error) {
    // Only a file that already exists means another job claimed it; any other failure is a
    // storage problem the caller must see.
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new GuardRefusal(
        "duplicate",
        `another job claimed attempt ${next} of ${approved.caseId}`
      );
    }
    throw error;
  }
  const record: ClaimRecord = {
    ...(requestCreation ? { caseId } : {}),
    jobId,
    approvalId: approval.id,
    claimedAt: new Date().toISOString(),
  };
  writeSync(fd, `${JSON.stringify(record)}\n`);
  closeSync(fd);
  return claim;
}

/**
 * Records, once, how a claimed attempt ended: the broadcast's hash, or that nothing was sent. A run
 * that cannot tell whether its broadcast left leaves the claim unreconciled, so later jobs stay
 * refused until a person checks the chain and reconciles it.
 */
export function reconcileBroadcast(claim: string, outcome: Reconciliation): void {
  if (!reconciliationOf(outcome)) {
    throw new Error("A reconciliation is a 32-byte transaction hash or nothing sent");
  }
  const record = JSON.parse(readFileSync(claim, "utf8")) as ClaimRecord;
  if (record.reconciled !== undefined) throw new Error(`${claim} is already reconciled`);
  const next = `${claim}.next`;
  writeFileSync(
    next,
    `${JSON.stringify({ ...record, reconciled: outcome, reconciledAt: new Date().toISOString() })}\n`
  );
  renameSync(next, claim);
}

function withdrawalLedger(ledgerDir: string) {
  return join(ledgerDir, WITHDRAWAL_ID, "arbitrum-weth");
}

/** Store the signed transaction's hash before any RPC can receive it. A later job observes that
 * exact transaction even if the node timed out or the worker stopped before reconciliation. */
export function recordSignedWithdrawal(claim: string, hash: string): void {
  const record = JSON.parse(readFileSync(claim, "utf8")) as ClaimRecord;
  if (record.signedHash || record.reconciled) throw new Error("Withdrawal claim already used");
  const next = claim + ".signed";
  const fd = openSync(next, "wx", 0o600);
  try {
    writeFileSync(fd, JSON.stringify({ ...record, signedHash: hash }));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(next, claim);
  // Persist the claim directory and newly created ancestor entries before submission.
  let path = dirname(claim);
  for (let depth = 0; depth < 3; depth++) {
    const directory = openSync(path, "r");
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
    path = dirname(path);
  }
}

export function previousWithdrawalHash(ledgerDir: string): `0x${string}` | undefined {
  const dir = withdrawalLedger(ledgerDir);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const name of names.filter((name) => /^claim-\d+\.json$/.test(name))) {
    const record = JSON.parse(readFileSync(join(dir, name), "utf8")) as ClaimRecord;
    const outcome = reconciliationOf(record.reconciled);
    if (outcome && "nothingSent" in outcome) continue;
    const hash = record.signedHash ?? (outcome && "hash" in outcome ? outcome.hash : undefined);
    if (!hash || !/^0x[0-9a-fA-F]{64}$/.test(hash))
      throw new GuardRefusal(
        "duplicate",
        "A withdrawal attempt is already reserved without a known hash"
      );
    return hash as `0x${string}`;
  }
}
