/** @vitest-environment happy-dom */

/**
 * The issuer's acts in the Promises console (PRD-1297 surface 6): a booking
 * under way waits for its act in Review Promises, and its promise keeps one row
 * in Offers and Requests, grouped or past due; each act's dialog sends exactly what
 * it reviewed and waits while the console can't act, a return above the
 * issuer's terms or below the escrow's ceiling is refused, a failed return
 * needs recovery, and Your Reserve leads with three numbers and repairs a short
 * allowance with enough for what waits.
 */

import { commitmentFixture } from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import { buildCommitmentMetadata } from "@green-goods/shared/modules/commitment-pooling/metadata";
import {
  poolConsoleControllerFixture,
  voucherConsoleViewFixture,
} from "@green-goods/shared/__tests__/test-utils/controller-fixtures";
import type {
  PoolConsoleController,
  VoucherConsoleView,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import type {
  VoucherBooking,
  VoucherIssuerReserve,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { Address } from "@green-goods/shared/types/domain";
import { describe, expect, it, vi } from "vitest";
import { PoolClaimsCard } from "@/views/Garden/Pool/PoolClaimsCard";
import { PoolCommitmentsCard } from "@/views/Garden/Pool/PoolCommitmentsCard";
import { VoucherReserveCard } from "@/views/Garden/Pool/VoucherReserveCard";
import { fireEvent, renderWithProviders, screen, waitFor, within } from "../test-utils";

const MARA = "0x7c40000000000000000000000000000000005c3d" as Address;
const LINA = "0x52a0000000000000000000000000000000009a1a" as Address;

vi.mock("@green-goods/shared/hooks/ens/useGreenGoodsEnsName", () => ({
  useGreenGoodsEnsName: (address?: string | null) => ({
    data:
      (
        {
          "0x7c40000000000000000000000000000000005c3d": "Mara",
          "0x52a0000000000000000000000000000000009a1a": "Lina",
        } as Record<string, string>
      )[address?.toLowerCase() ?? ""] ?? null,
  }),
}));
vi.mock("@green-goods/shared/hooks/blockchain/useEnsName", () => ({
  useEnsName: () => ({ data: null }),
}));

const NOW = 1_771_800_000;
const VOUCHER = 1_000_000n;
const ISSUER = {
  kind: "collective" as const,
  name: "Green Goods",
  chainId: 100,
  safe: "0x5afe00000000000000000000000000000000c3d4" as Address,
  decimals: 6,
};

const SAFE = {
  safe: ISSUER.safe,
  status: "observed",
  threshold: 1,
  owners: 1,
  signers: [],
} as const;

const visit: VoucherBooking = {
  commitmentId: 43n,
  holder: MARA,
  setupId: `0x${"a4".repeat(32)}`,
  issuer: ISSUER,
  voucherUnits: VOUCHER,
  // A hub day under way: an undated pass whose report is due.
  service: {
    kind: "visit",
    hours: 4,
    report: null,
    sent: false,
    returnLimit: 1_000_000n,
    returnCeiling: 0n,
  },
  stage: { kind: "in-progress" },
};
const endedEarly: VoucherBooking = {
  commitmentId: 51n,
  holder: LINA,
  setupId: `0x${"b5".repeat(32)}`,
  issuer: ISSUER,
  voucherUnits: 10n * VOUCHER,
  service: { kind: "access", daysUsed: 12, daysOf: 30 },
  stage: { kind: "ended-early", returnLimit: 6n * VOUCHER, returnCeiling: 0n },
};

function offers(
  bookings: VoucherBooking[],
  acts: Partial<VoucherConsoleView["acts"]> = {},
  options: {
    commitments?: CommitmentReadModel[];
    titles?: PoolConsoleController["titles"];
    queuedGroupCopies?: PoolConsoleController["queuedGroupCopies"];
  } = {}
) {
  const viewOf = (read: VoucherBooking[]) => {
    const vouchers = voucherConsoleViewFixture({
      now: NOW,
      snapshot: {
        status: "observed",
        observedAt: NOW,
        bookings: read,
        issuer: ISSUER,
      },
    });
    return { ...vouchers, acts: { ...vouchers.acts, ...acts } };
  };
  const view = viewOf(bookings);
  const commitments =
    options.commitments ??
    bookings.map((booking) =>
      commitmentFixture({
        id: `42161-${booking.commitmentId}`,
        commitmentId: booking.commitmentId,
        onchainState: "ACCEPTED",
        derivedState: "ACTIVE",
        state: "ACCEPTED",
        counterparty: booking.holder,
        metadataCID: `bafy-${booking.commitmentId}`,
      })
    );
  const pool = poolConsoleControllerFixture({
    commitments,
    ...(options.queuedGroupCopies ? { queuedGroupCopies: options.queuedGroupCopies } : {}),
    titles:
      options.titles ??
      new Map(
        bookings.map((booking) => [
          `bafy-${booking.commitmentId}`,
          { version: 1 as const, title: `Booking ${booking.commitmentId}` },
        ])
      ),
  });
  // The list and the queue, as the tab lays them side by side: the acts are the queue's.
  const render = (console: PoolConsoleController, vouchers: VoucherConsoleView = view) => (
    <>
      <PoolCommitmentsCard
        console={console}
        vouchers={vouchers}
        scope="open"
        onScopeChange={() => undefined}
        focus={null}
        onFocusChange={() => undefined}
        onOpenCommitment={() => undefined}
        onOpenGroup={() => undefined}
        onSeed={() => undefined}
        canSeed
      />
      <PoolClaimsCard
        console={console}
        vouchers={vouchers}
        target={{ gardenName: "Green Goods Community Garden", isProtocol: false }}
        safe={SAFE}
        onDecline={() => undefined}
        onOpen={() => undefined}
        onOpenPromise={() => undefined}
      />
    </>
  );
  const result = renderWithProviders(render(pool));
  return {
    /** The console as read again, and optionally the voucher read with it. */
    rerender: (next: Partial<PoolConsoleController>, read?: VoucherBooking[]) =>
      result.rerender(render({ ...pool, ...next }, read ? viewOf(read) : view)),
  };
}

/** Shared by the short-allowance cases and the open-dialog ones. */
const reserve = (left: bigint): VoucherIssuerReserve => ({
  issuer: ISSUER,
  inReserve: 8n * VOUCHER,
  promised: 3n * VOUCHER,
  allowance: { garden: "Riverside Commons", limit: 4n * VOUCHER, left, ceiling: 8n * VOUCHER },
  openBookings: 3,
  terms: { version: 2n, returns: { kind: "usable-hours", of: 4 } },
  cap: { issued: 20n * VOUCHER, ceiling: 20n * VOUCHER },
  waitingReward: { recipient: LINA, units: 2n * VOUCHER, title: "Map the water lines" },
});
const card = (left: bigint, disabled = false) => {
  const onRaiseAllowance = vi.fn().mockResolvedValue(undefined);
  const props = { reserve: reserve(left), safe: SAFE, onRaiseAllowance };
  const view = renderWithProviders(<VoucherReserveCard {...props} disabled={disabled} />);
  return {
    onRaiseAllowance,
    setDisabled: (next: boolean) =>
      view.rerender(<VoucherReserveCard {...props} disabled={next} />),
  };
};

describe("the issuer's acts in the Promises console", () => {
  // An open dialog kept its confirm while its row's act went quiet (Codex on #1320).
  it("holds an open booking dialog's confirm while the console can't act", async () => {
    const reportVisit = vi.fn().mockResolvedValue(undefined);
    const view = offers([visit], { reportVisit });
    fireEvent.click(screen.getAllByRole("button", { name: "Report Visit…" })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Report Visit" })).toBeEnabled();

    view.rerender({ isOnline: false });
    expect(within(dialog).getByRole("button", { name: "Report Visit" })).toBeDisabled();
    view.rerender({ isOnline: true, isActing: true });
    expect(within(dialog).getByRole("button", { name: "Report Visit" })).toBeDisabled();
  });

  it("holds the open raise's confirm while the console can't act", async () => {
    const { setDisabled } = card(0n);
    fireEvent.click(screen.getByRole("button", { name: "Raise Allowance…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Raise Allowance" })).toBeEnabled();
    setDisabled(true);
    expect(within(dialog).getByRole("button", { name: "Raise Allowance" })).toBeDisabled();
  });

  // PRD-1668: Report Visit is the report form; it sends the report the steward entered.
  it("offers Report Visit on a visit under way, and reports the day the steward entered", async () => {
    const reportVisit = vi.fn().mockResolvedValue(undefined);
    offers([visit], { reportVisit });

    fireEvent.click(screen.getByRole("button", { name: "Report Visit…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("4-hour hub day")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Day of the visit/), {
      target: { value: "2026-12-04" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Note/), { target: { value: "All day" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Report Visit" }));
    await waitFor(() =>
      expect(reportVisit).toHaveBeenCalledWith(visit, {
        visitedOn: "2026-12-04",
        checkedIn: true,
        usableHours: 4,
        photos: [],
        note: "All day",
      })
    );
  });

  // The report landed but its send didn't: the dialog says so and why, and turns into the send.
  it("says a report added but not sent, and offers its send in place of the report", async () => {
    const notSent = Object.assign(
      new Error("The report was added, but not sent for confirmation"),
      { name: "ReportAddedNotSent", reason: "queued" }
    );
    const reportVisit = vi.fn().mockRejectedValueOnce(notSent).mockResolvedValue(undefined);
    offers([visit], { reportVisit });

    fireEvent.click(screen.getByRole("button", { name: "Report Visit…" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Day of the visit/), {
      target: { value: "2026-12-04" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Report Visit" }));
    expect(
      await within(dialog).findByText(
        "The report was added, but not sent for confirmation. Its send is waiting in this browser's queue. Send it for confirmation now."
      )
    ).toBeVisible();
    expect(within(dialog).queryByText(/nothing changed/)).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Try Again" }));
    // The second press sends only: no report entry goes with it.
    await waitFor(() => expect(reportVisit).toHaveBeenCalledTimes(2));
    expect(reportVisit.mock.lastCall?.[0]).toBe(visit);
    expect(reportVisit.mock.lastCall?.[1]).toBeUndefined();
  });

  it("offers Propose Return in the same sheet when the day was cut short", async () => {
    const proposeReturn = vi.fn().mockResolvedValue(undefined);
    offers([visit], { proposeReturn });

    fireEvent.click(screen.getByRole("button", { name: "Report Visit…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText("The day was cut short")).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Usable hours/), { target: { value: "2" } });
    expect(within(dialog).getByText("The day was cut short")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Propose Return…" }));
    const propose = await screen.findByRole("dialog");
    expect(within(propose).getByText(/2 of 4 hours/)).toBeInTheDocument();
  });

  it("refuses a report of more hours than the day has", async () => {
    const reportVisit = vi.fn().mockResolvedValue(undefined);
    offers([visit], { reportVisit });
    fireEvent.click(screen.getByRole("button", { name: "Report Visit…" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Usable hours/), { target: { value: "5" } });
    expect(within(dialog).getByText("From 0 to 4 hours")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Report Visit" })).toBeDisabled();
  });

  it("only sends a report already added whose send didn't go", async () => {
    const reportVisit = vi.fn().mockResolvedValue(undefined);
    const unsent: VoucherBooking = {
      ...visit,
      service: {
        ...(visit.service as Extract<VoucherBooking["service"], { kind: "visit" }>),
        report: { visitedOn: "2026-12-04", checkedIn: true, usableHours: 4, ofHours: 4, photos: 1 },
      },
    };
    offers([unsent], { reportVisit });
    fireEvent.click(screen.getByRole("button", { name: "Send for Confirmation…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Reported, not sent yet")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send for Confirmation" }));
    await waitFor(() => expect(reportVisit).toHaveBeenCalledWith(unsent, undefined));
  });

  // PRD-1462: a live units booking whose promise was canceled says so on its row, and waits on
  // the issuer's Propose Return.
  it("says a units booking ended early on its row, with Propose Return", () => {
    const cut: VoucherBooking = {
      ...endedEarly,
      service: {
        kind: "units",
        units: 1n,
        label: "visits",
        returnLimit: 6n * VOUCHER,
        returnCeiling: 0n,
      },
      stage: { kind: "ended-early", returnLimit: 6n * VOUCHER, returnCeiling: 0n },
    };
    offers([cut]);

    expect(
      within(screen.getByTestId("pool-commitment-51")).getByText("Ended early · 1 visits booked")
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Propose Return…" }).length).toBeGreaterThan(0);
  });

  // Review of PRD-1462: once the issuer has proposed the whole return, the booking waits on the
  // member's split, so it no longer asks the steward for anything.
  it("waits on the member, not the steward, once the whole return is proposed", () => {
    const proposed: VoucherBooking = {
      ...endedEarly,
      stage: { kind: "ended-early", returnLimit: 6n * VOUCHER, returnCeiling: 6n * VOUCHER },
    };
    offers([proposed]);

    const row = screen.getByTestId("pool-commitment-51");
    expect(within(row).getByText("Return proposed")).toBeInTheDocument();
    expect(within(row).queryByText("Needs you")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Propose Return…" })).not.toBeInTheDocument();
  });

  // A visit that stopped early used to fall through to the visit's own row, with no act
  // (Codex on #1320); its return counts usable hours, not days.
  it("offers Propose Return on a visit that ended early, counting its usable hours", async () => {
    const proposeReturn = vi.fn().mockResolvedValue(undefined);
    const stopped: VoucherBooking = {
      ...visit,
      service: {
        ...(visit.service as Extract<VoucherBooking["service"], { kind: "visit" }>),
        report: { visitedOn: "2026-12-04", checkedIn: true, usableHours: 2, ofHours: 4, photos: 1 },
      },
      stage: { kind: "ended-early", returnLimit: VOUCHER / 2n, returnCeiling: 0n },
    };
    offers([stopped], { proposeReturn });

    expect(
      within(screen.getByTestId("pool-commitment-43")).getByText("Ended early · 2 of 4 hours")
    ).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Propose Return…" })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Booking 43 · stopped after 2 of 4 hours")).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Back to Mara/)).toHaveValue("0.5");
    fireEvent.click(within(dialog).getByRole("button", { name: "Propose Return" }));
    await waitFor(() => expect(proposeReturn).toHaveBeenCalledWith(stopped, 500_000n));
  });

  it("refuses a return above the issuer's terms, and proposes one within them", async () => {
    const proposeReturn = vi.fn().mockResolvedValue(undefined);
    offers([endedEarly], { proposeReturn });

    fireEvent.click(screen.getAllByRole("button", { name: "Propose Return…" })[0]!);
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByLabelText(/Back to Lina/);
    expect(field).toHaveValue("6");
    fireEvent.change(field, { target: { value: "7" } });
    expect(
      within(dialog).getByText("Above the 6 your terms allow after 12 days")
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Propose Return" })).toBeDisabled();

    fireEvent.change(field, { target: { value: "5.5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Propose Return" }));
    await waitFor(() => expect(proposeReturn).toHaveBeenCalledWith(endedEarly, 5_500_000n));
  });

  // `authorizeReturn` keeps a ceiling that only rises (Codex on #1320).
  it("refuses a return that doesn't raise the ceiling the escrow already keeps", async () => {
    const proposeReturn = vi.fn().mockResolvedValue(undefined);
    const proposed: VoucherBooking = {
      ...endedEarly,
      stage: { kind: "ended-early", returnLimit: 6n * VOUCHER, returnCeiling: 4n * VOUCHER },
    };
    offers([proposed], { proposeReturn });

    fireEvent.click(screen.getAllByRole("button", { name: "Propose Return…" })[0]!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Back to Lina/), { target: { value: "4" } });
    expect(within(dialog).getByText("More than the 4 already proposed")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Propose Return" })).toBeDisabled();
    expect(proposeReturn).not.toHaveBeenCalled();
  });

  it.each([
    "return-failed",
    "transfer-failed",
    "transfer-pending",
  ] as const)("counts %s as needing recovery, and retries that transfer", async (kind) => {
    const retryTransfer = vi.fn().mockResolvedValue(undefined);
    const failed: VoucherBooking = {
      ...endedEarly,
      stage: { kind, units: 6n * VOUCHER },
    };
    offers([failed], { retryTransfer });

    expect(screen.getByRole("button", { name: "Needs recovery (1)" })).toBeInTheDocument();
    expect(
      within(screen.getByTestId("pool-commitment-51")).getByText(
        kind === "return-failed"
          ? "Return didn’t go through"
          : kind === "transfer-pending"
            ? "Voucher transfer needs completion"
            : "Voucher transfer didn’t go through"
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Retry Transfer" })[0]!);
    await waitFor(() => expect(retryTransfer).toHaveBeenCalledWith(failed));
  });

  // An open dialog checked the booking as it was when it opened (Codex on #1352).
  it("checks an open return against the ceiling the read has now", async () => {
    const proposeReturn = vi.fn().mockResolvedValue(undefined);
    const view = offers([endedEarly], { proposeReturn });
    fireEvent.click(screen.getAllByRole("button", { name: "Propose Return…" })[0]!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Back to Lina/), { target: { value: "4" } });
    expect(within(dialog).getByRole("button", { name: "Propose Return" })).toBeEnabled();

    // Another owner of the issuer's Safe lets 4 come back meanwhile.
    view.rerender({}, [
      {
        ...endedEarly,
        stage: { kind: "ended-early", returnLimit: 6n * VOUCHER, returnCeiling: 4n * VOUCHER },
      },
    ]);
    expect(within(dialog).getByText("More than the 4 already proposed")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Propose Return" })).toBeDisabled();
    expect(proposeReturn).not.toHaveBeenCalled();
  });

  // Past due used to win the row's one slot, and Expire Now repays no one (Codex on #1320).
  it("keeps a return that failed past its due date on Retry Transfer, never Expire Now", () => {
    const failed: VoucherBooking = {
      ...endedEarly,
      stage: { kind: "return-failed", units: 6n * VOUCHER },
    };
    const overdue = commitmentFixture({
      id: "42161-51",
      commitmentId: 51n,
      onchainState: "ACCEPTED",
      derivedState: "ACTIVE",
      state: "ACCEPTED",
      counterparty: LINA,
      metadataCID: "bafy-51",
      dueDate: 1n,
    });
    offers([failed], {}, { commitments: [overdue] });

    const row = screen.getByTestId("pool-commitment-51");
    expect(within(row).queryByRole("button", { name: "Expire Now…" })).not.toBeInTheDocument();
    expect(within(row).getByText("Needs recovery")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("pool-booking-51")).getByRole("button", { name: "Retry Transfer" })
    ).toBeEnabled();
  });

  // Decision 1 of the hub-day review: Review Promises is the one queue for every booking act.
  it("leaves every booking act to Review Promises, and names who booked a single offer and what it takes", () => {
    offers([visit, endedEarly]);
    const list = screen.getByTestId("pool-commitments");
    expect(within(list).queryByRole("button", { name: /Report Visit|Propose Return/ })).toBeNull();
    const row = screen.getByTestId("pool-commitment-43");
    // A name can be long: it truncates in the right slot and carries itself as a title (Rule 4).
    expect(within(row).getByText("Mara")).toHaveAttribute("title", "Mara");
    expect(within(row).getByText("booked")).toBeInTheDocument();
    expect(within(row).getByText(/Takes 1 Green Goods voucher/)).toBeInTheDocument();
    expect(screen.getByTestId("pool-booking-43")).toBeInTheDocument();
    expect(screen.getByTestId("pool-booking-51")).toBeInTheDocument();
  });

  // DL-195: an act in the right slot keeps it, and the person moves to the detail line.
  it("names who booked in the detail line when Expire Now holds the right slot", () => {
    const overdue = commitmentFixture({
      id: "42161-43",
      commitmentId: 43n,
      onchainState: "ACCEPTED",
      derivedState: "ACTIVE",
      state: "ACCEPTED",
      counterparty: MARA,
      metadataCID: "bafy-43",
      dueDate: 1n,
    });
    offers([visit], {}, { commitments: [overdue] });
    const row = screen.getByTestId("pool-commitment-43");
    expect(within(row).getAllByRole("button", { name: "Expire Now…" })).not.toHaveLength(0);
    expect(within(row).getByText("Mara")).toBeInTheDocument();
    expect(within(row).queryByText("booked")).not.toBeInTheDocument();
  });

  // Decision 2 of the hub-day review: the list shows each promise once; the act is the queue's.
  it("folds a booked copy into its group, which counts booked and open, and keeps its act in the queue", () => {
    const metadata = buildCommitmentMetadata({
      title: "Hub day, up to 4 hours",
      displayGroup: { version: 1, id: "group-hubdays01" },
    });
    const copy = (commitmentId: bigint, taken: boolean) =>
      commitmentFixture({
        id: `42161-${commitmentId}`,
        commitmentId,
        direction: "OFFER",
        onchainState: taken ? "ACCEPTED" : "OFFERED",
        derivedState: taken ? "ACTIVE" : "OFFERED",
        state: taken ? "ACCEPTED" : "OFFERED",
        counterparty: taken ? MARA : null,
        metadataCID: "bafy-hub-days",
      });
    offers(
      [visit],
      {},
      {
        commitments: [copy(43n, true), copy(44n, false), copy(45n, false)],
        titles: new Map([["bafy-hub-days", metadata]]),
      }
    );

    const group = screen.getByTestId("pool-group-group-hubdays01");
    expect(within(group).getByText("1 booked")).toBeInTheDocument();
    expect(within(group).getByText("2 of 3 open")).toBeInTheDocument();
    expect(within(group).getByText(/Takes 1 Green Goods voucher/)).toBeInTheDocument();
    expect(screen.queryByTestId("pool-commitment-43")).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId("pool-booking-43")).getByRole("button", { name: "Report Visit…" })
    ).toBeEnabled();
  });

  // A group whose other copies ended isn't fully booked (PR #1740, Codex).
  it("says how many copies ended, not Fully booked, when the open ones ran out by ending", () => {
    const metadata = buildCommitmentMetadata({
      title: "Hub day, up to 4 hours",
      displayGroup: { version: 1, id: "group-hubdays01" },
    });
    const copy = (commitmentId: bigint, state: "ACCEPTED" | "EXPIRED") =>
      commitmentFixture({
        id: `42161-${commitmentId}`,
        commitmentId,
        direction: "OFFER",
        onchainState: state,
        derivedState: state === "ACCEPTED" ? "ACTIVE" : "EXPIRED",
        state,
        counterparty: state === "ACCEPTED" ? MARA : null,
        metadataCID: "bafy-hub-days",
      });
    offers(
      [visit],
      {},
      {
        commitments: [copy(43n, "ACCEPTED"), copy(44n, "EXPIRED"), copy(45n, "EXPIRED")],
        titles: new Map([["bafy-hub-days", metadata]]),
      }
    );
    const group = screen.getByTestId("pool-group-group-hubdays01");
    expect(within(group).getByText("2 ended")).toBeInTheDocument();
    expect(within(group).queryByText("Fully booked")).not.toBeInTheDocument();
  });

  // DL-195: Finish Creating keeps the right slot, and the counts move to the line.
  it("moves a voucher group's booked and open counts to its line while Finish Creating holds the slot", () => {
    const metadata = buildCommitmentMetadata({
      title: "Hub day, up to 4 hours",
      displayGroup: { version: 1, id: "group-hubdays01" },
    });
    const copy = (commitmentId: bigint, taken: boolean) =>
      commitmentFixture({
        id: `42161-${commitmentId}`,
        commitmentId,
        direction: "OFFER",
        onchainState: taken ? "ACCEPTED" : "OFFERED",
        derivedState: taken ? "ACTIVE" : "OFFERED",
        state: taken ? "ACCEPTED" : "OFFERED",
        counterparty: taken ? MARA : null,
        metadataCID: "bafy-hub-days",
      });
    offers(
      [visit],
      {},
      {
        commitments: [copy(43n, true), copy(44n, false), copy(45n, false)],
        titles: new Map([["bafy-hub-days", metadata]]),
        queuedGroupCopies: new Map([["group-hubdays01", ["job-1"]]]),
      }
    );
    const group = screen.getByTestId("pool-group-group-hubdays01");
    expect(within(group).getByRole("button", { name: "Finish Creating (1)" })).toBeInTheDocument();
    expect(within(group).getByText(/1 booked · 2 of 3 open/)).toBeInTheDocument();
  });

  // Decision 3 of the hub-day review: three numbers first, the rest in the Reserve Details dialog.
  it("leads Your Reserve with what it holds, what is promised and what is booked, and opens Reserve Details for the rest", async () => {
    card(2n * VOUCHER);
    const tiles = screen.getAllByTestId("voucher-reserve-stat");
    expect(tiles.map((tile) => tile.textContent)).toEqual(["In reserve8", "Promised3", "Booked3"]);
    expect(screen.queryByText("Allowance for Riverside Commons")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reserve Details" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Allowance for Riverside Commons")).toBeInTheDocument();
    expect(within(dialog).getByText("Issuer cap")).toBeInTheDocument();
  });

  it("shows a reward waiting on a used-up allowance, and raises the allowance to what the steward enters", async () => {
    const onRaiseAllowance = vi.fn().mockResolvedValue(undefined);
    const reserve: VoucherIssuerReserve = {
      issuer: ISSUER,
      inReserve: 8n * VOUCHER,
      promised: 3n * VOUCHER,
      allowance: {
        garden: "Riverside Commons",
        limit: 4n * VOUCHER,
        left: 0n,
        ceiling: 8n * VOUCHER,
      },
      openBookings: 3,
      terms: { version: 2n, returns: { kind: "usable-hours", of: 4 } },
      cap: { issued: 20n * VOUCHER, ceiling: 20n * VOUCHER },
      waitingReward: { recipient: LINA, units: 2n * VOUCHER, title: "Map the water lines" },
    };
    renderWithProviders(
      <VoucherReserveCard
        reserve={reserve}
        safe={SAFE}
        disabled={false}
        onRaiseAllowance={onRaiseAllowance}
      />
    );

    expect(screen.getByText("Lina’s reward of 2 vouchers is waiting.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Raise Allowance…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Your Safe needs 1 signature.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/New allowance/), { target: { value: "3" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Raise Allowance" }));
    await waitFor(() => expect(onRaiseAllowance).toHaveBeenCalledWith(reserve, 3n * VOUCHER));
  });

  describe("a short allowance", () => {
    // A raise below the waiting reward leaves its retry short again (Codex on #1320).
    it("raises only to enough for the reward that waits", async () => {
      const { onRaiseAllowance } = card(0n);
      fireEvent.click(screen.getByRole("button", { name: "Raise Allowance…" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(/New allowance/), { target: { value: "1" } });
      expect(
        within(dialog).getByText("At least 2, so the waiting reward can be sent")
      ).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Raise Allowance" })).toBeDisabled();
      expect(onRaiseAllowance).not.toHaveBeenCalled();
    });

    // One left against a reward of two read "used up" beside a fact row saying 1 left (Codex on #1320).
    it("says how much is left when the allowance is short of the reward, not that it's used up", () => {
      card(VOUCHER);
      expect(
        screen.getByText(
          "The allowance for Riverside Commons has 1 left, less than the reward needs.",
          { exact: false }
        )
      ).toBeInTheDocument();
      expect(screen.queryByText("is used up", { exact: false })).not.toBeInTheDocument();
    });
  });

  // PRD-1671: Raise Allowance stays within the reserve and the policy's allowance ceiling.
  describe("the published reserve policy", () => {
    const ceilingAt = (ceiling: bigint | null) => ({
      ...reserve(0n),
      allowance: { ...reserve(0n).allowance, ceiling },
    });

    it("refuses a raise above the allowance ceiling or the reserve, and says why", async () => {
      const onRaiseAllowance = vi.fn().mockResolvedValue(undefined);
      const view = renderWithProviders(
        <VoucherReserveCard
          reserve={ceilingAt(5n * VOUCHER)}
          safe={SAFE}
          disabled={false}
          onRaiseAllowance={onRaiseAllowance}
        />
      );
      fireEvent.click(screen.getByRole("button", { name: "Raise Allowance…" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(/New allowance/), { target: { value: "6" } });
      expect(
        within(dialog).getByText("No more than your published allowance ceiling of 5")
      ).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Raise Allowance" })).toBeDisabled();
      view.rerender(
        <VoucherReserveCard
          reserve={ceilingAt(20n * VOUCHER)}
          safe={SAFE}
          disabled={false}
          onRaiseAllowance={onRaiseAllowance}
        />
      );
      fireEvent.change(within(dialog).getByLabelText(/New allowance/), { target: { value: "9" } });
      expect(within(dialog).getByText("No more than the 8 in your reserve")).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Raise Allowance" })).toBeDisabled();
      expect(onRaiseAllowance).not.toHaveBeenCalled();
    });

    // The Safe file reads the reserve again; a check that refuses there is said, not a generic
    // failure.
    it("says which check refused on the reserve as read again", async () => {
      const refused = (reason: string) =>
        Object.assign(new Error(`Voucher allowance refused: ${reason}`), {
          name: "VoucherAllowanceRefused",
          reason,
        });
      const onRaiseAllowance = vi
        .fn()
        .mockRejectedValueOnce(refused("above-reserve"))
        .mockRejectedValueOnce(refused("reserve-changed"));
      renderWithProviders(
        <VoucherReserveCard
          reserve={reserve(0n)}
          safe={SAFE}
          disabled={false}
          onRaiseAllowance={onRaiseAllowance}
        />
      );
      fireEvent.click(screen.getByRole("button", { name: "Raise Allowance…" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.change(within(dialog).getByLabelText(/New allowance/), { target: { value: "3" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Raise Allowance" }));
      expect(await within(dialog).findByText("No more than the 8 in your reserve")).toBeVisible();
      fireEvent.click(within(dialog).getByRole("button", { name: "Try Again" }));
      expect(
        await within(dialog).findByText(
          "Your reserve changed since this opened. Close it and open it again to see it now."
        )
      ).toBeVisible();
    });

    it("shows the allowance ceiling on its own line, and terms that vary by offer", async () => {
      renderWithProviders(
        <VoucherReserveCard
          reserve={{ ...reserve(0n), terms: "varies" }}
          safe={SAFE}
          disabled={false}
          onRaiseAllowance={vi.fn()}
        />
      );
      fireEvent.click(screen.getByRole("button", { name: "Reserve Details" }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("Allowance ceiling")).toBeInTheDocument();
      expect(within(dialog).getByText("Varies by offer")).toBeInTheDocument();
    });

    it("shows the reserve without a policy, and says Raise Allowance waits on it", async () => {
      renderWithProviders(
        <VoucherReserveCard
          reserve={{
            ...reserve(0n),
            promised: null,
            allowance: { garden: null, limit: null, left: 0n, ceiling: null },
            terms: null,
            cap: { issued: 20n * VOUCHER, ceiling: null },
            policy: { state: "missing" },
          }}
          safe={SAFE}
          disabled={false}
          onRaiseAllowance={vi.fn()}
        />
      );
      const tiles = screen.getAllByTestId("voucher-reserve-stat");
      expect(tiles.map((tile) => tile.textContent)).toEqual([
        "In reserve8",
        "PromisedNot read",
        "Booked3",
      ]);
      expect(screen.getByTestId("voucher-reserve-policy-wait")).toHaveTextContent(
        "Raise Allowance waits on your published reserve policy, which sets its allowance ceiling."
      );
      expect(screen.queryByRole("button", { name: "Raise Allowance…" })).not.toBeInTheDocument();
      // Live, the allowance names no garden, and with no policy there is nothing to raise it to.
      expect(
        screen.getByText(
          "The allowance for promised rewards is used up. It can be raised once your published reserve policy sets an allowance ceiling. Promised rewards don’t set vouchers aside."
        )
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Reserve Details" }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("20 issued")).toBeInTheDocument();
      expect(within(dialog).getByText("Allowance for promised rewards")).toBeInTheDocument();
    });

    it("keeps the booked holder's name visible on voucher rows on phones", () => {
      const originalMatchMedia = window.matchMedia;
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes("639px"),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
      try {
        offers([visit]);
        const row = screen.getByTestId("pool-commitment-43");
        expect(within(row).getByText("Mara")).toBeInTheDocument();
        expect(within(row).getByText("booked")).toBeInTheDocument();
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });
  });
});
