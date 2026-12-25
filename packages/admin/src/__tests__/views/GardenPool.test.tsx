/**
 * @vitest-environment happy-dom
 */

import type {
  PoolConsoleActs,
  PoolConsoleController,
  VoucherConsoleView,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import {
  commitmentFixture,
  cycleFixture,
  poolFixture,
} from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import { poolConsoleControllerFixture } from "@green-goods/shared/__tests__/test-utils/controller-fixtures";
import { selectPoolConsoleModel } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type {
  CommitmentCycleRecord,
  CommitmentPoolRecord,
  CommitmentReadModel,
} from "@green-goods/shared/modules/commitment-pooling/types-core";

import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor, within } from "../test-utils";

const GARDEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
const CLAIMANT = "0x2222222222222222222222222222222222222222" as const;

type GardenWorkspaceModule =
  typeof import("@green-goods/shared/hooks/admin-ui/garden/useGardenWorkspaceController");

const mocks = vi.hoisted(() => ({
  controller: null as PoolConsoleController | null,
  vouchers: null as VoucherConsoleView | null,
  gardenController: null as ReturnType<typeof gardenController> | null,
  navigate: vi.fn(),
}));

vi.mock("@green-goods/shared/hooks/admin-ui/garden/useGardenWorkspaceController", () => ({
  useGardenWorkspaceController: (() =>
    mocks.gardenController!) as unknown as GardenWorkspaceModule["useGardenWorkspaceController"],
}));

vi.mock("@green-goods/shared/hooks/admin-ui/pool/usePoolConsoleController", async () => {
  const { voucherConsoleViewFixture } = await import(
    "@green-goods/shared/__tests__/test-utils/controller-fixtures"
  );
  // No voucher pilot here: the console reads it as unavailable, as it is until adoption.
  const vouchers = voucherConsoleViewFixture();
  return {
    usePoolConsoleController: () => mocks.controller!,
    useVoucherConsole: () => mocks.vouchers ?? vouchers,
  };
});

// This view proves pool actions; name resolution has its own coverage.
vi.mock("@green-goods/shared/hooks/blockchain/useEnsName", () => ({
  useEnsName: () => ({ data: null }),
  useEnsNames: () => new Map(),
}));
// A group's inspector reads the pool's activity and the settlement account;
// the facts proven here are the pool console's own.
vi.mock(
  "@green-goods/shared/hooks/commitment-pooling/useCommitmentPooling",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@green-goods/shared/hooks/commitment-pooling/useCommitmentPooling")
    >()),
    useCommitmentActivity: () => ({ events: [] }),
  })
);
vi.mock(
  "@green-goods/shared/hooks/commitment-pooling/useSettlementQueries",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@green-goods/shared/hooks/commitment-pooling/useSettlementQueries")
    >()),
    useSettlementAccount: () => ({ detail: null }),
  })
);
vi.mock("@green-goods/shared/hooks/ens/useGreenGoodsEnsName", () => ({
  useGreenGoodsEnsName: () => ({ data: null }),
}));

// Pool Funding reads dollars at today's G$ price; the facts here are the pool's.
vi.mock("@green-goods/shared/hooks/blockchain/useGoodDollarPrice", () => ({
  useGoodDollarPrice: () => ({ state: { status: "loading" }, readNow: vi.fn() }),
}));

vi.mock("@green-goods/shared/hooks/ui/useMediaQuery", () => ({
  useMediaQuery: () => true,
  useFocusAfterFlip: () => undefined,
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => mocks.navigate };
});

vi.mock("@/views/Garden/components/GardenWorkspaceContent", () => ({
  GardenWorkspaceContent: () => <div data-testid="garden-content" />,
}));
vi.mock("@/views/Garden/components/GardenSheetDescriptor", () => ({
  GardenSheetDescriptor: () => null,
}));
// The season/campaign flows and the settings dialog are their own surfaces;
// here they only need to be openable.
vi.mock("@/views/Garden/Pool/SetupFlow", () => ({
  PoolSetupFlow: ({ open, intent }: { open: boolean; intent: string }) =>
    open ? <div data-testid="pool-setup-flow">{intent}</div> : null,
}));
// The settings dialog saves through the setup sequence, which reads the
// signed-in wallet; here it only has to open.
vi.mock(
  "@green-goods/shared/hooks/commitment-pooling/useCommitmentPoolSetupSequence",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@green-goods/shared/hooks/commitment-pooling/useCommitmentPoolSetupSequence")
    >()),
    useCommitmentPoolSetupSequence: () => ({
      state: {
        status: "idle",
        steps: [],
        landed: [],
        failedStep: null,
        failure: null,
        error: null,
        cycleId: null,
      },
      run: vi.fn(),
      retry: vi.fn(),
      reset: vi.fn(),
      batching: "unavailable",
    }),
  })
);

const { GardenPoolTab } = await import("@/views/Garden/Pool");
const { STORY_GROUP_COPIES, STORY_GROUP_TITLES } = await import(
  "@/views/Garden/Pool/poolStoryGroups"
);
const { default: GardenView } = await import("@/views/Garden");

const NOW = 1_756_000_000n;

function pool(overrides: Partial<CommitmentPoolRecord> = {}): CommitmentPoolRecord {
  return poolFixture({
    id: "42161-7",
    chainId: 42161,
    poolId: 7n,
    registrationSeen: true,
    garden: GARDEN,
    gardenId: GARDEN,
    poolType: "GARDEN",
    state: "OPEN",
    charterCID: "bafy-charter",
    pauseReasonCID: null,
    pauseReasonBlockNumber: null,
    openSeasonCycleId: 12n,
    openSeasonCycleEntityId: "42161-12",
    openCampaignIds: [],
    openCampaignEntityIds: [],
    providerOpenCommitmentCap: 24n,
    liveCommitmentCount: 2n,
    nonTerminalCycleCount: 1n,
    commitmentsOffered: 1n,
    commitmentsRequested: 0n,
    commitmentsAccepted: 1n,
    commitmentsReadyForConfirmation: 0n,
    commitmentsFulfilled: 3n,
    commitmentsCancelled: 0n,
    commitmentsExpired: 1n,
    commitmentsDisputed: 0n,
    workLinkedCount: 0n,
    workApprovedCount: 0n,
    openCommitmentCount: 2n,
    distinctProviderCount: 2n,
    commitmentsDue: 0n,
    createdAt: 1_700_000_000,
    updatedAt: 1_700_000_100,
    ...overrides,
  });
}

function cycle(overrides: Partial<CommitmentCycleRecord> = {}): CommitmentCycleRecord {
  return cycleFixture({
    id: "42161-12",
    chainId: 42161,
    cycleId: 12n,
    seedSeen: true,
    poolId: 7n,
    poolEntityId: "42161-7",
    garden: null,
    gardenId: null,
    cycleType: "SEASON",
    state: "OPEN",
    startTime: NOW - 100n,
    endTime: NOW + 1000n,
    metadataCID: "bafy-season",
    gardenersBps: 6000,
    treasuryBps: 1500,
    operatorBps: 1000,
    evaluatorBps: 500,
    communityBps: 500,
    funderBps: 500,
    equalParticipationBps: 2000,
    verifiedContributionBps: 8000,
    liveCommitmentCount: 2n,
    commitmentsAccepted: 1n,
    commitmentsReadyForConfirmation: 0n,
    commitmentsFulfilled: 1n,
    commitmentsCancelled: 0n,
    commitmentsExpired: 0n,
    commitmentsDisputed: 0n,
    commitmentsDue: 0n,
    openCommitmentCount: 2n,
    createdAt: 1_700_000_000,
    updatedAt: 1_700_000_100,
    ...overrides,
  });
}

function commitment(overrides: Partial<CommitmentReadModel> = {}): CommitmentReadModel {
  return commitmentFixture({
    id: "42161-1",
    chainId: 42161,
    commitmentId: 1n,
    creationSeen: true,
    onchainState: "ACCEPTED",
    derivedState: "ACTIVE",
    state: "ACCEPTED",
    approvedUnits: 0n,
    evidenceCount: 0,
    cycleId: 12n,
    declaredUnitValue: null,
    declaredValueBasis: null,
    targetUnits: 6n,
    unitLabel: "hours",
    direction: "OFFER",
    creator: CLAIMANT,
    leadProvider: CLAIMANT,
    confirmers: [],
    contributorCount: 1,
    contributorsFrozen: false,
    dueDate: NOW + 500n,
    metadataCID: "bafy-1",
    ...overrides,
  });
}

