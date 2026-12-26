import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { queryKeys } from "../config/query-keys";
import { getOntologyChainMaturity } from "../ontology/query";
import {
  deriveCommitmentState,
  getCommitmentCycleId,
  getCommitmentExchangeId,
  getCommitmentId,
  getCommitmentPoolId,
  getCommitmentSeriesId,
  getNeedCommitmentIndexId,
  selectCommitmentReadiness,
  selectCommitmentPoolingAvailability,
  selectConfirmationEligibility,
  selectPoolClosureEligibility,
  selectPublicPromiseKeptRate,
  selectPromiseKeptRate,
  type CommitmentReadModel,
} from "../commitment-pooling";

const ACCOUNT = "0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD";

describe("commitment pooling identity", () => {
  it("preserves chain-scoped pooling IDs without changing Garden identity", () => {
    expect(getCommitmentPoolId(42161, 9n)).toBe("42161-9");
    expect(getCommitmentCycleId(42161, 10n)).toBe("42161-10");
    expect(getCommitmentId(42161, 11n)).toBe("42161-11");
    expect(getCommitmentSeriesId(42161, 12n)).toBe("42161-12");
    expect(getNeedCommitmentIndexId(42161, "0xABCD")).toBe("42161-0xabcd");
    expect(getCommitmentExchangeId(42161, 9n, 11n, 12n)).toBe("42161-EXCHANGE-9-11-12");
  });

  it("normalizes addresses in centralized query keys", () => {
    expect(queryKeys.commitmentPooling.memberHistory(42161, 9n, ACCOUNT, ACCOUNT)).toEqual([
      "greengoods",
      "commitment-pooling",
      42161,
      "member-history",
      "9",
      "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd",
      "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd",
    ]);
  });
});

describe("commitment pooling public query boundary", () => {
  it("never binds internal replay entities or the removed commitment contributor array", () => {
    const directory = "src/modules/commitment-pooling";
    const source = readdirSync(directory)
      .filter((file) => file === "data.ts" || file.startsWith("data-"))
      .map((file) => readFileSync(`${directory}/${file}`, "utf8"))
      .join("\n");
    expect(source).not.toMatch(/\bCommitmentPendingLifecycleProjection\b/);
    expect(source).not.toMatch(/\bCommitmentPendingLifecycleProjectionIndex\b/);
    const commitmentFields = source.match(/const COMMITMENT_FIELDS[\s\S]*?`([\s\S]*?)`;/)?.[1];
    expect(commitmentFields).toBeDefined();
    expect(commitmentFields).not.toMatch(/\bcontributorEntityIds\b/);
  });
});

describe("commitment pooling availability", () => {
  const capability = {
    deployment: "deployed" as const,
    activation: "active" as const,
    integration: "not-integrated" as const,
    availability: "deployed-not-available" as const,
    evidence: [],
    verified_at: "2026-08-16",
  };

  it("fails closed until deployment, activation, integration, and availability are green", () => {
    expect(selectCommitmentPoolingAvailability(capability)).toEqual({
      status: "unavailable",
      reason: "not-integrated",
      capability,
    });
    expect(
      selectCommitmentPoolingAvailability({
        ...capability,
        integration: "integrated",
        availability: "available",
      })
    ).toMatchObject({ status: "available" });
    expect(selectCommitmentPoolingAvailability(undefined)).toEqual({ status: "unknown-chain" });
  });

  it("uses the chain-scoped capability ledger: Arbitrum is integrated, Sepolia and Celo stay closed", () => {
    // The generated manifest is the runtime ledger every read and write hook
    // consults. Arbitrum carries the deployed, active, integrated, and
    // available projection, so supported reads and writes are permitted there.
    const arbitrum = getOntologyChainMaturity("entity:commitment-pool", 42161);
    expect(arbitrum).toMatchObject({
      deployment: "deployed",
      activation: "active",
      integration: "integrated",
      availability: "available",
    });
    expect(selectCommitmentPoolingAvailability(arbitrum)).toMatchObject({
      status: "available",
      capability: arbitrum,
    });
    expect(
      selectCommitmentPoolingAvailability(
        getOntologyChainMaturity("entity:commitment-pool", 11155111)
      )
    ).toMatchObject({ status: "unavailable", reason: "not-deployed" });
    expect(
      selectCommitmentPoolingAvailability(getOntologyChainMaturity("entity:commitment-pool", 42220))
    ).toEqual({ status: "unknown-chain" });
  });
});

