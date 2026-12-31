import {
  encodeAbiParameters,
  encodePacked,
  isAddress,
  keccak256,
  stringToBytes,
  type Hex,
} from "viem";
import type { Address } from "../../types/domain";
import type { Job } from "../../types/job-queue";
import {
  COMMITMENT_JOB_KINDS,
  type CommitmentJob,
  type CommitmentCreationPayload,
  type CommitmentJobKind,
  type CommitmentJobPayloadMap,
  type CommitmentSeriesJobPayload,
  type WorkLinkJobPayload,
} from "./job-types";

export function confirmationAction(payload: unknown) {
  if (!payload || typeof payload !== "object" || !("action" in payload)) return null;
  const { action } = payload;
  return action === "submit" || action === "confirm" ? action : null;
}

export function commitmentJobIdentity(kind: string, payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const value = payload as Record<string, unknown>;
  switch (kind) {
    case "commitmentSeries":
      return typeof value.clientSeriesId === "string" ? `${kind}:${value.clientSeriesId}` : null;
    case "commitment":
      return typeof value.clientCommitmentId === "string"
        ? `${kind}:${value.clientCommitmentId}`
        : null;
    case "workLink":
      return typeof value.operationKey === "string" ? `${kind}:${value.operationKey}` : null;
    case "claim":
      return `${kind}:${String(value.commitmentId)}:${String(value.kind)}:${String(value.gardenContext).toLowerCase()}`;
    case "evidence":
      return `${kind}:${String(value.commitmentId)}:${
        typeof value.clientEvidenceId === "string" ? value.clientEvidenceId : String(value.cid)
      }`;
    case "confirmation": {
      const action = confirmationAction(payload);
      return action ? `${kind}:${action}:${String(value.commitmentId)}` : null;
    }
    default:
      return null;
  }
}

/**
 * The queued job this one goes after, when it has one. Add and Send's send for
 * confirmation waits for the proof it was queued with: sent first, it would
 * settle the team before the proof and its credit were on the record.
 */
export function commitmentJobPrerequisite(kind: string, payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const value = payload as Record<string, unknown>;
  if (kind === "workLink")
    return typeof value.sourceWorkJobId === "string" ? value.sourceWorkJobId : null;
  if (kind !== "confirmation") return null;
  return value.action === "submit" && typeof value.afterEvidenceJobId === "string"
    ? value.afterEvidenceJobId
    : null;
}

/**
 * The payload as text that tells a bigint from its decimal string, for comparing a queued job with
 * a new one. Each value is read from its holder: `JSON.stringify` applies a value's `toJSON` before
 * the replacer sees it, and `@hypercerts-org/sdk` sets `BigInt.prototype.toJSON` when it loads, so
 * after that the replacer would receive `"9"` for `9n`.
 */
export function canonicalJobPayload(payload: unknown): string {
  return JSON.stringify(payload, function (this: Record<string, unknown>, key, value) {
    const raw = this[key];
    return typeof raw === "bigint" ? { __bigint: raw.toString() } : value;
  });
}

const SECONDS_PER_DAY = 86_400n;

/**
 * Whether a creation being admitted is the queued one, placed again. The
 * composer builds the payload on every press, so the same answers come back
 * different in two fields the member never set:
 *
 * - The deadline counts whole days from the press. Placed again it falls later
 *   by the time in between, so a queued deadline no later than the new one, and
 *   less than a day before it, is the same deadline. A changed answer moves it
 *   by a day or more.
 * - The words travel in the job until the executor publishes them and writes
 *   their CID back. While both payloads carry the words, the words are compared
 *   and the CID is not.
 *
 * The queue then answers with the job it holds, which is sent as it was queued:
 * its deadline and its CID stand, and nothing is rebuilt. Any other difference
 * is a different commitment behind the same id, which the queue still refuses.
 */
