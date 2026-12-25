/**
 * @vitest-environment happy-dom
 */

import type {
  ConfirmQueueRow,
  ReviewConfirmQueueController,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import {
  commitmentFixture,
  toConfirmFixture,
} from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import { reviewConfirmQueueControllerFixture } from "@green-goods/shared/__tests__/test-utils/controller-fixtures";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, renderWithProviders, screen, waitFor, within } from "../test-utils";

const GARDEN_A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;
const GARDEN_B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as const;
const ROOT = "0xcccccccccccccccccccccccccccccccccccccccc" as const;
const MARIA = "0x1111111111111111111111111111111111111111" as const;

const mocks = vi.hoisted(() => ({
  queue: null as ReviewConfirmQueueController | null,
}));

vi.mock("@green-goods/shared/hooks/admin-ui/pool/useReviewConfirmQueueController", () => ({
  useReviewConfirmQueueController: () => mocks.queue!,
}));

vi.mock("@green-goods/shared/components/Toast/toast.service", () => ({
  toastService: { error: vi.fn() },
}));

// The review dialog names the pool through the gardens list and the protocol
// registration; neither is read from the network here.
vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", () => ({
  useGardens: () => ({
    data: [
      { id: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", name: "Rocinha" },
      { id: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", name: "Aiyeloja" },
    ],
  }),
}));

vi.mock("@green-goods/shared/hooks/commitment-pooling/useProtocolPool", () => ({
  useProtocolPool: () => ({ rootGarden: "0xcccccccccccccccccccccccccccccccccccccccc" }),
}));

// Only the lead provider has a name, so the row can be seen naming the person.
vi.mock("@green-goods/shared/hooks/blockchain/useEnsName", () => ({
  useEnsName: (address?: string) => ({
    data:
      address?.toLowerCase() === "0x1111111111111111111111111111111111111111" ? "maria.eth" : null,
    isLoading: false,
  }),
}));

vi.mock("@/views/Garden/Pool/CommitmentDialog", () => ({
  CommitmentDialogPanel: ({ commitmentId, garden }: { commitmentId: string; garden: string }) => (
    <div data-testid="commitment-panel">
      {commitmentId}:{garden}
    </div>
  ),
}));

vi.mock("@/components/AdminReasonDialog", () => ({
  AdminReasonDialog: ({
    isOpen,
    title,
    confirmLabel,
    onConfirm,
  }: {
    isOpen: boolean;
    title: string;
    confirmLabel: string;
    onConfirm: (reason: string) => void | Promise<void>;
  }) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        <button type="button" onClick={() => void onConfirm("not yet, the beds are half pruned")}>
          {confirmLabel}
        </button>
      </div>
    ) : null,
}));

const { ReviewConfirmQueue } = await import("@/views/Review/components/ReviewConfirmQueue");

function commitment(overrides: Partial<CommitmentReadModel> = {}): CommitmentReadModel {
  return commitmentFixture({
    id: "42161-9",
    chainId: 42161,
    commitmentId: 9n,
    creationSeen: true,
    onchainState: "READY_FOR_CONFIRMATION",
    derivedState: "READY_FOR_CONFIRMATION",
    state: "READY_FOR_CONFIRMATION",
    approvedUnits: 0n,
    evidenceCount: 2,
    cycleId: 12n,
    declaredUnitValue: null,
    declaredValueBasis: null,
    targetUnits: 6n,
    unitLabel: "hours",
    direction: "OFFER",
    creator: MARIA,
    leadProvider: MARIA,
    confirmers: [],
    confirmationThreshold: 2,
    confirmationCount: 1,
    contributorCount: 1,
    contributorsFrozen: true,
    metadataCID: "bafy-9",
    ...overrides,
  });
}

function row(overrides: Partial<ConfirmQueueRow> = {}): ConfirmQueueRow {
  return {
    commitment: commitment(),
    garden: GARDEN_A,
    gardenName: "Rocinha",
    eligibility: "ORDINARY",
    title: "Prune the north beds",
    state: { status: "waiting" },
    groupSize: null,
    ...overrides,
  };
}

