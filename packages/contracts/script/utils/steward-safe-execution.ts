import { lstatSync } from "node:fs";
import path from "node:path";
import type { JsonRpcProvider, TransactionReceipt, TransactionResponse } from "ethers";
import { OPERATOR } from "../cli/operations.mjs";
import { execCastCaptured, parseCastTransactionHash } from "./cast-env";
import { CONTRACTS_ROOT } from "./paths";
import { readStandaloneJson, writeStandaloneJson } from "./standalone-operation";
import type { StewardNetwork, StewardPlan } from "./steward-safe-release";
import type { simulateStewardNetwork } from "./steward-safe-simulation";
import { voucherDigest } from "./voucher-release";

export interface StewardRehearsal {
  sourceCommit: string;
  releaseId: string;
  planHash: string;
  rows: Awaited<ReturnType<typeof simulateStewardNetwork>>[];
  liveBroadcast: false;
  activationIncluded: false;
}
export interface StewardExecution {
  schemaVersion: 1;
  planHash: string;
  rehearsalHash: string;
  network: StewardNetwork;
  gasLimit: string;
  maxFeeWei: string;
  maxPriorityFeeWei: string;
  maximumCostWei: string;
  expiresAt: string;
}
export function positiveStewardUint(value: unknown): bigint {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value) || BigInt(value) >= 1n << 256n)
    throw new Error("Expected a positive uint256 decimal string");
  return BigInt(value);
}
export function validateStewardRehearsal(plan: StewardPlan, rehearsal: StewardRehearsal) {
  if (
    rehearsal.planHash !== voucherDigest(plan) ||
    rehearsal.sourceCommit !== plan.sourceCommit ||
    rehearsal.releaseId !== plan.releaseId ||
    rehearsal.liveBroadcast !== false ||
    rehearsal.activationIncluded !== false ||
    rehearsal.rows?.length !== 2 ||
    plan.activationIncluded
  )
    throw new Error("Steward rehearsal does not bind the reviewed inactive plan");
  for (const tx of plan.transactions) {
    const rows = rehearsal.rows.filter((row) => row.network === tx.network);
    const row = rows[0];
    if (
      rows.length !== 1 ||
      row.chainId !== tx.chainId ||
      row.address !== tx.address ||
      !/^0x[0-9a-fA-F]{64}$/.test(row.runtimeHash) ||
      !/^0x[0-9a-fA-F]{64}$/.test(row.forkBlockHash) ||
      !Number.isSafeInteger(row.forkBlock) ||
      row.forkBlock < 1 ||
      row.activationIncluded !== false ||
      row.observerRegistered !== false ||
      row.transportDelivered !== false ||
      !row.safe ||
      row.safe.validSigners !== 0 ||
      row.safe.spendingEnabled !== false
    )
      throw new Error("Steward rehearsal requires both locked, empty Safes");
    positiveStewardUint(row.gasUsed);
  }
}
export function validateStewardExecution(
  plan: StewardPlan,
  rehearsal: StewardRehearsal,
  execution: StewardExecution,
  checkExpiry = true,
) {
  validateStewardRehearsal(plan, rehearsal);
  if (
    execution.schemaVersion !== 1 ||
    execution.planHash !== voucherDigest(plan) ||
    execution.rehearsalHash !== voucherDigest(rehearsal) ||
    !["arbitrum", "gnosis"].includes(execution.network)
  )
    throw new Error("Steward execution binding mismatch");
  const gas = positiveStewardUint(execution.gasLimit),
    fee = positiveStewardUint(execution.maxFeeWei);
  if (
    typeof execution.maxPriorityFeeWei !== "string" ||
    !/^(0|[1-9][0-9]*)$/.test(execution.maxPriorityFeeWei) ||
    BigInt(execution.maxPriorityFeeWei) > fee
  )
    throw new Error("Invalid steward priority fee cap");
  if (
    positiveStewardUint(execution.maximumCostWei) !== gas * fee ||
    gas < positiveStewardUint(rehearsal.rows.find((row) => row.network === execution.network)!.gasUsed)
  )
    throw new Error("Steward execution budget mismatch");
  const expires = Date.parse(execution.expiresAt);
  if (!Number.isFinite(expires) || (checkExpiry && (expires <= Date.now() || expires > Date.now() + 86_400_000)))
    throw new Error("Steward execution expired or exceeds the one-day validity window");
}
const STEWARD_DEPLOYER = "green-goods-deployer";