export function isSameCreationPlacedAgain(kind: string, queued: unknown, next: unknown): boolean {
  if (kind !== "commitment" || !queued || !next) return false;
  if (typeof queued !== "object" || typeof next !== "object") return false;
  const { dueDate: queuedDue, ...queuedTerms } = queued as Record<string, unknown>;
  const { dueDate: nextDue, ...nextTerms } = next as Record<string, unknown>;
  if (typeof queuedDue !== "bigint" || typeof nextDue !== "bigint") return false;
  const later = nextDue - queuedDue;
  if (later < 0n || later >= SECONDS_PER_DAY) return false;
  const wordsTravel = Boolean(queuedTerms.metadata && nextTerms.metadata);
  const terms = (payload: Record<string, unknown>) =>
    canonicalJobPayload(wordsTravel ? { ...payload, metadataCID: "" } : payload);
  return terms(queuedTerms) === terms(nextTerms);
}

export function toCommitmentJob(job: Job, chainId: number, moduleAddress: Address): CommitmentJob {
  if (!COMMITMENT_JOB_KINDS.includes(job.kind as CommitmentJobKind)) {
    throw new Error(`Unsupported commitment job kind: ${job.kind}`);
  }
  return {
    id: job.id,
    kind: job.kind as CommitmentJobKind,
    payload: job.payload as CommitmentJobPayloadMap[CommitmentJobKind],
    chainId,
    moduleAddress,
    userAddress: job.userAddress,
    ...(typeof job.meta?.submittedTxHash === "string"
      ? { submittedTxHash: job.meta.submittedTxHash as Hex }
      : {}),
  };
}

function identityKey(input: {
  domain: string;
  chainId: number;
  moduleAddress: Address;
  caller: Address;
  clientId: string;
}): Hex {
  if (!Number.isSafeInteger(input.chainId) || input.chainId <= 0) throw new Error("invalid chain");
  if (!isAddress(input.moduleAddress) || !isAddress(input.caller))
    throw new Error("invalid address");
  if (!input.clientId) throw new Error("client id is required");
  return keccak256(
    encodeAbiParameters(
      [
        { type: "string" },
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "string" },
      ],
      [input.domain, BigInt(input.chainId), input.moduleAddress, input.caller, input.clientId]
    )
  );
}

export function createSeriesCreationRequestKey(input: {
  chainId: number;
  moduleAddress: Address;
  holder: Address;
  clientSeriesId: string;
}): Hex {
  return identityKey({
    domain: "GREEN_GOODS_COMMITMENT_SERIES_V1",
    chainId: input.chainId,
    moduleAddress: input.moduleAddress,
    caller: input.holder,
    clientId: input.clientSeriesId,
  });
}

export function createCommitmentCreationRequestKey(input: {
  chainId: number;
  moduleAddress: Address;
  creator: Address;
  clientCommitmentId: string;
}): Hex {
  return identityKey({
    domain: "GREEN_GOODS_COMMITMENT_V1",
    chainId: input.chainId,
    moduleAddress: input.moduleAddress,
    caller: input.creator,
    clientId: input.clientCommitmentId,
  });
}

export function createWorkLinkOperationKey(input: {
  chainId: number;
  moduleAddress: Address;
  caller: Address;
  clientOperationId: string;
}): Hex {
  return identityKey({
    domain: "GREEN_GOODS_COMMITMENT_WORK_LINK_V1",
    chainId: input.chainId,
    moduleAddress: input.moduleAddress,
    caller: input.caller,
    clientId: input.clientOperationId,
  });
}

