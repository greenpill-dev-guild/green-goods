/** @vitest-environment happy-dom */

import { act, renderHook as renderBareHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useGardenCommitmentController } from "../../../hooks/app-ui/commitment/useGardenCommitmentController";
import type { CommitmentJobInput } from "../../../hooks/commitment-pooling/useCommitmentJobs";
import type { CommitmentMutationInput } from "../../../hooks/commitment-pooling/useCommitmentMutations";
import { CommitmentReasonPinError } from "../../../modules/commitment-pooling/reasons";
import { createTestWrapper } from "../../test-utils/render-helpers";
import {
  DEMO_CHAIN_ID,
  DEMO_GARDEN,
  MARIA,
  TUNDE,
} from "../../../modules/commitment-pooling/demo/demo-builders";
import type { CommitmentMetadataV1 } from "../../../modules/commitment-pooling/metadata";
import type {
  CommitmentClaimRequestRecord,
  CommitmentCycleRecord,
  CommitmentDetail,
  CommitmentPoolRecord,
} from "../../../modules/commitment-pooling/types";
import type { Action, Address, Work } from "../../../types/domain";
import {
  availableCapability,
  claimFixture,
  commitmentDetailFixture,
  commitmentFixture,
  cycleFixture,
  poolFixture,
} from "../../test-utils/commitment-pooling-fixtures";

type Enqueue = (input: CommitmentJobInput) => Promise<string>;
type Mutate = (input: CommitmentMutationInput) => Promise<`0x${string}`>;

// The due clock reads the chain's time through the query cache, as every screen provides it.
const renderHook: typeof renderBareHook = (callback, options) =>
  renderBareHook(callback, { wrapper: createTestWrapper(), ...options });

const work = (overrides: Partial<Work> = {}): Work => ({
  id: "0xaaaa",
  title: "Restore the tool shed",
  actionUID: 1,
  gardenerAddress: TUNDE,
  gardenAddress: DEMO_GARDEN,
  feedback: "Repaired the roof",
  metadata: "bafy-work",
  media: [],
  createdAt: 1,
  status: "approved",
  ...overrides,
});

const detail = commitmentDetailFixture({
  commitment: commitmentFixture({
    derivedState: "ACTIVE",
    contributorPolicy: "OPEN",
    commitmentType: "DOMAIN_IMPACT",
    providerGarden: DEMO_GARDEN,
    leadProvider: TUNDE,
    counterpartyKind: "GARDEN",
    counterparty: MARIA,
  }),
});

const mocks = vi.hoisted(() => ({
  isOnline: true,
  viewer: null as Address | null,
  commitmentQuery: {
    detail: null as CommitmentDetail | null,
    isLoading: false,
    isError: false,
    refetch: vi.fn(async () => undefined),
    availability: { status: "unknown-chain" } as {
      status: "available" | "unknown-chain";
      capability?: typeof availableCapability;
    },
  },
  enqueue: vi.fn<Enqueue>(),
  sendQueued: vi.fn().mockResolvedValue("queued"),
  jobsPending: false,
  queue: {
    pendingCommitmentIds: new Set<string>(),
    failedCount: 0,
    failedCommitmentIds: new Set<string>(),
    failedJobs: new Map(),
    pendingActs: new Map(),
    hasPendingCreate: false,
    pendingCreates: [],
    proofJobs: [],
    linkedWorkIds: new Set<string>(),
    takeUpIds: new Set<string>(),
    failedLinkWorkIds: new Set<string>(),
    isUnavailable: false,
    refresh: vi.fn(),
  },
  metadata: null as CommitmentMetadataV1 | null,
  mutate: vi.fn<Mutate>(),
  mutationPending: false,
  mutationError: null as unknown,
  works: [] as Work[],
  pool: null as CommitmentPoolRecord | null,
  /** The pool's cycles; undefined while unread. */
  cycles: [] as CommitmentCycleRecord[] | undefined,
  roleAnswers: new Map<string, boolean>(),
  gardens: [] as Array<{
    id: string;
    name: string;
    gardeners: Address[];
    stewards: Address[];
  }>,
  managedGardens: new Set<string>(),
  claimRequests: [] as CommitmentClaimRequestRecord[],
  /** Whether the take-up request read has answered. */
  claimsAnswered: true,
  actions: [] as Action[],
  linked: new Set<string>(),
  worksGarden: null as string | null,
}));