export function stewardCreateArgs(plan: StewardPlan, execution: StewardExecution, rpc: string) {
  const tx = plan.transactions.find((row) => row.network === execution.network)!;
  if (tx.from.toLowerCase() !== OPERATOR.toLowerCase() || tx.to !== null || tx.value !== "0")
    throw new Error("Steward broadcast requires the fixed operator and zero-value CREATE");
  return [
    "send",
    "--from",
    tx.from,
    "--value",
    "0",
    "--nonce",
    String(tx.nonce),
    "--chain",
    String(tx.chainId),
    "--gas-limit",
    execution.gasLimit,
    "--gas-price",
    `${execution.maxFeeWei}wei`,
    "--priority-gas-price",
    `${execution.maxPriorityFeeWei}wei`,
    "--account",
    STEWARD_DEPLOYER,
    "--rpc-url",
    rpc,
    "--async",
    "--json",
    "--create",
    tx.data,
  ];
}
export function validateStewardReceipt(
  plan: StewardPlan,
  execution: StewardExecution,
  tx: TransactionResponse,
  receipt: TransactionReceipt,
  canonicalBlockHash: string | null,
) {
  const expected = plan.transactions.find((row) => row.network === execution.network)!;
  if (
    receipt.status !== 1 ||
    receipt.hash !== tx.hash ||
    receipt.blockHash !== canonicalBlockHash ||
    tx.chainId !== BigInt(expected.chainId) ||
    tx.from.toLowerCase() !== expected.from.toLowerCase() ||
    tx.nonce !== expected.nonce ||
    tx.to !== null ||
    tx.value !== 0n ||
    tx.data !== expected.data ||
    receipt.contractAddress?.toLowerCase() !== expected.address.toLowerCase() ||
    tx.gasLimit > BigInt(execution.gasLimit) ||
    (tx.maxFeePerGas ?? tx.gasPrice) > BigInt(execution.maxFeeWei) ||
    (tx.maxPriorityFeePerGas ?? 0n) > BigInt(execution.maxPriorityFeeWei) ||
    receipt.gasUsed * receipt.gasPrice > BigInt(execution.maximumCostWei)
  )
    throw new Error("Steward receipt does not match the canonical bounded CREATE");
}

/** A number-based readback is evidence only while the receipt's block remains canonical. */
export async function readCanonicalStewardReceipt<T>(
  plan: StewardPlan,
  execution: StewardExecution,
  expectedHash: string,
  transaction: TransactionResponse,
  receipt: TransactionReceipt,
  provider: Pick<JsonRpcProvider, "getBlock">,
  readback: () => Promise<T>,
): Promise<T> {
  if (receipt.hash.toLowerCase() !== expectedHash.toLowerCase())
    throw new Error("Steward receipt does not match the requested transaction hash");
  const first = await provider.getBlock(receipt.blockNumber);
  validateStewardReceipt(plan, execution, transaction, receipt, first?.hash ?? null);
  const evidence = await readback();
  const last = await provider.getBlock(receipt.blockNumber);
  if (last?.hash !== receipt.blockHash) throw new Error("Steward receipt block changed during deployment readback");
  return evidence;
}

interface StewardReceiptEvidence {
  receiptBlock: number;
  receiptBlockHash: string;
  readback: { safe: unknown };
}

const TRANSACTION_HASH = /^0x[0-9a-fA-F]{64}$/u;

function isReceiptEvidence(value: unknown): value is StewardReceiptEvidence {
  if (!value || typeof value !== "object") return false;
  const evidence = value as Partial<StewardReceiptEvidence>;
  return (
    Number.isSafeInteger(evidence.receiptBlock) &&
    Number(evidence.receiptBlock) > 0 &&
    typeof evidence.receiptBlockHash === "string" &&
    TRANSACTION_HASH.test(evidence.receiptBlockHash) &&
    evidence.readback !== null &&
    typeof evidence.readback === "object" &&
    "safe" in evidence.readback
  );
}

function sameReceiptBlock(left: StewardReceiptEvidence, right: StewardReceiptEvidence): boolean {
  return (
    left.receiptBlock === right.receiptBlock &&
    left.receiptBlockHash.toLowerCase() === right.receiptBlockHash.toLowerCase()
  );
}

export function submitStewardCreate(
  plan: StewardPlan,
  rehearsal: StewardRehearsal,
  execution: StewardExecution,
  store: ReturnType<typeof stewardExecutionStore>,
  { environment, rpc, signal }: { environment: NodeJS.ProcessEnv; rpc: string; signal: AbortSignal },
): string {
  signal.throwIfAborted();
  const args = stewardCreateArgs(plan, execution, rpc);
  const options = { cwd: CONTRACTS_ROOT, env: environment };
  const signer = execCastCaptured(
    ["wallet", "address", "--account", STEWARD_DEPLOYER],
    options,
    "Steward deployer unlock",
  );
  if (signer.trim().toLowerCase() !== OPERATOR.toLowerCase()) throw new Error("Steward deployment signer mismatch");
  store.claimBroadcast(rehearsal, signal);
  // A send failure after the claim may have reached RPC. Keep the intent for receipt adoption.
  const hash = parseCastTransactionHash(execCastCaptured(args, options, "Steward deployment"), "Steward deployment");
  store.record(hash);
  return hash;
}