/** Someone asking to take up commitment 2, still pending. */
function pendingClaim(): PoolConsoleController["claims"][number] {
  return {
    claim: {
      id: `42161-2-${CLAIMANT}`,
      chainId: 42161,
      commitmentId: 2n,
      claimant: CLAIMANT,
      requestSeen: true,
      requestedBy: CLAIMANT,
      claimType: "INDIVIDUAL",
      gardenContext: null,
      state: "PENDING",
      reasonCID: null,
      resolutionCode: null,
      requestedAt: 1_700_000_000,
      resolvedAt: null,
      updatedAt: 1_700_000_100,
    },
    commitment: commitment({
      id: "42161-2",
      commitmentId: 2n,
      onchainState: "REQUESTED",
      state: "REQUESTED",
      metadataCID: "bafy-2",
    }),
  };
}

type ControllerOverrides = Omit<Partial<PoolConsoleController>, "pool" | "poolId"> & {
  pool?: CommitmentPoolRecord | null;
  poolId?: bigint;
};

function controller(overrides: ControllerOverrides = {}): PoolConsoleController {
  const acts: PoolConsoleActs = {
    pause: vi.fn().mockResolvedValue("0x1"),
    resume: vi.fn().mockResolvedValue("0x1"),
    closePool: vi.fn().mockResolvedValue("0x1"),
    compostPool: vi.fn().mockResolvedValue("0x1"),
    reopenPool: vi.fn().mockResolvedValue("0x1"),
    cancelCycle: vi.fn().mockResolvedValue("0x1"),
    closeCycle: vi.fn().mockResolvedValue("0x1"),
    compostCycle: vi.fn().mockResolvedValue("0x1"),
    expire: vi.fn().mockResolvedValue("0x1"),
    acceptClaim: vi.fn().mockResolvedValue("0x1"),
    acceptServiceClaim: vi.fn().mockResolvedValue("0x1"),
    acceptAndStartBooking: vi.fn().mockResolvedValue("started"),
    declineClaim: vi.fn().mockResolvedValue("0x1"),
    retryQueued: vi.fn().mockResolvedValue(undefined),
    discardQueued: vi.fn().mockResolvedValue(undefined),
    finishCreating: vi.fn().mockResolvedValue("sent"),
  };
  const poolRecord = overrides.pool === undefined ? pool() : overrides.pool;
  const cycles = overrides.cycles ?? [cycle()];
  const commitments = overrides.commitments ?? [commitment()];
  const claims = overrides.claims ?? [];
  return poolConsoleControllerFixture({
    chainId: 42161,
    garden: GARDEN,
    viewer: "0x1111111111111111111111111111111111111111",
    pool: poolRecord,
    poolId: poolRecord?.poolId,
    cycles,
    cycleNames: new Map([["12", { status: "resolved", name: "Season of First Rains" }]]),
    commitments,
    titles: new Map([["bafy-1", { version: 1, title: "Prune the north beds" }]]),
    claims,
    charter: {
      charter: { version: 1, purpose: "Neighbourly help in Rocinha" },
      isLoading: false,
      isUnavailable: false,
    },
    acts,
    refetch: vi.fn(),
    ...overrides,
    model:
      overrides.model ??
      selectPoolConsoleModel({
        pool: poolRecord,
        cycles,
        commitments,
        pendingClaimCount: claims.length,
        now: NOW,
      }),
  });
}

function renderTab({ canManage = true }: { canManage?: boolean } = {}) {
  // A data router, because the console's dialogs guard their close paths with
  // useDirtyClose (useBlocker), exactly as the app mounts them.
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <GardenPoolTab
            garden={{ id: GARDEN, name: "Rocinha" }}
            chainId={42161}
            canManage={canManage}
          />
        ),
      },
    ],
    { initialEntries: ["/"] }
  );
  return renderWithProviders(<RouterProvider router={router} />);
}

function gardenController(canManage: boolean) {
  return {
    containerRef: { current: null },
    selectedGarden: { id: GARDEN, name: "Rocinha" },
    garden: { id: GARDEN, name: "Rocinha", gardeners: [], chainId: 42161 },
    hypercertsLoading: false,
    hypercerts: [],
    view: "health",
    derived: { overviewAlerts: [] as unknown[] },
    handleTabChange: vi.fn(),
    desktopActions: [],
    canManage,
    hypercertId: undefined,
    hypercertSheetCloseTo: "/garden/impact",
    poolSeedOpen: false,
    poolCommitmentId: undefined,
    poolSheetCloseTo: "/garden/pool",
  };
}

