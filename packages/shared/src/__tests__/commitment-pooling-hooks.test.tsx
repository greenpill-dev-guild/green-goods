/** @vitest-environment happy-dom */

import { act, waitFor } from "@testing-library/react";
import commitmentPoolingAbi from "@green-goods/contracts/abis/ICommitmentPoolingModule.json";
import { ContractFunctionRevertedError, encodeErrorResult, type Abi } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { queryKeys } from "../config/query-keys";
import { useCommitmentDialogController } from "../hooks/admin-ui/pool/useCommitmentDialogController";
import {
  type CommitmentMutationInput,
  useCommitmentMutation,
} from "../hooks/commitment-pooling/useCommitmentMutations";
import {
  useCommitment,
  useCommitmentActivity,
  useCommitmentClaimRequests,
  useCommitmentCycle,
  useCommitmentCycles,
  useCommitmentExchange,
  useCommitmentFunding,
  useCommitmentHypercertBundle,
  useCommitmentPool,
  useCommitmentPools,
  useCommitmentSeries,
  useCommitmentSeriesDetail,
  useCommitments,
  useNeedCommitments,
  usePoolMemberHistory,
  usePoolParticipationSummary,
} from "../hooks/commitment-pooling/useCommitmentPooling";
import { useCommitmentPoolingAvailability } from "../hooks/commitment-pooling/useCommitmentPoolingAvailability";
import { createTestQueryClient } from "./test-utils/query-client";
import { renderHookWithProviders } from "./test-utils/render-helpers";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const VIEWER = "0x2222222222222222222222222222222222222222";
const MODULE = "0x6bb5b0fd70b6771b0e955fef37f8bd2ce911470a";

const mocks = await vi.hoisted(async () => ({
  capability: {
    deployment: "deployed",
    activation: "active",
    integration: "integrated",
    availability: "available",
    evidence: [],
    verified_at: "2026-08-16",
  } as unknown,
  moduleAddress: "0x6bb5b0fd70b6771b0e955fef37f8bd2ce911470a",
  senderAvailable: true,
  sender: (await import("./test-utils/transaction-fakes")).createMockTransactionSender(),
  mutationErrorHandler: vi.fn(),
  pinCommitmentReason: vi.fn(),
  roles: vi.fn(),
  getCommitmentPools: vi.fn(),
  getCommitmentPoolDetail: vi.fn(),
  getCommitmentCycles: vi.fn(),
  getCommitmentCycleDetail: vi.fn(),
  getCommitments: vi.fn(),
  getCommitmentDetail: vi.fn(),
  getCommitmentClaimRequests: vi.fn(),
  getCommitmentSeries: vi.fn(),
  getCommitmentSeriesDetail: vi.fn(),
  getNeedCommitments: vi.fn(),
  getCommitmentExchange: vi.fn(),
  getCommitmentHypercertBundle: vi.fn(),
  getCommitmentFunding: vi.fn(),
  getCommitmentActivity: vi.fn(),
  getPoolMemberHistory: vi.fn(),
  getViewerConfirmedCommitmentIds: vi.fn(),
  simulateMarkReady: vi.fn(),
  viewer: "0x2222222222222222222222222222222222222222" as string | null,
  jobs: { enqueue: vi.fn(), isPending: false },
  queueState: { pendingCommitmentIds: new Set<string>() },
  protocolPool: { poolId: null as bigint | null, rootGarden: null, isRegistered: false },
}));

vi.mock("@wagmi/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wagmi/core")>()),
  simulateContract: mocks.simulateMarkReady,
}));

vi.mock("../config/wallet-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../config/wallet-config")>()),
  getWagmiConfig: () => ({}),
}));

vi.mock("../ontology/query", () => ({
  getOntologyChainMaturity: () => mocks.capability,
}));

vi.mock("../modules/commitment-pooling/data", () => ({
  getCommitmentPools: mocks.getCommitmentPools,
  getCommitmentPoolDetail: mocks.getCommitmentPoolDetail,
  getCommitmentCycles: mocks.getCommitmentCycles,
  getCommitmentCycleDetail: mocks.getCommitmentCycleDetail,
  getCommitments: mocks.getCommitments,
  getCommitmentDetail: mocks.getCommitmentDetail,
  getCommitmentClaimRequests: mocks.getCommitmentClaimRequests,
  getCommitmentSeries: mocks.getCommitmentSeries,
  getCommitmentSeriesDetail: mocks.getCommitmentSeriesDetail,
  getNeedCommitments: mocks.getNeedCommitments,
  getCommitmentExchange: mocks.getCommitmentExchange,
  getCommitmentHypercertBundle: mocks.getCommitmentHypercertBundle,
  getCommitmentFunding: mocks.getCommitmentFunding,
  getCommitmentActivity: mocks.getCommitmentActivity,
  getPoolMemberHistory: mocks.getPoolMemberHistory,
  getViewerConfirmedCommitmentIds: mocks.getViewerConfirmedCommitmentIds,
}));

vi.mock("../hooks/roles/useGardenRoles", () => ({
  useGardenRoles: (...args: unknown[]) => mocks.roles(...args),
}));

// The dialog controller's remaining dependencies, held still so the acts it
// offers are decided by the record, its pool and its cycle — nothing ambient.
vi.mock("../hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => mocks.viewer,
}));

vi.mock("../hooks/app/useOnlineStatus", () => ({ useOnlineStatus: () => true }));

vi.mock("../hooks/assessment/useGardenAssessments", () => ({
  useGardenAssessments: () => ({ data: [], isLoading: false }),
}));

vi.mock("../hooks/commitment-pooling/useCommitmentMetadata", () => ({
  useCommitmentMetadataFor: () => null,
  useCommitmentMetadata: () => ({ byCID: new Map(), isLoading: false, isError: false }),
}));

vi.mock("../hooks/commitment-pooling/useCommitmentJobs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hooks/commitment-pooling/useCommitmentJobs")>()),
  useCommitmentJobs: () => mocks.jobs,
}));

vi.mock("../hooks/commitment-pooling/useCommitmentQueueState", () => ({
  useCommitmentQueueState: () => mocks.queueState,
}));

vi.mock("../hooks/commitment-pooling/useCommitmentReason", () => ({
  useCommitmentReason: () => ({ reason: null, isLoading: false, isUnavailable: false }),
}));

vi.mock("../hooks/commitment-pooling/useProtocolPool", () => ({
  useProtocolPool: () => mocks.protocolPool,
}));

vi.mock("../hooks/blockchain/useChainConfig", () => ({
  useCurrentChain: () => 42161,
}));

vi.mock("../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => (mocks.senderAvailable ? mocks.sender : undefined),
}));

vi.mock("../utils/blockchain/contracts", () => ({
  CommitmentPoolingModuleABI: [],
  getNetworkContracts: () => ({ commitmentPoolingModule: mocks.moduleAddress }),
}));
vi.mock("../utils/blockchain/contract-abis/commitment-service-offers", () => ({
  CommitmentServiceOffersABI: [{ type: "function", name: "acceptServiceClaim" }],
}));

