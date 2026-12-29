/**
 * @vitest-environment happy-dom
 */

import type { CommitmentDialogController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import {
  availableCapability,
  claimFixture,
  commitmentDetailFixture,
  commitmentFixture,
  contributorFixture,
} from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import { commitmentDialogControllerFixture } from "@green-goods/shared/__tests__/test-utils/controller-fixtures";
import type { CommitmentVoucherOutcomes } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";

import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor, within } from "../test-utils";

const GARDEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
const CREATOR = "0x1111111111111111111111111111111111111111" as const;
const TAKER = "0x2222222222222222222222222222222222222222" as const;

// Existing settlement cases explicitly exercise the future enabled lane.
const releaseScope = vi.hoisted(() => ({ settlementEnabled: true }));
vi.mock("@green-goods/shared/config/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/config/app")>()),
  get SETTLEMENT_ENABLED() {
    return releaseScope.settlementEnabled;
  },
}));
beforeEach(() => {
  releaseScope.settlementEnabled = true;
  mocks.voucherOutcomes = null;
});

const mocks = vi.hoisted(() => ({
  controller: null as CommitmentDialogController | null,
  voucherOutcomes: null as CommitmentVoucherOutcomes | null,
  navigate: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@green-goods/shared/hooks/admin-ui/pool/useCommitmentDialogController", () => ({
  useCommitmentDialogController: () => mocks.controller!,
  // A request's TSV reward section has its own coverage; these records show none.
  useRequestVoucherReward: () => null,
}));

// A promise's voucher outcomes come from the member's service read, proven where it is built.
vi.mock(
  "@green-goods/shared/hooks/admin-ui/pool/usePoolConsoleController",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@green-goods/shared/hooks/admin-ui/pool/usePoolConsoleController")
    >()),
    useCommitmentVoucherOutcomes: () => mocks.voucherOutcomes,
  })
);

// This view proves the confirmation flow; ENS resolution has its own coverage.
vi.mock("@green-goods/shared/hooks/blockchain/useEnsName", () => ({
  useEnsName: () => ({ data: null }),
}));
vi.mock("@green-goods/shared/hooks/ens/useGreenGoodsEnsName", () => ({
  useGreenGoodsEnsName: () => ({ data: null }),
}));
vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", () => ({
  useGardens: () => ({ data: [] }),
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => mocks.navigate };
});

vi.mock("@green-goods/shared/components/Toast/toast.service", () => ({
  toastService: { error: mocks.toastError },
}));

// A Radix dialog opened over the inspector's own dialog flickers out in jsdom
// (AddMembersDialog precedent): the reason dialog becomes a plain region that
// hands the typed reason straight to onConfirm.
vi.mock("@/components/AdminReasonDialog", () => ({
  AdminReasonDialog: ({
    isOpen,
    title,
    description,
    confirmLabel,
    onConfirm,
    children,
  }: {
    isOpen: boolean;
    title: string;
    description?: string;
    confirmLabel: string;
    onConfirm: (reason: string) => void | Promise<void>;
    children?: React.ReactNode;
  }) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        {description ? <p>{description}</p> : null}
        {children}
        <button type="button" onClick={() => void onConfirm("because")}>
          {confirmLabel}
        </button>
      </div>
    ) : null,
}));

const { CommitmentDialogPanel } = await import("@/views/Garden/Pool/CommitmentDialog");

function commitment(overrides: Partial<CommitmentReadModel> = {}): CommitmentReadModel {
  return commitmentFixture({
    id: "42161-9",
    chainId: 42161,
    commitmentId: 9n,
    creationSeen: true,
    onchainState: "ACCEPTED",
    derivedState: "EVIDENCE_SUBMITTED",
    state: "ACCEPTED",
    approvedUnits: 0n,
    evidenceCount: 2,
    cycleId: 12n,
    declaredUnitValue: null,
    declaredValueBasis: null,
    targetUnits: 1n,
    unitLabel: "repair session",
    direction: "OFFER",
    commitmentType: "SUPPORT_SERVICE",
    creator: CREATOR,
    leadProvider: CREATOR,
    counterparty: TAKER,
    counterpartyKind: "INDIVIDUAL",
    confirmers: [],
    confirmationThreshold: 1,
    protocolFallbackEnabled: true,
    contributorCount: 1,
    contributorsFrozen: false,
    dueDate: 1_756_000_500n,
    metadataCID: "bafy-9",
    considerationRail: "ARBITRUM_EXTERNAL",
    requiresAssessment: false,
    assessmentUID: null,
    readyOverridden: false,
    preDisputeState: null,
    ...overrides,
  });
}

function can(
  overrides: Partial<CommitmentDialogController["can"]> = {}
): CommitmentDialogController["can"] {
  return {
    cancel: false,
    markReady: false,
    sendForConfirmation: false,
    attachAssessment: false,
    raiseDispute: false,
    resolveDispute: false,
    resolveFulfilled: false,
    expire: false,
    confirmOrdinary: false,
    confirmFallback: false,
    acceptClaim: false,
    declineClaim: false,
    syncWorkDecisions: false,
    ...overrides,
  };
}

type ControllerOverrides = Omit<Partial<CommitmentDialogController>, "commitment" | "detail"> & {
  commitment?: Partial<CommitmentReadModel> | null;
  detail?: CommitmentDialogController["detail"];
};

