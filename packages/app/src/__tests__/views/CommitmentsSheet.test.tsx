/**
 * CommitmentsSheet Tests — the member's own commitments sheet.
 *
 * The state ladder is the point of most of these: an unreachable data layer,
 * an offline device and a genuinely empty garden must each say their own thing.
 * Telling someone they have no commitments when the app cannot see any is the
 * defect this file exists to prevent.
 *
 * @vitest-environment happy-dom
 */

import { commitmentFixture } from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { useState } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, fireEvent, renderWithProviders, screen, waitFor, within } from "../test-utils";
import { useUIStore } from "@green-goods/shared/stores/useUIStore";

/** Rows navigate into a commitment, so the sheet needs a router around it. */
const render = (ui: React.ReactElement) =>
  renderWithProviders(<MemoryRouter initialEntries={["/home"]}>{ui}</MemoryRouter>);

const mockNavigate = vi.fn();
/** Set by a test that walks the real routes rather than only recording where it would go. */
let navigatesForReal = false;

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    useNavigate: () => {
      const navigate = actual.useNavigate();
      return navigatesForReal ? navigate : mockNavigate;
    },
  };
});

const VIEWER = "0x1111111111111111111111111111111111111111" as const;
const OTHER = "0x2222222222222222222222222222222222222222" as const;
const GARDEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;

const mockUseCommitmentsInbox = vi.fn();
const mockUseCommitmentsToConfirm = vi.fn();
/** What each listed service offer's booking takes; the reads are proven in Shared. */
const mockUseServiceOfferLines = vi.fn();
/** Each listed booking's own read, keyed as the promise page reads it: nothing answered yet. */
const mockUseServiceAccessReads = vi.fn((keys: readonly unknown[], _options?: unknown) =>
  keys.map(() => ({ data: undefined }) as { data?: unknown })
);
const mockUseCommitmentCycles = vi.fn();
const mockUseOffline = vi.fn();
/** The garden the chip on Home has chosen; null before a member has one. */
let mockActiveGarden: { id: string; name: string } | null = null;
const mockInScope = (gardens: readonly (string | null | undefined)[]) =>
  !mockActiveGarden || gardens.some((garden) => garden?.toLowerCase() === mockActiveGarden?.id);

/** A season and a campaign in the garden's pool, as the rail reads them. */
function cycle(cycleId: bigint, cycleType: "SEASON" | "CAMPAIGN") {
  return {
    id: `42161-c${cycleId}`,
    cycleId,
    poolId: 7n,
    cycleType,
    state: "OPEN",
    startTime: null,
    endTime: null,
    liveCommitmentCount: 1n,
    commitmentsFulfilled: 0n,
    commitmentsDue: 1n,
  };
}
const CYCLE_NAMES = new Map([
  ["1", { status: "resolved", name: "Autumn Planting" }],
  ["2", { status: "resolved", name: "Seed Swap Weekend" }],
]);
const HUB_DAY = "Four-hour hub day";
const HUB_DAY_CID = "bafy-hub-day";
const HUB_DAY_METADATA = new Map([[HUB_DAY_CID, { version: 1, title: HUB_DAY }]]);
/** The promises' words as read so far. */
let mockMetadata = HUB_DAY_METADATA;

const AVAILABLE = { status: "available", capability: {} } as const;
const UNAVAILABLE = { status: "unavailable", reason: "not-integrated", capability: {} } as const;

function commitment(overrides: Record<string, unknown> = {}) {
  return {
    id: "42161-9",
    chainId: 42161,
    commitmentId: 9n,
    creationSeen: true,
    onchainState: "ACCEPTED",
    derivedState: "ACTIVE",
    state: "ACCEPTED",
    approvedUnits: 0n,
    evidenceCount: 0,
    cycleId: null,
    declaredUnitValue: null,
    declaredValueBasis: null,
    targetUnits: 3n,
    poolId: 7n,
    unitLabel: "hours",
    direction: "OFFER",
    confirmers: [],
    contributorCount: 1,
    contributorsFrozen: false,
    ...overrides,
  };
}

function inbox(overrides: Record<string, unknown> = {}) {
  return {
    live: [],
    settled: [],
    liveActCount: 0,
    settledActCount: 0,
    availability: AVAILABLE,
    isLoading: false,
    isError: false,
    failedJobCount: 0,
    failedCommitmentIds: new Set<string>(),
    unlistedFailureCount: 0,
    hasPendingCreate: false,
    queueUnavailable: false,
    refetch: vi.fn(),
    ...overrides,
  };
}

function toConfirm(overrides: Record<string, unknown> = {}) {
  return {
    groups: [],
    count: 0,
    isSteward: false,
    availability: AVAILABLE,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    ...overrides,
  };
}

vi.mock("@green-goods/shared/config/default-chain", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    DEFAULT_CHAIN_ID: 42161,
  };
});

vi.mock("@green-goods/shared/hooks/auth/usePrimaryAddress", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    usePrimaryAddress: () => VIEWER,
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useGardens: () => ({ data: [{ id: GARDEN, name: "Rocinha Community Garden" }] }),
  };
});

vi.mock("@green-goods/shared/hooks/app/useOnlineStatus", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useOnlineStatus: () => mockUseOffline().isOnline,
  };
});

/** Whether the reader sends queued promises themselves, as a wallet sign-in does. */
const mockSendsFromTap = vi.fn(() => false);
vi.mock("@green-goods/shared/hooks/commitment-pooling/useCommitmentJobs", () => ({
  useCommitmentJobs: () => ({ sendsFromTap: mockSendsFromTap() }),
}));

/**
 * The reader's take-up requests still waiting on a steward, as rows: answered and empty unless a
 * case says otherwise. Which requests are the reader's is proven in Shared.
 */
type WaitingRows = { rows: unknown[]; isLoading: boolean; isError: boolean; retry: () => void };
const mockUseWaitingTakeUps = vi.fn(
  (_input: unknown): WaitingRows => ({ rows: [], isLoading: false, isError: false, retry: vi.fn() })
);
/** The promises whose booking's escrow is still open: none unless a case says otherwise. */
const mockUseOpenVoucherBookings = vi.fn((_input: unknown): ReadonlySet<string> => new Set());
/** A take-up request of the reader's for this promise, waiting on the steward. */
const waitingRow = (offer: unknown) => ({ commitment: offer, seat: "bystander", needsYou: false });

vi.mock("@green-goods/shared/commitment-pooling", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/commitment-pooling")>()),
  useWaitingTakeUps: (input: unknown) => mockUseWaitingTakeUps(input),
  useCommitmentPools: () => ({ pools: [{ poolId: 7n, garden: GARDEN }] }),
  useCommitmentSeries: () => ({ series: [] }),
  useCommitmentCycles: (...args: unknown[]) => mockUseCommitmentCycles(...args),
  useCommitmentCycleNames: () => ({ byCycleId: CYCLE_NAMES, isLoading: false }),
  useCommitmentMetadata: () => ({ byCID: mockMetadata, isLoading: false }),
  useCommitmentsInbox: (...args: unknown[]) => mockUseCommitmentsInbox(...args),
  useCommitmentsToConfirm: (...args: unknown[]) => mockUseCommitmentsToConfirm(...args),
  useServiceOfferLines: (...args: unknown[]) => mockUseServiceOfferLines(...args),
  useServiceAccessReads: (keys: readonly unknown[], options?: unknown) =>
    mockUseServiceAccessReads(keys, options),
  useOpenVoucherBookings: (input: unknown) => mockUseOpenVoucherBookings(input),
}));