vi.mock("../utils/errors/contract-errors", () => ({
  parseContractError: () => ({ name: "MockContractError" }),
}));

vi.mock("../utils/errors/mutation-error-handler", () => ({
  createMutationErrorHandler: () => mocks.mutationErrorHandler,
}));

vi.mock("../modules/commitment-pooling/reasons", async () => {
  const actual = await vi.importActual<typeof import("../modules/commitment-pooling/reasons")>(
    "../modules/commitment-pooling/reasons"
  );
  return { ...actual, pinCommitmentReason: mocks.pinCommitmentReason };
});

const pool = {
  id: "42161-9",
  garden: ACCOUNT,
  commitmentsAccepted: 5n,
  commitmentsFulfilled: 3n,
  commitmentsDue: 4n,
  commitmentsCancelled: 1n,
  commitmentsExpired: 1n,
};

function setAvailable() {
  mocks.capability = {
    deployment: "deployed",
    activation: "active",
    integration: "integrated",
    availability: "available",
    evidence: [],
    verified_at: "2026-08-16",
  };
}

describe("commitment pooling query hooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setAvailable();
    mocks.roles.mockReturnValue({ roles: [], isLoading: false, error: null });
    mocks.getCommitmentPools.mockResolvedValue([pool]);
    mocks.getCommitmentPoolDetail.mockResolvedValue({ pool });
    mocks.getCommitmentCycles.mockResolvedValue([{ id: "cycle" }]);
    mocks.getCommitmentCycleDetail.mockResolvedValue({ cycle: { id: "cycle" } });
    mocks.getCommitments.mockResolvedValue([{ id: "commitment" }]);
    mocks.getCommitmentDetail.mockResolvedValue({ commitment: { id: "commitment" } });
    mocks.getCommitmentClaimRequests.mockResolvedValue([{ id: "claim" }]);
    mocks.getCommitmentSeries.mockResolvedValue([{ id: "series" }]);
    mocks.getCommitmentSeriesDetail.mockResolvedValue({ series: { id: "series" } });
    mocks.getNeedCommitments.mockResolvedValue({ needUID: "0xneed" });
    mocks.getCommitmentExchange.mockResolvedValue({ id: "exchange" });
    mocks.getCommitmentHypercertBundle.mockResolvedValue({ id: "bundle" });
    mocks.getCommitmentFunding.mockResolvedValue([{ id: "funding" }]);
    mocks.getCommitmentActivity.mockResolvedValue([{ id: "event" }]);
    mocks.getPoolMemberHistory.mockResolvedValue({ id: "history" });
  });

  it("derives availability from the chain capability ledger", () => {
    const { result, rerender } = renderHookWithProviders(() =>
      useCommitmentPoolingAvailability({ chainId: 42161 })
    );
    expect(result.current.status).toBe("available");

    mocks.capability = undefined;
    rerender();
    expect(result.current).toEqual({ status: "unknown-chain" });
  });

  it("does not fetch list data while the capability ledger is unavailable", async () => {
    mocks.capability = {
      deployment: "deployed",
      activation: "active",
      integration: "not-integrated",
      availability: "deployed-not-available",
      evidence: [],
      verified_at: "2026-08-16",
    };
    const { result } = renderHookWithProviders(() =>
      useCommitments({ chainId: 42161, poolId: 9n })
    );

    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(mocks.getCommitments).not.toHaveBeenCalled();
    expect(result.current.commitments).toEqual([]);
    expect(result.current.availability).toMatchObject({
      status: "unavailable",
      reason: "not-integrated",
    });
  });

  it("exposes pool data with an exact promise-kept ratio", async () => {
    const { result } = renderHookWithProviders(() =>
      useCommitmentPools({ chainId: 42161, garden: ACCOUNT })
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mocks.getCommitmentPools).toHaveBeenCalledWith(42161, ACCOUNT);
    expect(result.current.pools[0]?.promiseKeptRate).toEqual({ fulfilled: 3n, due: 4n });
  });

  const listAndDetailCases = [
    {
      name: "pool detail",
      useHook: () => useCommitmentPool({ chainId: 42161, poolId: 9n }),
      select: (value: Record<string, unknown>) => value.pool,
      expected: pool,
    },
    {
      name: "cycles",
      useHook: () => useCommitmentCycles({ chainId: 42161, poolId: 9n, state: "OPEN" }),
      select: (value: Record<string, unknown>) => value.cycles,
      expected: [{ id: "cycle" }],
    },
    {
      name: "cycle detail",
      useHook: () => useCommitmentCycle({ chainId: 42161, cycleId: 10n }),
      select: (value: Record<string, unknown>) => value.cycle,
      expected: { id: "cycle" },
    },
    {
      name: "commitments",
      useHook: () => useCommitments({ chainId: 42161, account: ACCOUNT }),
      select: (value: Record<string, unknown>) => value.commitments,
      expected: [{ id: "commitment" }],
    },
    {
      name: "commitment detail",
      useHook: () => useCommitment({ chainId: 42161, commitmentId: 11n }),
      select: (value: Record<string, unknown>) => value.commitment,
      expected: { id: "commitment" },
    },
    {
      name: "claim requests",
      useHook: () =>
        useCommitmentClaimRequests({ chainId: 42161, commitmentId: 11n, state: "PENDING" }),
      select: (value: Record<string, unknown>) => value.claimRequests,
      expected: [{ id: "claim" }],
    },
    {
      name: "series list",
      useHook: () => useCommitmentSeries({ chainId: 42161, holder: ACCOUNT }),
      select: (value: Record<string, unknown>) => value.series,
      expected: [{ id: "series" }],
    },
    {
      name: "series detail",
      useHook: () => useCommitmentSeriesDetail({ chainId: 42161, seriesId: 12n }),
      select: (value: Record<string, unknown>) => value.series,
      expected: { id: "series" },
    },
    {
      name: "need lineage",
      useHook: () => useNeedCommitments({ chainId: 42161, needUID: "0xneed" }),
      select: (value: Record<string, unknown>) => value.lineage,
      expected: { needUID: "0xneed" },
    },
    {
      name: "exchange",
      useHook: () =>
        useCommitmentExchange({
          chainId: 42161,
          poolId: 9n,
          commitmentIdA: 11n,
          commitmentIdB: 12n,
        }),
      select: (value: Record<string, unknown>) => value.exchange,
      expected: { id: "exchange" },
    },
    {
      name: "Hypercert bundle",
      useHook: () => useCommitmentHypercertBundle({ chainId: 42161, hypercertId: 13n }),
      select: (value: Record<string, unknown>) => value.bundle,
      expected: { id: "bundle" },
    },
    {
      name: "funding",
      useHook: () => useCommitmentFunding({ chainId: 42161, commitmentId: 11n, funder: ACCOUNT }),
      select: (value: Record<string, unknown>) => value.funding,
      expected: [{ id: "funding" }],
    },
    {
      name: "activity",
      useHook: () => useCommitmentActivity({ chainId: 42161, poolId: 9n, limit: 20 }),
      select: (value: Record<string, unknown>) => value.events,
      expected: [{ id: "event" }],
    },
  ];

  it.each(listAndDetailCases)("returns $name data through the shared hook", async (testCase) => {
    const { result } = renderHookWithProviders(() => testCase.useHook());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(testCase.select(result.current as unknown as Record<string, unknown>)).toEqual(
      testCase.expected
    );
  });

  it("surfaces indexer errors instead of converting them into an empty success", async () => {
    const error = new Error("indexer unavailable");
    mocks.getCommitments.mockRejectedValue(error);
    const { result } = renderHookWithProviders(() => useCommitments({ chainId: 42161 }));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBe(error);
    expect(result.current.commitments).toEqual([]);
  });

  it("keeps blank Need identities disabled", async () => {
    const { result } = renderHookWithProviders(() =>
      useNeedCommitments({ chainId: 42161, needUID: "" })
    );
    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(mocks.getNeedCommitments).not.toHaveBeenCalled();
  });

  it("derives an aggregate-only pool participation summary", async () => {
    const { result } = renderHookWithProviders(() =>
      usePoolParticipationSummary({ chainId: 42161, poolId: 9n })
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.summary).toEqual({
      commitmentsAccepted: 5n,
      commitmentsFulfilled: 3n,
      commitmentsCancelled: 1n,
      commitmentsExpired: 1n,
      promiseKeptRate: { fulfilled: 3n, due: 4n },
    });
    expect(result.current.summary).not.toHaveProperty("account");
  });

  it("returns unauthenticated member history without querying private rows", async () => {
    const { result } = renderHookWithProviders(() =>
      usePoolMemberHistory({ chainId: 42161, poolId: 9n, account: ACCOUNT })
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.disclosure).toEqual({ status: "unauthenticated" });
    expect(mocks.getPoolMemberHistory).not.toHaveBeenCalled();
  });

  it("allows self and current stewards to read member history but hides it from former stewards", async () => {
    const self = renderHookWithProviders(() =>
      usePoolMemberHistory({
        chainId: 42161,
        poolId: 9n,
        account: ACCOUNT,
        viewer: ACCOUNT.toUpperCase() as typeof ACCOUNT,
      })
    );
    await waitFor(() => expect(self.result.current.disclosure.status).toBe("visible"));
    self.unmount();

    mocks.roles.mockReturnValue({ roles: ["steward"], isLoading: false, error: null });
    const steward = renderHookWithProviders(() =>
      usePoolMemberHistory({
        chainId: 42161,
        poolId: 9n,
        account: ACCOUNT,
        viewer: VIEWER,
      })
    );
    await waitFor(() => expect(steward.result.current.disclosure.status).toBe("visible"));
    steward.unmount();

    mocks.roles.mockReturnValue({ roles: [], isLoading: false, error: null });
    mocks.getPoolMemberHistory.mockClear();
    const formerSteward = renderHookWithProviders(() =>
      usePoolMemberHistory({
        chainId: 42161,
        poolId: 9n,
        account: ACCOUNT,
        viewer: VIEWER,
      })
    );
    await waitFor(() => expect(formerSteward.result.current.isLoading).toBe(false));
    expect(formerSteward.result.current.disclosure).toEqual({ status: "hidden" });
    expect(mocks.getPoolMemberHistory).not.toHaveBeenCalled();
  });
});

