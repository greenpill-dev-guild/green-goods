import {
  type CommitmentCreationPayload,
  createCommitmentCreationRequestKey,
} from "../../modules/commitment-pooling/jobs";

export const MODULE = "0x6bb5b0fd70b6771b0e955fef37f8bd2ce911470a" as const;

export const HOLDER = "0x1111111111111111111111111111111111111111" as const;

export const GARDEN = "0x2222222222222222222222222222222222222222" as const;

export const OTHER = "0x3333333333333333333333333333333333333333" as const;

export function commitmentPayload(
  overrides: Partial<CommitmentCreationPayload> = {}
): CommitmentCreationPayload {
  return {
    clientCommitmentId: "commitment-local-1",
    creationRequestKey: createCommitmentCreationRequestKey({
      chainId: 42161,
      moduleAddress: MODULE,
      creator: HOLDER,
      clientCommitmentId: "commitment-local-1",
    }),
    poolId: 7n,
    cycleId: 8n,
    commitmentSeriesId: 0n,
    direction: 0,
    commitmentType: 0,
    claimType: 0,
    claimMode: 0,
    contributorPolicy: 0,
    onBehalfOf: HOLDER,
    domainTags: [1, 2],
    requirements: [{ actionUID: 44n, requiredCount: 2 }],
    unitLabel: "hours",
    targetUnits: 10n,
    requiresAssessment: true,
    dueDate: 2_000_000_000n,
    metadataCID: "bafy-commitment",
    needUID: `0x${"34".repeat(32)}`,
    counterCommitmentId: 0n,
    confirmers: [OTHER],
    confirmationThreshold: 1,
    protocolFallbackEnabled: false,
    consideration: { rail: 0, source: HOLDER, token: OTHER, amount: 0n },
    declaredUnitValue: 25n,
    declaredValueBasis: "G$/hour",
    gardenAddress: GARDEN,
    ...overrides,
  };
}