describe("pool promise rate", () => {
  it("returns an exact rational and never a stored float", () => {
    expect(selectPromiseKeptRate({ commitmentsFulfilled: 3n, commitmentsDue: 4n })).toEqual({
      fulfilled: 3n,
      due: 4n,
    });
    expect(selectPromiseKeptRate({ commitmentsFulfilled: 0n, commitmentsDue: 0n })).toBeNull();
  });

  it("publishes a public rate only when both privacy thresholds are met", () => {
    expect(
      selectPublicPromiseKeptRate({
        commitmentsFulfilled: 4n,
        commitmentsDue: 5n,
        distinctProviderCount: 3n,
      })
    ).toEqual({ kind: "rate", rate: { fulfilled: 4n, due: 5n } });
    expect(
      selectPublicPromiseKeptRate({
        commitmentsFulfilled: 3n,
        commitmentsDue: 4n,
        distinctProviderCount: 3n,
      })
    ).toEqual({ kind: "counts-only", counts: { fulfilled: 3n, due: 4n } });
    expect(
      selectPublicPromiseKeptRate({
        commitmentsFulfilled: 4n,
        commitmentsDue: 5n,
        distinctProviderCount: 2n,
      })
    ).toEqual({ kind: "counts-only", counts: { fulfilled: 4n, due: 5n } });
  });
});

describe("commitment read selectors", () => {
  const commitment = (overrides: Partial<CommitmentReadModel> = {}): CommitmentReadModel => {
    const onchainState = overrides.onchainState ?? overrides.state ?? "ACCEPTED";
    return {
      id: "42161-1",
      chainId: 42161,
      commitmentId: 1n,
      creationSeen: true,
      derivedState: "ACTIVE",
      approvedUnits: 0n,
      evidenceCount: 0,
      cycleId: null,
      declaredUnitValue: null,
      declaredValueBasis: null,
      targetUnits: 1n,
      confirmers: [],
      contributorCount: 0,
      contributorsFrozen: false,
      ...overrides,
      onchainState,
      state: onchainState,
    };
  };

  it("pins derived-state precedence", () => {
    expect(deriveCommitmentState(commitment({ evidenceCount: 1 }))).toBe("EVIDENCE_SUBMITTED");
    expect(deriveCommitmentState(commitment({ evidenceCount: 1, approvedUnits: 1n }))).toBe(
      "PARTIALLY_APPROVED"
    );
    expect(deriveCommitmentState(commitment())).toBe("ACTIVE");
    expect(deriveCommitmentState(commitment({ state: "DISPUTED", approvedUnits: 1n }))).toBe(
      "DISPUTED"
    );
    expect(
      deriveCommitmentState(commitment({ state: "FULFILLED", cycleId: 4n }), "RECONCILED")
    ).toBe("RECONCILED");
    expect(deriveCommitmentState(commitment({ state: "FULFILLED", cycleId: 4n }), "OPEN")).toBe(
      "FULFILLED"
    );
    expect(
      deriveCommitmentState(commitment({ state: "FULFILLED", cycleId: 0n }), "RECONCILED")
    ).toBe("FULFILLED");
  });

  it("keeps readiness gates explicit and does not let override bypass safety", () => {
    expect(
      selectCommitmentReadiness({
        state: "ACCEPTED",
        commitmentKind: "DOMAIN_IMPACT",
        poolOpen: true,
        cycleId: 2n,
        cycleState: "OPEN",
        requirements: [{ requiredCount: 2, approvedCount: 2 }],
        evidenceCount: 0,
        requiresAssessment: true,
        assessmentUID: "0x1234",
        totalVerifiedCredits: 1,
        linkedWorkFresh: true,
        ordinaryConfirmationReachable: false,
        protocolFallbackEnabled: true,
        protocolPoolRegistered: true,
      })
    ).toEqual({ ready: true, blockers: [] });
    expect(
      selectCommitmentReadiness({
        state: "ACCEPTED",
        commitmentKind: "DOMAIN_IMPACT",
        poolOpen: true,
        cycleId: null,
        requirements: [{ requiredCount: 2, approvedCount: 0 }],
        evidenceCount: 0,
        requiresAssessment: false,
        totalVerifiedCredits: 0,
        linkedWorkFresh: false,
        ordinaryConfirmationReachable: true,
        protocolFallbackEnabled: false,
        protocolPoolRegistered: false,
        override: true,
      }).blockers
    ).toEqual(["verified-credit-required", "linked-work-stale"]);
  });

  it("keeps a contributor from confirming, whatever other path they hold", () => {
    expect(
      selectConfirmationEligibility({
        state: "READY_FOR_CONFIRMATION",
        viewer: ACCOUNT as `0x${string}`,
        contributors: [ACCOUNT as `0x${string}`],
        alreadyConfirmed: false,
        ordinaryEligible: true,
        ordinaryReachable: true,
        localFallbackSteward: true,
        protocolFallbackSteward: true,
        protocolFallbackEnabled: true,
      })
    ).toEqual({ allowed: false, path: null, reason: "contributor" });
  });

  it("allows pool closure once nothing is live", () => {
    expect(
      selectPoolClosureEligibility({ liveCommitmentCount: 0n, nonTerminalCycleCount: 0n })
    ).toEqual({ allowed: true, blockers: [] });
  });
});