// The launcher reads the same two hooks from their own leaves.
vi.mock("@green-goods/shared/hooks/commitment-pooling/useCommitmentsInbox", () => ({
  useCommitmentsInbox: (...args: unknown[]) => mockUseCommitmentsInbox(...args),
}));
vi.mock("@green-goods/shared/hooks/commitment-pooling/useCommitmentsToConfirm", () => ({
  useCommitmentsToConfirm: (...args: unknown[]) => mockUseCommitmentsToConfirm(...args),
}));

// The scope rule is proven in Shared; here the active garden's own promises show.
vi.mock("@green-goods/shared/hooks/garden/useActiveGarden", () => ({
  useActiveGarden: () => ({
    gardenId: mockActiveGarden?.id ?? null,
    garden: mockActiveGarden,
    inScope: mockInScope,
  }),
}));

const delayedCount = vi.hoisted(() => vi.fn<() => void>());
vi.mock("../../views/Home/DeferredSurfaces", async (load) => ({
  ...(await load<typeof import("../../views/Home/DeferredSurfaces")>()),
  CommitmentsSheetCount: ({ onCount }: { onCount: (n: number) => void }) => {
    delayedCount();
    return <CommitmentsSheetCount onCount={onCount} />;
  },
}));

const { CommitmentsSheet } = await import("../../views/Home/CommitmentsSheet");
const { CommitmentsSheetCount } = await import("../../views/Home/CommitmentsSheet/Launcher");
const { CommitmentsSheetIcon, PromisesLauncher } = await import(
  "../../views/Home/CommitmentsSheet/Icon"
);

// The badge tests exercise the real count synchronously, without waiting for Home to go idle.
function CommitmentsSheetLauncher({ onClick }: { onClick: () => void }) {
  const [count, setCount] = useState(0);
  return (
    <>
      <CommitmentsSheetIcon onClick={onClick} actCount={count} />
      <CommitmentsSheetCount onCount={setCount} />
    </>
  );
}