vi.mock("../../../hooks/app/useOnlineStatus", () => ({
  useOnlineStatus: () => mocks.isOnline,
}));

vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => mocks.viewer,
}));

vi.mock("../../../hooks/blockchain/useBaseLists", () => ({
  useActions: () => ({ data: mocks.actions }),
  useGardens: () => ({ data: mocks.gardens, isSuccess: true, isError: false, refetch: vi.fn() }),
}));

vi.mock("../../../hooks/roles/useHasRole", () => ({
  useHasRole: (garden: string | undefined, _viewer: string | undefined, role: string) => ({
    hasRole: garden ? (mocks.roleAnswers.get(`${garden.toLowerCase()}:${role}`) ?? false) : false,
    isLoading: false,
  }),
}));

vi.mock("../../../hooks/roles/useGardenMembership", () => ({
  // Mirrors the chain read from the same role answers the useHasRole mock uses:
  // any role held in a garden is membership there.
  useGardenMembership: (garden: string | undefined) => ({
    isMember: garden
      ? [...mocks.roleAnswers.entries()].some(
          ([key, held]) => held && key.startsWith(`${garden.toLowerCase()}:`)
        )
      : null,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

vi.mock("../../../hooks/garden/useGardenRecord", () => ({
  // Every host these tests use is in the garden list, so its own read never runs.
  useGardenRecord: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }),
}));

vi.mock("../../../hooks/garden/useGardenPermissions", () => ({
  useGardenPermissions: () => ({
    canManageGarden: (garden: { id: string }) => mocks.managedGardens.has(garden.id.toLowerCase()),
  }),
}));

vi.mock("../../../hooks/work/useWorkVisibility", () => ({
  useWorkVisibility: () => ({ isReady: true, isLoading: false, isVisible: () => true }),
}));
vi.mock("../../../hooks/work/useWorks", () => ({
  useWorks: (garden: string) => {
    mocks.worksGarden = garden;
    return { works: mocks.works };
  },
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentPooling", () => ({
  useCommitment: () => mocks.commitmentQuery,
  useCommitmentPool: () => ({ pool: mocks.pool, isError: false, refetch: vi.fn() }),
  useCommitmentCycles: () => ({ data: mocks.cycles, isError: false, refetch: vi.fn() }),
  useCommitmentClaimRequests: () => ({
    claimRequests: mocks.claimRequests,
    isSuccess: mocks.claimsAnswered,
  }),
  useLinkedWorkUIDs: () => ({ linked: mocks.linked }),
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentWorkDecisions", () => ({
  useCommitmentWorkDecisions: () => ({
    decisions: [],
    byWorkUID: new Map(),
    reconciliationCandidates: [],
    readAvailable: true,
    isLoading: false,
    isError: false,
    refetch: vi.fn(async () => undefined),
  }),
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentJobs", () => ({
  useCommitmentJobs: () => ({
    enqueue: mocks.enqueue,
    sendQueued: mocks.sendQueued,
    isPending: mocks.jobsPending,
    error: null,
    viewer: mocks.viewer,
  }),
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentQueueState", () => ({
  useCommitmentQueueState: () => mocks.queue,
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentMetadata", () => ({
  useCommitmentMetadataFor: () => mocks.metadata,
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentMutations", () => ({
  useCommitmentMutation: () => ({
    mutateAsync: mocks.mutate,
    isPending: mocks.mutationPending,
    error: mocks.mutationError,
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isOnline = true;
  mocks.viewer = TUNDE;
  mocks.commitmentQuery.detail = detail;
  mocks.commitmentQuery.isLoading = false;
  mocks.commitmentQuery.isError = false;
  mocks.commitmentQuery.availability = { status: "available", capability: availableCapability };
  mocks.jobsPending = false;
  mocks.queue.pendingCommitmentIds = new Set();
  mocks.queue.failedCommitmentIds = new Set();
  mocks.queue.failedJobs = new Map();
  mocks.queue.pendingActs = new Map();
  mocks.queue.isUnavailable = false;
  mocks.worksGarden = null;
  mocks.mutationPending = false;
  mocks.mutationError = null;
  mocks.metadata = { version: 1, title: "Restore the tool shed" };
  mocks.works = [work(), work({ id: "0xbbbb", status: "rejected" })];
  mocks.linked = new Set();
  mocks.pool = poolFixture({ poolType: "PROTOCOL" });
  // The fixture promise carries no due date, so it falls due with its season: read, and open.
  mocks.cycles = [cycleFixture({ endTime: BigInt(Math.floor(Date.now() / 1000)) + 86_400n })];
  mocks.roleAnswers = new Map([[`${DEMO_GARDEN.toLowerCase()}:steward`, true]]);
  mocks.gardens = [
    {
      id: DEMO_GARDEN,
      name: "Host Garden",
      gardeners: [TUNDE],
      stewards: [],
    },
    {
      id: MARIA,
      name: "Provider Garden",
      gardeners: [TUNDE],
      stewards: [],
    },
  ];
  mocks.managedGardens = new Set();
  mocks.claimsAnswered = true;
  mocks.claimRequests = [
    claimFixture({ requestedBy: TUNDE, claimant: TUNDE, requestedAt: 1, state: "DECLINED" }),
    claimFixture({ requestedBy: TUNDE, claimant: TUNDE, requestedAt: 2, state: "DECLINED" }),
    claimFixture({ requestedBy: MARIA, claimant: MARIA, requestedAt: 3, state: "PENDING" }),
  ];
  mocks.enqueue.mockResolvedValue("job-123");
  mocks.mutate.mockResolvedValue("0x123");
});

describe("useGardenCommitmentController", () => {
  it("resolves availability, invalid-id, loading, error, and ready in precedence order", () => {
    mocks.commitmentQuery.availability = { status: "unknown-chain" };
    const { result, rerender } = renderHook(
      ({ commitmentId }) =>
        useGardenCommitmentController({
          chainId: DEMO_CHAIN_ID,
          commitmentId,
          routeGarden: DEMO_GARDEN,
        }),
      { initialProps: { commitmentId: 1001n as bigint | null } }
    );
    expect(result.current.status).toBe("unavailable");

    mocks.commitmentQuery.availability = { status: "available", capability: availableCapability };
    rerender({ commitmentId: null });
    expect(result.current.status).toBe("notFound");

    mocks.commitmentQuery.isLoading = true;
    rerender({ commitmentId: 1001n });
    expect(result.current.status).toBe("loading");

    mocks.commitmentQuery.isLoading = false;
    mocks.commitmentQuery.isError = true;
    rerender({ commitmentId: 1001n });
    expect(result.current.status).toBe("error");

    mocks.commitmentQuery.isError = false;
    rerender({ commitmentId: 1001n });
    expect(result.current.status).toBe("ready");
  });

  it("says whether a take-up request waits only once the requests have been read", () => {
    const takeUpPending = () =>
      renderHook(() =>
        useGardenCommitmentController({
          chainId: DEMO_CHAIN_ID,
          commitmentId: 1001n,
          routeGarden: DEMO_GARDEN,
        })
      ).result.current.takeUpPending;

    // The fixture holds one pending request among the declined ones.
    expect(takeUpPending()).toBe(true);
    mocks.claimRequests = mocks.claimRequests.filter((request) => request.state !== "PENDING");
    expect(takeUpPending()).toBe(false);
    // An unanswered or failed read proves nothing either way.
    mocks.claimsAnswered = false;
    expect(takeUpPending()).toBeNull();
  });

  it("derives the seat, act, claim state, and eligible unlinked work with real selectors", () => {
    const { result } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );

    expect(result.current).toMatchObject({
      status: "ready",
      seat: "provider",
      actGarden: DEMO_GARDEN,
      actKind: "addProof",
      joinable: false,
      linkable: true,
      claimNeedsContext: true,
      canAskAgain: false,
    });
    expect(result.current.ownRequest?.state).toBe("DECLINED");
    expect(result.current.pendingClaimRequests.map((request) => request.claimant)).toEqual([MARIA]);
    expect(result.current.linkableWorks.map((entry) => entry.id)).toEqual(["0xaaaa"]);
    // The reader stewards the host, so it counts for a personal claim there.
    expect(result.current.roles).toMatchObject({
      stewardsPoolGarden: true,
      counterpartyGarden: MARIA,
      claimGardens: {
        member: [
          { address: DEMO_GARDEN, name: "Host Garden" },
          { address: MARIA, name: "Provider Garden" },
        ],
      },
    });
  });

  it("loads and links Work in the provider garden while preserving the route garden", async () => {
    const routeGarden = MARIA;
    const { result } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden,
      })
    );

    expect(result.current.routeGarden).toBe(routeGarden);
    expect(result.current.workGarden).toBe(DEMO_GARDEN);
    expect(result.current.actGarden).toBe(DEMO_GARDEN);
    expect(mocks.worksGarden).toBe(DEMO_GARDEN);

    await act(async () => {
      await result.current.acts.linkWork("0xaaaa", 0, "cross-garden-operation");
    });
    expect(mocks.enqueue).toHaveBeenLastCalledWith({
      act: "workLink",
      payload: {
        clientOperationId: "cross-garden-operation",
        commitmentId: 1001n,
        workUID: "0xaaaa",
        requirementIndex: 0,
        gardenAddress: DEMO_GARDEN,
      },
    });
  });

  it("suppresses duplicate acts when the queue is pending or unreadable and exposes failures", () => {
    const key = detail.commitment.commitmentId.toString();
    mocks.queue.pendingCommitmentIds = new Set([key]);
    mocks.queue.failedCommitmentIds = new Set([key]);
    mocks.queue.failedJobs = new Map([
      [
        key,
        {
          jobId: "failed-1",
          kind: "workLink" as const,
          at: 1,
          discardable: true,
          reason: "membershipLost" as const,
          retryable: false,
        },
      ],
    ]);
    mocks.queue.isUnavailable = true;

    const { result } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );

    expect(result.current.actKind).toBeNull();
    expect(result.current.queue).toEqual({
      hasPendingJob: true,
      sendFailed: true,
      failedJob: {
        jobId: "failed-1",
        kind: "workLink",
        at: 1,
        discardable: true,
        reason: "membershipLost",
        retryable: false,
      },
      pendingAct: null,
      // No proof from this phone is on its way here.
      proofSending: false,
      proofOnItsWay: null,
      isUnavailable: true,
      refresh: mocks.queue.refresh,
    });
  });

  it("resumes the exact claim waiting for reward agreement without enqueueing another", async () => {
    mocks.queue.pendingActs.set("1001", {
      jobId: "held-claim",
      kind: "claim",
      waitingReason: "reward-agreement-required",
    });
    const { result } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );
    await act(async () => {
      await expect(result.current.acts.claimPersonal()).resolves.toBe("held-claim");
    });
    expect(mocks.sendQueued).toHaveBeenCalledWith({
      jobId: "held-claim",
      commitmentId: 1001n,
      keepDeclined: true,
    });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("maps queue and online acts to their authoritative arguments and returns their promises", async () => {
    const { result } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );

    await act(async () => {
      await expect(result.current.acts.claimPersonal()).resolves.toBe("job-123");
      await expect(result.current.acts.claim({ kind: "garden", garden: MARIA })).resolves.toBe(
        "job-123"
      );
      await expect(result.current.acts.linkWork("0xaaaa", 2, "operation-1")).resolves.toBe(
        "job-123"
      );
      await expect(result.current.acts.sendForConfirmation()).resolves.toBe("job-123");
      await expect(result.current.acts.confirm()).resolves.toBe("job-123");
      await expect(result.current.acts.join()).resolves.toBe("0x123");
      await expect(result.current.acts.withdraw("No longer available")).resolves.toBe("0x123");
      await expect(result.current.acts.acceptClaim(MARIA)).resolves.toBe("0x123");
      await expect(result.current.acts.declineClaim(MARIA, "Missing context")).resolves.toBe(
        "0x123"
      );
      await expect(result.current.acts.notYet("Needs more evidence")).resolves.toBe("0x123");
    });

    expect(mocks.enqueue).toHaveBeenCalledWith({
      act: "claim",
      payload: {
        commitmentId: 1001n,
        kind: 1,
        gardenContext: DEMO_GARDEN,
        gardenAddress: DEMO_GARDEN,
      },
    });
    expect(mocks.enqueue).toHaveBeenCalledWith({
      act: "workLink",
      payload: {
        clientOperationId: "operation-1",
        commitmentId: 1001n,
        workUID: "0xaaaa",
        requirementIndex: 2,
        gardenAddress: DEMO_GARDEN,
      },
    });
    expect(mocks.enqueue).toHaveBeenCalledWith({
      act: "confirm",
      commitmentId: 1001n,
      gardenAddress: MARIA,
      membershipNotRequired: false,
    });
    expect(mocks.mutate).toHaveBeenCalledWith({
      action: "declineClaim",
      commitmentId: 1001n,
      claimant: MARIA,
      reason: "Missing context",
      gardenAddress: DEMO_GARDEN,
    });
  });

  it("marks named confirmers as membership-free and reports reason pin failures", async () => {
    mocks.commitmentQuery.detail = commitmentDetailFixture({
      commitment: commitmentFixture({
        onchainState: "READY_FOR_CONFIRMATION",
        confirmers: [TUNDE],
        direction: "OFFER",
        counterpartyKind: "GARDEN",
        counterparty: MARIA,
      }),
    });
    mocks.mutationError = new CommitmentReasonPinError("Could not pin reason");

    const { result } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );

    expect(result.current.confirmation).toMatchObject({
      phase: "ask",
      canNotYet: true,
      gardenAddress: MARIA,
      membershipNotRequired: true,
    });
    expect(result.current.pinFailed).toBe(true);

    await act(async () => {
      await result.current.acts.confirm();
    });
    expect(mocks.enqueue).toHaveBeenLastCalledWith({
      act: "confirm",
      commitmentId: 1001n,
      gardenAddress: MARIA,
      membershipNotRequired: true,
    });
  });

  // With nobody named, CreditLib.isOrdinaryConfirmer takes these two by account,
  // so a garden role lost before the queue sends must not hold the confirmation.
  it.each([
    ["a Request's creator", { direction: "REQUEST" as const, creator: TUNDE }],
    [
      "the person who took up an Offer",
      { direction: "OFFER" as const, counterpartyKind: "INDIVIDUAL" as const, counterparty: TUNDE },
    ],
  ])("queues %s's confirmation free of the membership wait", async (_who, terms) => {
    mocks.commitmentQuery.detail = commitmentDetailFixture({
      commitment: commitmentFixture({ onchainState: "READY_FOR_CONFIRMATION", ...terms }),
    });

    const { result } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );
    expect(result.current.confirmation.membershipNotRequired).toBe(true);

    await act(async () => {
      await result.current.acts.confirm();
    });
    expect(mocks.enqueue).toHaveBeenLastCalledWith({
      act: "confirm",
      commitmentId: 1001n,
      gardenAddress: DEMO_GARDEN,
      membershipNotRequired: true,
    });
  });

  it("rejects an act when the record is no longer ready", () => {
    mocks.commitmentQuery.detail = null;
    const { result } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );

    expect(() => result.current.acts.join()).toThrow("The commitment is not ready");
  });

  it("offers Take This Up only to a member of the garden pool, and reads a fresh join at once", () => {
    const offered = commitmentDetailFixture({
      commitment: commitmentFixture({
        derivedState: "OFFERED",
        onchainState: "OFFERED",
        creator: MARIA,
        leadProvider: MARIA,
        claimMode: "OPEN",
      }),
      contributors: [],
    });
    mocks.commitmentQuery.detail = offered;
    mocks.pool = poolFixture({ poolType: "GARDEN", garden: DEMO_GARDEN });
    mocks.roleAnswers = new Map();
    mocks.gardens = [{ id: DEMO_GARDEN, name: "Host Garden", gardeners: [], stewards: [] }];

    const { result, rerender } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );
    // A visitor reads the record and is offered nothing; the screen says how to join.
    expect(result.current.actKind).toBeNull();
    expect(result.current.membership).toMatchObject({
      isMember: false,
      garden: { address: DEMO_GARDEN, name: "Host Garden", openJoining: false },
      unavailable: false,
    });

    // The join overlay counts as soon as the join lands, before the roster catches up.
    window.localStorage.setItem(
      "greengoods:pending-joins",
      JSON.stringify({ [DEMO_GARDEN]: { address: TUNDE, timestamp: Date.now() } })
    );
    rerender();
    expect(result.current.actKind).toBe("takeUp");
    expect(result.current.membership.isMember).toBe(true);
    window.localStorage.removeItem("greengoods:pending-joins");

    // So does the chain's gardener role when the indexer roster is stale.
    mocks.roleAnswers = new Map([[`${DEMO_GARDEN.toLowerCase()}:gardener`, true]]);
    rerender();
    expect(result.current.actKind).toBe("takeUp");
  });

  it("on the protocol pool, offers Take This Up to a member of any garden, the host by its own chain read", () => {
    mocks.commitmentQuery.detail = commitmentDetailFixture({
      commitment: commitmentFixture({
        derivedState: "OFFERED",
        onchainState: "OFFERED",
        creator: MARIA,
        leadProvider: MARIA,
        claimMode: "OPEN",
      }),
      contributors: [],
    });
    mocks.pool = poolFixture({ poolType: "PROTOCOL", garden: DEMO_GARDEN });
    mocks.roleAnswers = new Map();
    // The chain denies a role in the host, so the roster's stale entry there never counts.
    mocks.gardens = [
      { id: DEMO_GARDEN, name: "Host Garden", gardeners: [TUNDE], stewards: [] },
      { id: MARIA, name: "Provider Garden", gardeners: [], stewards: [] },
    ];
    const { result, rerender } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );
    expect(result.current.actKind).toBeNull();
    expect(result.current.membership).toMatchObject({
      isMember: false,
      garden: null,
      unavailable: false,
    });

    mocks.gardens = [
      { id: DEMO_GARDEN, name: "Host Garden", gardeners: [TUNDE], stewards: [] },
      { id: MARIA, name: "Provider Garden", gardeners: [TUNDE], stewards: [] },
    ];
    rerender();
    expect(result.current.actKind).toBe("takeUp");
    expect(result.current.membership.isMember).toBe(true);

    // A role in the host alone, read from chain, opens a personal claim there.
    mocks.gardens = [
      { id: DEMO_GARDEN, name: "Host Garden", gardeners: [TUNDE], stewards: [] },
      { id: MARIA, name: "Provider Garden", gardeners: [], stewards: [] },
    ];
    mocks.roleAnswers = new Map([[`${DEMO_GARDEN.toLowerCase()}:gardener`, true]]);
    rerender();
    expect(result.current.actKind).toBe("takeUp");
    expect(result.current.membership.isMember).toBe(true);
  });

  it("withholds Take This Up while the pool type is unknown, even from a member", () => {
    // Who may take it up, and whether the take-up needs a context, both turn
    // on the pool's type, so a guess before the pool reads offers the wrong act.
    mocks.commitmentQuery.detail = commitmentDetailFixture({
      commitment: commitmentFixture({
        derivedState: "OFFERED",
        onchainState: "OFFERED",
        creator: MARIA,
        leadProvider: MARIA,
        claimMode: "OPEN",
      }),
      contributors: [],
    });
    mocks.pool = null;
    mocks.roleAnswers = new Map([[`${DEMO_GARDEN.toLowerCase()}:gardener`, true]]);
    mocks.gardens = [{ id: DEMO_GARDEN, name: "Host Garden", gardeners: [TUNDE], stewards: [] }];
    const { result } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );
    expect(result.current.actKind).toBeNull();
    expect(result.current.membership).toMatchObject({ isMember: null, garden: null });
  });

  it("offers no take-up on an undated promise once its cycle has ended, or while that end is unread", () => {
    // Without a due date of its own it falls due when its season ends (`_effectiveDueDate`).
    mocks.commitmentQuery.detail = commitmentDetailFixture({
      commitment: commitmentFixture({
        derivedState: "OFFERED",
        onchainState: "OFFERED",
        creator: MARIA,
        leadProvider: MARIA,
        claimMode: "OPEN",
      }),
      contributors: [],
    });
    mocks.pool = poolFixture({ poolType: "GARDEN", garden: DEMO_GARDEN });
    mocks.roleAnswers = new Map([[`${DEMO_GARDEN.toLowerCase()}:gardener`, true]]);
    mocks.gardens = [{ id: DEMO_GARDEN, name: "Host Garden", gardeners: [TUNDE], stewards: [] }];
    mocks.cycles = undefined;
    const now = BigInt(Math.floor(Date.now() / 1000));
    const { result, rerender } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );
    expect(result.current.actKind).toBeNull();
    // Asking again is a take-up too, so it waits for the due date and stops at it.
    expect(result.current.canAskAgain).toBe(false);
    expect(result.current.takeUpOpen).toBe(false);

    mocks.cycles = [cycleFixture({ endTime: now + 3_600n })];
    rerender();
    expect(result.current.actKind).toBe("takeUp");
    expect(result.current.canAskAgain).toBe(true);
    expect(result.current.takeUpOpen).toBe(true);

    mocks.cycles = [cycleFixture({ endTime: now - 60n })];
    rerender();
    expect(result.current.actKind).toBeNull();
    expect(result.current.canAskAgain).toBe(false);
    expect(result.current.takeUpOpen).toBe(false);
  });

  it("PWA-103 clears the steward's list and stays open to another gardener once the ask is declined", () => {
    const requester = "0x3333333333333333333333333333333333333333" as Address;
    const neighbour = "0x4444444444444444444444444444444444444444" as Address;
    mocks.commitmentQuery.detail = commitmentDetailFixture({
      commitment: commitmentFixture({
        derivedState: "OFFERED",
        onchainState: "OFFERED",
        creator: MARIA,
        leadProvider: MARIA,
        claimMode: "APPROVAL_GATED",
      }),
      contributors: [],
    });
    mocks.pool = poolFixture({ poolType: "GARDEN", garden: DEMO_GARDEN });
    mocks.gardens = [
      {
        id: DEMO_GARDEN,
        name: "Host Garden",
        gardeners: [requester, neighbour],
        stewards: [TUNDE],
      },
    ];
    const ask = (state: "PENDING" | "DECLINED") =>
      claimFixture({ requestedBy: requester, claimant: requester, requestedAt: 1, state });
    const read = (viewer: Address, role: "steward" | "gardener") => {
      mocks.viewer = viewer;
      mocks.roleAnswers = new Map([[`${DEMO_GARDEN.toLowerCase()}:${role}`, true]]);
      return renderHook(() =>
        useGardenCommitmentController({
          chainId: DEMO_CHAIN_ID,
          commitmentId: 1001n,
          routeGarden: DEMO_GARDEN,
        })
      ).result.current;
    };

    mocks.claimRequests = [ask("PENDING")];
    expect(read(TUNDE, "steward").pendingClaimRequests).toHaveLength(1);

    mocks.claimRequests = [ask("DECLINED")];
    const steward = read(TUNDE, "steward");
    expect(steward.pendingClaimRequests).toEqual([]);
    expect(steward.takeUpPending).toBe(false);
    expect(read(requester, "gardener")).toMatchObject({
      ownRequest: { state: "DECLINED" },
      canAskAgain: true,
    });
    expect(read(neighbour, "gardener")).toMatchObject({
      ownRequest: null,
      takeUpOpen: true,
      actKind: "askToTakeUp",
    });
  });

  it("offers Ask Again only while the reader may still take the commitment up", () => {
    // The claim panel offers Ask Again beside a declined request. Asking again
    // is a take-up too, so it needs the same membership.
    mocks.commitmentQuery.detail = commitmentDetailFixture({
      commitment: commitmentFixture({
        derivedState: "OFFERED",
        onchainState: "OFFERED",
        creator: MARIA,
        leadProvider: MARIA,
        claimMode: "APPROVAL_GATED",
      }),
      contributors: [],
    });
    mocks.pool = poolFixture({ poolType: "GARDEN", garden: DEMO_GARDEN });
    mocks.roleAnswers = new Map([[`${DEMO_GARDEN.toLowerCase()}:gardener`, true]]);
    mocks.gardens = [{ id: DEMO_GARDEN, name: "Host Garden", gardeners: [TUNDE], stewards: [] }];
    const { result, rerender } = renderHook(() =>
      useGardenCommitmentController({
        chainId: DEMO_CHAIN_ID,
        commitmentId: 1001n,
        routeGarden: DEMO_GARDEN,
      })
    );
    expect(result.current.canAskAgain).toBe(true);

    // The role was revoked: the chain now says no, whatever the roster still lists.
    mocks.roleAnswers = new Map();
    rerender();
    expect(result.current.canAskAgain).toBe(false);
  });
});