describe("GardenPoolTab (W7)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.controller = controller();
    mocks.vouchers = null;
  });

  it("shows skeletons while the pool loads and a retry when the read fails", () => {
    mocks.controller = controller({ isLoading: true, pool: null, poolId: undefined });
    const { unmount } = renderTab();
    expect(screen.getByRole("status")).toBeInTheDocument();
    unmount();

    const refetch = vi.fn();
    mocks.controller = controller({ isError: true, refetch });
    renderTab();
    expect(screen.getByText(/couldn.t load this pool/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(refetch).toHaveBeenCalled();
  });

  it("keeps a read pool on screen with a refresh note when a refresh fails (PRD-1648)", () => {
    const refetch = vi.fn();
    mocks.controller = controller({ refreshFailed: true, readAt: 1_771_800_000_000, refetch });
    renderTab();
    expect(screen.queryByText(/couldn.t load this pool/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("pool-refresh-alert")).toHaveTextContent(
      /Couldn.t refresh this pool/
    );
    fireEvent.click(screen.getByRole("button", { name: "Read Again" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("pays ticked kept promises together after a review read from the chain (PRD-1647)", async () => {
    const G = 10n ** 18n;
    const candidate = (commitmentId: bigint) => ({
      commitmentId,
      metadataCID: null,
      kind: "CONTRIBUTOR_CONSIDERATION" as const,
      amount: 160n * G,
    });
    const entry = (commitmentId: bigint, amount: bigint) => ({
      candidate: candidate(commitmentId),
      payment: {} as never,
      lines: [{ recipient: null, amount, queued: null }],
    });
    // 41 has a plan on chain that sends 120 G$, not its declared 160 G$; 43 has too many payouts.
    const plan = {
      calls: [[entry(41n, 120n * G), entry(42n, 160n * G)]],
      skipped: [{ candidate: candidate(43n), reason: "too-many-payouts" as const, payouts: 12 }],
    };
    const prepare = vi.fn(async () => plan);
    const pay = vi.fn(async () => ({ calls: [], done: true }));
    mocks.controller = controller({
      payouts: {
        available: true,
        candidates: [candidate(41n), candidate(42n), candidate(43n)],
        perCall: 10,
        sponsored: false,
        run: null,
        isPaying: false,
        prepare,
        pay,
      },
    });
    renderTab();
    const card = screen.getByTestId("pool-payouts");
    expect(within(card).getByText(/3 kept promises wait/)).toBeInTheDocument();
    fireEvent.click(within(card).getByLabelText("Select all"));
    fireEvent.click(within(card).getByRole("button", { name: "Pay 3 Promises…" }));
    await waitFor(() => expect(prepare).toHaveBeenCalledWith([41n, 42n, 43n]));
    const review = await screen.findByTestId("pool-payouts-review");
    expect(within(review).getByText("Paid by Green Goods")).toBeInTheDocument();
    expect(screen.getByText(/Pay 280 G\$ for 2 promises/)).toBeInTheDocument();
    expect(screen.getByTestId("pool-payouts-skipped")).toHaveTextContent(/Has 12 payouts/);
    fireEvent.click(screen.getByRole("button", { name: "Send Payouts" }));
    await waitFor(() => expect(pay).toHaveBeenCalledWith(plan));
  });

  it("says why a bulk payment stopped and what waits on the Safe (PRD-1647)", () => {
    mocks.controller = controller({
      payouts: {
        available: true,
        candidates: [],
        perCall: 10,
        sponsored: false,
        run: {
          done: false,
          calls: [
            { commitmentIds: [41n], status: "proposed", hash: `0x${"1".repeat(64)}` },
            { commitmentIds: [42n], status: "failed", blocker: "funding-over-limit" },
          ],
        },
        isPaying: false,
        prepare: async () => ({ calls: [], skipped: [] }),
        pay: async () => ({ calls: [], done: true }),
      },
    });
    renderTab();
    const status = screen.getByTestId("pool-payouts-status");
    expect(status).toHaveTextContent(/more than the paying garden's Celo Safe can send/);
    expect(status).toHaveTextContent(/1 promise waits for your Safe's other signers/);
    // A proposal's hash is the Safe's, not an Arbitrum transaction.
    expect(within(status).queryByRole("link")).not.toBeInTheDocument();
  });

  it("says when the garden has no pool registered, without offering setup", () => {
    mocks.controller = controller({ pool: null, poolId: undefined, cycles: [], commitments: [] });
    renderTab();
    expect(screen.getByText(/no commitment pool/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /set up promises/i })).not.toBeInTheDocument();
  });

  it("renders the setup checklist for a pool that has never opened and opens the setup flow", () => {
    mocks.controller = controller({
      pool: pool({
        state: "NOT_READY",
        charterCID: null,
        providerOpenCommitmentCap: 0n,
        openSeasonCycleId: null,
        liveCommitmentCount: 0n,
        nonTerminalCycleCount: 0n,
      }),
      cycles: [],
      commitments: [],
      charter: { charter: null, isLoading: false, isUnavailable: false },
    });
    renderTab();
    expect(screen.getByText(/not taking promises yet/i)).toBeInTheDocument();
    expect(screen.getByText(/what this pool is for/i)).toBeInTheDocument();
    expect(screen.getByText(/promise limit/i)).toBeInTheDocument();
    expect(screen.getAllByText(/^missing$/i).length).toBeGreaterThanOrEqual(2);
    // Setup note and Set Up Promises link appear on the Pool summary card as well as the empty card.
    const statusCard = document.querySelector("[data-component='PoolStatusCard']") as HTMLElement;
    expect(statusCard).toHaveTextContent(/four short steps/i);
    // Before the pool is ready the first-run flow owns the charter and the cap.
    expect(screen.queryByRole("button", { name: /edit pool/i })).not.toBeInTheDocument();
    const setUpButtons = screen.getAllByRole("button", { name: /set up promises/i });
    expect(setUpButtons).toHaveLength(2);
    fireEvent.click(within(statusCard).getByRole("button", { name: /set up promises/i }));
    expect(screen.getByTestId("pool-setup-flow")).toHaveTextContent("first-run");
  });

  it("keeps the pool settings reachable while the pool is ready but not open yet", async () => {
    // Ready is reached by reopening an archived pool, or by closing the
    // first-run flow half-way. The contract accepts setPoolCharter and
    // setProviderOpenCommitmentCap there, and Start season asks for neither,
    // so this is the steward's only way to correct them before opening.
    mocks.controller = controller({
      pool: pool({ state: "READY", openSeasonCycleId: null, nonTerminalCycleCount: 0n }),
      cycles: [],
      commitments: [],
    });
    renderTab();

    fireEvent.click(screen.getByRole("button", { name: /pool details/i }));
    const details = await screen.findByRole("dialog", { name: /pool details/i });
    fireEvent.click(within(details).getByRole("button", { name: /edit pool/i }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByLabelText(/how many promises one person can hold at once/i)
    ).toBeInTheDocument();
  });

  it("offers a season on a set-up pool with none running", () => {
    mocks.controller = controller({
      pool: pool({ state: "READY", openSeasonCycleId: null, nonTerminalCycleCount: 0n }),
      cycles: [],
      commitments: [],
    });
    renderTab();
    expect(screen.getByText(/no season running/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /start season/i }));
    expect(screen.getByTestId("pool-setup-flow")).toHaveTextContent("season");
    // A campaign needs an open pool.
    expect(screen.getByRole("button", { name: /start campaign/i })).toBeDisabled();
  });

  it("names the running season, its campaigns, and the pool's rules", async () => {
    mocks.controller = controller({
      cycles: [
        cycle(),
        cycle({
          id: "42161-13",
          cycleId: 13n,
          cycleType: "CAMPAIGN",
          state: "OPEN",
          metadataCID: "bafy-13",
        }),
      ],
      cycleNames: new Map([
        ["12", { status: "resolved", name: "Season of First Rains" }],
        ["13", { status: "resolved", name: "Market rides" }],
      ]),
    });
    renderTab();
    expect(screen.getByText("Season of First Rains")).toBeInTheDocument();
    expect(screen.getByText("Market rides")).toBeInTheDocument();
    expect(screen.getByText(/24 per person at once/i)).toBeInTheDocument();
    expect(screen.getByText(/taking promises/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /pool details/i }));
    const details = await screen.findByRole("dialog", { name: /pool details/i });
    expect(within(details).getByText("Neighbourly help in Rocinha")).toBeInTheDocument();
    fireEvent.click(within(details).getByRole("button", { name: /close/i }));
    fireEvent.click(screen.getByRole("button", { name: /start campaign/i }));
    expect(screen.getByTestId("pool-setup-flow")).toHaveTextContent("campaign");
  });

  it("counts the commitments a cycle carried once, not the kept ones twice", () => {
    // commitmentsAccepted is the lifetime milestone and already includes every
    // commitment that went on to be kept; adding fulfilled on top read three
    // accepted, two kept as five.
    mocks.controller = controller({
      cycles: [cycle({ commitmentsAccepted: 3n, commitmentsFulfilled: 2n })],
    });
    renderTab();
    expect(screen.getByText(/3 promises/)).toHaveTextContent(/2 kept/);
    expect(screen.queryByText(/5 promises/)).not.toBeInTheDocument();
  });

  it("groups commitments under Open · Confirmed · Past and opens a row in the inspector", () => {
    mocks.controller = controller({
      commitments: [
        commitment(),
        commitment({
          id: "42161-3",
          commitmentId: 3n,
          onchainState: "FULFILLED",
          derivedState: "FULFILLED",
          state: "FULFILLED",
          metadataCID: "bafy-3",
        }),
        commitment({
          id: "42161-4",
          commitmentId: 4n,
          onchainState: "EXPIRED",
          derivedState: "EXPIRED",
          state: "EXPIRED",
          metadataCID: "bafy-4",
        }),
      ],
      titles: new Map([
        ["bafy-1", { version: 1, title: "Prune the north beds" }],
        ["bafy-3", { version: 1, title: "Repair the greenhouse" }],
        ["bafy-4", { version: 1, title: "Market rides" }],
      ]),
    });
    renderTab();
    const list = screen.getByTestId("pool-commitments");
    expect(within(list).getByText("Prune the north beds")).toBeInTheDocument();
    expect(within(list).queryByText("Repair the greenhouse")).not.toBeInTheDocument();

    fireEvent.click(within(list).getByRole("button", { name: /^confirmed/i }));
    expect(within(list).getByText("Repair the greenhouse")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: /^past/i }));
    expect(within(list).getByText("Market rides")).toBeInTheDocument();

    fireEvent.click(within(list).getByRole("button", { name: /^open/i }));
    fireEvent.click(within(list).getByText("Prune the north beds"));
    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.stringMatching(/^\/garden\/pool\/1\?gardenId=/)
    );
  });

  it("offers Expire now on a live past-due row, confirms the blast radius first, and nothing else until the index says Expired", async () => {
    mocks.controller = controller({
      commitments: [commitment({ dueDate: NOW - 10n })],
    });
    renderTab();
    const row = screen.getByTestId("pool-commitment-1");
    expect(within(row).getByText(/past due/i)).toBeInTheDocument();
    // The act is its icon on a narrow row and its words on a wide one, and either opens it.
    const expires = within(row).getAllByRole("button", { name: /expire now/i });
    expect(expires).toHaveLength(2);
    fireEvent.click(expires[0]!);
    // A governing act never fires from a bare row act: the confirm names the
    // blast radius before anything reaches the chain.
    const dialog = await screen.findByRole("alertdialog");
    expect(mocks.controller!.acts.expire).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: /^expire now$/i }));
    await waitFor(() => expect(mocks.controller!.acts.expire).toHaveBeenCalledWith(1n));
    // Still listed as live: past due alone never renders Expired.
    expect(within(row).queryByText(/^expired$/i)).not.toBeInTheDocument();
  });

  it("pauses with a reason, and resumes without one", async () => {
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /pool details/i }));
    const details = await screen.findByRole("dialog", { name: /pool details/i });
    fireEvent.click(within(details).getByRole("button", { name: /^pause/i }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: /pause pool/i });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/^reason/i), {
      target: { value: "Seasonal flooding, back after the rains" },
    });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(mocks.controller!.acts.pause).toHaveBeenCalledWith(
        "Seasonal flooding, back after the rains"
      )
    );
  });

  it("while paused, shows the reason, hides the acts the contract refuses, and offers Resume", async () => {
    mocks.controller = controller({
      pool: pool({ state: "PAUSED", pauseReasonCID: "bafy-reason" }),
      pauseReason: {
        reason: { version: 1, reason: "Seasonal flooding, back after the rains" },
        isLoading: false,
        isUnavailable: false,
      },
      claims: [pendingClaim()],
    });
    renderTab();
    expect(screen.getByText(/seasonal flooding, back after the rains/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^approve$/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /pool details/i }));
    const details = await screen.findByRole("dialog", { name: /pool details/i });
    expect(within(details).queryByRole("button", { name: /^pause/i })).not.toBeInTheDocument();
    fireEvent.click(within(details).getByRole("button", { name: /resume pool/i }));
    await waitFor(() => expect(mocks.controller!.acts.resume).toHaveBeenCalled());
  });

  it("holds Resume from the wallet until the pool reads open, and says where it stands", async () => {
    mocks.controller = controller({
      pool: pool({ state: "PAUSED", pauseReasonCID: "bafy-reason" }),
      // The receipt landed; the pool read still lags behind it.
      resumePhase: { status: "confirmed", key: "resume-pool", hash: null },
    });
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /pool details/i }));
    const details = await screen.findByRole("dialog", { name: /pool details/i });
    expect(within(details).getByRole("button", { name: /resume pool/i })).toBeDisabled();
    expect(
      within(details).getByText("Resumed. The pool reads open once the index shows it.")
    ).toBeInTheDocument();
  });

  it("puts a queued send's line on the row it started from", () => {
    const queued = {
      chainId: 42161,
      poolId: "7",
      direction: "OFFER" as const,
      unitLabel: "workshop",
      targetUnits: "1",
      waitingForMembership: false,
      failed: false,
      createdAt: 1,
      discardable: true,
    };
    mocks.controller = controller({
      pendingCreates: [
        { ...queued, jobId: "job-a", title: "Compost workshop" },
        { ...queued, jobId: "job-b", title: "Seed swap", direction: "REQUEST" as const },
        { ...queued, jobId: "job-c", title: "Tool library" },
        { ...queued, jobId: "job-d", title: "Garden signs" },
        { ...queued, jobId: "job-e", title: "Library shelves" },
      ],
      queuedPhase: (jobId: string) => {
        if (jobId === "job-b") return { status: "signing", key: jobId };
        if (jobId === "job-c") return { status: "failed", key: jobId };
        if (jobId === "job-d") return { status: "confirming", key: jobId, hash: "0x1234" };
        if (jobId === "job-e") return { status: "confirmed", key: jobId, hash: null };
        return { status: "idle" };
      },
    });
    renderTab();
    const rows = within(screen.getByTestId("pool-queued")).getAllByRole("listitem");
    const phaseLine = (row: HTMLElement) => row.querySelector('[data-component="ActPhaseLine"]');
    expect(phaseLine(rows[0])).toBeNull();
    expect(within(rows[0]).getByText("Not sent")).toBeInTheDocument();
    // The act in flight takes the pill and leads the details, and its line is still announced.
    const pill = (row: HTMLElement) => row.querySelector('[role="status"][title]');
    expect(pill(rows[1])).toHaveTextContent("Confirm in your wallet");
    expect(within(rows[1]).queryByText("Confirming…")).not.toBeInTheDocument();
    expect(pill(rows[3])).toHaveTextContent("Confirming…");
    expect(pill(rows[4])).toHaveTextContent("Sent");
    expect(phaseLine(rows[4])).toHaveTextContent(
      "This row leaves once the index shows the promise"
    );
    expect(within(rows[4]).queryAllByRole("button")).toEqual([]);
    expect(phaseLine(rows[1])).toHaveAttribute("role", "status");
    expect(phaseLine(rows[1])).toHaveTextContent("Confirm in your wallet");
    expect(rows[1].querySelector(".gg-item-row-details")).toHaveTextContent(
      "Confirm in your wallet"
    );
    // A failed act leads in the error color, as its phase line did.
    expect(rows[2].querySelector('.gg-item-row-detail[data-tone="error"]')).toHaveTextContent(
      /didn.t go through/
    );
    // A queued row leads with its direction before the index has it (DL-110).
    expect(within(rows[0]).getByRole("img", { name: "Offer" })).toBeInTheDocument();
    expect(within(rows[1]).getByRole("img", { name: "Request" })).toBeInTheDocument();
  });

  it("approves a claim directly and declines one with a reason, keyed to the stored claimant", async () => {
    mocks.controller = controller({
      claims: [pendingClaim()],
      titles: new Map([["bafy-2", { version: 1, title: "Ride to the market on Saturday" }]]),
    });
    renderTab();
    const claims = screen.getByTestId("pool-claims");
    expect(within(claims).getByText("Offer · Ride to the market on Saturday")).toBeInTheDocument();
    fireEvent.click(within(claims).getByRole("button", { name: /^approve$/i }));
    await waitFor(() =>
      expect(mocks.controller!.acts.acceptClaim).toHaveBeenCalledWith(2n, CLAIMANT)
    );

    fireEvent.click(within(claims).getByRole("button", { name: /^decline/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/^reason/i), {
      target: { value: "Crew is full" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /^decline$/i }));
    await waitFor(() =>
      expect(mocks.controller!.acts.declineClaim).toHaveBeenCalledWith(2n, CLAIMANT, "Crew is full")
    );
  });

  it("keeps Close pool out of reach while anything is live, and names the live count", async () => {
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /pool details/i }));
    const details = await screen.findByRole("dialog", { name: /pool details/i });
    expect(within(details).queryByRole("button", { name: /close pool/i })).not.toBeInTheDocument();
    expect(within(details).getByText(/2 live promises/i)).toBeInTheDocument();
  });

  it("offers Close pool only once every cycle and commitment has finished", async () => {
    mocks.controller = controller({
      pool: pool({ liveCommitmentCount: 0n, nonTerminalCycleCount: 0n, openSeasonCycleId: null }),
      cycles: [cycle({ state: "COMPOSTED" })],
      commitments: [],
    });
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /pool details/i }));
    const details = await screen.findByRole("dialog", { name: /pool details/i });
    fireEvent.click(within(details).getByRole("button", { name: /close pool/i }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /close pool/i }));
    await waitFor(() => expect(mocks.controller!.acts.closePool).toHaveBeenCalled());
  });

  it("lets the steward send or drop a creation still queued here, since nothing else will", async () => {
    // The admin mounts no queue provider, so a queued row with no button is a
    // commitment that never reaches the chain. Discard shows only where the queue
    // would allow it: a creation whose send may have landed must stay.
    const queued = {
      chainId: 42161,
      poolId: "7",
      direction: "OFFER" as const,
      unitLabel: "workshop",
      targetUnits: "1",
      waitingForMembership: false,
      failed: false,
      createdAt: 1,
    };
    mocks.controller = controller({
      pendingCreates: [
        { ...queued, jobId: "job-unsent", title: "Compost workshop", discardable: true },
        {
          ...queued,
          jobId: "job-sent",
          title: "Seed swap",
          discardable: false,
          hasRecordedSend: true,
          failed: true,
        },
        { ...queued, jobId: "job-failed", title: "Tool library", discardable: true, failed: true },
      ],
    });
    renderTab();

    const rows = within(screen.getByTestId("pool-queued")).getAllByRole("listitem");
    // One that may have landed is only looked for, and never reads as one that did not send.
    expect(within(rows[1]).queryByRole("button", { name: /discard/i })).not.toBeInTheDocument();
    expect(rows[1]).not.toHaveTextContent("Didn't send");

    // A row that never tried is sent now; only one that failed is tried again.
    expect(within(rows[0]).queryByRole("button", { name: /try again/i })).not.toBeInTheDocument();
    fireEvent.click(within(rows[0]).getByRole("button", { name: /send now/i }));
    await waitFor(() =>
      expect(mocks.controller!.acts.retryQueued).toHaveBeenCalledWith("job-unsent")
    );
    fireEvent.click(within(rows[1]).getByRole("button", { name: "Check Again" }));
    await waitFor(() =>
      expect(mocks.controller!.acts.retryQueued).toHaveBeenCalledWith("job-sent")
    );
    fireEvent.click(within(rows[2]).getByRole("button", { name: /try again/i }));
    await waitFor(() =>
      expect(mocks.controller!.acts.retryQueued).toHaveBeenCalledWith("job-failed")
    );
    fireEvent.click(within(rows[0]).getByRole("button", { name: /discard/i }));
    await waitFor(() =>
      expect(mocks.controller!.acts.discardQueued).toHaveBeenCalledWith("job-unsent")
    );
  });

  it("lands each count on exactly what it counts, and a count of nothing goes nowhere", () => {
    mocks.controller = controller({
      commitments: [
        commitment(),
        commitment({
          id: "42161-2",
          commitmentId: 2n,
          onchainState: "DISPUTED",
          derivedState: "DISPUTED",
          state: "DISPUTED",
        }),
        commitment({ id: "42161-3", commitmentId: 3n, dueDate: NOW - 10n }),
      ],
    });
    renderTab();
    const stats = screen.getByRole("list", { name: /what needs you/i });
    // Nobody waits, so its zero is text rather than a way in.
    expect(within(stats).getByText(/to review/i)).toBeInTheDocument();
    expect(within(stats).queryByRole("button", { name: /to review/i })).not.toBeInTheDocument();

    const list = screen.getByTestId("pool-commitments");
    fireEvent.click(within(stats).getByRole("button", { name: /^needs recovery\s+2/i }));
    expect(within(list).queryByTestId("pool-commitment-1")).not.toBeInTheDocument();
    expect(within(list).getByTestId("pool-commitment-2")).toBeInTheDocument();
    expect(within(list).getByTestId("pool-commitment-3")).toBeInTheDocument();

    fireEvent.click(within(stats).getByRole("button", { name: /^past due\s+1/i }));
    expect(within(list).queryByTestId("pool-commitment-2")).not.toBeInTheDocument();
    expect(within(list).getByTestId("pool-commitment-3")).toBeInTheDocument();
  });

  // Review Promises holds booking acts too (hub-day review, 18 Nov), so To review counts them.
  it("counts a booking act that waits on the steward under To review, with the asks", async () => {
    const { voucherConsoleViewFixture } = await import(
      "@green-goods/shared/__tests__/test-utils/controller-fixtures"
    );
    const observedAt = Number(NOW);
    const holder = "0x7c40000000000000000000000000000000005c3d" as const;
    mocks.controller = controller({ commitments: [commitment()] });
    mocks.vouchers = voucherConsoleViewFixture({
      now: observedAt,
      snapshot: {
        status: "observed",
        observedAt,
        bookings: [
          {
            commitmentId: 1n,
            holder,
            setupId: `0x${"a4".repeat(32)}`,
            issuer: { kind: "individual", name: "Teo", chainId: 100, account: holder, decimals: 6 },
            voucherUnits: 1_000_000n,
            service: {
              kind: "visit",
              hours: 4,
              report: null,
              sent: false,
              returnLimit: 1_000_000n,
              returnCeiling: 0n,
            },
            stage: { kind: "in-progress" },
          },
        ],
      },
    });
    renderTab();
    const stats = screen.getByRole("list", { name: /what needs you/i });
    expect(within(stats).getByRole("button", { name: /^to review\s+1/i })).toBeInTheDocument();
  });

  // A pool can close with a transfer still owed: its retry stays reachable (PR #1740, Codex).
  it("keeps a failed voucher transfer's Retry Transfer in a pool that has closed, with no asks to decide", async () => {
    const { voucherConsoleViewFixture } = await import(
      "@green-goods/shared/__tests__/test-utils/controller-fixtures"
    );
    const holder = "0x7c40000000000000000000000000000000005c3d" as const;
    mocks.controller = controller({
      pool: pool({ state: "CLOSED" }),
      commitments: [
        commitment({ onchainState: "FULFILLED", derivedState: "FULFILLED", state: "FULFILLED" }),
      ],
      claims: [pendingClaim()],
    });
    mocks.vouchers = voucherConsoleViewFixture({
      now: Number(NOW),
      snapshot: {
        status: "observed",
        observedAt: Number(NOW),
        bookings: [
          {
            commitmentId: 1n,
            holder,
            setupId: `0x${"a4".repeat(32)}`,
            issuer: { kind: "individual", name: "Teo", chainId: 100, account: holder, decimals: 6 },
            voucherUnits: 1_000_000n,
            service: { kind: "access", daysUsed: 12, daysOf: 30 },
            stage: { kind: "return-failed", units: 500_000n },
          },
        ],
      },
    });
    renderTab();
    const queue = screen.getByTestId("pool-claims");
    expect(within(queue).getByRole("button", { name: "Retry Transfer" })).toBeEnabled();
    expect(within(queue).queryByRole("button", { name: /^approve$/i })).not.toBeInTheDocument();
    expect(
      within(queue).getByText("Bookings that still owe a transfer or a return.")
    ).toBeVisible();
  });

  // A visit's report writes to the pool, which a closed pool refuses (PR #1740 re-review).
  it("holds a visit's report in a closed pool, and shows the queue only for what can still go", async () => {
    const { voucherConsoleViewFixture } = await import(
      "@green-goods/shared/__tests__/test-utils/controller-fixtures"
    );
    const holder = "0x7c40000000000000000000000000000000005c3d" as const;
    const booking = {
      commitmentId: 1n,
      holder,
      setupId: `0x${"a4".repeat(32)}` as const,
      issuer: {
        kind: "individual" as const,
        name: "Teo",
        chainId: 100,
        account: holder,
        decimals: 6,
      },
      voucherUnits: 1_000_000n,
      service: {
        kind: "visit" as const,
        hours: 4,
        report: null,
        sent: false,
        returnLimit: 1_000_000n,
        returnCeiling: 0n,
      },
      stage: { kind: "in-progress" as const },
    };
    mocks.controller = controller({ pool: pool({ state: "CLOSED" }), commitments: [commitment()] });
    mocks.vouchers = voucherConsoleViewFixture({
      now: Number(NOW),
      snapshot: { status: "observed", observedAt: Number(NOW), bookings: [booking] },
    });
    renderTab();
    expect(screen.queryByTestId("pool-claims")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Report Visit…" })).not.toBeInTheDocument();
  });

  // Report Visit asks the upload policy before it pins photos: a steward with no stored acceptance
  // (one who chose Skip at sign-in) must see the ask in Review Promises, or the report waits forever.
  it("asks a steward with no stored acceptance for the upload policy where they report", async () => {
    const { voucherConsoleViewFixture } = await import(
      "@green-goods/shared/__tests__/test-utils/controller-fixtures"
    );
    const cancel = vi.fn();
    mocks.controller = controller({ commitments: [commitment()] });
    mocks.vouchers = {
      ...voucherConsoleViewFixture({ now: Number(NOW) }),
      uploadPolicy: {
        reason: "upload",
        checked: false,
        saving: false,
        saveFailed: false,
        setChecked: vi.fn(),
        accept: vi.fn(async () => undefined),
        cancel,
      },
    };
    renderTab();
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByTestId("pool-claims")).toBeInTheDocument();
  });

  // The live read gives every booking under way a return ceiling before the final split; an
  // optional return waits on no one, so it stays on the list row (PR #1740 review).
  it("leaves a live booking under way out of Review Promises, with its optional return on its row", async () => {
    const { voucherConsoleViewFixture } = await import(
      "@green-goods/shared/__tests__/test-utils/controller-fixtures"
    );
    const holder = "0x7c40000000000000000000000000000000005c3d" as const;
    mocks.controller = controller({ commitments: [commitment()] });
    mocks.vouchers = voucherConsoleViewFixture({
      now: Number(NOW),
      snapshot: {
        status: "observed",
        observedAt: Number(NOW),
        bookings: [
          {
            commitmentId: 1n,
            holder,
            setupId: `0x${"a4".repeat(32)}`,
            issuer: { kind: "individual", name: "Teo", chainId: 100, account: holder, decimals: 6 },
            voucherUnits: 1_000_000n,
            service: {
              kind: "units",
              units: 1n,
              label: "session",
              returnLimit: 1_000_000n,
              returnCeiling: 0n,
            },
            stage: { kind: "in-progress" },
          },
        ],
      },
    });
    renderTab();
    const stats = screen.getByRole("list", { name: /what needs you/i });
    expect(within(stats).queryByRole("button", { name: /^to review/i })).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId("pool-claims")).queryByRole("listitem")
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId("pool-commitment-1")).getAllByRole("button", {
        name: "Propose Return…",
      })
    ).not.toHaveLength(0);
  });

  // The voucher read can show a booking before the pool read drops the ask it came from.
  it("counts a booking and the ask it came from once under To review", async () => {
    const { voucherConsoleViewFixture } = await import(
      "@green-goods/shared/__tests__/test-utils/controller-fixtures"
    );
    const ask = pendingClaim();
    const observedAt = Number(NOW);
    mocks.controller = controller({ commitments: [commitment()], claims: [ask] });
    mocks.vouchers = voucherConsoleViewFixture({
      now: observedAt,
      snapshot: {
        status: "observed",
        observedAt,
        bookings: [
          {
            commitmentId: ask.claim.commitmentId,
            holder: ask.claim.claimant,
            setupId: `0x${"a4".repeat(32)}`,
            issuer: {
              kind: "individual",
              name: "Teo",
              chainId: 100,
              account: ask.claim.claimant,
              decimals: 6,
            },
            voucherUnits: 1_000_000n,
            service: { kind: "access", daysUsed: 12, daysOf: 30 },
            stage: { kind: "return-failed", units: 500_000n },
          },
        ],
      },
    });
    renderTab();
    const stats = screen.getByRole("list", { name: /what needs you/i });
    expect(within(stats).getByRole("button", { name: /^to review\s+1/i })).toBeInTheDocument();
  });

  it("folds copies made together into one group row, which opens the group's inspector", async () => {
    mocks.controller = controller({
      commitments: [commitment(), ...STORY_GROUP_COPIES],
      titles: new Map([
        ["bafy-1", { version: 1, title: "Prune the north beds" }],
        ...STORY_GROUP_TITLES,
      ]),
    });
    renderTab();
    const group = screen.getByTestId("pool-group-group-00000001");
    expect(group).toHaveTextContent(/A group of 10 separate promises/);
    expect(group).toHaveTextContent(/4 available.*3 in progress.*2 kept.*1 ended/);
    // The copies are the group's: none is a row of its own.
    expect(screen.queryByTestId("pool-commitment-21")).not.toBeInTheDocument();
    expect(screen.getByTestId("pool-commitment-1")).toBeInTheDocument();

    fireEvent.click(within(group).getByRole("button", { name: /household water survey/i }));
    const inspector = await screen.findByRole("dialog", { name: "Household water survey" });
    expect(within(inspector).getByText("4 not taken up yet")).toBeInTheDocument();
  });

  // A grouped copy's live booking can only propose a return here: it folds into its group, and
  // the live read never reports an early end (PR #1740 re-review).
  it("offers a grouped live booking's optional return in the group's inspector", async () => {
    const { voucherConsoleViewFixture } = await import(
      "@green-goods/shared/__tests__/test-utils/controller-fixtures"
    );
    const ana = STORY_GROUP_COPIES.find((copy) => copy.commitmentId === 27n)!;
    mocks.controller = controller({
      commitments: [commitment(), ...STORY_GROUP_COPIES],
      titles: new Map([
        ["bafy-1", { version: 1, title: "Prune the north beds" }],
        ...STORY_GROUP_TITLES,
      ]),
    });
    mocks.vouchers = voucherConsoleViewFixture({
      now: Number(NOW),
      snapshot: {
        status: "observed",
        observedAt: Number(NOW),
        bookings: [
          {
            commitmentId: 27n,
            holder: ana.counterparty!,
            setupId: `0x${"a4".repeat(32)}`,
            issuer: {
              kind: "individual",
              name: "Teo",
              chainId: 100,
              account: ana.counterparty!,
              decimals: 6,
            },
            voucherUnits: 1_000_000n,
            service: {
              kind: "units",
              units: 1n,
              label: "survey",
              returnLimit: 1_000_000n,
              returnCeiling: 0n,
            },
            stage: { kind: "in-progress" },
          },
        ],
      },
    });
    renderTab();
    const group = screen.getByTestId("pool-group-group-00000001");
    expect(
      within(group).queryByRole("button", { name: "Propose Return…" })
    ).not.toBeInTheDocument();
    fireEvent.click(within(group).getByRole("button", { name: /household water survey/i }));
    const inspector = await screen.findByRole("dialog", { name: "Household water survey" });
    fireEvent.click(within(inspector).getAllByRole("button", { name: "Propose Return…" })[0]!);
    expect(await screen.findByRole("dialog", { name: /Propose a Return/ })).toBeInTheDocument();
  });

  // The return step closes back to the inspector, so the group row keeps opening it.
  it("closes the inspector's return step back to the inspector, on cancel and when the booking leaves the read", async () => {
    const { voucherConsoleViewFixture } = await import(
      "@green-goods/shared/__tests__/test-utils/controller-fixtures"
    );
    const ana = STORY_GROUP_COPIES.find((copy) => copy.commitmentId === 27n)!;
    const read = (bookings: VoucherConsoleView["snapshot"]["bookings"]) =>
      voucherConsoleViewFixture({
        now: Number(NOW),
        snapshot: { status: "observed", observedAt: Number(NOW), bookings },
      });
    mocks.controller = controller({
      commitments: [commitment(), ...STORY_GROUP_COPIES],
      titles: new Map([
        ["bafy-1", { version: 1, title: "Prune the north beds" }],
        ...STORY_GROUP_TITLES,
      ]),
    });
    mocks.vouchers = read([
      {
        commitmentId: 27n,
        holder: ana.counterparty!,
        setupId: `0x${"a4".repeat(32)}`,
        issuer: {
          kind: "individual",
          name: "Teo",
          chainId: 100,
          account: ana.counterparty!,
          decimals: 6,
        },
        voucherUnits: 1_000_000n,
        service: {
          kind: "units",
          units: 1n,
          label: "survey",
          returnLimit: 1_000_000n,
          returnCeiling: 0n,
        },
        stage: { kind: "in-progress" },
      },
    ]);
    renderTab();
    const openReturn = async () => {
      const inspector = await screen.findByRole("dialog", { name: "Household water survey" });
      fireEvent.click(within(inspector).getAllByRole("button", { name: "Propose Return…" })[0]!);
      return screen.findByRole("dialog", { name: /Propose a Return/ });
    };
    fireEvent.click(
      within(screen.getByTestId("pool-group-group-00000001")).getByRole("button", {
        name: /household water survey/i,
      })
    );
    fireEvent.click(within(await openReturn()).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("dialog", { name: "Household water survey" })).toBeVisible();

    await openReturn();
    // The final split closed and the next read no longer lists the booking.
    const booked = mocks.vouchers;
    mocks.vouchers = read([]);
    fireEvent.click(screen.getByRole("button", { name: "Confirmed", hidden: true }));
    expect(await screen.findByRole("dialog", { name: "Household water survey" })).toBeVisible();
    // A later read lists it again: the return stays closed until the steward opens it.
    mocks.vouchers = booked;
    const commitmentsCard = screen.getByTestId("pool-commitments");
    fireEvent.click(within(commitmentsCard).getByRole("button", { name: /^Open/, hidden: true }));
    expect(screen.getByRole("dialog", { name: "Household water survey" })).toBeVisible();
    expect(screen.queryByRole("dialog", { name: /Propose a Return/ })).not.toBeInTheDocument();
  });

  it("counts a group's queued copy on its row as didn't send, with Finish Creating, not as a queued row", async () => {
    const queued = {
      chainId: 42161,
      poolId: "7",
      direction: "REQUEST" as const,
      unitLabel: "survey",
      targetUnits: "1",
      waitingForMembership: false,
      failed: true,
      createdAt: 1,
      discardable: true,
    };
    // The story clock's deadline has passed on this one: give the group a month to go.
    const inAMonth = BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400);
    mocks.controller = controller({
      commitments: STORY_GROUP_COPIES.slice(0, 9).map((copy) => ({ ...copy, dueDate: inAMonth })),
      titles: STORY_GROUP_TITLES,
      pendingCreates: [
        { ...queued, jobId: "job-copy", title: "Household water survey" },
        { ...queued, jobId: "job-own", title: "Seed swap" },
      ],
      queuedGroupCopies: new Map([["group-00000001", ["job-copy"]]]),
    });
    renderTab();
    const group = screen.getByTestId("pool-group-group-00000001");
    expect(group).toHaveTextContent(/1 didn’t send.*9 created/);
    const queuedRows = within(screen.getByTestId("pool-queued")).getAllByRole("listitem");
    expect(queuedRows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Seed swap"),
    ]);

    fireEvent.click(within(group).getByRole("button", { name: "Finish Creating (1)" }));
    await waitFor(() =>
      expect(mocks.controller!.acts.finishCreating).toHaveBeenCalledWith("group-00000001")
    );
  });

  it("retains a deferred reward with a reason and disables Send Now", () => {
    mocks.controller = controller({
      pendingCreates: [
        {
          jobId: "reward",
          chainId: 42161,
          poolId: "7",
          direction: "OFFER",
          title: "Rewarded promise",
          unitLabel: "survey",
          targetUnits: "1",
          waitingForMembership: false,
          settlementDeferred: true,
          failed: false,
          discardable: true,
          createdAt: 1,
        },
      ],
    });
    renderTab();
    const row = within(screen.getByTestId("pool-queued")).getByRole("listitem");
    expect(row).toHaveTextContent("G$ reward deferred");
    expect(row).toHaveTextContent("Sending G$ reward promises is unavailable in this release.");
    const send = within(row).getByRole("button", { name: "Send Now" });
    expect(send).toBeDisabled();
    fireEvent.click(send);
    expect(mocks.controller.acts.retryQueued).not.toHaveBeenCalled();
    expect(within(row).getByRole("button", { name: "Discard" })).toBeEnabled();
  });

  it("says why the queue refused a promise, and offers only Discard", () => {
    mocks.controller = controller({
      pendingCreates: [
        {
          jobId: "refused",
          chainId: 42161,
          poolId: "7",
          direction: "OFFER",
          title: "Prune the north beds",
          unitLabel: "hours",
          targetUnits: "6",
          waitingForMembership: false,
          failed: true,
          refusal: "cycle-ended",
          discardable: true,
          createdAt: 1,
        },
      ],
      // The Send Now that found the refusal reported a failure; the row still says why.
      queuedPhase: (jobId: string) => ({ status: "failed", key: jobId }),
    });
    renderTab();
    const row = within(screen.getByTestId("pool-queued")).getByRole("listitem");
    expect(row).toHaveTextContent("Its season or campaign ended before it was sent");
    expect(row).not.toHaveTextContent("You can try again");
    // The send's live line now announces why, so a screen reader hears the refusal too.
    const line = row.querySelector('[data-component="ActPhaseLine"]');
    expect(line).toHaveAttribute("role", "status");
    expect(line).toHaveTextContent("Its season or campaign ended before it was sent");
    // Sending it again cannot help, so nothing offers to.
    expect(within(row).queryByRole("button", { name: "Try Again" })).not.toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Discard" })).toBeEnabled();
  });

  it("lists a lapsed group's queued copy on its own to discard, with no Finish Creating", () => {
    mocks.controller = controller({
      // The group's deadline has passed.
      commitments: STORY_GROUP_COPIES.slice(0, 9).map((copy) => ({ ...copy, dueDate: 1n })),
      titles: STORY_GROUP_TITLES,
      pendingCreates: [
        {
          chainId: 42161,
          poolId: "7",
          direction: "REQUEST",
          unitLabel: "survey",
          targetUnits: "1",
          waitingForMembership: false,
          failed: true,
          createdAt: 1,
          discardable: true,
          jobId: "job-copy",
          title: "Household water survey",
          groupDueDate: "1",
          hasRecordedSend: false,
        },
      ],
      queuedGroupCopies: new Map([["group-00000001", ["job-copy"]]]),
    });
    renderTab();

    const group = screen.getByTestId("pool-group-group-00000001");
    expect(
      within(group).queryByRole("button", { name: /Finish Creating/ })
    ).not.toBeInTheDocument();
    const queuedRows = within(screen.getByTestId("pool-queued")).getAllByRole("listitem");
    expect(queuedRows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Household water survey"),
    ]);
    expect(within(queuedRows[0]).getByRole("button", { name: "Try Again" })).toBeDisabled();
    expect(within(queuedRows[0]).getByRole("button", { name: "Discard" })).toBeEnabled();
    expect(queuedRows[0]).toHaveTextContent("This group's deadline has passed");
  });

  it("keeps recovery available for an expired group creation whose send is recorded", async () => {
    mocks.controller = controller({
      pendingCreates: [
        {
          chainId: 42161,
          poolId: "7",
          direction: "REQUEST",
          unitLabel: "survey",
          targetUnits: "1",
          waitingForMembership: false,
          failed: true,
          createdAt: 1,
          discardable: false,
          jobId: "recorded-copy",
          title: "Household water survey",
          groupDueDate: "1",
          hasRecordedSend: true,
        },
      ],
      // An earlier Check Again could not run, which says nothing about the send itself.
      queuedPhase: (jobId: string) => ({ status: "failed", key: jobId }),
    });
    renderTab();
    const row = within(screen.getByTestId("pool-queued")).getByRole("listitem");
    expect(row).toHaveTextContent("Confirming");
    expect(row).not.toHaveTextContent("Didn't send");
    expect(row).not.toHaveTextContent("nothing changed");
    expect(within(row).queryByRole("button", { name: "Discard" })).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Check Again" }));
    await waitFor(() =>
      expect(mocks.controller!.acts.retryQueued).toHaveBeenCalledWith("recorded-copy")
    );
  });

  // Decision 4 of the hub-day review: below two columns the queue comes first, then the
  // promises, then the rest of the rail; from 1024px the queue tops the right column.
  it("puts the voucher notice and Review Promises first, ahead of the promises, and keeps Pool Status and Pool Funding in the right column", () => {
    mocks.controller = controller({
      claims: [pendingClaim()],
      titles: new Map([["bafy-2", { version: 1, title: "Ride to the market on Saturday" }]]),
    });
    renderTab();
    const layout = screen.getByTestId("pool-claims").closest(".garden-tab-layout")!;
    const cells = Array.from(layout.children, (cell) => cell.className.split(" ")[0]);
    // The voucher read failed (this pool reads none), so its notice comes first of all: it
    // warns about what the queue shows. From 1024px a grid area puts it atop the left column.
    expect(cells.slice(0, 4)).toEqual([
      "garden-tab-notice",
      "garden-tab-lead",
      "garden-tab-main",
      "garden-tab-rail",
    ]);
    expect(layout.querySelector(".garden-tab-notice")).toContainElement(
      screen.getByText(/Voucher bookings could not be loaded/)
    );
    expect(layout.querySelector(".garden-tab-lead")).toContainElement(
      screen.getByTestId("pool-claims")
    );
    const aside = screen.getByRole("complementary");
    const cards = Array.from(aside.querySelectorAll("[data-component]"), (node) =>
      node.getAttribute("data-component")
    ).filter((name) => name === "PoolStatusCard");
    expect(cards).toEqual(["PoolStatusCard"]);
    // Each is headed by the name a steward reads (DL-077, Garden-Promises.dc.html).
    expect(
      within(layout as HTMLElement)
        .getAllByRole("heading")
        .map((heading) => heading.textContent)
    ).toEqual(expect.arrayContaining(["Review Promises", "Offers and Requests", "Pool"]));
    expect(
      within(aside)
        .getAllByRole("heading")
        .map((heading) => heading.textContent)
    ).toEqual(["Pool"]);
    // The promises stay on the left, so nothing on the right moves them.
    expect(within(aside).queryByTestId("pool-commitments")).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId("pool-commitments")).getByRole("heading", {
        name: "Offers and Requests",
      })
    ).toBeVisible();
  });

  it("says on its status card when the pool is the protocol's", () => {
    mocks.controller = controller({ pool: pool({ poolType: "PROTOCOL" }) });
    const protocol = renderTab();
    expect(screen.getByText("Protocol pool")).toBeInTheDocument();
    protocol.unmount();

    // Any other garden's pool carries no such chip.
    mocks.controller = controller();
    renderTab();
    expect(screen.queryByText("Protocol pool")).not.toBeInTheDocument();
  });

  it("holds Set Up while offline and says why beneath it", () => {
    mocks.controller = controller({
      isOnline: false,
      pool: pool({ state: "NOT_READY", openSeasonCycleId: null, charterCID: null }),
      cycles: [],
      commitments: [],
    });
    renderTab();
    const card = document.querySelector("[data-component='PoolNotReadyCard']") as HTMLElement;
    const setUp = within(card).getByRole("button", { name: /set up promises/i });
    expect(setUp).toBeDisabled();
    // The Pool card's Set Up Promises link is also disabled offline.
    const statusCard = document.querySelector("[data-component='PoolStatusCard']") as HTMLElement;
    expect(within(statusCard).getByRole("button", { name: /set up promises/i })).toBeDisabled();
    // The reason sits with the act it holds, not only in the status card.
    expect(within(card).getByRole("status")).toHaveTextContent(/needs a connection/i);
  });

  it("shows the funding-state badge on PoolStatusCard and in PoolDetailsDialog, plus closed and archived notes", async () => {
    const healthyFunding = {
      ...controller().funding,
      isLoading: false,
      snapshot: {
        poolId: 7n,
        safe: "0x0000000000000000000000000000000000000abc" as const,
        balance: { value: 1_000n * 10n ** 18n, readAt: 1_780_000_000 },
        committed: 100n * 10n ** 18n,
        available: 900n * 10n ** 18n,
        fundingState: "healthy" as const,
        settlementReadiness: "ready" as const,
        fundingUnavailableReasons: [],
        settlementUnavailableReasons: [],
        obligations: [],
        feeQuote: null,
        allowance: null,
        periodAllowance: null,
        transferCap: null,
        batchCap: null,
        batchSizeLimit: null,
      },
    };
    mocks.controller = controller({
      pool: pool({ state: "CLOSED" }),
      cycles: [],
      commitments: [],
      funding: healthyFunding as unknown as PoolConsoleController["funding"],
    });
    const closed = renderTab();
    const closedCard = document.querySelector("[data-component='PoolStatusCard']") as HTMLElement;
    expect(closedCard).toHaveTextContent(/the pool is closed\. its history stays/i);
    expect(closedCard).toHaveTextContent(/healthy/i);
    fireEvent.click(within(closedCard).getByRole("button", { name: /pool details/i }));
    const details = await screen.findByRole("dialog", { name: /pool details/i });
    expect(details).toHaveTextContent(/healthy/i);
    closed.unmount();

    mocks.controller = controller({
      pool: pool({ state: "COMPOSTED" }),
      cycles: [],
      commitments: [],
    });
    renderTab();
    const archivedCard = document.querySelector("[data-component='PoolStatusCard']") as HTMLElement;
    expect(archivedCard).toHaveTextContent(/this pool is archived\. reopening preserves/i);
  });

  it("closes PoolCampaignsDialog before opening a cycle confirmation dialog", async () => {
    const endableCampaign = cycle({
      id: "42161-99",
      cycleId: 99n,
      cycleType: "CAMPAIGN",
      state: "OPEN",
      liveCommitmentCount: 0n,
    });
    mocks.controller = controller({
      cycles: [cycle(), endableCampaign],
      cycleNames: new Map([
        ["12", { status: "resolved", name: "Season of First Rains" }],
        ["99", { status: "resolved", name: "Mulch Week" }],
      ]),
    });
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /mulch week/i }));
    const campaignsDialog = await screen.findByRole("dialog", { name: /campaigns/i });
    fireEvent.click(within(campaignsDialog).getByRole("button", { name: /end campaign/i }));
    expect(screen.queryByRole("dialog", { name: /campaigns/i })).not.toBeInTheDocument();
  });

  it("filters Kept This Season tile to the active season's kept promises", () => {
    const currentSeason = cycle({
      cycleId: 1n,
      commitmentsAccepted: 4n,
      commitmentsFulfilled: 1n,
    });
    const keptCurrent = commitment({
      id: "kept-current",
      commitmentId: 21n,
      onchainState: "FULFILLED",
      derivedState: "FULFILLED",
      state: "FULFILLED",
      cycleId: 1n,
      metadataCID: "bafy-kept-current",
    });
    const keptOlder = commitment({
      id: "kept-older",
      commitmentId: 22n,
      onchainState: "FULFILLED",
      derivedState: "FULFILLED",
      state: "FULFILLED",
      cycleId: 99n,
      metadataCID: "bafy-kept-older",
    });
    mocks.controller = controller({
      cycles: [currentSeason],
      commitments: [keptCurrent, keptOlder],
      titles: new Map([
        ["bafy-kept-current", { version: 1, title: "Current season promise" }],
        ["bafy-kept-older", { version: 1, title: "Previous season promise" }],
      ]),
    });
    renderTab();
    const keptTile = document.querySelector("[data-stat='kept'] button") as HTMLElement;
    expect(keptTile).toHaveTextContent("1");
    expect(keptTile).toHaveTextContent("of 1 made");
    fireEvent.click(keptTile);
    expect(screen.getByText("Current season promise")).toBeInTheDocument();
    expect(screen.queryByText("Previous season promise")).not.toBeInTheDocument();
  });

  it("keeps Kept This Season count <= made and notes open campaign kept separately across season states", () => {
    const currentSeason = cycle({
      cycleId: 12n,
      commitmentsAccepted: 1n,
      commitmentsFulfilled: 3n,
    });
    const openCampaign = cycle({
      id: "42161-13",
      cycleId: 13n,
      cycleType: "CAMPAIGN",
      state: "OPEN",
      commitmentsAccepted: 2n,
      commitmentsFulfilled: 1n,
    });
    const seasonKept = commitment({
      id: "season-kept",
      commitmentId: 31n,
      cycleId: 12n,
      onchainState: "FULFILLED",
      derivedState: "FULFILLED",
      state: "FULFILLED",
      metadataCID: "bafy-season-kept",
    });
    const seasonActive = commitment({
      id: "season-active",
      commitmentId: 32n,
      cycleId: 12n,
      onchainState: "ACCEPTED",
      derivedState: "ACTIVE",
      state: "ACCEPTED",
      metadataCID: "bafy-season-active",
    });
    const campaignKept = commitment({
      id: "campaign-kept",
      commitmentId: 33n,
      cycleId: 13n,
      onchainState: "FULFILLED",
      derivedState: "FULFILLED",
      state: "FULFILLED",
      metadataCID: "bafy-campaign-kept",
    });
    const titles = new Map([
      ["bafy-season-kept", { version: 1, title: "Season kept promise" }],
      ["bafy-season-active", { version: 1, title: "Season active promise" }],
      ["bafy-campaign-kept", { version: 1, title: "Campaign kept promise" }],
    ]);

    // 1. Season with no campaigns
    mocks.controller = controller({
      cycles: [currentSeason],
      commitments: [seasonKept, seasonActive],
      titles,
    });
    const noCampaigns = renderTab();
    const noCampaignTile = document.querySelector("[data-stat='kept']") as HTMLElement;
    expect(noCampaignTile).toHaveTextContent("1");
    expect(noCampaignTile).toHaveTextContent("of 2 made");
    noCampaigns.unmount();

    // 2. Season plus an open campaign with kept promises
    mocks.controller = controller({
      cycles: [currentSeason, openCampaign],
      commitments: [seasonKept, seasonActive, campaignKept],
      titles,
    });
    const withCampaign = renderTab();
    const withCampaignTile = document.querySelector("[data-stat='kept'] button") as HTMLElement;
    expect(withCampaignTile).toHaveTextContent("1");
    expect(withCampaignTile).toHaveTextContent("of 2 · 1 more in campaigns");
    fireEvent.click(withCampaignTile);
    expect(screen.getByText("Season kept promise")).toBeInTheDocument();
    expect(screen.queryByText("Campaign kept promise")).not.toBeInTheDocument();
    withCampaign.unmount();

    // 3. No season running
    mocks.controller = controller({
      pool: pool({ openSeasonCycleId: null }),
      cycles: [],
      commitments: [campaignKept],
      titles,
    });
    renderTab();
    const noSeasonTile = document.querySelector("[data-stat='kept']") as HTMLElement;
    expect(noSeasonTile).toHaveTextContent("0");
    expect(noSeasonTile).toHaveTextContent("No season yet");
    expect(noSeasonTile.querySelector("button")).toBeNull();
  });

  it("disables every online act and says why when the device is offline", async () => {
    mocks.controller = controller({ isOnline: false });
    renderTab();
    expect(screen.getAllByText(/needs a connection/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /pool details/i }));
    const details = await screen.findByRole("dialog", { name: /pool details/i });
    expect(within(details).getByRole("button", { name: /^pause/i })).toBeDisabled();
    expect(within(details).getByRole("button", { name: /edit pool/i })).toBeDisabled();
  });
});