function controller(overridesWithCommitment: ControllerOverrides = {}): CommitmentDialogController {
  const { commitment: commitmentOverrides, ...overrides } = overridesWithCommitment;
  const acts = {
    cancel: vi.fn().mockResolvedValue("0x1"),
    markReady: vi.fn().mockResolvedValue("0x1"),
    sendForConfirmation: vi.fn().mockResolvedValue("job"),
    attachAssessment: vi.fn().mockResolvedValue("0x1"),
    raiseDispute: vi.fn().mockResolvedValue("0x1"),
    resolveDispute: vi.fn().mockResolvedValue("0x1"),
    expire: vi.fn().mockResolvedValue("0x1"),
    confirmOrdinary: vi.fn().mockResolvedValue("job"),
    confirmFallback: vi.fn().mockResolvedValue("0x1"),
    acceptClaim: vi.fn().mockResolvedValue("0x1"),
    declineClaim: vi.fn().mockResolvedValue("0x1"),
    syncWorkDecisions: vi.fn().mockResolvedValue("0x1"),
  };
  const record = commitmentOverrides === null ? null : commitment(commitmentOverrides ?? {});
  const detail =
    overrides.detail === undefined
      ? record
        ? commitmentDetailFixture({
            commitment: record,
            contributors: [
              contributorFixture({
                id: "c-1",
                commitmentId: 9n,
                contributor: CREATOR,
                active: true,
                isLead: true,
                evidenceCredits: 1,
              }),
            ],
          })
        : null
      : overrides.detail;
  return commitmentDialogControllerFixture({
    chainId: 42161,
    garden: GARDEN,
    viewer: "0x3333333333333333333333333333333333333333",
    isOnline: true,
    commitment: record,
    detail,
    title: "Repair tool handles",
    note: null,
    cycle: null,
    events: [
      {
        id: "e-2",
        chainId: 42161,
        poolId: 7n,
        cycleId: 12n,
        commitmentId: 9n,
        eventType: "EVIDENCE_ATTACHED",
        actor: CREATOR,
        configurationKey: null,
        previousValue: null,
        newValue: null,
        units: null,
        data: null,
        txHash: "0x1",
        timestamp: 1_755_900_000,
      },
      {
        id: "e-1",
        chainId: 42161,
        poolId: 7n,
        cycleId: 12n,
        commitmentId: 9n,
        eventType: "CREATED",
        actor: CREATOR,
        configurationKey: null,
        previousValue: null,
        newValue: null,
        units: null,
        data: null,
        txHash: "0x0",
        timestamp: 1_755_800_000,
      },
    ],
    disputeReason: { reason: null, isLoading: false, isUnavailable: false },
    cancelReason: { reason: null, isLoading: false, isUnavailable: false },
    assessments: [],
    assessmentsLoading: false,
    activeContributors: [CREATOR],
    seat: "bystander",
    isLocalSteward: true,
    isProtocolSteward: false,
    onRoster: false,
    poolPaused: false,
    ordinaryReachable: true,
    confirmation: { allowed: false, path: null, reason: "not-eligible" },
    isDue: false,
    hasPendingJob: false,
    can: can(),
    markReadyStatus: "notApplicable",
    reconciliation: {
      candidates: [],
      count: 0,
      decisionUIDs: [],
      readAvailable: true,
      isLoading: false,
      isError: false,
      pendingReadback: false,
      succeeded: false,
      readbackStatus: "idle",
      unavailableReadback: false,
      needsFreshReview: false,
      error: null,
      refetch: vi.fn().mockResolvedValue(undefined),
    },
    acts,
    isActing: false,
    isLoading: false,
    isError: false,
    unavailable: false,
    notFound: false,
    refetch: vi.fn(),
    ...overrides,
  });
}

function renderPanel(commitmentId = "9") {
  return renderWithProviders(
    <CommitmentDialogPanel
      chainId={42161}
      garden={GARDEN}
      commitmentId={commitmentId}
      tone="garden"
    />
  );
}

function panel(commitmentId: string) {
  return (
    <CommitmentDialogPanel
      chainId={42161}
      garden={GARDEN}
      commitmentId={commitmentId}
      tone="garden"
    />
  );
}