export function prepareCommitmentJobPayload<K extends CommitmentJobKind>(input: {
  kind: K;
  payload: CommitmentJobPayloadMap[K];
  chainId: number;
  moduleAddress: Address;
  userAddress: Address;
}): CommitmentJobPayloadMap[K] {
  if (input.kind === "confirmation" && !confirmationAction(input.payload)) {
    throw new Error("Invalid confirmation action");
  }
  switch (input.kind) {
    case "commitmentSeries": {
      const payload = input.payload as CommitmentSeriesJobPayload;
      return {
        ...payload,
        creationRequestKey: createSeriesCreationRequestKey({
          chainId: input.chainId,
          moduleAddress: input.moduleAddress,
          holder: input.userAddress,
          clientSeriesId: payload.clientSeriesId,
        }),
      } as CommitmentJobPayloadMap[K];
    }
    case "commitment": {
      const payload = input.payload as CommitmentCreationPayload;
      return {
        ...payload,
        creationRequestKey: createCommitmentCreationRequestKey({
          chainId: input.chainId,
          moduleAddress: input.moduleAddress,
          creator: input.userAddress,
          clientCommitmentId: payload.clientCommitmentId,
        }),
      } as CommitmentJobPayloadMap[K];
    }
    case "workLink": {
      const payload = input.payload as WorkLinkJobPayload;
      return {
        ...payload,
        operationKey: createWorkLinkOperationKey({
          chainId: input.chainId,
          moduleAddress: input.moduleAddress,
          caller: input.userAddress,
          clientOperationId: payload.clientOperationId,
        }),
      } as CommitmentJobPayloadMap[K];
    }
    default:
      return { ...input.payload };
  }
}

export function hashSeriesCreationPayload(poolId: bigint, metadataCID: string): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "uint256" }, { type: "bytes32" }],
      [poolId, keccak256(stringToBytes(metadataCID))]
    )
  );
}

export function hashWorkLinkPayload(
  commitmentId: bigint,
  workUID: Hex,
  requirementIndex: number
): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "uint256" }, { type: "bytes32" }, { type: "uint16" }],
      [commitmentId, workUID, requirementIndex]
    )
  );
}

export function hashCommitmentCreationPayload(payload: CommitmentCreationPayload): Hex {
  const effectiveThreshold = payload.confirmers.length === 0 ? 1 : payload.confirmationThreshold;
  const domainTagsHash = keccak256(encodePacked(["uint8[]"], [payload.domainTags]));
  const requirementsHash = keccak256(
    encodeAbiParameters(
      [{ type: "tuple[]", components: [{ type: "uint256" }, { type: "uint32" }] }],
      [
        payload.requirements.map(
          (requirement) => [requirement.actionUID, requirement.requiredCount] as const
        ),
      ]
    )
  );
  const confirmersHash = keccak256(encodePacked(["address[]"], [payload.confirmers]));
  const considerationHash = keccak256(
    encodeAbiParameters(
      [
        {
          type: "tuple",
          components: [
            { type: "uint8" },
            { type: "address" },
            { type: "address" },
            { type: "uint256" },
          ],
        },
      ],
      [
        [
          payload.consideration.rail,
          payload.consideration.source,
          payload.consideration.token,
          payload.consideration.amount,
        ],
      ]
    )
  );
  return keccak256(
    encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint8" },
        { type: "uint8" },
        { type: "uint8" },
        { type: "uint8" },
        { type: "uint8" },
        { type: "address" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "bool" },
        { type: "uint64" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "bytes32" },
        { type: "uint32" },
        { type: "bool" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "bytes32" },
      ],
      [
        payload.poolId,
        payload.cycleId,
        payload.commitmentSeriesId,
        payload.direction,
        payload.commitmentType,
        payload.claimType,
        payload.claimMode,
        payload.contributorPolicy,
        payload.onBehalfOf,
        domainTagsHash,
        requirementsHash,
        keccak256(stringToBytes(payload.unitLabel)),
        payload.targetUnits,
        payload.requiresAssessment,
        payload.dueDate,
        keccak256(stringToBytes(payload.metadataCID)),
        payload.needUID,
        payload.counterCommitmentId,
        confirmersHash,
        effectiveThreshold,
        payload.protocolFallbackEnabled,
        considerationHash,
        payload.declaredUnitValue,
        keccak256(stringToBytes(payload.declaredValueBasis)),
      ]
    )
  );
}