describe("Garden workspace Promises tab visibility", () => {
  it("shows the Promises tab to a steward and not to a plain member", () => {
    mocks.gardenController = gardenController(true);
    const steward = renderWithProviders(<GardenView />);
    expect(screen.getByRole("tab", { name: "Promises" })).toBeInTheDocument();
    // The pool is the container, not the tab's name (DL-077).
    expect(screen.queryByRole("tab", { name: /pool/i })).not.toBeInTheDocument();
    steward.unmount();

    mocks.gardenController = gardenController(false);
    renderWithProviders(<GardenView />);
    expect(screen.queryByRole("tab", { name: "Promises" })).not.toBeInTheDocument();
  });

  it("counts Health's open alerts and draws no badge for Impact's flag (DL-134)", () => {
    mocks.gardenController = {
      ...gardenController(true),
      derived: { overviewAlerts: [{ key: "impact-stale" }, { key: "treasury-warning" }] },
    };
    renderWithProviders(<GardenView />);

    expect(screen.getByRole("tab", { name: "Health 2 waiting" })).toBeInTheDocument();
    // A count would join the tab's accessible name, so this exact name proves none.
    expect(screen.getByRole("tab", { name: "Impact" })).toBeInTheDocument();
  });

  it("keeps management controls from a reader who reaches the route directly while retaining funding facts", () => {
    // The rail hides the tab, but a deep link is the other way in: every write
    // control here would otherwise invite a call the contract refuses.
    renderTab({ canManage: false });

    expect(screen.getByText(/pool console is for this garden.s stewards/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /pool funding/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /pause/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /close pool/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /set up promises/i })).not.toBeInTheDocument();
  });
});
