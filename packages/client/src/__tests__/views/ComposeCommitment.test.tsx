/**
 * ComposeCommitment — making a commitment.
 *
 * What matters here is that a member cannot place something nobody could
 * recognise, that garden work carries the actions it names in the order they
 * were named, that the last screen says what placing it does to other people
 * rather than reading the form back, that a draft survives leaving, and that
 * the whole thing works with no signal.
 *
 * @vitest-environment happy-dom
 */

import { useDashboardNavigation } from "@green-goods/shared/hooks/client-ui/useDashboardNavigation";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen, within } from "../test-utils";

const VIEWER = "0x1111111111111111111111111111111111111111" as const;
const GARDEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;

const mockUseOffline = vi.fn();
const mockUsePools = vi.fn();
const mockUseCycles = vi.fn();
const mockUseActions = vi.fn();
const mockEnqueue = vi.fn();
const mockUseCommitment = vi.fn();
/** Whether placing asks the reader's own wallet to send, as a wallet sign-in does. */
const mockSendsFromTap = vi.fn(() => false);

// Live now: the rail hides actions outside their window, because Work is
// refused there and a commitment kept by such an action could never be kept.
// Action times are milliseconds, as getActions stores them.
const NOW = Date.now();
const DAY_MS = 24 * 60 * 60 * 1000;
const LIVE = { startTime: NOW - DAY_MS, endTime: NOW + DAY_MS };
const ACTIONS = [
  { id: "42161-44", title: "Prune", domain: "AGRO", media: [], description: "", ...LIVE },
  { id: "42161-45", title: "Plant", domain: "AGRO", media: [], description: "", ...LIVE },
  { id: "42161-0", title: "Water", domain: "AGRO", media: [], description: "", ...LIVE },
  // Expired: registered, but no Work can be submitted for it any more.
  {
    id: "42161-99",
    title: "Harvest",
    domain: "AGRO",
    media: [],
    description: "",
    startTime: NOW - 2 * DAY_MS,
    endTime: NOW - DAY_MS,
  },
];

vi.mock("@green-goods/shared/config/default-chain", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    DEFAULT_CHAIN_ID: 42161,
  };
});

vi.mock("@green-goods/shared/hooks/app/useOffline", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useOffline: () => mockUseOffline(),
  };
});

vi.mock("@green-goods/shared/hooks/app/useOnlineStatus", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useOnlineStatus: () => mockUseOffline().isOnline,
  };
});

// The view imports one public controller. These reader-edge mocks keep that
// controller real while replacing only its external data sources.
vi.mock("@green-goods/shared/hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => VIEWER,
}));

vi.mock("@green-goods/shared/hooks/commitment-pooling/useCommitmentPooling", () => ({
  useCommitmentPools: () => mockUsePools(),
  useCommitmentCycles: () => mockUseCycles(),
  useCommitment: () => mockUseCommitment(),
}));

vi.mock("@green-goods/shared/hooks/commitment-pooling/useCommitmentCycleNames", () => ({
  useCommitmentCycleNames: () => ({ byCycleId: new Map(), isLoading: false }),
}));

vi.mock("@green-goods/shared/hooks/commitment-pooling/useCommitmentJobs", () => ({
  useCommitmentJobs: () => ({
    enqueue: mockEnqueue,
    isPending: false,
    error: null,
    sendsFromTap: mockSendsFromTap(),
    viewer: VIEWER,
  }),
}));

vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", () => ({
  useActions: () => mockUseActions(),
  useGardens: () => ({ data: [{ id: GARDEN, name: "Rocinha Community Garden" }] }),
}));

// An action the list doesn't hold is read by its id; here that read never answers.
vi.mock("@green-goods/shared/hooks/action/useAction", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/hooks/action/useAction")>()),
  useActionsByUID: () => [],
}));

vi.mock("@green-goods/shared/hooks/roles/useHasRole", () => ({
  useHasRole: () => ({ hasRole: false, isLoading: false }),
}));