describe("useCommitmentMutation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setAvailable();
    mocks.senderAvailable = true;
    mocks.moduleAddress = MODULE;
    mocks.sender.sendContractCall.mockResolvedValue({ hash: "0xabc", sponsored: true });
  });

  const actions: Array<{
    input: CommitmentMutationInput;
    args: readonly unknown[];
  }> = [
    { input: { action: "acceptClaim", commitmentId: 1n, claimant: ACCOUNT }, args: [1n, ACCOUNT] },
    {
      input: { action: "declineClaim", commitmentId: 1n, claimant: ACCOUNT, reasonCID: "ipfs://r" },
      args: [1n, ACCOUNT, "ipfs://r"],
    },
    { input: { action: "acceptExchange", commitmentId: 1n }, args: [1n] },
    { input: { action: "joinCommitment", commitmentId: 1n }, args: [1n] },
    { input: { action: "leaveCommitment", commitmentId: 1n }, args: [1n] },
    { input: { action: "expireCommitment", commitmentId: 1n }, args: [1n] },
    {
      input: { action: "addContributor", commitmentId: 1n, contributor: ACCOUNT },
      args: [1n, ACCOUNT],
    },
    {
      input: { action: "removeContributor", commitmentId: 1n, contributor: ACCOUNT },
      args: [1n, ACCOUNT],
    },
    {
      input: {
        action: "setContributorRequirement",
        commitmentId: 1n,
        contributor: ACCOUNT,
        requirementIndex: 2,
        assigned: true,
      },
      args: [1n, ACCOUNT, 2, true],
    },
    {
      input: { action: "attachAssessment", commitmentId: 1n, assessmentUID: "0x1234" },
      args: [1n, "0x1234"],
    },
    {
      input: {
        action: "syncWorkDecisions",
        commitmentId: 1n,
        decisionUIDs: [`0x${"ab".repeat(32)}`],
      },
      args: [1n, [`0x${"ab".repeat(32)}`]],
    },
    {
      input: { action: "markReadyForConfirmation", commitmentId: 1n, reason: "ready" },
      args: [1n, "ready"],
    },
    {
      input: { action: "confirmFulfillmentAsFallback", commitmentId: 1n, reason: "fallback" },
      args: [1n, "fallback"],
    },
    {
      input: { action: "cancelCommitment", commitmentId: 1n, reasonCID: "ipfs://r" },
      args: [1n, "ipfs://r"],
    },
    {
      input: { action: "raiseDispute", commitmentId: 1n, reasonCID: "ipfs://r" },
      args: [1n, "ipfs://r"],
    },
    {
      input: { action: "resolveDispute", commitmentId: 1n, resolution: 2, reasonCID: "ipfs://r" },
      args: [1n, 2, "ipfs://r"],
    },
    {
      input: {
        action: "setDeclaredConsideration",
        commitmentId: 1n,
        consideration: { rail: 1, amount: 2n, source: VIEWER, token: ACCOUNT },
      },
      args: [1n, { rail: 1, amount: 2n, source: VIEWER, token: ACCOUNT }],
    },
    {
      input: {
        action: "setDeclaredValue",
        commitmentId: 1n,
        declaredUnitValue: 2n,
        declaredValueBasis: "USD",
      },
      args: [1n, 2n, "USD"],
    },
    {
      input: {
        action: "setConfirmerRule",
        commitmentId: 1n,
        confirmers: [ACCOUNT],
        threshold: 1,
        protocolFallbackEnabled: true,
      },
      args: [1n, [ACCOUNT], 1, true],
    },
    {
      input: { action: "updateCommitmentSeriesMetadata", seriesId: 2n, metadataCID: "ipfs://m" },
      args: [2n, "ipfs://m"],
    },
    { input: { action: "restCommitmentSeries", seriesId: 2n }, args: [2n] },
    { input: { action: "resumeCommitmentSeries", seriesId: 2n }, args: [2n] },
    { input: { action: "retireCommitmentSeries", seriesId: 2n }, args: [2n] },
  ];

  it("maps every online action to the exact contract function and arguments", async () => {
    const queryClient = createTestQueryClient();
    vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
    const { result } = renderHookWithProviders(() => useCommitmentMutation({ chainId: 42161 }), {
      queryClient,
    });

    for (const testCase of actions) {
      await act(async () => {
        await result.current.mutateAsync(testCase.input);
      });
      expect(mocks.sender.sendContractCall).toHaveBeenLastCalledWith({
        address: MODULE,
        abi: [],
        functionName: testCase.input.action,
        args: testCase.args,
        chainId: 42161,
      });
    }
  });

  // A voucher service offer refuses the generic acceptClaim on chain
  // (ServiceClaimPathRequired), and the service path is on the offers interface,
  // not the core module's: the steward's acceptance names the member's exact consent.
  it("accepts a voucher booking through acceptServiceClaim on the service offers interface", async () => {
    const queryClient = createTestQueryClient();
    vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
    const { result } = renderHookWithProviders(() => useCommitmentMutation({ chainId: 42161 }), {
      queryClient,
    });
    const claimHash = `0x${"c1".repeat(32)}` as const;

    await act(async () => {
      await result.current.mutateAsync({
        action: "acceptServiceClaim",
        commitmentId: 41n,
        buyer: ACCOUNT,
        expectedClaimHash: claimHash,
      });
    });
    expect(mocks.sender.sendContractCall).toHaveBeenLastCalledWith({
      address: MODULE,
      abi: [{ type: "function", name: "acceptServiceClaim" }],
      functionName: "acceptServiceClaim",
      args: [41n, ACCOUNT, claimHash],
      chainId: 42161,
    });
  });

  // PRD-1574: an answer with no receipt that isn't a Safe proposal may still land, and the act
  // that sent it must hear so; one waiting on a Safe's signers says that instead.
  it("tells the act when its answer has no receipt yet and waits on no Safe", async () => {
    const queryClient = createTestQueryClient();
    vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
    const { result } = renderHookWithProviders(() => useCommitmentMutation({ chainId: 42161 }), {
      queryClient,
    });
    const claimHash = `0x${"c1".repeat(32)}` as const;
    const accept = (onUnconfirmed: () => void) =>
      result.current.mutateAsync({
        action: "acceptServiceClaim",
        commitmentId: 41n,
        buyer: ACCOUNT,
        expectedClaimHash: claimHash,
        send: { onUnconfirmed },
      });

    const opaque = vi.fn();
    mocks.sender.sendContractCall.mockResolvedValueOnce({
      hash: "0x1234",
      sponsored: false,
      confirmation: "pending",
    });
    await act(async () => {
      await accept(opaque);
    });
    expect(opaque).toHaveBeenCalledTimes(1);
    // The callback stays with the act: the sender is never handed it.
    expect(mocks.sender.sendContractCall.mock.lastCall?.[1]).not.toHaveProperty("onUnconfirmed");

    const proposal = vi.fn();
    mocks.sender.sendContractCall.mockResolvedValueOnce({
      hash: `0x${"5a".repeat(32)}`,
      sponsored: false,
      confirmation: "pending",
      awaiting: "safe-signers",
    });
    await act(async () => {
      await accept(proposal);
    });
    expect(proposal).not.toHaveBeenCalled();
  });

  it("invalidates the chain prefix plus the directly changed entity", async () => {
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
    const { result } = renderHookWithProviders(() => useCommitmentMutation({ chainId: 42161 }), {
      queryClient,
    });

    await act(async () => {
      await result.current.mutateAsync({ action: "acceptExchange", commitmentId: 11n });
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.commitmentPooling.all(42161) });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.commitmentPooling.commitment(42161, 11n),
    });

    invalidate.mockClear();
    await act(async () => {
      await result.current.mutateAsync({ action: "restCommitmentSeries", seriesId: 12n });
    });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.commitmentPooling.series(42161, 12n),
    });
  });

  it.each([
    {
      name: "missing sender",
      configure: () => {
        mocks.senderAvailable = false;
      },
      message: "Transaction sender is unavailable",
    },
    {
      name: "unavailable capability",
      configure: () => {
        mocks.capability = undefined;
      },
      message: "Commitment Pooling is unavailable on this chain",
    },
    {
      name: "zero module address",
      configure: () => {
        mocks.moduleAddress = "0x0000000000000000000000000000000000000000";
      },
      message: "Commitment Pooling is not deployed on this chain",
    },
  ])("fails closed for $name and reports mutation context", async ({ configure, message }) => {
    configure();
    const { result } = renderHookWithProviders(() => useCommitmentMutation({ chainId: 42161 }));
    const request = { action: "acceptExchange", commitmentId: 11n } as const;

    await act(async () => {
      await expect(result.current.mutateAsync(request)).rejects.toThrow(message);
    });
    expect(mocks.sender.sendContractCall).not.toHaveBeenCalled();
    expect(mocks.mutationErrorHandler).toHaveBeenCalledWith(expect.any(Error), {
      metadata: {
        action: "acceptExchange",
        chainId: 42161,
        parsedErrorName: "MockContractError",
      },
    });
  });

  describe("reasons are pinned before they are sent", () => {
    it.each([
      {
        input: { action: "cancelCommitment", commitmentId: 5n, reason: "Plans changed" },
        args: [5n, "bafy-reason"],
      },
      {
        input: { action: "raiseDispute", commitmentId: 5n, reason: "Not what was agreed" },
        args: [5n, "bafy-reason"],
      },
      {
        input: {
          action: "declineClaim",
          commitmentId: 5n,
          claimant: ACCOUNT,
          reason: "Another neighbour already asked",
        },
        args: [5n, ACCOUNT, "bafy-reason"],
      },
      {
        input: {
          action: "resolveDispute",
          commitmentId: 5n,
          resolution: 1,
          reason: "Seen and settled",
        },
        args: [5n, 1, "bafy-reason"],
      },
    ] as const)(
      "pins the $input.action reason and sends the CID, never the text",
      async ({ input, args }) => {
        mocks.pinCommitmentReason.mockResolvedValue("bafy-reason");
        const { result } = renderHookWithProviders(() => useCommitmentMutation({ chainId: 42161 }));

        await act(async () => {
          await result.current.mutateAsync(input as CommitmentMutationInput);
        });

        expect(mocks.pinCommitmentReason).toHaveBeenCalledWith(
          expect.objectContaining({ reason: input.reason })
        );
        expect(mocks.sender.sendContractCall).toHaveBeenLastCalledWith({
          address: MODULE,
          abi: [],
          functionName: input.action,
          args,
          chainId: 42161,
        });
      }
    );

    it("sends nothing when the reason could not be pinned", async () => {
      const { CommitmentReasonPinError } = await import("../modules/commitment-pooling/reasons");
      mocks.pinCommitmentReason.mockRejectedValue(
        new CommitmentReasonPinError(new Error("gateway down"))
      );
      const { result } = renderHookWithProviders(() => useCommitmentMutation({ chainId: 42161 }));

      await act(async () => {
        await expect(
          result.current.mutateAsync({
            action: "cancelCommitment",
            commitmentId: 5n,
            reason: "Plans changed",
          })
        ).rejects.toBeInstanceOf(CommitmentReasonPinError);
      });
      expect(mocks.sender.sendContractCall).not.toHaveBeenCalled();
    });

    it("still accepts a CID a caller already holds", async () => {
      const { result } = renderHookWithProviders(() => useCommitmentMutation({ chainId: 42161 }));

      await act(async () => {
        await result.current.mutateAsync({
          action: "cancelCommitment",
          commitmentId: 5n,
          reasonCID: "bafy-held",
        });
      });

      expect(mocks.pinCommitmentReason).not.toHaveBeenCalled();
      expect(mocks.sender.sendContractCall).toHaveBeenLastCalledWith(
        expect.objectContaining({ functionName: "cancelCommitment", args: [5n, "bafy-held"] })
      );
    });
  });
});