function queue(
  overrides: Partial<ReviewConfirmQueueController> = {}
): ReviewConfirmQueueController {
  return reviewConfirmQueueControllerFixture({
    rows: [],
    acts: {
      confirm: vi.fn().mockResolvedValue("job"),
      confirmMany: vi.fn().mockResolvedValue([]),
      notYet: vi.fn().mockResolvedValue("0x1"),
    },
    ...overrides,
  });
}

const refetchToConfirm = vi.fn();
const toConfirm = toConfirmFixture({
  groups: [],
  fallback: [],
  disputed: [],
  count: 0,
  isSteward: true,
  isProtocolSteward: false,
  isLoading: false,
  isError: false,
  refetch: refetchToConfirm,
});

function renderQueue(props: Partial<Parameters<typeof ReviewConfirmQueue>[0]> = {}) {
  const onOpen = vi.fn();
  const onClose = vi.fn();
  renderWithProviders(
    <ReviewConfirmQueue
      toConfirm={toConfirm}
      chainId={42161}
      normalizedSearch=""
      selectedCommitmentId={undefined}
      onOpenCommitment={onOpen}
      onCloseCommitment={onClose}
      {...props}
    />
  );
  return { onOpen, onClose };
}

describe("ReviewConfirmQueue (W13)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue = queue();
  });

  it("renders loading and read-error casts that never read as an empty queue", () => {
    mocks.queue = queue({ isLoading: true });
    renderQueue();
    expect(screen.queryByText(/nothing to confirm/i)).not.toBeInTheDocument();
    cleanup();

    mocks.queue = queue({ isError: true });
    renderQueue();
    expect(screen.getByRole("alert")).toHaveTextContent(/could not be read/i);
    expect(screen.queryByText(/nothing to confirm/i)).not.toBeInTheDocument();
  });

  it("renders the empty stage when nothing waits, saying the steward's own confirmations land here too", () => {
    renderQueue();
    expect(screen.getByText(/nothing to confirm/i)).toBeInTheDocument();
    expect(screen.getByText(/this garden's confirmation, or yours/i)).toBeInTheDocument();
  });

  it("shows who committed, the title, the progress and the eligibility, and confirms an ordinary row only from its review", async () => {
    mocks.queue = queue({ rows: [row()] });
    renderQueue();
    const item = screen.getByTestId("review-confirm-9");
    expect(within(item).getByText("Prune the north beds")).toBeInTheDocument();
    expect(within(item).getByText("maria.eth")).toBeInTheDocument();
    expect(within(item).getByText(/1 of 2 confirmed/i)).toBeInTheDocument();
    expect(within(item).getByText(/^ready to confirm$/i)).toBeInTheDocument();
    // The header names the acting garden, so the row does not restate it.
    expect(within(item).queryByText(/rocinha/i)).not.toBeInTheDocument();

    fireEvent.click(within(item).getByRole("button", { name: /^confirm kept…$/i }));
    const acts = mocks.queue!.acts;
    expect(acts.confirm).not.toHaveBeenCalled();
    const review = screen.getByRole("dialog", { name: /confirm this promise kept/i });
    expect(review).toHaveTextContent(/“Prune the north beds” in Rocinha’s pool/);
    expect(review).toHaveTextContent(/kept by/i);
    // One of two already landed, so this one closes it for everyone.
    expect(review).toHaveTextContent(/closes the promise as kept, for everyone/i);

    fireEvent.click(within(review).getByRole("button", { name: /^confirm kept$/i }));
    await waitFor(() =>
      expect(acts.confirm).toHaveBeenCalledWith(expect.objectContaining({ garden: GARDEN_A }))
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: /confirm this promise kept/i })
      ).not.toBeInTheDocument()
    );
  });

  it("says a confirmation that does not close the commitment still cannot be taken back, and sends nothing on Not Now", async () => {
    mocks.queue = queue({
      rows: [row({ commitment: commitment({ confirmationThreshold: 3, confirmationCount: 0 }) })],
    });
    renderQueue();
    fireEvent.click(
      within(screen.getByTestId("review-confirm-9")).getByRole("button", {
        name: /^confirm kept…$/i,
      })
    );
    const review = screen.getByRole("dialog", { name: /confirm this promise kept/i });
    expect(review).toHaveTextContent(
      /confirmation 1 of the 3 needed, and it cannot be taken back/i
    );
    fireEvent.click(within(review).getByRole("button", { name: /^not now$/i }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: /confirm this promise kept/i })
      ).not.toBeInTheDocument()
    );
    expect(mocks.queue!.acts.confirm).not.toHaveBeenCalled();
  });

  it("turns a confirmed copy into its outcome in place, each copy of a group on its own row", () => {
    mocks.queue = queue({
      rows: [
        row({
          state: { status: "confirmed", at: Date.parse("2026-09-30T15:42:00Z") },
          groupSize: 10,
        }),
        row({
          commitment: commitment({ id: "42161-10", commitmentId: 10n }),
          groupSize: 10,
        }),
        row({
          commitment: commitment({ id: "42161-11", commitmentId: 11n }),
          state: { status: "gone" },
        }),
      ],
    });
    renderQueue();

    const confirmed = screen.getByTestId("review-confirm-9");
    expect(within(confirmed).getByText("Confirmed")).toBeInTheDocument();
    expect(within(confirmed).getByText(/from a group of 10/)).toBeInTheDocument();
    expect(
      within(confirmed).queryByRole("button", { name: /confirm kept/i })
    ).not.toBeInTheDocument();
    const waiting = screen.getByTestId("review-confirm-10");
    expect(within(waiting).getByText(/from a group of 10/)).toBeInTheDocument();
    expect(within(waiting).getByRole("button", { name: /^confirm kept…$/i })).toBeEnabled();
    expect(
      within(screen.getByTestId("review-confirm-11")).getByText("No longer waiting")
    ).toBeInTheDocument();
    // Each copy is its own confirmation: nothing confirms a whole group at once.
    expect(screen.queryByRole("button", { name: /confirm all/i })).not.toBeInTheDocument();
  });

  // PRD-957: a send on its way is not a confirmation queued on this device, nor a done one.
  it.each([
    ["a Safe only proposed", "safe-signers", "Waiting for the Safe's signers"],
    ["sent with its receipt still out", "still-confirming", "Still confirming…"],
  ] as const)("says what a confirmation %s waits for", (_case, status, words) => {
    mocks.queue = queue({
      rows: [row({ state: { status, at: Date.parse("2026-09-30T15:42:00Z") } })],
    });
    renderQueue();

    const sent = screen.getByTestId("review-confirm-9");
    expect(within(sent).getByText(words)).toBeInTheDocument();
    expect(within(sent).queryByText("Confirmed")).not.toBeInTheDocument();
    expect(within(sent).queryByText("Queued on this device")).not.toBeInTheDocument();
    expect(within(sent).queryByRole("button", { name: /confirm kept/i })).not.toBeInTheDocument();
  });

  it("names the pool a commitment lives in when it is not the acting garden's own", () => {
    // Community → Coordination confirms as the Green Goods team; every row there
    // must say whose pool the commitment is in, never the team's own name.
    mocks.queue = queue({
      rows: [
        row({
          eligibility: "PROTOCOL_FALLBACK",
          garden: ROOT,
          gardenName: "Green Goods",
          poolGarden: GARDEN_A,
          poolGardenName: "Rocinha",
        }),
        row({
          commitment: commitment({ id: "42161-11", commitmentId: 11n }),
          poolGarden: GARDEN_B,
          poolGardenName: null,
          title: "Survey the wetland",
        }),
        row({
          commitment: commitment({ id: "42161-12", commitmentId: 12n }),
          poolGarden: GARDEN_A,
          poolGardenName: "Rocinha",
          title: "Mulch the orchard",
        }),
      ],
    });
    renderQueue();
    const protocolRow = screen.getByTestId("review-confirm-9");
    const where = within(protocolRow).getByText(/in Rocinha’s pool/);
    expect(where).not.toHaveTextContent(/green goods/i);
    // Before the gardens list answers, the pool is still named, by address.
    expect(
      within(screen.getByTestId("review-confirm-11")).getByText(/in 0xbbbb…bbbb’s pool/)
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("review-confirm-12")).queryByText(/’s pool/)
    ).not.toBeInTheDocument();
  });

  it("labels a garden fallback row and a Green Goods team fallback row, and opens the dialog instead of confirming in place", () => {
    mocks.queue = queue({
      rows: [
        row({ eligibility: "POOL_FALLBACK" }),
        row({
          commitment: commitment({
            id: "42161-11",
            commitmentId: 11n,
            protocolFallbackEnabled: true,
          }),
          garden: ROOT,
          gardenName: "Green Goods",
          eligibility: "PROTOCOL_FALLBACK",
          title: "Survey the wetland",
        }),
      ],
    });
    const { onOpen } = renderQueue();
    expect(
      within(screen.getByTestId("review-confirm-9")).getByText(/^needs a steward step-in$/i)
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("review-confirm-11")).getByText(/^needs the green goods team$/i)
    ).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByTestId("review-confirm-9")).getByRole("button", {
        name: /^confirm kept…$/i,
      })
    );
    expect(onOpen).toHaveBeenCalledWith("9");
    expect(
      screen.queryByRole("dialog", { name: /confirm this promise kept/i })
    ).not.toBeInTheDocument();
    expect(mocks.queue!.acts.confirm).not.toHaveBeenCalled();
  });

  it("marks a promise waiting on the steward's own confirmation and confirms it from the same review", async () => {
    mocks.queue = queue({ rows: [row({ eligibility: "OWN" })] });
    const { onOpen } = renderQueue();
    const item = screen.getByTestId("review-confirm-9");
    expect(within(item).getByText(/^yours to confirm$/i)).toBeInTheDocument();

    fireEvent.click(within(item).getByRole("button", { name: /^confirm kept…$/i }));
    expect(onOpen).not.toHaveBeenCalled();
    const review = screen.getByRole("dialog", { name: /confirm this promise kept/i });
    fireEvent.click(within(review).getByRole("button", { name: /^confirm kept$/i }));
    await waitFor(() =>
      expect(mocks.queue!.acts.confirm).toHaveBeenCalledWith(
        expect.objectContaining({ eligibility: "OWN" })
      )
    );
  });

  it("raises a reasoned dispute from Not yet", async () => {
    mocks.queue = queue({ rows: [row()] });
    renderQueue();
    fireEvent.click(
      within(screen.getByTestId("review-confirm-9")).getByRole("button", { name: /not yet/i })
    );
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /raise a dispute/i })).getByRole("button", {
        name: /raise dispute/i,
      })
    );
    const acts = mocks.queue!.acts;
    await waitFor(() =>
      expect(acts.notYet).toHaveBeenCalledWith(
        expect.objectContaining({ garden: GARDEN_A }),
        "not yet, the beds are half pruned"
      )
    );
  });

  it("carries Resolve instead of Confirm on a disputed row", () => {
    mocks.queue = queue({
      rows: [
        row({
          commitment: commitment({
            onchainState: "DISPUTED",
            derivedState: "DISPUTED",
            state: "DISPUTED",
          }),
        }),
      ],
    });
    const { onOpen } = renderQueue();
    const item = screen.getByTestId("review-confirm-9");
    // Under review is a state to act on, not a failure.
    expect(within(item).getByText(/^under review$/i)).toBeInTheDocument();
    expect(within(item).queryByRole("button", { name: /^confirm/i })).not.toBeInTheDocument();
    fireEvent.click(within(item).getByRole("button", { name: /resolve/i }));
    expect(onOpen).toHaveBeenCalledWith("9");
  });

  it("opens the commitment dialog for the routed id with the row's garden authority", () => {
    mocks.queue = queue({ rows: [row({ eligibility: "POOL_FALLBACK" })] });
    renderQueue({ selectedCommitmentId: "9" });
    expect(screen.getByTestId("commitment-panel")).toHaveTextContent(`9:${GARDEN_A}`);
  });

  it("inspects a commitment through the garden that owns its pool, not the one confirming", () => {
    // A Green Goods team fallback confirms with the protocol garden's Hat while
    // the record lives in Rocinha's pool. Handing the inspector the protocol
    // garden would read the wrong pool and seat the reader as a local steward.
    mocks.queue = queue({
      rows: [row({ eligibility: "PROTOCOL_FALLBACK", garden: ROOT, poolGarden: GARDEN_A })],
    });
    renderQueue({ selectedCommitmentId: "9" });
    expect(screen.getByTestId("commitment-panel")).toHaveTextContent(`9:${GARDEN_A}`);
  });

  it("offers Not yet only where the pool's own steward authority makes it legal", () => {
    // TerminalLib.raiseDispute admits the pool garden's steward, never a
    // protocol steward reaching into someone else's pool.
    mocks.queue = queue({
      rows: [
        row({ canDispute: true }),
        row({
          commitment: commitment({ id: "42161-11", commitmentId: 11n }),
          eligibility: "PROTOCOL_FALLBACK",
          garden: ROOT,
          poolGarden: GARDEN_A,
          canDispute: false,
        }),
      ],
    });
    renderQueue();
    expect(
      within(screen.getByTestId("review-confirm-9")).getByRole("button", { name: /not yet/i })
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId("review-confirm-11")).queryByRole("button", { name: /not yet/i })
    ).not.toBeInTheDocument();
  });

  it("ticks only ordinary and own rows still waiting, and says the signatures before anything is sent", async () => {
    mocks.queue = queue({
      rows: [
        row(),
        row({
          commitment: commitment({ id: "42161-10", commitmentId: 10n, confirmationCount: 0 }),
          eligibility: "OWN",
          title: "Survey the wetland",
        }),
        row({
          commitment: commitment({ id: "42161-11", commitmentId: 11n }),
          eligibility: "POOL_FALLBACK",
          title: "Mulch the orchard",
        }),
        row({
          commitment: commitment({ id: "42161-12", commitmentId: 12n }),
          state: { status: "confirmed", at: Date.parse("2026-09-30T15:42:00Z") },
          title: "Water the seedlings",
        }),
      ],
    });
    renderQueue();
    // A fallback keeps its reasoned flow, and a decided row has nothing left to tick.
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /^confirm \d+ kept…$/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "Prune the north beds" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Survey the wetland" }));
    const bar = screen.getByRole("region", { name: /promises to confirm together/i });
    expect(bar).toHaveTextContent("2 promises to confirm");
    expect(bar).toHaveTextContent("1 signature");

    fireEvent.click(within(bar).getByRole("button", { name: /^confirm 2 kept…$/i }));
    const acts = mocks.queue!.acts;
    expect(acts.confirmMany).not.toHaveBeenCalled();
    const review = screen.getByRole("dialog", { name: /confirm 2 promises kept/i });
    expect(review).toHaveTextContent("Prune the north beds");
    expect(review).toHaveTextContent("Survey the wetland");
    expect(review).not.toHaveTextContent("Mulch the orchard");
    expect(review).toHaveTextContent(/cannot be taken back/i);
    // One of two already landed for the first, so it closes; the second is the first of two.
    expect(review).toHaveTextContent("Closes as kept");
    expect(review).toHaveTextContent("Confirmation 1 of 2");
    expect(review).toHaveTextContent("Your wallet will ask you once, for all 2.");

    fireEvent.click(within(review).getByRole("button", { name: /^confirm 2 kept$/i }));
    await waitFor(() => expect(acts.confirmMany).toHaveBeenCalledTimes(1));
    expect(
      vi.mocked(acts.confirmMany).mock.calls[0]![0].map((entry) => entry.commitment.commitmentId)
    ).toEqual([9n, 10n]);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /promises kept/i })).not.toBeInTheDocument()
    );
  });

  it("ticks a promise listed under two gardens once, and confirms it once", async () => {
    mocks.queue = queue({ rows: [row(), row({ garden: GARDEN_B, gardenName: "Aiyeloja" })] });
    renderQueue();
    const [first, second] = screen.getAllByRole("checkbox");
    fireEvent.click(first!);
    expect(second).toBeChecked();
    const bar = screen.getByRole("region", { name: /promises to confirm together/i });
    expect(bar).toHaveTextContent("1 promise to confirm");

    fireEvent.click(within(bar).getByRole("button", { name: /^confirm 1 kept…$/i }));
    const review = screen.getByRole("dialog", { name: /confirm 1 promise kept/i });
    expect(within(review).getAllByText("Prune the north beds")).toHaveLength(1);
  });

  it("keeps a promise that wasn't confirmed ticked, and says the next try asks once for each", async () => {
    mocks.queue = queue({
      rows: [row(), row({ commitment: commitment({ id: "42161-10", commitmentId: 10n }) })],
      acts: {
        confirm: vi.fn().mockResolvedValue("job"),
        notYet: vi.fn().mockResolvedValue("0x1"),
        confirmMany: vi.fn().mockResolvedValue([
          // The bundle itself was refused, so the next try asks once for each.
          {
            commitmentId: 9n,
            status: "not-sent",
            miss: "refused",
            txHash: null,
            jobId: null,
            bundled: true,
          },
          {
            commitmentId: 10n,
            status: "not-sent",
            miss: "refused",
            txHash: null,
            jobId: null,
            bundled: true,
          },
        ]),
      },
    });
    renderQueue();
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    const bar = screen.getByRole("region", { name: /promises to confirm together/i });
    fireEvent.click(within(bar).getByRole("button", { name: /^confirm 2 kept…$/i }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /confirm 2 promises kept/i })).getByRole("button", {
        name: /^confirm 2 kept$/i,
      })
    );

    expect(
      await within(bar).findByText(
        "2 promises aren’t confirmed yet. They’re still ticked, so you can try again. They couldn’t go in one signature, so the next try asks once for each."
      )
    ).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox").every((box) => (box as HTMLInputElement).checked)).toBe(
      true
    );
  });

  it("tells the steward when a press of several can't start, and keeps the ticks", async () => {
    mocks.queue = queue({
      rows: [row(), row({ commitment: commitment({ id: "42161-10", commitmentId: 10n }) })],
      acts: {
        confirm: vi.fn().mockResolvedValue("job"),
        notYet: vi.fn().mockResolvedValue("0x1"),
        confirmMany: vi.fn().mockRejectedValue(new Error("queue unavailable")),
      },
    });
    renderQueue();
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    const bar = screen.getByRole("region", { name: /promises to confirm together/i });
    fireEvent.click(within(bar).getByRole("button", { name: /^confirm 2 kept…$/i }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /confirm 2 promises kept/i })).getByRole("button", {
        name: /^confirm 2 kept$/i,
      })
    );

    await waitFor(() =>
      expect(toastService.error).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Confirmations stopped" })
      )
    );
    expect(screen.getAllByRole("checkbox").every((box) => (box as HTMLInputElement).checked)).toBe(
      true
    );
  });

  it("says which signature the wallet is on while several are confirming, and holds every act", () => {
    mocks.queue = queue({
      rows: [row()],
      isConfirmingSeveral: true,
      severalProgress: { step: 2, total: 3 },
    });
    renderQueue();
    expect(screen.getByRole("checkbox", { name: "Prune the north beds" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^confirm kept…$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /not yet/i })).toBeDisabled();
  });

  it("retries the confirmation reads from the read-error cast", () => {
    mocks.queue = queue({ isError: true });
    renderQueue();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(refetchToConfirm).toHaveBeenCalled();
  });
});