/** Preserve the original journal as the durable intent, including legacy inline receipt records. */
export function stewardExecutionStore(directory: string, plan: StewardPlan, execution: StewardExecution) {
  const tx = plan.transactions.find((row) => row.network === execution.network)!;
  const prefix = path.join(directory, `create-${tx.chainId}-${tx.address.toLowerCase()}.journal`);
  const files = {
    intent: `${prefix}.json`,
    submitted: `${prefix}.submitted.json`,
    verified: `${prefix}.verified.json`,
  };
  const binding = { planHash: voucherDigest(plan), executionHash: voucherDigest(execution) };
  type Journal = typeof binding &
    (
      | { state: "submitting" }
      | { state: "submitted"; hash: string }
      | { state: "verified"; hash: string; evidence: StewardReceiptEvidence }
    );

  function readEntry(file: string): Journal | null {
    try {
      if (!lstatSync(file).isFile()) throw new Error("Invalid steward journal file");
      const row = readStandaloneJson<Journal>(directory, file, "steward journal");
      if (!row || row.planHash !== binding.planHash || row.executionHash !== binding.executionHash)
        throw new Error("Existing steward journal binds different reviewed inputs");
      if (row.state === "submitting" && !("hash" in row) && !("evidence" in row)) return row;
      if (
        (row.state === "verified" || row.state === "submitted") &&
        typeof row.hash === "string" &&
        TRANSACTION_HASH.test(row.hash) &&
        (row.state === "verified" ? isReceiptEvidence(row.evidence) : !("evidence" in row))
      )
        return row;
      throw new Error("Invalid steward journal record");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  function read(): Journal | null {
    // Observe later records first. Their prerequisite files were already published.
    const verified = readEntry(files.verified);
    const submitted = readEntry(files.submitted);
    const intent = readEntry(files.intent);
    if ((verified && verified.state !== "verified") || (submitted && submitted.state !== "submitted"))
      throw new Error("Invalid steward journal record");
    if (!intent) {
      if (verified || submitted) throw new Error("Steward receipt requires a durable intent");
      return null;
    }
    const hash = (intent.state === "submitting" ? submitted?.hash : intent.hash)?.toLowerCase();
    if ((submitted && submitted.hash.toLowerCase() !== hash) || (verified && verified.hash.toLowerCase() !== hash))
      throw new Error("Steward journal transaction hash mismatch");
    if (intent.state === "verified") {
      if (verified && !sameReceiptBlock(intent.evidence, verified.evidence))
        throw new Error("Steward receipt was already verified in a different canonical block");
      return intent;
    }
    return verified ?? submitted ?? intent;
  }

  function publish(file: string, row: Journal): boolean {
    try {
      writeStandaloneJson(directory, file, row, "steward journal", true);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    }
  }

  function claim() {
    if (!publish(files.intent, { ...binding, state: "submitting" }))
      throw new Error("Existing deployment intent; adopt the receipt instead of resubmitting");
  }

  function checkHash(hash: string, row: Journal | null): asserts row is Exclude<Journal, { state: "submitting" }> {
    if (!row || row.state === "submitting" || row.hash.toLowerCase() !== hash)
      throw new Error("Steward journal transaction hash mismatch");
  }

  function record(hash: string) {
    if (!TRANSACTION_HASH.test(hash)) throw new Error("Steward journal transaction hash mismatch");
    const normalizedHash = hash.toLowerCase();
    let current = read();
    if (!current) throw new Error("Steward receipt requires a durable intent");
    if (current.state === "submitting") {
      // A broadcast reply or an adoption may win, but only one hash can be bound.
      publish(files.submitted, { ...binding, state: "submitted", hash: normalizedHash });
      current = read();
    }
    checkHash(normalizedHash, current);
    return current;
  }

  return {
    read,
    claim,
    claimBroadcast(rehearsal: StewardRehearsal, signal: AbortSignal) {
      signal.throwIfAborted();
      validateStewardExecution(plan, rehearsal, execution);
      claim();
    },
    record,
    adopt(hash: string, evidence: StewardReceiptEvidence) {
      if (!TRANSACTION_HASH.test(hash) || !isReceiptEvidence(evidence))
        throw new Error("Invalid steward receipt evidence");
      // Receipt adoption may establish a missing intent without ever starting a send.
      if (!read()) publish(files.intent, { ...binding, state: "submitting" });
      let current: Journal | null = record(hash);
      if (current.state !== "verified") {
        publish(files.verified, { ...binding, state: "verified", hash: current.hash, evidence });
        current = read();
      }
      checkHash(hash.toLowerCase(), current);
      if (current.state !== "verified" || !sameReceiptBlock(current.evidence, evidence))
        throw new Error("Steward receipt was already verified in a different canonical block");
      return current;
    },
  };
}