describe("useCommitmentDialogController", () => {
  const STEWARD = "0x2222222222222222222222222222222222222222";
  const LEAD = "0x4444444444444444444444444444444444444444";
  const TAKER = "0x5555555555555555555555555555555555555555";

  function detail(commitment: Record<string, unknown> = {}, contributors?: unknown[]) {
    return {
      commitment: {
        id: "42161-9",
        chainId: 42161,
        commitmentId: 9n,
        creationSeen: true,
        onchainState: "ACCEPTED",
        state: "ACCEPTED",
        derivedState: "EVIDENCE_SUBMITTED",
        commitmentType: "SUPPORT_SERVICE",
        direction: "OFFER",
        counterpartyKind: "INDIVIDUAL",
        creator: LEAD,
        leadProvider: LEAD,
        counterparty: TAKER,
        confirmers: [],
        confirmationThreshold: 1,
        protocolFallbackEnabled: false,
        evidenceCount: 2,
        approvedUnits: 0n,
        targetUnits: 1n,
        cycleId: 12n,
        dueDate: null,
        requiresAssessment: false,
        assessmentUID: null,
        contributorCount: 1,
        contributorsFrozen: false,
        preDisputeState: null,
        ...commitment,
      },
      requirements: [],
      contributors: contributors ?? [
        {
          contributor: LEAD,
          active: true,
          isLead: true,
          approvedWorkCredits: 0,
          evidenceCredits: 1,
          uncountedLinkedWorkCount: 0,
        },
      ],
      assignments: [],
      workAttributions: [],
      evidenceAttributions: [],
      claimRequests: [],
      counterpartCommitments: [],
    };
  }

  function render() {
    return renderHookWithProviders(() =>
      useCommitmentDialogController({ chainId: 42161, garden: ACCOUNT, commitmentId: 9n })
    );
  }

  function pendingReadinessCheck() {
    let finish: () => void = () => undefined;
    const response = new Promise<void>((resolve) => {
      finish = resolve;
    });
    return { response, finish };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    setAvailable();
    mocks.viewer = STEWARD;
    mocks.queueState = { pendingCommitmentIds: new Set<string>() };
    mocks.protocolPool = { poolId: null, rootGarden: null, isRegistered: false };
    mocks.roles.mockReturnValue({ roles: ["steward"], isLoading: false, error: null });
    mocks.getCommitmentDetail.mockResolvedValue(detail());
    mocks.getCommitmentPools.mockResolvedValue([{ ...pool, state: "OPEN" }]);
    mocks.getCommitments.mockResolvedValue([]);
    mocks.getCommitmentCycleDetail.mockResolvedValue({
      cycle: { cycleId: 12n, state: "OPEN", endTime: null },
    });
    mocks.getCommitmentActivity.mockResolvedValue([]);
    mocks.getViewerConfirmedCommitmentIds.mockResolvedValue([]);
    mocks.simulateMarkReady.mockReset().mockResolvedValue(undefined);
  });

  it("keeps cancellation open while the pool is paused, and holds readying and confirming back", async () => {
    mocks.getCommitmentPools.mockResolvedValue([{ ...pool, state: "PAUSED" }]);
    const { result } = render();

    await waitFor(() => expect(result.current.commitment).not.toBeNull());
    // TerminalLib.sol:11-12 — a pause never blocks the wind-down path.
    expect(result.current.poolPaused).toBe(true);
    expect(result.current.can.cancel).toBe(true);
    expect(result.current.can.markReady).toBe(false);
    expect(result.current.can.sendForConfirmation).toBe(false);
  });

  it("offers a steward's cancel while nobody has taken the promise up and once accepted, never after", async () => {
    const states: Array<[string, boolean]> = [
      ["OFFERED", true],
      ["REQUESTED", true],
      ["ACCEPTED", true],
      // TerminalLib.cancelCommitment refuses every later state.
      ["READY_FOR_CONFIRMATION", false],
      ["FULFILLED", false],
      ["CANCELLED", false],
    ];

    for (const [onchainState, expected] of states) {
      mocks.getCommitmentDetail.mockResolvedValue(detail({ onchainState, state: onchainState }));
      const { result, unmount } = render();
      await waitFor(() => expect(result.current.commitment?.onchainState).toBe(onchainState));
      expect(result.current.can.cancel, onchainState).toBe(expected);
      unmount();
    }

    // A gardener who is no steward never gets it, even on an untaken record.
    mocks.roles.mockReturnValue({ roles: ["gardener"], isLoading: false, error: null });
    mocks.getCommitmentDetail.mockResolvedValue(
      detail({ onchainState: "OFFERED", state: "OFFERED" })
    );
    const gardener = render();
    await waitFor(() => expect(gardener.result.current.commitment?.onchainState).toBe("OFFERED"));
    expect(gardener.result.current.can.cancel).toBe(false);
    gardener.unmount();
  });

  it("offers a dispute only in the three states raiseDispute accepts", async () => {
    const states: Array<[string, boolean]> = [
      ["ACCEPTED", true],
      ["READY_FOR_CONFIRMATION", true],
      ["EXPIRED", true],
      // TerminalLib.sol:91-96 never takes a fulfilled record.
      ["FULFILLED", false],
      ["CANCELLED", false],
    ];

    for (const [onchainState, expected] of states) {
      mocks.getCommitmentDetail.mockResolvedValue(detail({ onchainState, state: onchainState }));
      const { result, unmount } = render();
      await waitFor(() => expect(result.current.commitment?.onchainState).toBe(onchainState));
      expect(result.current.can.raiseDispute, onchainState).toBe(expected);
      unmount();
    }
  });

  it("withholds submission until every gate the chain applies is clear", async () => {
    const ready = render();
    await waitFor(() => expect(ready.result.current.can.sendForConfirmation).toBe(true));
    ready.unmount();

    const blocked: Array<[string, () => void]> = [
      [
        "a cycle that is no longer open",
        () =>
          mocks.getCommitmentCycleDetail.mockResolvedValue({
            cycle: { cycleId: 12n, state: "RECONCILED", endTime: null },
          }),
      ],
      [
        "a required assessment that is not attached",
        () => mocks.getCommitmentDetail.mockResolvedValue(detail({ requiresAssessment: true })),
      ],
      [
        "a roster carrying no verified credit",
        () =>
          mocks.getCommitmentDetail.mockResolvedValue(
            detail({}, [
              {
                contributor: LEAD,
                active: true,
                isLead: true,
                approvedWorkCredits: 0,
                evidenceCredits: 0,
                uncountedLinkedWorkCount: 0,
              },
            ])
          ),
      ],
      [
        "no confirmer the ordinary path can still reach",
        () =>
          mocks.getCommitmentDetail.mockResolvedValue(
            detail({ counterparty: LEAD, protocolFallbackEnabled: false })
          ),
      ],
      [
        "no proof at all",
        () => mocks.getCommitmentDetail.mockResolvedValue(detail({ evidenceCount: 0 })),
      ],
    ];

    for (const [name, configure] of blocked) {
      configure();
      const { result, unmount } = render();
      await waitFor(() => expect(result.current.commitment).not.toBeNull());
      expect(result.current.can.sendForConfirmation, name).toBe(false);
      unmount();
      mocks.getCommitmentDetail.mockResolvedValue(detail());
      mocks.getCommitmentCycleDetail.mockResolvedValue({
        cycle: { cycleId: 12n, state: "OPEN", endTime: null },
      });
    }
  });

  // ConfirmLib.markReadyForConfirmation never reads the commitment type or the
  // requirement counters, so the steward override is the promised recovery for a
  // Work-backed record whose requirements stalled — and the only one it has.
  it("offers the steward override on a stalled DomainImpact record, on the gates freezeAndReady keeps", async () => {
    const stalled = {
      commitmentType: "DOMAIN_IMPACT",
      // The confirmer must stay reachable, so the taker cannot be on the roster.
      counterparty: TAKER,
    };
    const requirements = [{ requirementIndex: 0, requiredCount: 3, approvedCount: 1 }];

    mocks.getCommitmentDetail.mockResolvedValue({
      ...detail(stalled),
      requirements,
    });
    const offered = render();
    await waitFor(() => expect(offered.result.current.can.markReady).toBe(true));
    // The waiver stops at the proof policy: ordinary submission still refuses.
    expect(offered.result.current.can.sendForConfirmation).toBe(false);
    offered.unmount();

    // freezeAndReady still reverts NoEligibleContributors without verified credit.
    mocks.getCommitmentDetail.mockResolvedValue({
      ...detail(stalled, [
        {
          contributor: LEAD,
          active: true,
          isLead: true,
          approvedWorkCredits: 0,
          evidenceCredits: 0,
          uncountedLinkedWorkCount: 0,
        },
      ]),
      requirements,
    });
    const uncredited = render();
    await waitFor(() => expect(uncredited.result.current.commitment).not.toBeNull());
    expect(uncredited.result.current.can.markReady).toBe(false);
    uncredited.unmount();

    // And RecognitionPolicyUnavailable once the cycle has closed.
    mocks.getCommitmentDetail.mockResolvedValue({ ...detail(stalled), requirements });
    mocks.getCommitmentCycleDetail.mockResolvedValue({
      cycle: { cycleId: 12n, state: "RECONCILED", endTime: null },
    });
    const closed = render();
    await waitFor(() => expect(closed.result.current.commitment).not.toBeNull());
    expect(closed.result.current.can.markReady).toBe(false);
    closed.unmount();
  });

  it("blocks Mark Ready for a confirmed history mismatch and recovers after a fresh read", async () => {
    const abi = commitmentPoolingAbi as Abi;
    const functionName = "markReadyForConfirmation";
    const data = encodeErrorResult({
      abi,
      errorName: "IncompleteDecisionHistory",
      args: [`0x${"ab".repeat(32)}`, 2n, 1n],
    });
    mocks.simulateMarkReady
      .mockRejectedValueOnce(new ContractFunctionRevertedError({ abi, functionName, data }))
      .mockRejectedValueOnce(new Error("RPC unavailable"))
      .mockResolvedValueOnce(undefined);
    const queryClient = createTestQueryClient();
    const { result } = renderHookWithProviders(
      () => useCommitmentDialogController({ chainId: 42161, garden: ACCOUNT, commitmentId: 9n }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.markReadyStatus).toBe("incomplete"));
    expect(result.current.can.markReady).toBe(false);
    expect(result.current.can.cancel).toBe(true);
    expect(mocks.simulateMarkReady).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ account: STEWARD, chainId: 42161, functionName })
    );

    const refresh = () => act(async () => void (await result.current.refetch()));
    await refresh();
    expect(mocks.simulateMarkReady).toHaveBeenCalledTimes(2);
    expect(result.current.can.markReady).toBe(false);
    expect(result.current.markReadyStatus).toBe("incomplete");
    await refresh();
    await waitFor(() => expect(result.current.can.markReady).toBe(true));
    expect(result.current.markReadyStatus).toBe("eligible");
    expect(mocks.sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("requires a new successful check on first open and on a cached reopen", async () => {
    const queryClient = createTestQueryClient();
    const open = () =>
      renderHookWithProviders(
        () => useCommitmentDialogController({ chainId: 42161, garden: ACCOUNT, commitmentId: 9n }),
        { queryClient }
      );
    const firstCheck = pendingReadinessCheck();
    mocks.simulateMarkReady.mockReturnValueOnce(firstCheck.response);
    const first = open();
    await waitFor(() => expect(mocks.simulateMarkReady).toHaveBeenCalledTimes(1));
    expect(first.result.current.can.markReady).toBe(false);
    expect(first.result.current.markReadyStatus).toBe("checking");
    await expect(first.result.current.acts.markReady("Reviewed")).rejects.toThrow();
    firstCheck.finish();
    await waitFor(() => expect(first.result.current.can.markReady).toBe(true));
    first.unmount();

    const reopenedCheck = pendingReadinessCheck();
    mocks.simulateMarkReady.mockReturnValueOnce(reopenedCheck.response);
    const reopened = open();
    expect(reopened.result.current.can.markReady).toBe(false);
    await waitFor(() => expect(mocks.simulateMarkReady).toHaveBeenCalledTimes(2));
    expect(reopened.result.current.can.markReady).toBe(false);
    reopenedCheck.finish();
    await waitFor(() => expect(reopened.result.current.can.markReady).toBe(true));

    mocks.simulateMarkReady.mockRejectedValueOnce(new Error("RPC unavailable"));
    await act(async () => void (await reopened.result.current.refetch()));
    await waitFor(() => expect(reopened.result.current.markReadyStatus).toBe("unavailable"));
    expect(reopened.result.current.can.markReady).toBe(false);
    expect(mocks.sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("discards an in-flight Mark Ready check when the inspector reopens", async () => {
    const queryClient = createTestQueryClient();
    const open = () =>
      renderHookWithProviders(
        () => useCommitmentDialogController({ chainId: 42161, garden: ACCOUNT, commitmentId: 9n }),
        { queryClient }
      );
    const original = pendingReadinessCheck();
    const fresh = pendingReadinessCheck();
    mocks.simulateMarkReady
      .mockReturnValueOnce(original.response)
      .mockReturnValueOnce(fresh.response);

    const closed = open();
    await waitFor(() => expect(mocks.simulateMarkReady).toHaveBeenCalledTimes(1));
    closed.unmount();
    const reopened = open();
    await act(async () => original.finish());
    await waitFor(() => expect(mocks.simulateMarkReady).toHaveBeenCalledTimes(2));
    expect(reopened.result.current.markReadyStatus).toBe("checking");
    expect(reopened.result.current.can.markReady).toBe(false);

    await act(async () => fresh.finish());
    await waitFor(() => expect(reopened.result.current.can.markReady).toBe(true));
  });

  it("discards an in-flight Mark Ready check after switching away and back", async () => {
    const original = pendingReadinessCheck();
    const fresh = pendingReadinessCheck();
    mocks.simulateMarkReady
      .mockReturnValueOnce(original.response)
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(fresh.response);
    const view = render();
    await waitFor(() => expect(mocks.simulateMarkReady).toHaveBeenCalledTimes(1));

    mocks.viewer = TAKER;
    view.rerender();
    await waitFor(() => expect(view.result.current.can.markReady).toBe(true));
    mocks.viewer = STEWARD;
    view.rerender();
    await act(async () => original.finish());
    await waitFor(() => expect(mocks.simulateMarkReady).toHaveBeenCalledTimes(3));
    expect(view.result.current.markReadyStatus).toBe("checking");
    expect(view.result.current.can.markReady).toBe(false);

    await act(async () => fresh.finish());
    await waitFor(() => expect(view.result.current.can.markReady).toBe(true));
  });

  it.each([
    { account: TAKER, chainId: 42161, commitmentId: 9n },
    { account: STEWARD, chainId: 11155111, commitmentId: 9n },
    { account: STEWARD, chainId: 42161, commitmentId: 10n },
  ])("checks the new Mark Ready scope $account / $chainId / $commitmentId", async (scope) => {
    const view = renderHookWithProviders(
      ({ chainId, commitmentId }) =>
        useCommitmentDialogController({ chainId, commitmentId, garden: ACCOUNT }),
      { initialProps: { chainId: 42161, commitmentId: 9n } }
    );
    await waitFor(() => expect(view.result.current.can.markReady).toBe(true));

    const check = pendingReadinessCheck();
    mocks.simulateMarkReady.mockReturnValueOnce(check.response);
    mocks.viewer = scope.account;
    view.rerender(scope);
    expect(view.result.current.can.markReady).toBe(false);
    await waitFor(() =>
      expect(mocks.simulateMarkReady).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({
          account: scope.account,
          chainId: scope.chainId,
          args: [scope.commitmentId, "Readiness check"],
        })
      )
    );
    expect(view.result.current.markReadyStatus).toBe("checking");
    check.finish();
    await waitFor(() => expect(view.result.current.can.markReady).toBe(true));
  });

  it("keeps demo readiness on the fixture gates without a live readiness check", async () => {
    const storageKey = "greengoods_dev_mock_pooling";
    window.sessionStorage.setItem(storageKey, "1");
    try {
      const { result } = render();
      await waitFor(() => expect(result.current.can.markReady).toBe(true));
      await act(async () => void (await result.current.refetch()));
      expect(result.current.markReadyStatus).toBe("notApplicable");
      expect(mocks.simulateMarkReady).not.toHaveBeenCalled();
    } finally {
      window.sessionStorage.removeItem(storageKey);
    }
  });

  // ConfirmLib.confirmFulfillment reverts AlreadyConfirmed on a repeat, and a
  // threshold above one keeps the record ready in between.
  it("stops offering ordinary confirmation to a confirmer who already signed", async () => {
    mocks.getCommitmentDetail.mockResolvedValue(
      detail({
        onchainState: "READY_FOR_CONFIRMATION",
        state: "READY_FOR_CONFIRMATION",
        derivedState: "READY_FOR_CONFIRMATION",
        direction: "REQUEST",
        creator: STEWARD,
        leadProvider: TAKER,
        counterparty: TAKER,
        confirmationThreshold: 2,
        contributorsFrozen: true,
      })
    );

    const first = render();
    await waitFor(() => expect(first.result.current.confirmation.allowed).toBe(true));
    expect(first.result.current.can.confirmOrdinary).toBe(true);
    first.unmount();

    mocks.getViewerConfirmedCommitmentIds.mockResolvedValue(["9"]);
    const again = render();
    await waitFor(() => expect(again.result.current.commitment).not.toBeNull());
    await waitFor(() => expect(again.result.current.confirmation.reason).toBe("already-confirmed"));
    expect(again.result.current.can.confirmOrdinary).toBe(false);
  });

  // CreditLib.isOrdinaryConfirmer takes a Request's creator by account while nobody
  // is named, so a garden role lost before the queue sends must not hold it. Once a
  // group is named the creator is not taken by account, and the membership check stays.
  it("queues the ordinary Confirm free of the membership wait only for a confirmer by account", async () => {
    const NAMED = "0x6666666666666666666666666666666666666666";
    for (const [confirmers, byAccount] of [
      [[], true],
      [[NAMED], false],
    ] as const) {
      mocks.getCommitmentDetail.mockResolvedValue(
        detail({
          onchainState: "READY_FOR_CONFIRMATION",
          state: "READY_FOR_CONFIRMATION",
          derivedState: "READY_FOR_CONFIRMATION",
          direction: "REQUEST",
          creator: STEWARD,
          leadProvider: TAKER,
          counterparty: TAKER,
          confirmers: [...confirmers],
          contributorsFrozen: true,
        })
      );
      const { result, unmount } = render();
      await waitFor(() => expect(result.current.commitment?.confirmers).toEqual(confirmers));

      // The queue says the confirmation landed: the inspector follows it (PRD-1205).
      mocks.jobs.enqueue.mockImplementationOnce(
        async (input: { report?: (event: { stage: string; txHash: null }) => void }) => {
          input.report?.({ stage: "landed", txHash: null });
          return "job";
        }
      );
      expect(result.current.confirmPhase.status).toBe("idle");
      await act(async () => {
        await result.current.acts.confirmOrdinary();
      });
      expect(mocks.jobs.enqueue).toHaveBeenLastCalledWith({
        act: "confirm",
        commitmentId: 9n,
        gardenAddress: ACCOUNT,
        membershipNotRequired: byAccount,
        report: expect.any(Function),
      });
      expect(result.current.confirmPhase.status).toBe("confirmed");
      unmount();
    }
  });

  it("uses the effective confirmer rule in the inspector without changing the indexed terms", async () => {
    const indexed = detail({
      onchainState: "READY_FOR_CONFIRMATION",
      state: "READY_FOR_CONFIRMATION",
      derivedState: "READY_FOR_CONFIRMATION",
      direction: "REQUEST",
      creator: TAKER,
      counterparty: LEAD,
      confirmers: [LEAD],
      protocolFallbackEnabled: true,
      contributorsFrozen: true,
    });
    mocks.getCommitmentDetail.mockResolvedValue(indexed);
    const { result } = render();

    await waitFor(() => expect(result.current.commitment?.confirmers).toEqual([]));
    expect(result.current.can.confirmFallback).toBe(false);
    expect(indexed.commitment.confirmers).toEqual([LEAD]);
  });

  // GuardLib.requirePoolState(Open) and freezeAndReady's Open-cycle check both
  // gate on state a failed read cannot report, so the acts wait for the read.
  it("fails closed on the acts a failed pool or cycle read cannot vouch for", async () => {
    mocks.getCommitmentDetail.mockResolvedValue(
      detail({ onchainState: "OFFERED", state: "OFFERED" })
    );
    mocks.getCommitmentPools.mockRejectedValue(new Error("indexer down"));
    const noPool = render();
    // The record is read, so it stays on screen with a refresh note rather than a load error.
    await waitFor(() => expect(noPool.result.current.refreshFailed).toBe(true));
    expect(noPool.result.current.isError).toBe(false);
    expect(noPool.result.current.commitment).not.toBeNull();
    expect(noPool.result.current.poolPaused).toBe(false);
    expect(noPool.result.current.can.acceptClaim).toBe(false);
    expect(noPool.result.current.can.declineClaim).toBe(false);
    noPool.unmount();

    mocks.getCommitmentPools.mockResolvedValue([{ ...pool, state: "OPEN" }]);
    mocks.getCommitmentDetail.mockResolvedValue(detail());
    mocks.getCommitmentCycleDetail.mockRejectedValue(new Error("indexer down"));
    const noCycle = render();
    await waitFor(() => expect(noCycle.result.current.refreshFailed).toBe(true));
    expect(noCycle.result.current.can.sendForConfirmation).toBe(false);
    expect(noCycle.result.current.can.markReady).toBe(false);
    // The wind-down path a pause never blocks is untouched by an unread cycle.
    expect(noCycle.result.current.can.cancel).toBe(true);
  });

  // TerminalLib.raiseDispute takes the creator, the counterparty, a named
  // confirmer or a pool steward. On a garden-claimed Request the lead provider
  // is `requestedBy` and the counterparty is the claiming garden, so the lead is
  // none of the four — and normalizeConfirmers has dropped them from the group.
  it("withholds a dispute from a lead provider the contract would reject", async () => {
    const gardenClaimed = {
      direction: "REQUEST",
      counterpartyKind: "GARDEN",
      creator: TAKER,
      leadProvider: STEWARD,
      counterparty: ACCOUNT,
      confirmers: [],
    };
    mocks.roles.mockReturnValue({ roles: [], isLoading: false, error: null });
    mocks.getCommitmentDetail.mockResolvedValue(detail(gardenClaimed));

    const lead = render();
    await waitFor(() => expect(lead.result.current.commitment).not.toBeNull());
    expect(lead.result.current.seat).toBe("provider");
    expect(lead.result.current.can.raiseDispute).toBe(false);
    lead.unmount();

    // The same record read by its creator, who the contract does authorize.
    mocks.getCommitmentDetail.mockResolvedValue(detail({ ...gardenClaimed, creator: STEWARD }));
    const creator = render();
    await waitFor(() => expect(creator.result.current.commitment).not.toBeNull());
    expect(creator.result.current.can.raiseDispute).toBe(true);
    creator.unmount();

    // As is a named confirmer who is neither party.
    mocks.getCommitmentDetail.mockResolvedValue(
      detail({ ...gardenClaimed, leadProvider: LEAD, confirmers: [STEWARD] })
    );
    const named = render();
    await waitFor(() => expect(named.result.current.commitment).not.toBeNull());
    expect(named.result.current.can.raiseDispute).toBe(true);
  });

  it("reports a failed timeline read instead of rendering an empty one", async () => {
    mocks.getCommitmentActivity.mockRejectedValue(new Error("indexer down"));
    const { result } = render();

    await waitFor(() => expect(result.current.refreshFailed).toBe(true));
    expect(result.current.events).toEqual([]);
    expect(result.current.notFound).toBe(false);
    expect(result.current.commitment).not.toBeNull();
  });

  // PRD-1648: after a payout went out, a refetch that failed replaced the read Promise with
  // "couldn't be loaded" until the steward refreshed the page.
  it("keeps a read promise on screen through a failed refresh and recovers on the next read", async () => {
    mocks.getCommitmentDetail.mockResolvedValue(detail());
    const { result } = render();
    await waitFor(() => expect(result.current.commitment).not.toBeNull());
    const shown = result.current.commitment;

    mocks.getCommitmentDetail.mockRejectedValue(new Error("rate limited"));
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.refreshFailed).toBe(true));
    expect(result.current.isError).toBe(false);
    expect(result.current.notFound).toBe(false);
    expect(result.current.commitment).toEqual(shown);

    mocks.getCommitmentDetail.mockResolvedValue(detail());
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.refreshFailed).toBe(false));
    expect(result.current.commitment).not.toBeNull();
  });

  it("shows a read error, not a missing record, when the first read fails", async () => {
    mocks.getCommitmentDetail.mockRejectedValue(new Error("indexer down"));
    const { result } = render();

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.notFound).toBe(false);
    expect(result.current.refreshFailed).toBe(false);
  });

  it("names a chain without pooling as unavailable rather than a missing record", async () => {
    mocks.capability = {
      deployment: "deployed",
      activation: "active",
      integration: "not-integrated",
      availability: "deployed-not-available",
      evidence: [],
      verified_at: "2026-08-16",
    };
    const { result } = render();

    await waitFor(() => expect(result.current.unavailable).toBe(true));
    expect(mocks.getCommitmentDetail).not.toHaveBeenCalled();
    expect(result.current.notFound).toBe(false);
    expect(result.current.commitment).toBeNull();
  });
});