describe("CommitmentsSheet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseOffline.mockReturnValue({ isOnline: true });
    mockSendsFromTap.mockReturnValue(false);
    mockUseCommitmentsInbox.mockReturnValue(inbox());
    mockUseCommitmentsToConfirm.mockReturnValue(toConfirm());
    mockUseCommitmentCycles.mockReturnValue({ cycles: [] });
    mockUseServiceOfferLines.mockReturnValue(new Map());
    mockUseServiceAccessReads.mockImplementation((keys: readonly unknown[]) =>
      keys.map(() => ({ data: undefined }))
    );
    mockUseWaitingTakeUps.mockReturnValue({
      rows: [],
      isLoading: false,
      isError: false,
      retry: vi.fn(),
    });
    mockUseOpenVoucherBookings.mockReturnValue(new Set());
    mockActiveGarden = null;
    navigatesForReal = false;
    mockMetadata = HUB_DAY_METADATA;
  });

  describe("identical open copies (DL-150)", () => {
    /** Ten offers of one hub day, as a garden's creator reads them. */
    const tenOffers = Array.from({ length: 10 }, (_, index) => ({
      commitment: commitmentFixture({
        id: `42161-${63 + index}`,
        commitmentId: BigInt(63 + index),
        poolId: 7n,
        creator: VIEWER,
        direction: "OFFER",
        onchainState: "OFFERED",
        derivedState: "OFFERED",
        metadataCID: HUB_DAY_CID,
      }),
      seat: "provider" as const,
      needsYou: false,
    }));
    const copiesSheet = () => screen.getByRole("dialog", { name: HUB_DAY });
    const copyRows = () =>
      within(copiesSheet()).getAllByRole("button", { name: new RegExp(HUB_DAY) });

    beforeEach(() => {
      mockUseCommitmentsInbox.mockReturnValue(inbox({ live: tenOffers }));
      // Each hub day is a service that takes one Tech and Sun voucher, and the reader holds two.
      mockUseServiceOfferLines.mockReturnValue(
        new Map(
          tenOffers.map((row) => [
            row.commitment.commitmentId.toString(),
            {
              promisedBy: "Tech and Sun",
              gender: "feminine",
              takes: { units: 1_000_000n, decimals: 6 },
              booking: { kind: "hold", held: 2_000_000n, decimals: 6 },
            },
          ])
        )
      );
    });

    it("lists ten as one row with a count that opens the ten, each into its own page", async () => {
      const user = userEvent.setup();
      render(<CommitmentsSheet isOpen onClose={vi.fn()} />);

      const fold = screen.getByRole("button", { name: /A group of 10 separate promises/ });
      expect(fold).toHaveTextContent(HUB_DAY);
      expect(fold).toHaveTextContent("Offered");
      // The price leads the line and the tile's number is still said in it, not only to screen
      // readers (DL-166); what the reader holds waits for the copies' own rows.
      const foldLine = fold.querySelector(".gg-item-row-details");
      expect(foldLine).toHaveTextContent("Takes 1 Tech and Sun voucher");
      expect(foldLine).toHaveTextContent("10 promises");
      expect(foldLine).not.toHaveTextContent("You hold");
      expect(screen.getAllByRole("button", { name: new RegExp(HUB_DAY) })).toHaveLength(1);
      await user.click(fold);

      expect(copiesSheet()).toHaveAccessibleDescription("A group of 10 separate promises");
      expect(copyRows()).toHaveLength(10);
      expect(copyRows()[0]).toHaveTextContent("Takes 1 Tech and Sun voucher");
      expect(copyRows()[0]).toHaveTextContent("You hold 2");
      await user.click(copyRows()[2] as HTMLElement);
      expect(mockNavigate).toHaveBeenCalledWith(
        `/home/${GARDEN}/commitments/65`,
        expect.objectContaining({ viewTransition: false })
      );
    });

    it("folds to its plain line when the copies' prices or bookings differ, each copy keeping its own", async () => {
      const user = userEvent.setup();
      const line = (units: bigint, booking: "hold" | "exchange") => ({
        promisedBy: "Tech and Sun",
        gender: "feminine",
        takes: { units, decimals: 6 },
        booking:
          booking === "hold"
            ? { kind: "hold", held: 2_000_000n, decimals: 6 }
            : { kind: "exchange" },
      });
      const lines = (of: (index: number) => ReturnType<typeof line>) =>
        new Map(tenOffers.map((row, index) => [row.commitment.commitmentId.toString(), of(index)]));
      // Prices differ: the fold says neither the first copy's price nor its booking.
      mockUseServiceOfferLines.mockReturnValue(
        lines((index) => line(index === 0 ? 1_000_000n : 2_000_000n, "hold"))
      );
      const view = render(<CommitmentsSheet isOpen onClose={vi.fn()} />);
      const fold = () => screen.getByRole("button", { name: /A group of 10 separate promises/ });
      const foldLine = () => fold().querySelector(".gg-item-row-details");
      expect(fold()).not.toHaveAttribute("data-service");
      expect(foldLine()).not.toHaveTextContent("Takes");
      expect(foldLine()).not.toHaveTextContent("You hold");
      expect(foldLine()).toHaveTextContent("10 promises");
      // The same price, but one copy the reader can book and the rest to exchange for: the same.
      mockUseServiceOfferLines.mockReturnValue(
        lines((index) => line(1_000_000n, index === 0 ? "hold" : "exchange"))
      );
      view.rerender(
        <MemoryRouter initialEntries={["/home"]}>
          <CommitmentsSheet isOpen onClose={vi.fn()} />
        </MemoryRouter>
      );
      expect(fold()).not.toHaveAttribute("data-service");
      expect(foldLine()).not.toHaveTextContent("You hold");
      expect(foldLine()).toHaveTextContent("10 promises");
      await user.click(fold());
      expect(copyRows()[0]).toHaveTextContent("Takes 1 Tech and Sun voucher");
      expect(copyRows()[0]).toHaveTextContent("You hold 2");
      expect(copyRows()[1]).toHaveTextContent("Exchange first");
    });

    it("keeps the list open when the copies' words arrive after it opened", async () => {
      const user = userEvent.setup();
      mockMetadata = new Map();
      const onClose = vi.fn();
      const view = render(<CommitmentsSheet isOpen onClose={onClose} />);
      await user.click(screen.getByRole("button", { name: /A group of 10 separate promises/ }));
      expect(screen.getByRole("dialog", { name: "A promise" })).toBeInTheDocument();

      // The words change what folds the copies, not which copies the reader opened.
      mockMetadata = HUB_DAY_METADATA;
      view.rerender(
        <MemoryRouter>
          <CommitmentsSheet isOpen onClose={onClose} />
        </MemoryRouter>
      );

      expect(copyRows()).toHaveLength(10);
    });

    it("reopens the list on top, with focus and Escape its own, on the way back from a copy", async () => {
      const user = userEvent.setup();
      navigatesForReal = true;
      function GoBack() {
        const navigate = useNavigate();
        return <button onClick={() => navigate(-1)}>Back from the page</button>;
      }
      renderWithProviders(
        <MemoryRouter initialEntries={["/home"]}>
          <CommitmentsSheet isOpen onClose={vi.fn()} />
          <GoBack />
        </MemoryRouter>
      );

      await user.click(screen.getByRole("button", { name: /A group of 10 separate promises/ }));
      await user.click(copyRows()[0] as HTMLElement);
      // The page covers both sheets.
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

      await user.click(screen.getByRole("button", { name: "Back from the page" }));

      const copies = await screen.findByRole("dialog", { name: HUB_DAY });
      expect(copies).toContainElement(document.activeElement as HTMLElement);
      expect(copies.dataset.entryMotion).toBe("instant");
      // The sheet under it is what's hidden from assistive tech, not the list.
      expect(screen.queryByRole("dialog", { name: "Your Promises" })).not.toBeInTheDocument();

      fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: HUB_DAY })).not.toBeInTheDocument()
      );
      expect(screen.getByRole("dialog", { name: "Your Promises" })).toBeInTheDocument();
    });
  });

  const settledBooking = (state: "FULFILLED" | "CANCELLED") =>
    commitmentFixture({
      id: "42161-70",
      commitmentId: 70n,
      poolId: 7n,
      creator: OTHER,
      counterparty: VIEWER,
      direction: "OFFER",
      claimMode: "APPROVAL_GATED",
      claimType: "INDIVIDUAL",
      onchainState: state,
      derivedState: state,
      metadataCID: HUB_DAY_CID,
    });

  const gardenClaim = (overrides: Record<string, unknown> = {}) => ({
    commitment: commitment({
      creator: OTHER,
      leadProvider: OTHER,
      counterparty: GARDEN,
      derivedState: "READY_FOR_CONFIRMATION",
      onchainState: "READY_FOR_CONFIRMATION",
      evidenceCount: 1,
      ...overrides,
    }),
    seat: "confirmer" as const,
    needsYou: true,
  });

  describe("in the active garden", () => {
    const row = (commitmentId: bigint, cycleId: bigint, unitLabel: string) => ({
      commitment: commitment({
        id: `42161-${commitmentId}`,
        commitmentId,
        cycleId,
        unitLabel,
      }),
      seat: "provider" as const,
      needsYou: false,
    });

    beforeEach(() => {
      mockActiveGarden = { id: GARDEN, name: "Rocinha Community Garden" };
    });

    it("names the garden under its title and reads only that garden's promises", () => {
      mockUseCommitmentsInbox.mockReturnValue(inbox({ live: [row(9n, 1n, "hours")] }));

      render(<CommitmentsSheet isOpen onClose={vi.fn()} />);

      // The garden line takes the description's place, so the header keeps its height.
      const sheet = screen.getByRole("dialog", { name: "Your Promises" });
      expect(sheet).toHaveAccessibleDescription("In Rocinha Community Garden");
      expect(screen.queryByText("Offered, asked for, taken up.")).not.toBeInTheDocument();
      // Both reads take the active garden's scope, so the tabs and the launcher agree.
      expect(mockUseCommitmentsInbox).toHaveBeenCalledWith(
        expect.objectContaining({ inScope: mockInScope })
      );
      expect(mockUseCommitmentsToConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ inScope: mockInScope })
      );
      // The header names the garden once; no group heading repeats it over the rows.
      expect(screen.getAllByText(/Rocinha Community Garden/)).toHaveLength(1);
      expect(screen.getByText("3 hours")).toBeInTheDocument();
    });

    it("carries the garden's seasons and campaigns at its top, each filtering the list", async () => {
      const user = userEvent.setup();
      mockUseCommitmentCycles.mockReturnValue({
        cycles: [cycle(1n, "SEASON"), cycle(2n, "CAMPAIGN")],
      });
      mockUseCommitmentsInbox.mockReturnValue(
        inbox({ live: [row(9n, 1n, "hours"), row(10n, 2n, "rides")] })
      );

      render(<CommitmentsSheet isOpen onClose={vi.fn()} />);

      // The rail reads the active garden's pool, as its Pool tab did.
      expect(mockUseCommitmentCycles).toHaveBeenCalledWith(
        expect.objectContaining({ poolId: 7n }),
        expect.anything()
      );
      const rail = screen.getByRole("group", { name: "Seasons and campaigns" });
      await user.click(
        within(rail).getByRole("button", { name: "Show promises in Autumn Planting" })
      );
      expect(screen.getByText("3 hours")).toBeInTheDocument();
      expect(screen.queryByText("3 rides")).not.toBeInTheDocument();

      // Tapped again, the card shows every promise.
      await user.click(
        within(rail).getByRole("button", { name: "Showing Autumn Planting. Show all promises" })
      );
      expect(screen.getByText("3 rides")).toBeInTheDocument();

      // Its ⓘ opens the details, whose Show Its Promises filters the sheet.
      await user.click(screen.getByRole("button", { name: "About Seed Swap Weekend" }));
      const details = screen.getByRole("dialog", { name: "Seed Swap Weekend" });
      await user.click(within(details).getByRole("button", { name: "Show Its Promises" }));
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Seed Swap Weekend" })).not.toBeInTheDocument()
      );
      expect(screen.getByText("3 rides")).toBeInTheDocument();
      expect(screen.queryByText("3 hours")).not.toBeInTheDocument();
    });

    it("says a season holds nothing in History or To confirm when its filter empties them", async () => {
      const user = userEvent.setup();
      mockUseCommitmentCycles.mockReturnValue({
        cycles: [cycle(1n, "SEASON"), cycle(2n, "CAMPAIGN")],
      });
      const kept = row(9n, 1n, "hours");
      mockUseCommitmentsInbox.mockReturnValue(
        inbox({
          settled: [
            {
              ...kept,
              commitment: {
                ...kept.commitment,
                derivedState: "FULFILLED",
                onchainState: "FULFILLED",
              },
            },
          ],
        })
      );
      mockUseCommitmentsToConfirm.mockReturnValue(
        toConfirm({
          isSteward: true,
          count: 1,
          groups: [
            {
              garden: GARDEN,
              gardenName: "Rocinha Community Garden",
              rows: [{ ...row(11n, 1n, "rides"), seat: "confirmer", needsYou: true }],
            },
          ],
        })
      );

      render(<CommitmentsSheet isOpen onClose={vi.fn()} />);
      await user.click(screen.getByRole("tab", { name: /history/i }));
      await user.click(screen.getByRole("button", { name: "Show promises in Seed Swap Weekend" }));
      expect(screen.queryByText("3 hours")).not.toBeInTheDocument();
      expect(screen.getByText("Nothing settled yet")).toBeInTheDocument();

      // The filter stays as the tabs change, and To confirm says the same of the campaign.
      await user.click(screen.getByRole("tab", { name: /to confirm/i }));
      expect(screen.queryByText("3 rides")).not.toBeInTheDocument();
      expect(screen.getByText("Nothing waiting for the garden")).toBeInTheDocument();
    });

    it("opens filtered to a season when Home asks for its promises", () => {
      mockUseCommitmentCycles.mockReturnValue({
        cycles: [cycle(1n, "SEASON"), cycle(2n, "CAMPAIGN")],
      });
      mockUseCommitmentsInbox.mockReturnValue(
        inbox({ live: [row(9n, 1n, "hours"), row(10n, 2n, "rides")] })
      );
      useUIStore.getState().openCommitmentsSheet({ cycleId: "2" });

      try {
        render(<CommitmentsSheet isOpen onClose={vi.fn()} />);

        expect(
          screen.getByRole("button", { name: "Showing Seed Swap Weekend. Show all promises" })
        ).toHaveAttribute("aria-pressed", "true");
        expect(screen.getByText("3 rides")).toBeInTheDocument();
        expect(screen.queryByText("3 hours")).not.toBeInTheDocument();
      } finally {
        useUIStore.getState().closeCommitmentsSheet();
        useUIStore.setState({ commitmentsSheetOpening: undefined });
      }
    });

    it("PWA-163 switches the rows, booking badges and steward tab with the active garden", async () => {
      const { bookingStorySnapshot } = await import(
        "../../../../shared/.storybook/voucherBookingFixtures"
      );
      const user = userEvent.setup();
      const waiting = { ...row(9n, 1n, "hours"), needsYou: true };
      const kept = settledBooking("FULFILLED");
      // The promise is settled. Only its failed return still needs the member.
      mockUseOpenVoucherBookings.mockReturnValue(new Set(["70"]));
      mockUseServiceAccessReads.mockImplementation((keys) =>
        keys.map((key) => ({
          data: { ...bookingStorySnapshot("hubDay", "returnFailed", { confirmed: true }), key },
        }))
      );
      mockUseCommitmentsInbox.mockImplementation(({ inScope }) =>
        inScope([GARDEN])
          ? inbox({
              live: [waiting, row(10n, 1n, "rides")],
              settled: [{ commitment: kept, seat: "confirmer", needsYou: false }],
              liveActCount: 1,
            })
          : inbox()
      );
      // The tab lists the garden's own confirmations. Fallbacks and disputes are the Hub's.
      mockUseCommitmentsToConfirm.mockImplementation(({ inScope }) =>
        inScope([GARDEN])
          ? toConfirm({
              isSteward: true,
              count: 3,
              groups: [
                {
                  garden: GARDEN,
                  gardenName: "Rocinha Community Garden",
                  rows: [gardenClaim({ id: "42161-11", commitmentId: 11n, unitLabel: "trees" })],
                },
              ],
              fallback: [{ commitment: commitment({ id: "42161-20", commitmentId: 20n }) }],
              disputed: [{ commitment: commitment({ id: "42161-21", commitmentId: 21n }) }],
            })
          : toConfirm()
      );
      const home = () => (
        <MemoryRouter initialEntries={["/home"]}>
          <CommitmentsSheetLauncher onClick={vi.fn()} />
          <CommitmentsSheet isOpen onClose={vi.fn()} />
        </MemoryRouter>
      );
      const view = renderWithProviders(home());
      expect(screen.getByTestId("commitments-notification-badge")).toHaveTextContent("3");
      expect(screen.getByTestId("tab-live")).toHaveTextContent("1");
      expect(screen.getByTestId("tab-over-time")).toHaveTextContent("1");
      expect(screen.getByTestId("tab-to-confirm")).toHaveTextContent("1");
      await user.click(screen.getByTestId("tab-over-time"));
      expect(screen.getByRole("button", { name: new RegExp(HUB_DAY) })).toHaveTextContent(
        "Needs you"
      );
      await user.click(screen.getByTestId("tab-to-confirm"));
      expect(screen.getByText("3 trees")).toBeInTheDocument();

      // The same account only gardens here. Its other garden's escrow is still open.
      mockActiveGarden = { id: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", name: "Awka" };
      view.rerender(home());
      expect(screen.getByRole("dialog", { name: "Your Promises" })).toHaveAccessibleDescription(
        "In Awka"
      );
      expect(screen.queryByTestId("commitments-notification-badge")).toBeNull();
      expect(screen.queryByRole("tab", { name: /to confirm/i })).toBeNull();
      expect(screen.getByTestId("tab-live")).not.toHaveTextContent(/\d/);
      expect(screen.getByText("Nothing moving right now")).toBeInTheDocument();
      expect(screen.getByTestId("tab-over-time")).not.toHaveTextContent(/\d/);
      await user.click(screen.getByTestId("tab-over-time"));
      expect(screen.getByText("Nothing settled yet")).toBeInTheDocument();
      expect(screen.queryByText(HUB_DAY)).toBeNull();
    });
  });

  describe("the To confirm tab", () => {
    it("does not exist for a plain member", () => {
      render(<CommitmentsSheet isOpen onClose={vi.fn()} />);

      expect(screen.queryByRole("tab", { name: /to confirm/i })).not.toBeInTheDocument();
    });

    it("shows a steward what their garden must confirm, grouped by garden, and opens it there", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      mockUseCommitmentsToConfirm.mockReturnValue(
        toConfirm({
          isSteward: true,
          count: 1,
          groups: [
            { garden: GARDEN, gardenName: "Rocinha Community Garden", rows: [gardenClaim()] },
          ],
        })
      );

      render(<CommitmentsSheet isOpen onClose={onClose} />);
      await user.click(screen.getByRole("tab", { name: /to confirm/i }));

      expect(screen.getByText(/These reach you as a steward/)).toBeInTheDocument();
      expect(screen.getByText("Garden claim")).toBeInTheDocument();
      expect(screen.getByText(/Nobody can confirm their own work/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /3 hours/ }));
      expect(onClose).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith(`/home/${GARDEN}/commitments/9`, {
        viewTransition: false,
        state: {
          dashboardOrigin: expect.any(Object),
          dashboardBack: expect.objectContaining({ path: "/home", scope: expect.any(String) }),
        },
      });
      expect(onClose).not.toHaveBeenCalled();
    });

    it("marks a commitment a steward recorded for someone as recorded", async () => {
      const user = userEvent.setup();
      const row = gardenClaim({ recordedBy: "0x3333333333333333333333333333333333333333" });
      mockUseCommitmentsToConfirm.mockReturnValue(
        toConfirm({
          isSteward: true,
          count: 1,
          groups: [{ garden: GARDEN, gardenName: "Rocinha Community Garden", rows: [row] }],
        })
      );

      render(<CommitmentsSheet isOpen onClose={vi.fn()} />);
      await user.click(screen.getByRole("tab", { name: /to confirm/i }));

      expect(screen.getByText("Recorded")).toBeInTheDocument();
    });

    it("says nothing is waiting for the garden, not that the reader has nothing", async () => {
      const user = userEvent.setup();
      mockUseCommitmentsToConfirm.mockReturnValue(toConfirm({ isSteward: true }));

      render(<CommitmentsSheet isOpen onClose={vi.fn()} />);
      await user.click(screen.getByRole("tab", { name: /to confirm/i }));

      expect(screen.getByText("Nothing waiting for the garden")).toBeInTheDocument();
    });

    it("offers a retry when the garden's queue could not be read", async () => {
      const user = userEvent.setup();
      const refetch = vi.fn();
      mockUseCommitmentsToConfirm.mockReturnValue(
        toConfirm({ isSteward: true, isError: true, refetch })
      );

      render(<CommitmentsSheet isOpen onClose={vi.fn()} />);
      await user.click(screen.getByRole("tab", { name: /to confirm/i }));

      expect(screen.getByText(/Could not load the garden's queue/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /try again/i }));
      expect(refetch).toHaveBeenCalledTimes(1);
    });
  });

  it("gives a take-up request waiting on a steward its service line too", () => {
    const offer = commitmentFixture({
      id: "42161-70",
      commitmentId: 70n,
      poolId: 7n,
      creator: OTHER,
      direction: "OFFER",
      onchainState: "OFFERED",
      derivedState: "OFFERED",
      metadataCID: HUB_DAY_CID,
    });
    mockUseWaitingTakeUps.mockReturnValue({
      rows: [waitingRow(offer)],
      isLoading: false,
      isError: false,
      retry: vi.fn(),
    });
    mockUseServiceOfferLines.mockReturnValue(
      new Map([
        [
          "70",
          {
            promisedBy: "Tech and Sun",
            gender: "feminine",
            takes: { units: 1_000_000n, decimals: 6 },
            booking: { kind: "hold", held: 2_000_000n, decimals: 6 },
          },
        ],
      ])
    );
    render(<CommitmentsSheet isOpen onClose={vi.fn()} />);

    const row = screen.getByRole("button", { name: new RegExp(HUB_DAY) });
    expect(row).toHaveTextContent("Waiting for review");
    expect(row).toHaveTextContent("Takes 1 Tech and Sun voucher");
    // The waiting request is read for its line with the live list, not left out of it.
    expect(mockUseServiceOfferLines).toHaveBeenCalledWith({
      chainId: expect.any(Number),
      offers: [offer],
    });
  });

  it("says Needs you on a booking whose deposit waits on the reader, in its own row", async () => {
    const { bookingStorySnapshot } = await import(
      "../../../../shared/.storybook/voucherBookingFixtures"
    );
    const offer = commitmentFixture({
      id: "42161-70",
      commitmentId: 70n,
      poolId: 7n,
      creator: OTHER,
      direction: "OFFER",
      claimMode: "APPROVAL_GATED",
      claimType: "INDIVIDUAL",
      onchainState: "OFFERED",
      derivedState: "OFFERED",
      metadataCID: HUB_DAY_CID,
    });
    mockUseWaitingTakeUps.mockReturnValue({
      rows: [waitingRow(offer)],
      isLoading: false,
      isError: false,
      retry: vi.fn(),
    });
    // Each read answers for the promise it was asked about, as the live read does.
    mockUseServiceAccessReads.mockImplementation((keys: readonly unknown[]) =>
      keys.map((key) => ({
        data: {
          ...bookingStorySnapshot("hubDay", "readyToDeposit"),
          key: key as ReturnType<typeof bookingStorySnapshot>["key"],
        },
      }))
    );
    render(<CommitmentsSheet isOpen onClose={vi.fn()} />);

    const row = screen.getByRole("button", { name: new RegExp(HUB_DAY) });
    expect(row).toHaveTextContent("Needs you");
    expect(row).not.toHaveTextContent("Waiting for review");
    // The Live tab counts what its rows say needs the reader (DL-129), the booking included.
    expect(screen.getByTestId("tab-live")).toHaveTextContent("1");
    // The booking is read as the promise page reads it: this offer, for this reader.
    // The sheet keeps the page's polling; only Home's badge reads without it.
    expect(mockUseServiceAccessReads).toHaveBeenLastCalledWith(
      [expect.objectContaining({ commitmentId: 70n, buyer: VIEWER, sourceChainId: 42161 })],
      undefined
    );
  });

  // PRD-1600 section 4: Home's badge counts a booking exactly when its row says Needs you, so the
  // badge, the Live tab and the row give one answer wherever the booking appears.
  describe("a booking's Needs you on Home's badge, the Live tab and its row", () => {
    it.each([
      {
        name: "a deposit that waits on the member",
        stage: "readyToDeposit",
        state: "OFFERED",
        options: {},
        listed: false,
        needsYou: true,
      },
      {
        name: "a request that waits on the steward",
        stage: "waitingApproval",
        state: "OFFERED",
        options: {},
        listed: false,
        needsYou: false,
      },
      {
        name: "a split nobody sent, which the member's Send recovers",
        stage: "transfersPending",
        state: "READY_FOR_CONFIRMATION",
        options: { legsSent: false },
        listed: true,
        needsYou: true,
      },
    ] as const)("agree on $name", async ({ stage, state, options, listed, needsYou }) => {
      const { bookingStorySnapshot } = await import(
        "../../../../shared/.storybook/voucherBookingFixtures"
      );
      const offer = commitmentFixture({
        id: "42161-70",
        commitmentId: 70n,
        poolId: 7n,
        creator: OTHER,
        counterparty: listed ? VIEWER : null,
        direction: "OFFER",
        claimMode: "APPROVAL_GATED",
        claimType: "INDIVIDUAL",
        onchainState: state,
        derivedState: state,
        metadataCID: HUB_DAY_CID,
      });
      mockActiveGarden = { id: GARDEN, name: "Rocinha Community Garden" };
      // A booking the steward accepted is the reader's own promise; before that it is a request.
      const row = { commitment: offer, seat: "confirmer" as const, needsYou: false };
      mockUseCommitmentsInbox.mockReturnValue(inbox({ live: listed ? [row] : [] }));
      mockUseWaitingTakeUps.mockReturnValue({
        rows: listed ? [] : [waitingRow(offer)],
        isLoading: false,
        isError: false,
        retry: vi.fn(),
      });
      // Each read answers for the promise it was asked about, as the live read does.
      mockUseServiceAccessReads.mockImplementation((keys: readonly unknown[]) =>
        keys.map((key) => ({
          data: {
            ...bookingStorySnapshot("hubDay", stage, options),
            key: key as ReturnType<typeof bookingStorySnapshot>["key"],
          },
        }))
      );

      render(
        <>
          <CommitmentsSheetLauncher onClick={vi.fn()} />
          <CommitmentsSheet isOpen onClose={vi.fn()} />
        </>
      );

      const counted = (element: HTMLElement | null) =>
        element?.textContent?.match(/\d+/)?.[0] ?? "0";
      const expected = needsYou ? "1" : "0";
      expect(counted(screen.queryByTestId("commitments-notification-badge"))).toBe(expected);
      expect(counted(screen.getByTestId("tab-live"))).toBe(expected);
      const bookingRow = screen.getByRole("button", { name: new RegExp(HUB_DAY) });
      expect(bookingRow.textContent?.includes("Needs you")).toBe(needsYou);
      // Home reads the rows the sheet lists, each booking as its promise page reads it.
      expect(mockUseWaitingTakeUps).toHaveBeenCalledWith(
        expect.objectContaining({ viewer: VIEWER, gardenId: GARDEN, live: listed ? [row] : [] })
      );
      for (const [keys] of mockUseServiceAccessReads.mock.calls)
        expect(keys).toEqual([
          expect.objectContaining({ commitmentId: 70n, buyer: VIEWER, sourceChainId: 42161 }),
        ]);
    });
  });

  it("counts on Home's badge alone a booking that needs the member, read once and without polling", async () => {
    const { bookingStorySnapshot } = await import(
      "../../../../shared/.storybook/voucherBookingFixtures"
    );
    const booking = (id: bigint, overrides: Record<string, unknown>) =>
      commitmentFixture({
        id: `42161-${id}`,
        commitmentId: id,
        poolId: 7n,
        creator: OTHER,
        direction: "OFFER",
        claimMode: "APPROVAL_GATED",
        claimType: "INDIVIDUAL",
        ...overrides,
      });
    const offer = booking(70n, { onchainState: "OFFERED", derivedState: "OFFERED" });
    // Someone else took this one up: the reader confirms it, but it is not their booking.
    const taken = booking(71n, {
      counterparty: "0x3333333333333333333333333333333333333333",
      onchainState: "ACCEPTED",
      derivedState: "ACTIVE",
    });
    mockActiveGarden = { id: GARDEN, name: "Rocinha Community Garden" };
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({ live: [{ commitment: taken, seat: "confirmer", needsYou: false }] })
    );
    mockUseWaitingTakeUps.mockReturnValue({
      rows: [waitingRow(offer)],
      isLoading: false,
      isError: false,
      retry: vi.fn(),
    });
    mockUseServiceAccessReads.mockImplementation((keys: readonly unknown[]) =>
      keys.map((key) => ({
        data: {
          ...bookingStorySnapshot("hubDay", "readyToDeposit"),
          key: key as ReturnType<typeof bookingStorySnapshot>["key"],
        },
      }))
    );

    render(<CommitmentsSheetLauncher onClick={vi.fn()} />);

    expect(await screen.findByTestId("commitments-notification-badge")).toHaveTextContent("1");
    expect(mockUseServiceAccessReads).toHaveBeenCalled();
    for (const [keys, options] of mockUseServiceAccessReads.mock.calls) {
      expect(keys).toEqual([
        expect.objectContaining({ commitmentId: 70n, buyer: VIEWER, sourceChainId: 42161 }),
      ]);
      expect(options).toEqual({ poll: false });
    }
  });

  // A booking can still need its member after its promise settles. Settled promises are read as
  // bookings only while their escrow is open, so Home pays nothing for a closed history.
  describe("a settled promise's booking on Home's badge, the History tab and its row", () => {
    it.each([
      {
        name: "Retry Transfer after a transfer failed",
        stage: "returnFailed",
        options: { confirmed: true },
        state: "FULFILLED",
        open: true,
        needsYou: true,
      },
      {
        name: "Send for a split nobody sent once it was Kept",
        stage: "transfersPending",
        options: { confirmed: true, legsSent: false },
        state: "FULFILLED",
        open: true,
        needsYou: true,
      },
      {
        name: "Review a return proposed for a cancelled promise",
        stage: "returnProposed",
        options: {},
        state: "CANCELLED",
        open: true,
        needsYou: true,
      },
      {
        name: "nothing for a booking whose escrow closed its books",
        stage: "closed",
        options: { confirmed: true },
        state: "FULFILLED",
        open: false,
        needsYou: false,
      },
    ] as const)("agree on $name", async ({ stage, options, state, open, needsYou }) => {
      const user = userEvent.setup();
      const { bookingStorySnapshot } = await import(
        "../../../../shared/.storybook/voucherBookingFixtures"
      );
      const offer = settledBooking(state);
      mockActiveGarden = { id: GARDEN, name: "Rocinha Community Garden" };
      mockUseCommitmentsInbox.mockReturnValue(
        inbox({ settled: [{ commitment: offer, seat: "confirmer", needsYou: false }] })
      );
      mockUseOpenVoucherBookings.mockReturnValue(new Set(open ? ["70"] : []));
      mockUseServiceAccessReads.mockImplementation((keys: readonly unknown[]) =>
        keys.map((key) => ({
          data: {
            ...bookingStorySnapshot("hubDay", stage, options),
            key: key as ReturnType<typeof bookingStorySnapshot>["key"],
          },
        }))
      );

      render(
        <>
          <CommitmentsSheetLauncher onClick={vi.fn()} />
          <CommitmentsSheet isOpen onClose={vi.fn()} />
        </>
      );
      await user.click(screen.getByRole("tab", { name: /history/i }));

      const counted = (element: HTMLElement | null) =>
        element?.textContent?.match(/\d+/)?.[0] ?? "0";
      const expected = needsYou ? "1" : "0";
      expect(counted(screen.queryByTestId("commitments-notification-badge"))).toBe(expected);
      expect(counted(screen.getByTestId("tab-over-time"))).toBe(expected);
      const bookingRow = screen.getByRole("button", { name: new RegExp(HUB_DAY) });
      expect(bookingRow.textContent?.includes("Needs you")).toBe(needsYou);
      const read = mockUseServiceAccessReads.mock.calls.some(([keys]) => keys.length > 0);
      expect(read).toBe(open);
    });
  });

  it("opens a row's commitment in its garden without dismissing the dashboard", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({ live: [{ commitment: commitment(), seat: "provider", needsYou: false }] })
    );

    render(<CommitmentsSheet isOpen onClose={onClose} />);
    await user.click(screen.getByRole("button", { name: /3 hours/ }));
    expect(onClose).not.toHaveBeenCalled();

    expect(mockNavigate).toHaveBeenCalledWith(`/home/${GARDEN}/commitments/9`, {
      viewTransition: false,
      state: {
        dashboardOrigin: expect.any(Object),
        dashboardBack: expect.objectContaining({ path: "/home", scope: expect.any(String) }),
      },
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("records the displayed Live tab after the reader loses the steward role", async () => {
    const user = userEvent.setup();
    const previous = useUIStore.getState().commitmentsSheetReturnState;
    useUIStore.setState({ commitmentsSheetReturnState: undefined });
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({ live: [{ commitment: commitment(), seat: "provider", needsYou: true }] })
    );
    mockUseCommitmentsToConfirm.mockReturnValue(toConfirm({ isSteward: true }));
    const onClose = vi.fn();
    const view = render(<CommitmentsSheet isOpen onClose={onClose} />);
    try {
      await user.click(screen.getByRole("tab", { name: /to confirm/i }));
      mockUseCommitmentsToConfirm.mockReturnValue(toConfirm({ isSteward: false }));
      view.rerender(
        <MemoryRouter>
          <CommitmentsSheet isOpen onClose={onClose} />
        </MemoryRouter>
      );
      expect(screen.getByRole("tab", { name: /live/i })).toHaveAttribute("aria-selected", "true");
      await user.click(screen.getByRole("button", { name: /3 hours/ }));
      expect(onClose).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith(
        "/home",
        expect.objectContaining({
          state: expect.objectContaining({
            dashboardEntry: expect.objectContaining({
              snapshot: expect.objectContaining({ tab: "live" }),
            }),
          }),
        })
      );
    } finally {
      view.unmount();
      useUIStore.setState({ commitmentsSheetReturnState: previous });
    }
  });

  it("opens settled commitments from the History tab the same way", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({
        settled: [
          {
            commitment: commitment({ derivedState: "FULFILLED", onchainState: "FULFILLED" }),
            seat: "provider",
            needsYou: false,
          },
        ],
      })
    );

    render(<CommitmentsSheet isOpen onClose={onClose} />);
    await user.click(screen.getByRole("tab", { name: /history/i }));
    await user.click(screen.getByRole("button", { name: /3 hours/ }));
    expect(onClose).not.toHaveBeenCalled();

    expect(mockNavigate).toHaveBeenCalledWith(`/home/${GARDEN}/commitments/9`, {
      viewTransition: false,
      state: {
        dashboardOrigin: expect.any(Object),
        dashboardBack: expect.objectContaining({ path: "/home", scope: expect.any(String) }),
      },
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves a row whose garden it cannot place as a record rather than a dead button", () => {
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({
        live: [{ commitment: commitment({ poolId: 99n }), seat: "provider", needsYou: false }],
      })
    );

    render(<CommitmentsSheet isOpen onClose={() => {}} />);

    expect(screen.getByText("3 hours")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /3 hours/ })).not.toBeInTheDocument();
  });

  it("says the surface is not ready rather than claiming the garden is empty", () => {
    mockUseCommitmentsInbox.mockReturnValue(inbox({ availability: UNAVAILABLE }));

    render(<CommitmentsSheet isOpen onClose={() => {}} />);

    expect(screen.getByText("Promises are not ready here yet")).toBeInTheDocument();
    expect(screen.queryByText("Nothing moving right now")).not.toBeInTheDocument();
  });

  it("keeps the unavailable state ahead of loading, so nothing spins forever", () => {
    mockUseCommitmentsInbox.mockReturnValue(inbox({ availability: UNAVAILABLE, isLoading: true }));

    render(<CommitmentsSheet isOpen onClose={() => {}} />);

    expect(screen.getByText("Promises are not ready here yet")).toBeInTheDocument();
  });

  it("shows a loading region while it is still finding out", () => {
    mockUseCommitmentsInbox.mockReturnValue(inbox({ isLoading: true }));

    render(<CommitmentsSheet isOpen onClose={() => {}} />);

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("Gathering what is still moving…")).toBeInTheDocument();
  });

  it("offers a way back from a failed read instead of an empty list", async () => {
    const refetch = vi.fn();
    mockUseCommitmentsInbox.mockReturnValue(inbox({ isError: true, refetch }));

    render(<CommitmentsSheet isOpen onClose={() => {}} />);

    // The failure is announced, with the line saying nothing was lost under its title.
    const failure = screen.getByRole("alert");
    expect(failure).toHaveTextContent("We could not load what is still moving");
    expect(failure).toHaveTextContent("Your promises are safe.");

    await userEvent.setup().click(screen.getByRole("button", { name: "Try Again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("says offline rather than empty when the device cannot reach anything", () => {
    mockUseOffline.mockReturnValue({ isOnline: false });

    render(<CommitmentsSheet isOpen onClose={() => {}} />);

    expect(screen.getByText("You are offline")).toBeInTheDocument();
    expect(screen.queryByText("Nothing moving right now")).not.toBeInTheDocument();
  });

  it("invites a member in when the garden genuinely holds nothing", () => {
    render(<CommitmentsSheet isOpen onClose={() => {}} />);

    expect(screen.getByText("Nothing moving right now")).toBeInTheDocument();
  });

  it("never says nothing is moving before the take-up requests answer, and retries a failed read", async () => {
    const refetch = vi.fn();
    mockUseWaitingTakeUps.mockReturnValue({
      rows: [],
      isLoading: true,
      isError: false,
      retry: refetch,
    });
    const { unmount } = render(<CommitmentsSheet isOpen onClose={() => {}} />);

    expect(screen.getByText("Gathering what is still moving…")).toBeInTheDocument();
    expect(screen.queryByText("Nothing moving right now")).not.toBeInTheDocument();
    unmount();

    mockUseWaitingTakeUps.mockReturnValue({
      rows: [],
      isLoading: false,
      isError: true,
      retry: refetch,
    });
    render(<CommitmentsSheet isOpen onClose={() => {}} />);

    expect(screen.queryByText("Nothing moving right now")).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try Again" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("puts what needs the reader in the row's one pill, in place of its state", () => {
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({
        live: [{ commitment: commitment(), seat: "provider", needsYou: true }],
        liveActCount: 1,
      })
    );

    render(<CommitmentsSheet isOpen onClose={() => {}} />);

    // A row carries one pill: what needs the reader outranks where the promise stands.
    expect(screen.getByText("Needs you")).toBeInTheDocument();
    expect(screen.queryByText("In progress")).not.toBeInTheDocument();
    expect(screen.queryByText("You offered this")).not.toBeInTheDocument();
    expect(screen.getByText("3 hours")).toBeInTheDocument();
    expect(screen.getByText("Rocinha Community Garden")).toBeInTheDocument();
  });

  it("names the person on the other side, read from the reader's seat", () => {
    const taken = commitment({ creator: VIEWER, leadProvider: VIEWER, counterparty: OTHER });
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({ live: [{ commitment: taken, seat: "provider", needsYou: false }] })
    );
    const { unmount } = render(<CommitmentsSheet isOpen onClose={() => {}} />);
    // The one who offered it reads who took it up.
    expect(screen.getByText("0x22...222")).toBeInTheDocument();
    unmount();

    mockUseCommitmentsInbox.mockReturnValue(
      inbox({ live: [{ commitment: taken, seat: "confirmer", needsYou: false }] })
    );
    render(<CommitmentsSheet isOpen onClose={() => {}} />);
    // The one who took it up reads who offered it, never their own name.
    expect(screen.getByText("0x11...111")).toBeInTheDocument();
    expect(screen.queryByText("0x22...222")).not.toBeInTheDocument();
  });

  it("never names a member who only helped as the one who did the work", async () => {
    const user = userEvent.setup();
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({
        settled: [
          {
            commitment: commitment({
              derivedState: "FULFILLED",
              onchainState: "FULFILLED",
              creator: OTHER,
              leadProvider: OTHER,
            }),
            seat: "contributor",
            needsYou: false,
          },
        ],
      })
    );

    render(<CommitmentsSheet isOpen onClose={() => {}} />);
    await user.click(screen.getByTestId("tab-over-time"));

    // A helper reads the lead who did it; how they helped is told on the promise.
    expect(screen.getByText("Kept")).toBeInTheDocument();
    expect(screen.getByText("0x22...222")).toBeInTheDocument();
    expect(screen.queryByText("You did this")).not.toBeInTheDocument();
  });

  it("says the queue could not be read rather than showing a short list", () => {
    // An unreadable queue and an empty one look identical in the data; only
    // one of them means the member has nothing waiting.
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({
        live: [{ commitment: commitment(), seat: "provider", needsYou: false }],
        queueUnavailable: true,
      })
    );

    render(<CommitmentsSheet isOpen onClose={() => {}} />);
    expect(screen.getByText(/this list may be incomplete/i)).toBeInTheDocument();
  });

  it("names the commitment whose work gave up, not just how many", () => {
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({
        live: [{ commitment: commitment(), seat: "provider", needsYou: false }],
        failedJobCount: 1,
        failedCommitmentIds: new Set(["9"]),
      })
    );

    render(<CommitmentsSheet isOpen onClose={() => {}} />);
    expect(screen.getByText("Didn't send")).toBeInTheDocument();
  });

  it("does not say twice what a row already says once", () => {
    // A failed confirm names its own row. A banner counting it as well reports
    // one commitment as two problems.
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({
        live: [{ commitment: commitment(), seat: "provider", needsYou: false }],
        failedJobCount: 1,
        failedCommitmentIds: new Set(["9"]),
        unlistedFailureCount: 0,
      })
    );

    render(<CommitmentsSheet isOpen onClose={() => {}} />);
    expect(screen.getByText("Didn't send")).toBeInTheDocument();
    expect(screen.queryByText(/promise could not be sent/i)).not.toBeInTheDocument();
  });

  it("still speaks for a failure no row could carry", () => {
    // A commitment that never reached the chain has no id and so no row.
    mockUseCommitmentsInbox.mockReturnValue(inbox({ failedJobCount: 1, unlistedFailureCount: 1 }));

    render(<CommitmentsSheet isOpen onClose={() => {}} />);
    // A promise the queue refused counts here too, so the line says only that it didn't go.
    expect(
      screen.getByText("1 promise could not be sent. Nothing else is affected.")
    ).toBeInTheDocument();
  });

  it("says a commitment made offline is still on its way", () => {
    mockUseCommitmentsInbox.mockReturnValue(inbox({ hasPendingCreate: true }));

    render(<CommitmentsSheet isOpen onClose={() => {}} />);
    expect(
      screen.getByText(/saved on this phone\. It sends when you are connected/i)
    ).toBeInTheDocument();
  });

  it("tells a wallet reader a queued promise is theirs to send, never that it sends itself", () => {
    mockSendsFromTap.mockReturnValue(true);
    mockUseCommitmentsInbox.mockReturnValue(inbox({ hasPendingCreate: true }));

    render(<CommitmentsSheet isOpen onClose={() => {}} />);
    expect(
      screen.getByText(/still on this phone\. Send it, or check on it, from its garden's Promises/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/It sends when you are connected/i)).not.toBeInTheDocument();
  });

  it("counts acts per tab, and never inventory", () => {
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({
        live: [
          { commitment: commitment(), seat: "provider", needsYou: true },
          { commitment: commitment({ id: "42161-10" }), seat: "provider", needsYou: false },
        ],
        liveActCount: 1,
      })
    );

    render(<CommitmentsSheet isOpen onClose={() => {}} />);

    // Two rows are listed and only one needs an act, so the pill reads 1.
    expect(screen.getByTestId("tab-live")).toHaveTextContent("1");
    expect(screen.getByTestId("tab-live")).not.toHaveTextContent("2");
  });

  it("filters by direction without letting anything that needs an act disappear", async () => {
    const user = userEvent.setup();
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({
        live: [
          { commitment: commitment(), seat: "provider", needsYou: true },
          {
            commitment: commitment({ id: "42161-10", direction: "REQUEST", unitLabel: "rides" }),
            seat: "confirmer",
            needsYou: false,
          },
        ],
        liveActCount: 1,
      })
    );

    render(<CommitmentsSheet isOpen onClose={() => {}} />);
    expect(screen.getByText("3 rides")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Offers" }));

    expect(screen.getByText("3 hours")).toBeInTheDocument();
    expect(screen.queryByText("3 rides")).not.toBeInTheDocument();
    // The count is unchanged by a filter: it reports the tab, not the view.
    expect(screen.getByTestId("tab-live")).toHaveTextContent("1");
    const scroller = document.querySelector<HTMLElement>(".overflow-y-auto");
    if (!scroller) throw new Error("Commitments scroll owner is missing");
    scroller.scrollTop = 172;
    await user.click(screen.getByRole("button", { name: /3 hours/ }));
    expect(mockNavigate).toHaveBeenNthCalledWith(1, "/home", {
      replace: true,
      state: {
        dashboardEntry: expect.objectContaining({
          path: "/home",
          snapshot: { kind: "commitments", tab: "live", direction: "OFFER", scrollTop: 172 },
        }),
      },
    });
  });

  it("keeps the reader's scroll after a clamped promise dashboard return", async () => {
    const previous = useUIStore.getState().commitmentsSheetReturnState;
    useUIStore.setState({
      commitmentsSheetReturnState: { tab: "live", direction: "all", scrollTop: 420 },
    });
    const positions = new WeakMap<Element, number>();
    const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
    Object.defineProperty(Element.prototype, "scrollTop", {
      configurable: true,
      get() {
        return positions.get(this) ?? 0;
      },
      set(value: number) {
        positions.set(
          this,
          this.classList.contains("overflow-y-auto") ? Math.min(value, 150) : value
        );
      },
    });
    try {
      const view = render(<CommitmentsSheet isOpen onClose={vi.fn()} />);
      expect(screen.getByTestId("app-sheet")).toHaveAttribute("data-entry-motion", "instant");
      expect(screen.getByTestId("app-sheet-overlay").style.viewTransitionName).toBe(
        "promises-dashboard"
      );
      const scroller = document.querySelector<HTMLElement>(".overflow-y-auto");
      if (!scroller) throw new Error("Commitments scroll owner is missing");
      expect(scroller.scrollTop).toBe(150);
      fireEvent.touchStart(scroller);
      scroller.scrollTop = 70;
      scroller.append(document.createElement("p"));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(scroller.scrollTop).toBe(70);
      view.unmount();
    } finally {
      useUIStore.setState({ commitmentsSheetReturnState: previous });
      if (original) Object.defineProperty(Element.prototype, "scrollTop", original);
      else Reflect.deleteProperty(Element.prototype, "scrollTop");
    }
  });

  it("shows the member their own settled record, lapsed included", async () => {
    const user = userEvent.setup();
    mockUseCommitmentsInbox.mockReturnValue(
      inbox({
        settled: [
          {
            commitment: commitment({ derivedState: "FULFILLED", onchainState: "FULFILLED" }),
            seat: "provider",
            needsYou: false,
          },
          {
            commitment: commitment({
              id: "42161-11",
              derivedState: "EXPIRED",
              onchainState: "EXPIRED",
            }),
            seat: "provider",
            needsYou: false,
          },
        ],
      })
    );

    render(<CommitmentsSheet isOpen onClose={() => {}} />);
    await user.click(screen.getByTestId("tab-over-time"));

    expect(screen.getByText("Your record")).toBeInTheDocument();
    expect(screen.getByText("1 kept · 1 lapsed")).toBeInTheDocument();
    expect(
      screen.getByText("Lapsed shows only to you and your stewards.", { exact: false })
    ).toBeInTheDocument();
  });

  // PRD-1800. The count can finish loading after the drawer closes.
  describe("focus on closing, as Home mounts the launcher", () => {
    function HomeLaunch() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <PromisesLauncher onClick={() => setOpen(true)} />
          <CommitmentsSheet isOpen={open} onClose={() => setOpen(false)} />
        </>
      );
    }

    it.each([
      {
        way: "Escape",
        close: (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}"),
      },
      {
        way: "the close button",
        close: (user: ReturnType<typeof userEvent.setup>) =>
          user.click(screen.getByTestId("app-sheet-close")),
      },
      {
        way: "the backdrop",
        close: async () => {
          const overlay = screen.getByTestId("app-sheet-overlay");
          fireEvent.pointerDown(overlay);
          fireEvent.click(overlay);
        },
      },
    ])("returns focus to the launcher after $way", async ({ close }) => {
      const user = userEvent.setup();
      // Home goes idle only when this case says so.
      let idle: IdleRequestCallback | undefined;
      vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => {
        idle = callback;
        return 1;
      });
      vi.stubGlobal("cancelIdleCallback", () => {});
      onTestFinished(() => {
        vi.unstubAllGlobals();
      });
      let release!: () => void;
      let pending = true;
      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      delayedCount.mockImplementation(() => {
        if (pending) throw waiting;
      });
      onTestFinished(() => {
        delayedCount.mockReset();
      });
      render(<HomeLaunch />);
      const placeholder = screen.getByTestId("commitments-sheet-button");
      await waitFor(() => expect(placeholder).toBeEnabled());
      placeholder.focus();
      await user.keyboard("{Enter}");
      expect(await screen.findByRole("dialog", { name: /promises/i })).toBeInTheDocument();

      act(() => idle?.({ didTimeout: false, timeRemaining: () => 50 }));
      expect(delayedCount).toHaveBeenCalled();
      expect(screen.getByTestId("commitments-sheet-button")).toBe(placeholder);

      await close(user);

      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: /promises/i })).not.toBeInTheDocument()
      );
      expect(placeholder).toHaveFocus();
      await act(async () => {
        pending = false;
        release();
        await waiting;
      });
      expect(screen.getByTestId("commitments-sheet-button")).toBe(placeholder);
      expect(screen.getByTestId("commitments-sheet-button")).toHaveFocus();
    });
  });
});