describe("CommitmentDialogPanel (W10)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.controller = controller();
  });

  it("renders the record's anatomy: chips, parties, stages, facts and timeline", () => {
    renderPanel();
    expect(screen.getByText("Repair tool handles")).toBeInTheDocument();
    expect(screen.getByText(/proof in/i, { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText(/1 repair session/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: /lifecycle/i })).toBeInTheDocument();
    expect(screen.getByText(/2 items/)).toBeInTheDocument();
    expect(screen.getByText(/ordinary rule/i)).toBeInTheDocument();
    const timeline =
      screen.getByRole("region", { name: /timeline/i }) ?? screen.getByText(/timeline/i);
    expect(timeline).toBeInTheDocument();
    expect(screen.getByText(/proof added/i)).toBeInTheDocument();
    expect(screen.getByText(/^created$/i)).toBeInTheDocument();
  });

  it("keeps provider and confirmer names inline inside the facts list", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.controller = controller({
      commitment: {
        onchainState: "FULFILLED",
        state: "FULFILLED",
        derivedState: "FULFILLED",
        confirmationPath: "ORDINARY",
        fulfilledBy: TAKER,
      },
    });

    renderPanel();

    const facts = screen.getByRole("region", { name: "Facts" });
    expect(facts.querySelector("span > div")).toBeNull();
    expect(consoleError.mock.calls.flat().join(" ")).not.toMatch(
      /cannot be a descendant|validateDOMNesting|hydration/i
    );
  });

  it("shows a promise's voucher outcomes after its facts, and nothing for one that has none", () => {
    const none = renderPanel();
    expect(screen.queryByRole("region", { name: "Rewards" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Voucher Payment" })).not.toBeInTheDocument();
    none.unmount();

    mocks.voucherOutcomes = {
      rewards: [],
      workFulfilled: false,
      payment: {
        asset: { chainId: 100, token: TAKER, symbol: "TEST-B", decimals: 0 },
        issuer: { name: "Tech and Sun", gender: "feminine" },
        issuerAccount: TAKER,
        units: 1n,
        revision: 1n,
        admission: null,
      },
    };
    renderPanel();
    const payment = screen.getByRole("region", { name: "Voucher Payment" });
    const facts = screen.getByRole("region", { name: "Facts" });

    expect(facts.compareDocumentPosition(payment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(payment).toHaveTextContent("1 Tech and Sun voucher");
  });

  it("offers the accepted row's three separate acts and routes each through its own reason", async () => {
    mocks.controller = controller({
      can: can({ cancel: true, markReady: true, sendForConfirmation: true }),
    });
    renderPanel();
    const acts = mocks.controller!.acts;

    fireEvent.click(screen.getByRole("button", { name: /mark ready/i }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /mark ready with override/i })).getByRole(
        "button",
        { name: /^mark ready$/i }
      )
    );
    await waitFor(() => expect(acts.markReady).toHaveBeenCalledWith("because"));

    fireEvent.click(screen.getByRole("button", { name: /cancel promise/i }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /cancel this promise/i })).getByRole("button", {
        name: /^cancel promise$/i,
      })
    );
    await waitFor(() => expect(acts.cancel).toHaveBeenCalledWith("because"));

    fireEvent.click(screen.getByRole("button", { name: /send for confirmation/i }));
    await waitFor(() => expect(acts.sendForConfirmation).toHaveBeenCalled());
  });

  it("keeps Send for Confirmation closed once sent, and says what happens next", () => {
    mocks.controller = controller({
      can: can({ sendForConfirmation: true }),
      sendPhase: { status: "confirmed", key: "send-for-confirmation:9", hash: null },
    });
    renderPanel();
    expect(screen.getByRole("button", { name: /send for confirmation/i })).toBeDisabled();
    expect(
      screen.getByText("Sent for confirmation. Its confirmers see it once the index shows it.")
    ).toBeInTheDocument();
  });

  it("says a send kept on this device is queued, not failed", () => {
    mocks.controller = controller({
      can: can({ sendForConfirmation: true }),
      sendPhase: { status: "queued", key: "send-for-confirmation:9" },
    });
    renderPanel();
    expect(
      screen.getByText("Queued on this device. Check its status before trying again.")
    ).toBeInTheDocument();
  });

  it("shows the fallback banner and act only when the ordinary path is unreachable, naming the garden's authority", async () => {
    const ordinary = controller({
      commitment: {
        onchainState: "READY_FOR_CONFIRMATION",
        state: "READY_FOR_CONFIRMATION",
        derivedState: "READY_FOR_CONFIRMATION",
      },
    });
    mocks.controller = ordinary;
    const { unmount } = renderPanel();
    expect(screen.queryByTestId("commitment-fallback-eligible")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /fallback/i })).not.toBeInTheDocument();
    unmount();

    mocks.controller = controller({
      commitment: {
        onchainState: "READY_FOR_CONFIRMATION",
        state: "READY_FOR_CONFIRMATION",
        derivedState: "READY_FOR_CONFIRMATION",
      },
      ordinaryReachable: false,
      confirmation: { allowed: true, path: "POOL_FALLBACK", reason: null },
      can: can({ confirmFallback: true, raiseDispute: true }),
    });
    renderPanel();
    expect(screen.getByTestId("commitment-fallback-eligible")).toHaveTextContent(
      /steward of this garden/i
    );
    fireEvent.click(screen.getByRole("button", { name: /confirm as garden fallback/i }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /confirm as garden fallback/i })).getByRole(
        "button",
        { name: /^confirm as garden fallback$/i }
      )
    );
    const acts = mocks.controller!.acts;
    await waitFor(() => expect(acts.confirmFallback).toHaveBeenCalledWith("because"));
  });

  it("names the Green Goods team on a protocol fallback", () => {
    mocks.controller = controller({
      commitment: {
        onchainState: "READY_FOR_CONFIRMATION",
        state: "READY_FOR_CONFIRMATION",
        derivedState: "READY_FOR_CONFIRMATION",
      },
      ordinaryReachable: false,
      confirmation: { allowed: true, path: "PROTOCOL_FALLBACK", reason: null },
      can: can({ confirmFallback: true }),
    });
    renderPanel();
    expect(screen.getByTestId("commitment-fallback-eligible")).toHaveTextContent(
      /green goods team/i
    );
    expect(
      screen.getByRole("button", { name: /confirm for green goods team/i })
    ).toBeInTheDocument();
  });

  it("hides Kept from a steward on the roster and from a formerly expired record, and resolves with a reason", async () => {
    mocks.controller = controller({
      commitment: {
        onchainState: "DISPUTED",
        state: "DISPUTED",
        derivedState: "DISPUTED",
        preDisputeState: "EXPIRED",
      },
      disputeReason: {
        reason: { version: 1, reason: "Delivery contested" },
        isLoading: false,
        isUnavailable: false,
      },
      can: can({ resolveDispute: true, resolveFulfilled: false }),
    });
    renderPanel();
    expect(screen.getByText(/delivery contested/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^resolve/i }));
    const dialog = screen.getByRole("dialog", { name: /resolve the dispute/i });
    expect(within(dialog).queryByRole("radio", { name: /^kept/i })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("radio", { name: /canceled/i }));
    fireEvent.click(within(dialog).getByRole("button", { name: /^resolve$/i }));
    const acts = mocks.controller!.acts;
    await waitFor(() => expect(acts.resolveDispute).toHaveBeenCalledWith("CANCELLED", "because"));
  });

  it("offers Kept to an eligible non-contributor steward", () => {
    mocks.controller = controller({
      commitment: {
        onchainState: "DISPUTED",
        state: "DISPUTED",
        derivedState: "DISPUTED",
        preDisputeState: "READY_FOR_CONFIRMATION",
      },
      can: can({ resolveDispute: true, resolveFulfilled: true }),
    });
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /^resolve/i }));
    expect(
      within(screen.getByRole("dialog", { name: /resolve the dispute/i })).getByRole("radio", {
        name: /^kept/i,
      })
    ).toBeInTheDocument();
  });

  it("confirms a record as kept only from the review Review's Confirm stage shares, naming the record, its pool and who kept it", async () => {
    mocks.controller = controller({
      commitment: {
        onchainState: "READY_FOR_CONFIRMATION",
        state: "READY_FOR_CONFIRMATION",
        derivedState: "READY_FOR_CONFIRMATION",
        confirmationThreshold: 2,
        confirmationCount: 0,
      },
      can: can({ confirmOrdinary: true }),
    });
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /^confirm kept…$/i }));
    const acts = mocks.controller!.acts;
    expect(acts.confirmOrdinary).not.toHaveBeenCalled();
    const review = screen.getByRole("dialog", { name: /confirm this promise kept/i });
    expect(review).toHaveTextContent(/“Repair tool handles” in .+’s pool/);
    expect(review).toHaveTextContent(/kept by/i);
    expect(review).toHaveTextContent(
      /confirmation 1 of the 2 needed, and it cannot be taken back/i
    );
    fireEvent.click(within(review).getByRole("button", { name: /^confirm kept$/i }));
    await waitFor(() => expect(acts.confirmOrdinary).toHaveBeenCalledTimes(1));
  });

  // PRD-1205: once Confirm Kept is on its way the review has closed, and the record says where its
  // confirmation stands instead of offering Confirm Kept again.
  it("holds Confirm Kept once sent and says the record reads Kept when its last confirmation lands", () => {
    mocks.controller = controller({
      commitment: {
        onchainState: "READY_FOR_CONFIRMATION",
        state: "READY_FOR_CONFIRMATION",
        derivedState: "READY_FOR_CONFIRMATION",
      },
      can: can({ confirmOrdinary: true }),
      confirmPhase: { status: "confirmed", key: "confirm-kept:9", hash: null },
    });
    renderPanel();
    expect(screen.getByRole("button", { name: /^confirm kept…$/i })).toBeDisabled();
    expect(
      screen.getByText("Confirmed. It reads Kept once its last confirmation is recorded.")
    ).toBeInTheDocument();
  });

  it("opens at who asked once the ask is read, even when the record came from the cache first", () => {
    const scrolled = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrolled;
    onTestFinished(() => {
      Element.prototype.scrollIntoView = original;
    });
    const record = commitment({
      onchainState: "REQUESTED",
      derivedState: "REQUESTED",
      state: "REQUESTED",
      direction: "REQUEST",
    });
    // The cached record predates the ask.
    mocks.controller = controller({ commitment: record });
    const view = renderWithProviders(
      <CommitmentDialogPanel
        chainId={42161}
        garden={GARDEN}
        commitmentId="9"
        tone="garden"
        focus="waiting"
      />
    );
    expect(scrolled).not.toHaveBeenCalled();

    mocks.controller = controller({
      commitment: record,
      detail: commitmentDetailFixture({
        commitment: record,
        claimRequests: [claimFixture({ commitmentId: 9n, claimant: TAKER })],
      }),
    });
    view.rerender(
      <CommitmentDialogPanel
        chainId={42161}
        garden={GARDEN}
        commitmentId="9"
        tone="garden"
        focus="waiting"
      />
    );
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it("lists who asked, with what a requester holds and has kept, and keeps an answered ask", () => {
    const OTHER = "0x4444444444444444444444444444444444444444" as const;
    const record = commitment({
      onchainState: "REQUESTED",
      derivedState: "REQUESTED",
      state: "REQUESTED",
      direction: "REQUEST",
      leadProvider: null,
      counterparty: null,
    });
    mocks.controller = controller({
      commitment: record,
      detail: commitmentDetailFixture({
        commitment: record,
        claimRequests: [
          claimFixture({
            commitmentId: 9n,
            claimant: OTHER,
            state: "DECLINED",
            resolvedAt: 1_755_950_000,
          }),
          claimFixture({ commitmentId: 9n, claimant: TAKER, requestedAt: 1_755_900_000 }),
        ],
      }),
      can: can({ acceptClaim: true, declineClaim: true }),
      claimantStanding: (who) =>
        who.toLowerCase() === TAKER ? { holding: 1, cap: 3, kept: 2 } : null,
    });
    renderPanel();
    const asks = within(screen.getByRole("region", { name: "Who asked" })).getAllByRole("listitem");

    // The ask still waiting leads, with the asker's standing in the pool.
    expect(asks[0]).toHaveAttribute("data-state", "waiting");
    expect(asks[0]).toHaveTextContent("Holds 1 of 3 open promises here · Kept 2 here before");
    fireEvent.click(within(asks[0]!).getByRole("button", { name: "Approve" }));
    expect(mocks.controller.acts.acceptClaim).toHaveBeenCalledWith(TAKER);

    // An answered ask stays listed with its outcome, and nothing to decide.
    expect(asks[1]).toHaveAttribute("data-state", "declined");
    expect(within(asks[1]!).getByText("Declined")).toBeInTheDocument();
    expect(within(asks[1]!).queryByRole("button")).not.toBeInTheDocument();
  });

  it("says an ask closed with its canceled promise, not that someone else was approved", () => {
    const record = commitment({
      onchainState: "CANCELLED",
      derivedState: "CANCELLED",
      state: "CANCELLED",
      direction: "REQUEST",
      leadProvider: null,
      counterparty: null,
    });
    mocks.controller = controller({
      commitment: record,
      detail: commitmentDetailFixture({
        commitment: record,
        claimRequests: [
          claimFixture({
            commitmentId: 9n,
            claimant: TAKER,
            state: "SUPERSEDED",
            resolutionCode: "COMMITMENT_CANCELLED",
            resolvedAt: 1_755_950_000,
          }),
        ],
      }),
    });
    renderPanel();
    const [ask] = within(screen.getByRole("region", { name: "Who asked" })).getAllByRole(
      "listitem"
    );

    expect(ask).toHaveAttribute("data-state", "closed");
    expect(within(ask!).getByText("Closed")).toBeInTheDocument();
    expect(ask).toHaveTextContent(/promise canceled/);
    expect(ask).not.toHaveTextContent(/Not chosen|someone else was approved/);
  });

  it("offers Edit Reward and Edit Confirmers on a promise that stands alone, only while nobody has taken it", () => {
    const untaken = {
      onchainState: "REQUESTED" as const,
      derivedState: "REQUESTED" as const,
      state: "REQUESTED" as const,
      considerationRail: "CELO_SETTLEMENT" as const,
      considerationAmount: 38_865n * 10n ** 18n,
    };
    const editReward = () => screen.queryByRole("button", { name: "Edit Reward" });

    mocks.controller = controller({
      commitment: untaken,
      metadata: { version: 1, title: "Repair tool handles" },
    });
    const alone = renderPanel();
    expect(editReward()).toBeInTheDocument();
    alone.unmount();

    const groupWords = {
      version: 1 as const,
      title: "Repair tool handles",
      displayGroup: { version: 1 as const, id: "group-00000001" },
    };
    const editConfirmers = () => screen.queryByRole("button", { name: "Edit Confirmers" });

    // A copy the list shows in a group changes its terms from the group's inspector.
    mocks.controller = controller({
      commitment: untaken,
      metadata: groupWords,
      editsTermsFromGroup: true,
    });
    const grouped = renderPanel();
    expect(editReward()).not.toBeInTheDocument();
    expect(editConfirmers()).not.toBeInTheDocument();
    grouped.unmount();

    // A group's lone surviving copy lists on its own, so both edits are here (PRD-1548).
    mocks.controller = controller({
      commitment: { ...untaken, protocolFallbackEnabled: false },
      metadata: groupWords,
      editsTermsFromGroup: false,
    });
    const lone = renderPanel();
    expect(editReward()).toBeInTheDocument();
    expect(editConfirmers()).toBeInTheDocument();
    lone.unmount();

    // Until its words and the pool's are read, it may still be a copy.
    mocks.controller = controller({ commitment: untaken, editsTermsFromGroup: null });
    const unread = renderPanel();
    expect(editReward()).not.toBeInTheDocument();
    unread.unmount();

    // Once taken, the chain has locked the reward.
    mocks.controller = controller({ commitment: { ...untaken, onchainState: "ACCEPTED" } });
    renderPanel();
    expect(editReward()).not.toBeInTheDocument();
  });

  it("keeps the G$ edit from changing a promise with a separate USDC reward", () => {
    mocks.controller = controller({
      commitment: {
        direction: "REQUEST",
        onchainState: "REQUESTED",
        derivedState: "REQUESTED",
        state: "REQUESTED",
        considerationRail: "CELO_SETTLEMENT",
        considerationAmount: 38_865n * 10n ** 18n,
      },
      metadata: {
        version: 1,
        title: "Repair tool handles",
        rewardLegs: [
          {
            version: 2,
            chainId: 42161,
            token: "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
            amount: "20000000",
          },
        ],
      },
    });
    renderPanel();

    expect(screen.queryByRole("button", { name: "Edit Reward" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Confirmers" })).toBeInTheDocument();
  });

  it("sets Expire apart from the routine acts, in its own row", () => {
    mocks.controller = controller({
      commitment: { onchainState: "READY_FOR_CONFIRMATION", state: "READY_FOR_CONFIRMATION" },
      can: can({ confirmOrdinary: true, raiseDispute: true, expire: true }),
    });
    renderPanel();
    const routine = screen.getByTestId("commitment-acts");
    expect(within(routine).getByRole("button", { name: /^confirm kept…$/i })).toBeInTheDocument();
    expect(within(routine).queryByRole("button", { name: /expire now/i })).not.toBeInTheDocument();
    const expire = screen.getByRole("button", { name: /expire now/i });
    expect(expire.closest('[data-slot="expire"]')).not.toBeNull();
  });

  // PRD-1462: canceling a booked voucher offer leaves the member's vouchers in escrow until the
  // issuer proposes a return, so the dialog says so before the steward cancels.
  it("warns that a booked voucher offer's vouchers stay in escrow when it is canceled", () => {
    mocks.voucherOutcomes = {
      rewards: [],
      workFulfilled: false,
      payment: {
        asset: { chainId: 100, token: TAKER, symbol: "TEST-B", decimals: 0 },
        issuer: { name: "Tech and Sun", gender: "feminine" },
        issuerAccount: TAKER,
        units: 1n,
        revision: 1n,
        admission: null,
      },
    };
    mocks.controller = controller({
      commitment: { onchainState: "ACCEPTED", derivedState: "ACCEPTED", state: "ACCEPTED" },
      can: can({ cancel: true }),
    });
    renderPanel();

    fireEvent.click(screen.getAllByRole("button", { name: /^cancel promise…$/i })[0]!);
    expect(screen.getByRole("dialog", { name: /cancel this promise/i })).toHaveTextContent(
      "Committed units release, but the member’s vouchers stay in escrow until the issuer proposes a return from Review Promises."
    );
  });

  it("lets a steward cancel a promise nobody has taken up, with a reason, in its own row", async () => {
    mocks.controller = controller({
      commitment: { onchainState: "OFFERED", derivedState: "OFFERED", state: "OFFERED" },
      can: can({ cancel: true, acceptClaim: true, declineClaim: true }),
    });
    const steward = renderPanel();
    const cancel = screen.getByRole("button", { name: /^cancel promise…$/i });
    expect(cancel.closest('[data-slot="cancel"]')).not.toBeNull();
    // The Accepted section, with its own cancel, is not drawn on an untaken record.
    expect(screen.queryByTestId("commitment-accepted-acts")).not.toBeInTheDocument();

    fireEvent.click(cancel);
    const dialog = screen.getByRole("dialog", { name: /cancel this promise/i });
    expect(dialog).toHaveTextContent("Nobody has taken this up yet.");
    fireEvent.click(within(dialog).getByRole("button", { name: /^cancel promise$/i }));
    await waitFor(() => expect(mocks.controller!.acts.cancel).toHaveBeenCalledWith("because"));
    steward.unmount();

    // Without the steward's cancel, an untaken record offers none.
    mocks.controller = controller({
      commitment: { onchainState: "REQUESTED", derivedState: "REQUESTED", state: "REQUESTED" },
      can: can({ cancel: false }),
    });
    renderPanel();
    expect(screen.queryByRole("button", { name: /cancel promise/i })).not.toBeInTheDocument();
  });

  // ConfirmLib.markReadyForConfirmation waives the requirement counters and the
  // commitment type both, so the override is the only recovery a stalled
  // Work-backed record has. Hiding the row left it with none.
  it("offers the steward override on a Work-backed record, in its own words", async () => {
    const record = controller({
      commitment: { commitmentType: "DOMAIN_IMPACT" },
      can: can({ markReady: true }),
    });
    record.detail!.requirements = [
      {
        id: "42161-9-0",
        chainId: 42161,
        commitmentId: 9n,
        requirementIndex: 0,
        creationSeen: true,
        actionUID: 1n,
        requiredCount: 3,
        approvedCount: 1,
        domain: 0,
        createdAt: 1_755_000_000,
        updatedAt: 1_755_000_000,
      },
    ];
    mocks.controller = record;
    renderPanel();

    expect(screen.getByText(/work still outstanding/i)).toBeInTheDocument();
    expect(screen.queryByText(/recipient can.t confirm/i)).not.toBeInTheDocument();

    const markReady = screen.getByRole("button", { name: /mark ready/i });
    expect(markReady).toBeEnabled();
    fireEvent.click(markReady);
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /mark ready with override/i })).getByRole(
        "button",
        { name: /^mark ready$/i }
      )
    );
    const acts = mocks.controller!.acts;
    await waitFor(() => expect(acts.markReady).toHaveBeenCalledWith("because"));
  });

  it.each([
    ["checking", /checking whether this promise can be marked ready/i],
    ["incomplete", /latest decisions for linked work must be recorded/i],
    ["unavailable", /couldn.t check whether this promise can be marked ready/i],
  ] as const)("explains the %s Mark Ready check without blocking cancellation", (status, message) => {
    mocks.controller = controller({
      can: can({ markReady: false, cancel: true }),
      markReadyStatus: status,
    });
    renderPanel();

    expect(screen.getByRole("button", { name: /mark ready/i })).toBeDisabled();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /cancel/i })).toBeEnabled();
    if (status === "unavailable") {
      fireEvent.click(screen.getByRole("button", { name: /read again/i }));
      expect(mocks.controller?.refetch).toHaveBeenCalledOnce();
    }
  });

  it("confirms steward reconciliation without exposing raw decision ids", async () => {
    mocks.controller = controller({
      can: can({ syncWorkDecisions: true }),
      reconciliation: {
        ...controller().reconciliation,
        count: 2,
        decisionUIDs: [`0x${"ab".repeat(32)}`, `0x${"cd".repeat(32)}`],
      },
    });
    renderPanel();

    expect(screen.getByText(/2 approved links are waiting to count/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /count linked work/i }));

    const dialog = screen.getByRole("alertdialog", { name: /count approved linked work/i });
    expect(dialog).toHaveTextContent(/freeze its contributor roster/i);
    expect(dialog).not.toHaveTextContent("abababab");
    expect(dialog).not.toHaveTextContent("cdcdcdcd");

    fireEvent.click(within(dialog).getByRole("button", { name: /^count linked work$/i }));
    await waitFor(() => expect(mocks.controller!.acts.syncWorkDecisions).toHaveBeenCalledTimes(1));
  });

  it("keeps a failed reconciliation visible and reports it through the admin toast", async () => {
    const record = controller({
      can: can({ syncWorkDecisions: true }),
      reconciliation: { ...controller().reconciliation, count: 1 },
    });
    vi.mocked(record.acts.syncWorkDecisions).mockRejectedValue(new Error("write failed"));
    mocks.controller = record;
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /count linked work/i }));
    const dialog = screen.getByRole("alertdialog", { name: /count approved linked work/i });
    fireEvent.click(within(dialog).getByRole("button", { name: /^count linked work$/i }));

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("alertdialog", { name: /count approved linked work/i })).toBeVisible();
  });

  it("gates reconciliation on connection and decision read availability", () => {
    mocks.controller = controller({
      isOnline: false,
      can: can({ syncWorkDecisions: false }),
      reconciliation: { ...controller().reconciliation, count: 1 },
    });
    const view = renderPanel();
    expect(screen.getByRole("button", { name: /count linked work/i })).toBeDisabled();
    expect(screen.getAllByText(/needs a connection/i)).not.toHaveLength(0);

    mocks.controller = controller({
      reconciliation: {
        ...controller().reconciliation,
        readAvailable: false,
        isError: true,
        readbackStatus: "unavailable",
        error: new Error("read failed"),
      },
    });
    view.rerender(panel("9"));

    expect(screen.getByRole("alert")).toHaveTextContent(/readback is unavailable/i);
    expect(screen.queryByRole("button", { name: /count linked work/i })).not.toBeInTheDocument();
  });

  it.each([
    ["pending", /waiting for indexed confirmation/i],
    ["succeeded", /approved linked work counted/i],
  ] as const)("announces the derived indexed-readback %s state", (readbackStatus, message) => {
    mocks.controller = controller({
      reconciliation: { ...controller().reconciliation, readbackStatus },
    });
    renderPanel();

    expect(screen.getByText(message).closest('[role="status"]')).toBeInTheDocument();
  });

  it("keeps successful reconciliation visible after the commitment advances", () => {
    mocks.controller = controller({
      commitment: {
        onchainState: "READY_FOR_CONFIRMATION",
        state: "READY_FOR_CONFIRMATION",
        derivedState: "READY_FOR_CONFIRMATION",
      },
      reconciliation: { ...controller().reconciliation, readbackStatus: "succeeded" },
    });

    renderPanel();

    expect(screen.getByText(/approved linked work counted/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /mark ready/i })).not.toBeInTheDocument();
  });

  it("keeps fresh-review readback distinct from counted success", () => {
    mocks.controller = controller({
      reconciliation: {
        ...controller().reconciliation,
        readbackStatus: "needsFreshReview",
        succeeded: true,
      },
    });
    renderPanel();

    expect(screen.getByRole("alert")).toHaveTextContent(/newer work decision needs review/i);
    expect(screen.queryByText(/approved linked work counted/i)).not.toBeInTheDocument();
  });

  it("shows the override disabled when the chain's own gates are not clear", () => {
    const record = controller({ commitment: { commitmentType: "DOMAIN_IMPACT" } });
    record.detail!.requirements = [
      {
        id: "42161-9-0",
        chainId: 42161,
        commitmentId: 9n,
        requirementIndex: 0,
        creationSeen: true,
        actionUID: 1n,
        requiredCount: 3,
        approvedCount: 1,
        domain: 0,
        createdAt: 1_755_000_000,
        updatedAt: 1_755_000_000,
      },
    ];
    mocks.controller = record;
    renderPanel();
    expect(screen.getByRole("button", { name: /mark ready/i })).toBeDisabled();
  });

  it("shows the empty assessment state instead of another garden's records", () => {
    mocks.controller = controller({
      commitment: { requiresAssessment: true },
      can: can({ attachAssessment: true, cancel: true }),
      assessments: [],
    });
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /attach assessment/i }));
    expect(screen.getByTestId("attach-assessment-empty")).toBeInTheDocument();
  });

  it("shows the not-found cast with retry and a way back to the pool", () => {
    const refetch = vi.fn();
    mocks.controller = controller({ commitment: null, detail: null, notFound: true, refetch });
    renderPanel();
    expect(screen.getByText(/couldn.t be loaded/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^retry$/i }));
    expect(refetch).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /back to pool/i }));
    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.stringMatching(/^\/garden\/pool\?gardenId=/)
    );
  });

  // PRD-1648: a refetch that failed after a payout went out replaced the read promise with
  // "couldn't be loaded" until the steward refreshed the page.
  it("keeps a read promise on screen with a refresh note when a refresh fails", () => {
    const refetch = vi.fn();
    mocks.controller = controller({ refreshFailed: true, readAt: 1_771_800_000_000, refetch });
    renderPanel();
    expect(screen.queryByText(/couldn.t be loaded/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("pool-refresh-alert")).toHaveTextContent(
      /Couldn.t refresh this promise\. Showing what was read at .+\. It tries again on its own\./
    );
    fireEvent.click(screen.getByRole("button", { name: "Read Again" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("says a first read failed rather than calling the link stale", () => {
    const refetch = vi.fn();
    mocks.controller = controller({ commitment: null, detail: null, isError: true, refetch });
    renderPanel();
    expect(screen.getByText(/couldn.t reach the promise.s records/i)).toBeInTheDocument();
    expect(screen.queryByText(/link is stale/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^retry$/i }));
    expect(refetch).toHaveBeenCalled();
  });

  it("names the fulfilled path and reason once confirmed", () => {
    mocks.controller = controller({
      commitment: {
        onchainState: "FULFILLED",
        state: "FULFILLED",
        derivedState: "FULFILLED",
        confirmationPath: "PROTOCOL_FALLBACK",
        fallbackReason: "no eligible local confirmer",
        fulfilledBy: TAKER,
      },
    });
    renderPanel();
    expect(screen.getByText(/green goods team \(fallback\)/i)).toBeInTheDocument();
    expect(screen.getByText(/no eligible local confirmer/i)).toBeInTheDocument();
  });

  it("shows the not-found cast for a malformed route id rather than failing to render", () => {
    renderPanel("not-a-number");
    expect(screen.getByText(/couldn.t be loaded/i)).toBeInTheDocument();
    expect(screen.queryByTestId("commitment-acts")).not.toBeInTheDocument();
  });

  it("offers Seed Another Like This to the pool's steward, and only where a seeding wizard exists", () => {
    const onSeedAnother = vi.fn();
    const withWizard = (
      <CommitmentDialogPanel
        chainId={42161}
        garden={GARDEN}
        commitmentId="9"
        tone="garden"
        onSeedAnother={onSeedAnother}
      />
    );

    const steward = renderWithProviders(withWizard);
    fireEvent.click(screen.getByRole("button", { name: "Seed Another Like This" }));
    expect(onSeedAnother).toHaveBeenCalledWith("9");
    steward.unmount();

    // A reader who may not seed this pool is not offered the way in.
    mocks.controller = controller({ isLocalSteward: false });
    const reader = renderWithProviders(withWizard);
    expect(screen.queryByRole("button", { name: "Seed Another Like This" })).toBeNull();
    reader.unmount();

    // Review's Confirm stage renders this panel with no wizard beside it.
    mocks.controller = controller();
    renderPanel();
    expect(screen.queryByRole("button", { name: "Seed Another Like This" })).toBeNull();
  });

  it("names an unavailable chain and offers no retry that cannot run", () => {
    mocks.controller = controller({
      commitment: null,
      detail: null,
      unavailable: true,
      availability: {
        status: "unavailable",
        reason: "not-integrated",
        capability: availableCapability,
      },
    });
    renderPanel();
    expect(screen.getByText(/isn't switched on in the Hub yet/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^retry$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /back to pool/i })).toBeInTheDocument();
  });

  it("drops the picked resolution when the panel switches to another commitment", async () => {
    mocks.controller = controller({
      commitment: {
        onchainState: "DISPUTED",
        state: "DISPUTED",
        derivedState: "DISPUTED",
        preDisputeState: "READY_FOR_CONFIRMATION",
      },
      can: can({ resolveDispute: true, resolveFulfilled: true }),
    });
    const { rerender } = renderPanel("9");
    fireEvent.click(screen.getByRole("button", { name: /^resolve/i }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /resolve the dispute/i })).getByRole("radio", {
        name: /^kept/i,
      })
    );

    // The next record is one this steward may not mark kept, so a carried-over
    // FULFILLED would submit an outcome its own dialog refuses to offer.
    mocks.controller!.can = can({
      resolveDispute: true,
      resolveFulfilled: false,
    });
    rerender(panel("10"));
    expect(screen.queryByRole("dialog", { name: /resolve the dispute/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^resolve/i }));
    const dialog = screen.getByRole("dialog", { name: /resolve the dispute/i });
    expect(within(dialog).queryByRole("radio", { name: /^kept/i })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /^resolve$/i }));
    const acts = mocks.controller!.acts;
    await waitFor(() =>
      expect(acts.resolveDispute).toHaveBeenCalledWith("RESTORE_PREVIOUS", "because")
    );
  });

  it("drops the picked assessment when the panel switches to another commitment", () => {
    mocks.controller = controller({
      commitment: { requiresAssessment: true },
      can: can({ attachAssessment: true }),
      assessments: [
        {
          id: "0xaaa",
          authorAddress: CREATOR,
          gardenAddress: GARDEN,
          title: "Soil check",
          description: "Check the garden soil",
          assessmentConfigCID: "bafy-soil-check",
          domain: 0,
          startDate: null,
          endDate: null,
          location: "Rocinha",
          createdAt: 1_755_000_000,
        },
      ],
    });
    const { rerender } = renderPanel("9");
    const open = () => fireEvent.click(screen.getByRole("button", { name: /attach assessment/i }));

    open();
    fireEvent.click(screen.getByRole("radio", { name: /soil check/i }));
    expect(screen.getByRole("button", { name: /^attach$/i })).toBeEnabled();

    rerender(panel("10"));
    open();
    // A record in another provider garden must not inherit this pick.
    expect(screen.getByRole("button", { name: /^attach$/i })).toBeDisabled();
  });
});