const { ComposeCommitment } = await import("../../views/Home/Garden/Compose");
const { commitmentComposerDraftKey, useCommitmentComposerDraftStore } = await import(
  "@green-goods/shared/stores/useCommitmentComposerDraftStore"
);

const render = (direction: string | null = "offer", from?: string) =>
  renderWithProviders(
    <MemoryRouter
      initialEntries={[
        direction
          ? `/home/${GARDEN}/commitments/new?direction=${direction}${from ? `&from=${from}` : ""}`
          : `/home/${GARDEN}/commitments/new`,
      ]}
    >
      {/* Nested like the app router: the composer is a child of the garden,
        so a route-relative ".." lands on the garden, not on the root. */}
      <Routes>
        <Route path="/home/:id" element={<Outlet />}>
          <Route index element={<p>Back on the pool</p>} />
          <Route path="commitments/new" element={<ComposeCommitment />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );

const next = () => screen.getByRole("button", { name: "Next" });

/** The review holds its act until its end has been seen; the test setup's
 * IntersectionObserver never reports, so reading to the end is explicit. */
async function place(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole("button", { name: "Read to the end" }));
  await user.click(screen.getByRole("button", { name }));
}

/** A ride request, named and counted, on the step that asks who can take it up. */
async function walkRequestToWhoCanTakeItUp(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Name it"), "Ride to the market");
  await user.click(next());
  await user.click(screen.getByRole("button", { name: "rides" }));
}

/** The review's answer to who can take it up. */
function reviewedWhoCanTakeItUp() {
  const row = screen
    .getByText("Who can take this up")
    .closest<HTMLElement>('[data-component="FactRow"]');
  if (!row) throw new Error("The review has no row for who can take it up");
  return within(row).getByRole("definition");
}

/** A service offer, named and counted, through to the review. */
async function walkServiceToReview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /A service/ }));
  await user.type(screen.getByLabelText("Name it"), "Compost workshop");
  await user.click(next());
  await user.click(screen.getByRole("button", { name: "sessions" }));
  await user.click(screen.getByRole("button", { name: "3" }));
  await user.click(next());
  await user.click(next());
}

describe("ComposeCommitment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useCommitmentComposerDraftStore.setState({ drafts: {} });
    mockUseOffline.mockReturnValue({ isOnline: true });
    mockSendsFromTap.mockReturnValue(false);
    mockUsePools.mockReturnValue({
      pools: [{ poolId: 7n, openSeasonCycleId: null, state: "OPEN", poolType: "GARDEN" }],
    });
    mockUseCycles.mockReturnValue({ cycles: [] });
    mockUseActions.mockReturnValue({ data: ACTIONS });
    mockUseCommitment.mockReturnValue({ detail: null });
    mockEnqueue.mockResolvedValue("job-1");
  });

  it("takes its direction from the door that opened it, and never asks again", () => {
    render("offer");
    expect(screen.getByText("Make an offer")).toBeInTheDocument();
    expect(screen.getByText("What are you offering?")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Offering something/ })).not.toBeInTheDocument();
  });

  it("opens on the reader's own earlier commitment when the link names one", async () => {
    const earlier = {
      poolId: 7n,
      creator: VIEWER,
      direction: "OFFER",
      commitmentType: "SUPPORT_SERVICE",
      unitLabel: "sessions",
      targetUnits: 3n,
      claimMode: "OPEN",
      contributorPolicy: "OPEN",
      confirmers: [],
      metadataCID: null,
    };
    mockUseCommitment.mockReturnValue({ detail: { commitment: earlier, requirements: [] } });
    const user = userEvent.setup();
    render("offer", "9");

    // The kind it was made with is already chosen, so the next beat is its count.
    await user.type(screen.getByLabelText("Name it"), "Compost workshop");
    await user.click(next());
    expect(screen.getByRole("button", { name: "sessions" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("says to shorten a unit copied from an older commitment, written before the limit", async () => {
    mockUseCommitment.mockReturnValue({
      detail: {
        commitment: {
          poolId: 7n,
          creator: VIEWER,
          direction: "OFFER",
          commitmentType: "SUPPORT_SERVICE",
          // 32 characters: the composer allowed 40 before the 24-character limit.
          unitLabel: "full-day workshops in the garden",
          targetUnits: 3n,
          claimMode: "OPEN",
          contributorPolicy: "OPEN",
          confirmers: [],
          metadataCID: null,
        },
        requirements: [],
      },
    });
    const user = userEvent.setup();
    render("offer", "9");

    await user.type(screen.getByLabelText("Name it"), "Compost workshop");
    await user.click(next());
    expect(next()).toBeDisabled();
    expect(screen.getByText("Shorten the label to 24 characters or fewer.")).toBeInTheDocument();
  });

  it("leaves the flow when no door opened it, rather than guessing a direction", () => {
    render(null);
    expect(screen.getByText("Back on the pool")).toBeInTheDocument();
  });

  it("offers the two kinds as equal cards, and garden work asks for its unit", async () => {
    const user = userEvent.setup();
    render("offer");

    expect(screen.getByRole("button", { name: /Garden work/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await user.type(screen.getByLabelText("Name it"), "Prune the north beds");
    await user.click(next());

    expect(screen.getByRole("heading", { name: "How much?" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("buckets")).toHaveValue("hours");
    expect(screen.getByRole("button", { name: "sessions" })).toBeInTheDocument();
    expect(screen.getByText("What has to be approved")).toBeInTheDocument();
  });

  it("offers only actions that can take work now", async () => {
    const user = userEvent.setup();
    render("offer");
    await user.type(screen.getByLabelText("Name it"), "Prune the north beds");
    await user.click(next());

    expect(screen.getByRole("button", { name: /Prune/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Harvest/ })).not.toBeInTheDocument();
  });

  it("will not let garden work continue without an action, and says so", async () => {
    const user = userEvent.setup();
    render("offer");
    await user.type(screen.getByLabelText("Name it"), "Prune the north beds");
    await user.click(next());

    expect(next()).toBeDisabled();
    expect(screen.getByText("Add at least one action.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Prune/ }));
    expect(next()).toBeEnabled();
  });

  it("carries every action row in the order it was chosen, with its count, and no tags", async () => {
    const user = userEvent.setup();
    render("offer");
    await user.type(screen.getByLabelText("Name it"), "Prune the north beds");
    await user.click(next());
    await user.click(screen.getByRole("button", { name: /Prune/ }));
    await user.click(screen.getByRole("button", { name: /Water/ }));
    const unit = screen.getByPlaceholderText("buckets");
    await user.clear(unit);
    await user.type(unit, "buckets");
    // Water is action UID 0: a real action, never a sentinel.
    const rows = screen.getByRole("list", { name: "Chosen actions" });
    await user.click(within(rows).getAllByRole("button", { name: "× 4" })[1]!);
    await user.click(next());
    await user.click(next());
    await place(user, "Make This Offer");

    const call = mockEnqueue.mock.calls[0]?.[0] as {
      payload: {
        commitmentType: number;
        unitLabel: string;
        requirements: { actionUID: bigint; requiredCount: number }[];
        domainTags: number[];
      };
    };
    expect(call.payload.commitmentType).toBe(0);
    expect(call.payload.unitLabel).toBe("buckets");
    expect(call.payload.requirements).toEqual([
      { actionUID: 44n, requiredCount: 1 },
      { actionUID: 0n, requiredCount: 4 },
    ]);
    expect(call.payload.domainTags).toEqual([]);
  });

  it("refuses a row with a count under one and keeps the member's entries", async () => {
    const user = userEvent.setup();
    render("offer");
    await user.type(screen.getByLabelText("Name it"), "Prune the north beds");
    await user.click(next());
    await user.click(screen.getByRole("button", { name: /Prune/ }));
    const count = screen.getByLabelText("How many approved Prune submissions");
    await user.clear(count);
    await user.type(count, "0");

    expect(screen.getByRole("alert")).toHaveTextContent(/count of 1 or more/i);
    expect(next()).toBeDisabled();
    expect(screen.getByText("Give each action a count of 1 or more.")).toBeInTheDocument();
  });

  it("will not let a member place something nobody could recognise", async () => {
    const user = userEvent.setup();
    render("offer");

    // The name is what neighbours see in the pool; without it the row can only
    // describe the record back to them.
    expect(next()).toBeDisabled();
    expect(screen.getByText(/Give it a name/i)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Name it"), "Compost workshop");
    expect(next()).toBeEnabled();
  });

  it("asks a requester who may take it up, and maps that onto the claim mode", async () => {
    const user = userEvent.setup();
    render("request");

    expect(screen.getByText("Make a request")).toBeInTheDocument();
    expect(screen.getByText("What are you asking for?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Help or a service/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await walkRequestToWhoCanTakeItUp(user);
    // Open is the default; the stewards' choice is the asker's opt-in (DL-131).
    const open = screen.getByRole("radio", { name: /Any neighbor in this garden/ });
    const gated = screen.getByRole("radio", { name: /A neighbor your stewards choose/ });
    expect(open).toBeChecked();
    expect(gated).not.toBeChecked();
    await user.click(gated);
    await user.click(next());
    await user.click(next());
    expect(reviewedWhoCanTakeItUp()).toHaveTextContent("A neighbor your stewards choose");
    await place(user, "Make This Request");

    // Placed approval-gated, taking it up records a pending claim for the
    // stewards to decide rather than accepting it (ClaimsLib.requestClaim).
    const call = mockEnqueue.mock.calls[0]?.[0] as {
      payload: { direction: number; claimMode: number; commitmentType: number };
    };
    expect(call.payload.direction).toBe(1);
    expect(call.payload.claimMode).toBe(1);
    expect(call.payload.commitmentType).toBe(1);
  });

  it("leaves a request open to any neighbor unless the asker opts in", async () => {
    const user = userEvent.setup();
    render("request");

    await walkRequestToWhoCanTakeItUp(user);
    await user.click(next());
    await user.click(next());
    expect(reviewedWhoCanTakeItUp()).toHaveTextContent("Any neighbor in this garden");
    await place(user, "Make This Request");

    const call = mockEnqueue.mock.calls[0]?.[0] as { payload: { claimMode: number } };
    expect(call.payload.claimMode).toBe(0);
  });

  it("offers the open season and keeps running on its own as a choice", async () => {
    // The contract takes cycleId 0 whatever is open, so one open cycle is a
    // choice between that cycle and none; the default is never rewritten.
    const user = userEvent.setup();
    mockUseCycles.mockReturnValue({
      cycles: [
        { id: "42161-8", cycleId: 8n, cycleType: "SEASON", state: "OPEN", metadataCID: null },
      ],
    });
    render("offer");

    // Running on its own stays the default; the season card is one tap.
    expect(screen.getByRole("button", { name: /On its own/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await user.click(screen.getByRole("button", { name: "Season" }));

    await user.type(screen.getByLabelText("Name it"), "Prune the north beds");
    await user.click(next());
    await user.click(screen.getByRole("button", { name: /Prune/ }));
    await user.click(next());
    await user.click(next());
    await place(user, "Make This Offer");
    expect(
      (mockEnqueue.mock.calls[0]?.[0] as { payload: { cycleId: bigint } }).payload.cycleId
    ).toBe(8n);
  });

  it("places a commitment that runs on its own while a season is open", async () => {
    const user = userEvent.setup();
    mockUseCycles.mockReturnValue({
      cycles: [
        { id: "42161-8", cycleId: 8n, cycleType: "SEASON", state: "OPEN", metadataCID: null },
      ],
    });
    render("offer");

    await user.type(screen.getByLabelText("Name it"), "Prune the north beds");
    await user.click(next());
    await user.click(screen.getByRole("button", { name: /Prune/ }));
    await user.click(next());
    await user.click(next());
    await place(user, "Make This Offer");
    expect(
      (mockEnqueue.mock.calls[0]?.[0] as { payload: { cycleId: bigint } }).payload.cycleId
    ).toBe(0n);
  });

  it("lets the member choose between an open season and an open campaign", async () => {
    const user = userEvent.setup();
    mockUseCycles.mockReturnValue({
      cycles: [
        { id: "42161-9", cycleId: 9n, cycleType: "CAMPAIGN", state: "OPEN", metadataCID: null },
        { id: "42161-8", cycleId: 8n, cycleType: "SEASON", state: "OPEN", metadataCID: null },
      ],
    });
    render("offer");

    const where = screen.getByRole("group", { name: "Where it runs" });
    // Nothing is bound for the member: running on its own stays the default.
    // The season leads the list, the campaign follows, and none comes last.
    const cards = within(where).getAllByRole("button");
    expect(cards.map((card) => card.textContent)).toEqual([
      "Season",
      "Campaign",
      "On its own, outside any season or campaign",
    ]);
    expect(cards[2]).toHaveAttribute("aria-pressed", "true");
    await user.click(cards[1]!);
    expect(cards[1]).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the note and links as the commitment's own words, under the schema's names", async () => {
    const user = userEvent.setup();
    render("offer");
    await user.click(screen.getByRole("button", { name: /A service/ }));
    await user.type(screen.getByLabelText("Name it"), "Compost workshop");
    await user.click(next());
    await user.click(screen.getByRole("button", { name: "sessions" }));
    await user.click(next());
    await user.type(screen.getByLabelText("Add any detail (optional)"), "Bring gloves");
    await user.type(screen.getByLabelText("Add a link"), "https://example.org/plan");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(next());
    await place(user, "Make This Offer");

    const call = mockEnqueue.mock.calls[0]?.[0] as {
      payload: { metadataCID: string; metadata: Record<string, unknown> };
    };
    expect(call.payload.metadataCID).toBe("");
    expect(call.payload.metadata).toEqual({
      version: 1,
      title: "Compost workshop",
      note: "Bring gloves",
      links: [{ url: "https://example.org/plan" }],
    });
  });

  it("says what placing it does to other people, not what was typed", async () => {
    const user = userEvent.setup();
    render("offer");
    await walkServiceToReview(user);

    expect(screen.getByText("Before you place this")).toBeInTheDocument();
    expect(screen.getByText(/you can no longer withdraw it/i)).toBeInTheDocument();
    expect(screen.getByText(/Whoever takes it up confirms it/)).toBeInTheDocument();
  });

  it("holds the act until the end of the review has been seen", async () => {
    const user = userEvent.setup();
    // The real gate: nothing is sent from the top of the review.
    let observed = false;
    class FakeObserver {
      root = null;
      rootMargin = "";
      thresholds = [];
      observe() {
        observed = true;
      }
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    try {
      render("offer");
      await walkServiceToReview(user);

      expect(observed).toBe(true);
      expect(screen.getByRole("button", { name: "Make This Offer" })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "Read to the end" }));
      expect(screen.getByRole("button", { name: "Make This Offer" })).toBeEnabled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("warns that it will wait when the phone has no signal", async () => {
    const user = userEvent.setup();
    mockUseOffline.mockReturnValue({ isOnline: false });
    render("offer");
    await walkServiceToReview(user);

    expect(screen.getByText(/will wait on your phone/i)).toBeInTheDocument();
  });

  it("tells a wallet reader that placing asks their wallet, and never that it sends itself", async () => {
    const user = userEvent.setup();
    mockSendsFromTap.mockReturnValue(true);
    mockUseOffline.mockReturnValue({ isOnline: false });
    render("offer");
    await walkServiceToReview(user);

    expect(screen.getByText(/asks your wallet to send the promise/i)).toBeInTheDocument();
    expect(screen.getByText(/until you are back to send it/i)).toBeInTheDocument();
    expect(screen.queryByText(/It sends when connected/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/send itself/i)).not.toBeInTheDocument();

    await place(user, "Make This Offer");
    expect(
      await screen.findByText(/Send it from Promises when you are back online/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/sends itself/i)).not.toBeInTheDocument();
  });

  it("refuses to place into a garden with no pool", async () => {
    const user = userEvent.setup();
    mockUsePools.mockReturnValue({ pools: [] });
    render("offer");
    await walkServiceToReview(user);

    expect(screen.getByText(/no pool to place it in yet/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make This Offer" })).toBeDisabled();
  });

  it("holds placement while the pool is paused, whatever route led here", async () => {
    // The doors already hide on a paused pool; a deep link, a bookmark or a
    // form left open while the pool paused do not pass through them. The
    // contract refuses the creation (PoolNotInState), so the button does first.
    const user = userEvent.setup();
    mockUsePools.mockReturnValue({
      pools: [{ poolId: 7n, openSeasonCycleId: null, state: "PAUSED", poolType: "GARDEN" }],
    });
    render("offer");
    await walkServiceToReview(user);

    expect(screen.getByRole("button", { name: "Make This Offer" })).toBeDisabled();
    expect(mockEnqueue).not.toHaveBeenCalled();
  });

  it("queues the commitment with the member's own words attached", async () => {
    const user = userEvent.setup();
    render("offer");
    await walkServiceToReview(user);
    await place(user, "Make This Offer");

    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    const call = mockEnqueue.mock.calls[0]?.[0] as {
      act: string;
      payload: {
        metadataCID: string;
        metadata: { title: string };
        unitLabel: string;
        targetUnits: bigint;
        direction: number;
        commitmentType: number;
      };
    };
    expect(call.act).toBe("create");
    expect(call.payload.metadata.title).toBe("Compost workshop");
    expect(call.payload.metadataCID).toBe("");
    expect(call.payload.unitLabel).toBe("sessions");
    expect(call.payload.targetUnits).toBe(3n);
    expect(call.payload.direction).toBe(0);
    expect(call.payload.commitmentType).toBe(1);
  });

  it("returns to Home when Home's + opened it, by Done and by Back (DL-181)", async () => {
    const user = userEvent.setup();
    function Home() {
      const dashboardNavigation = useDashboardNavigation();
      return (
        <button
          type="button"
          onClick={() =>
            dashboardNavigation.open(`/home/${GARDEN}/commitments/new?direction=offer`)
          }
        >
          Offer or Request
        </button>
      );
    }
    renderWithProviders(
      <MemoryRouter initialEntries={["/home"]}>
        <Routes>
          <Route path="/home" element={<Home />} />
          <Route path="/home/:id" element={<Outlet />}>
            <Route index element={<p>Back on the pool</p>} />
            <Route path="commitments/new" element={<ComposeCommitment />} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    const fromHome = () => user.click(screen.getByRole("button", { name: "Offer or Request" }));

    await fromHome();
    await walkServiceToReview(user);
    await place(user, "Make This Offer");
    await user.click(await screen.findByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: "Offer or Request" })).toBeInTheDocument();

    await fromHome();
    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(screen.getByRole("button", { name: "Offer or Request" })).toBeInTheDocument();
    expect(screen.queryByText("Back on the pool")).not.toBeInTheDocument();
  });

  it("tells a member on a dead connection that it is saved, not sent", async () => {
    const user = userEvent.setup();
    mockUseOffline.mockReturnValue({ isOnline: false });
    render("offer");
    await walkServiceToReview(user);
    await place(user, "Make This Offer");

    expect(await screen.findByText(/is saved on this phone/)).toBeInTheDocument();
  });

  it("stays on the review when the commitment could not be queued", async () => {
    const user = userEvent.setup();
    mockEnqueue.mockRejectedValue(new Error("no sender"));
    render("offer");
    await walkServiceToReview(user);
    await place(user, "Make This Offer");

    // A failed enqueue must not read as success; the member keeps their draft.
    expect(screen.queryByText(/is on its way/)).not.toBeInTheDocument();
    expect(screen.getByText("Before you place this")).toBeInTheDocument();
  });

  it("keeps what was typed on this device, and offers to resume it", async () => {
    const user = userEvent.setup();
    const first = render("offer");
    await user.type(screen.getByLabelText("Name it"), "Prune the north beds");

    const stored = Object.values(useCommitmentComposerDraftStore.getState().drafts);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.values.title).toBe("Prune the north beds");
    const clientId = stored[0]?.clientCommitmentId;
    first.unmount();

    render("offer");
    expect(screen.getByText("Resume Your Draft?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Resume Draft" }));
    expect(screen.getByLabelText("Name it")).toHaveValue("Prune the north beds");
    // The same creation identity: a resumed draft never mints a second commitment.
    expect(
      Object.values(useCommitmentComposerDraftStore.getState().drafts)[0]?.clientCommitmentId
    ).toBe(clientId);
  });

  it("starts fresh when asked, and forgets the old draft", async () => {
    const user = userEvent.setup();
    const first = render("offer");
    await user.type(screen.getByLabelText("Name it"), "Prune the north beds");
    first.unmount();

    render("offer");
    await user.click(screen.getByRole("button", { name: "Start Fresh" }));
    expect(screen.getByLabelText("Name it")).toHaveValue("");
    expect(Object.keys(useCommitmentComposerDraftStore.getState().drafts)).toHaveLength(0);
  });

  it("keeps a resumed action that has closed on the list, and holds the step until it goes", async () => {
    // Saved while Harvest could still take work; its window has since ended.
    useCommitmentComposerDraftStore.getState().saveDraft(
      commitmentComposerDraftKey({
        chainId: 42161,
        viewer: VIEWER,
        garden: GARDEN,
        direction: "OFFER",
      }),
      {
        values: {
          title: "Harvest the north beds",
          kind: "GARDEN_WORK",
          requirements: [{ actionUID: "99", requiredCount: 1 }],
        },
        clientCommitmentId: "draft-harvest",
      },
      NOW - 2 * DAY_MS
    );
    const user = userEvent.setup();
    render("offer");
    await user.click(screen.getByRole("button", { name: "Resume Draft" }));
    await user.click(next());

    const rows = screen.getByRole("list", { name: "Chosen actions" });
    expect(within(rows).getByText("Closed")).toBeInTheDocument();
    expect(
      screen.getByText("Harvest has closed and can't take work any more. Remove it to continue.")
    ).toBeInTheDocument();
    expect(next()).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Remove Harvest" }));
    await user.click(screen.getByRole("button", { name: /Prune/ }));
    expect(next()).toBeEnabled();
  });

  it("marks a resumed action it can't find, and holds the step until it goes", async () => {
    // Saved from a list that held this action; the list now doesn't, and its window can't be read.
    useCommitmentComposerDraftStore.getState().saveDraft(
      commitmentComposerDraftKey({
        chainId: 42161,
        viewer: VIEWER,
        garden: GARDEN,
        direction: "OFFER",
      }),
      {
        values: {
          title: "Mulch the north beds",
          kind: "GARDEN_WORK",
          requirements: [{ actionUID: "77", requiredCount: 1 }],
        },
        clientCommitmentId: "draft-mulch",
      },
      NOW - DAY_MS
    );
    const user = userEvent.setup();
    render("offer");
    await user.click(screen.getByRole("button", { name: "Resume Draft" }));
    await user.click(next());

    const rows = screen.getByRole("list", { name: "Chosen actions" });
    expect(within(rows).getByText("Not checked yet")).toBeInTheDocument();
    expect(
      screen.getByText(/We can't yet check that every action you chose still takes work/)
    ).toBeInTheDocument();
    expect(next()).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Remove #77" }));
    await user.click(screen.getByRole("button", { name: /Prune/ }));
    expect(next()).toBeEnabled();
  });

  it("forgets the draft once the commitment is placed", async () => {
    const user = userEvent.setup();
    render("offer");
    await walkServiceToReview(user);
    await place(user, "Make This Offer");
    expect(await screen.findByText(/is on its way/)).toBeInTheDocument();

    expect(Object.keys(useCommitmentComposerDraftStore.getState().drafts)).toHaveLength(0);
  });
});
