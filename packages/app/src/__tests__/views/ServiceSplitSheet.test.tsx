/**
 * @vitest-environment happy-dom
 */
// TEST-QUALITY: allow-small-test-file - the split sheet is a dialog that needs the DOM, which ServiceBooking.test.ts (node) doesn't load, and GardenCommitment.test.tsx stubs the service reads a full return would need.
import type { ServiceAccessSnapshot } from "@green-goods/shared/commitment-pooling";
import en from "@green-goods/shared/i18n/en";
import userEvent from "@testing-library/user-event";
import { createIntl } from "react-intl";
import { describe, expect, it, vi } from "vitest";
import {
  bookingStoryCoreState,
  bookingStorySnapshot,
} from "../../../../shared/.storybook/voucherBookingFixtures";
import {
  VOUCHER_STORY_APPROVALS,
  VOUCHER_STORY_ISSUERS,
  vouchers,
} from "../../../../shared/.storybook/voucherPilotFixtures";
import { serviceBookingView } from "../../views/Home/Garden/Commitment/serviceBooking";
import { ServiceSplitSheet } from "../../views/Home/Garden/Commitment/ServiceSplitSheet";
import { renderWithProviders, screen } from "../test-utils";

const intl = createIntl({ locale: "en", messages: en as Record<string, string> });

/** Claude access as a service in general words: 30 sessions for 10 vouchers, its return proposed. */
function genericView(ceiling: bigint) {
  const proposed = bookingStorySnapshot("access", "returnProposed");
  const snapshot: ServiceAccessSnapshot = {
    ...proposed,
    offer: proposed.offer && { ...proposed.offer, unitLabel: "sessions" },
    voucherSetups: proposed.voucherSetups.map((row) => ({
      ...row,
      destination: row.destination && { ...row.destination, issuerReturnCeiling: ceiling },
    })),
  };
  const view = serviceBookingView(
    {
      snapshot,
      coreState: "ACCEPTED",
      issuer: VOUCHER_STORY_ISSUERS.greenGoods,
      approval: VOUCHER_STORY_APPROVALS.greenGoods,
      held: vouchers(0),
    },
    intl
  );
  if (!view) throw new Error("No generic booking view");
  return view;
}

function sheet(view: NonNullable<ReturnType<typeof serviceBookingView>>) {
  return (
    <ServiceSplitSheet
      open
      onOpenChange={() => undefined}
      view={view}
      title="Thirty sessions"
      confirms={false}
      isPending={false}
      onApprove={() => undefined}
      onReport={null}
    />
  );
}

function openSheet(stage: "readyToClose" | "returnProposed", confirms = false) {
  const view = serviceBookingView(
    {
      snapshot: bookingStorySnapshot("hubDay", stage),
      coreState: bookingStoryCoreState("hubDay", stage),
      issuer: VOUCHER_STORY_ISSUERS.techAndSun,
      approval: VOUCHER_STORY_APPROVALS.techAndSunBootstrap,
      held: vouchers(10),
    },
    intl
  );
  if (!view) throw new Error(`No hub day view at ${stage}`);
  return renderWithProviders(
    <ServiceSplitSheet
      open
      onOpenChange={() => undefined}
      view={view}
      title="Hub day, up to 4 hours"
      confirms={confirms}
      isPending={false}
      onApprove={() => undefined}
      onReport={null}
    />
  );
}

describe("Approve the Final Split", () => {
  it("asks the reader to confirm the hub day only when the split says it happened", () => {
    const delivered = openSheet("readyToClose");
    // The booking's own tracker, at its last marker: the reader's step, so no clock.
    const current = screen
      .getByRole("list", { name: "Steps" })
      .querySelector('[aria-current="step"]');
    expect(current).toHaveTextContent("Done");
    expect(current).not.toHaveTextContent("waiting");
    expect(screen.queryByRole("list", { name: "Steps for this booking" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "I had the hub day" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve Split" })).toBeDisabled();
    delivered.unmount();

    // Tech and Sun proposes the whole voucher back: the hub day didn't happen.
    openSheet("returnProposed");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText("The full hub day")).toBeNull();
    expect(screen.queryByText("For the hub day")).toBeNull();
    expect(screen.getByRole("button", { name: "Approve Split" })).toBeEnabled();
  });

  it("never calls a hub day cut short the full hub day", () => {
    const proposed = bookingStorySnapshot("hubDay", "returnProposed");
    // Tech and Sun proposes half the voucher back.
    const view = serviceBookingView(
      {
        snapshot: {
          ...proposed,
          voucherSetups: proposed.voucherSetups.map((row) => ({
            ...row,
            destination: row.destination && {
              ...row.destination,
              issuerReturnCeiling: vouchers(0.5),
            },
          })),
        },
        coreState: "ACCEPTED",
        issuer: VOUCHER_STORY_ISSUERS.techAndSun,
        approval: VOUCHER_STORY_APPROVALS.techAndSunBootstrap,
        held: vouchers(10),
      },
      intl
    );
    if (!view) throw new Error("No hub day view");
    renderWithProviders(sheet(view));
    expect(screen.getByRole("checkbox", { name: "I had part of the hub day" })).toBeTruthy();
    expect(screen.getByText("Part of the hub day")).toBeTruthy();
    expect(screen.queryByText("The full hub day")).toBeNull();
  });

  it("counts a partial delivery against the units the booking authorized", () => {
    // 6 of 10 vouchers come back, so 12 of the 30 authorized sessions were delivered.
    renderWithProviders(sheet(genericView(vouchers(6))));
    expect(screen.getByRole("checkbox", { name: "You received: 12 of 30" })).toBeTruthy();
    expect(screen.queryByText(/12 of 12/)).toBeNull();
  });

  it("asks again when the proposed split changes while the sheet is open", async () => {
    const first = genericView(vouchers(6));
    const { rerender } = renderWithProviders(sheet(first));
    await userEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("button", { name: "Approve Split" })).toBeEnabled();
    // The issuer raises the return: fewer sessions delivered, so the box no longer holds.
    rerender(sheet(genericView(vouchers(7))));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Approve Split" })).toBeDisabled();
  });
});

// One sheet closes the booking: the split, its transfer, then kept (DL-192).
describe("Confirm Your Visit", () => {
  it("asks one question for a visit delivered in full, with no split to read", () => {
    openSheet("readyToClose", true);
    expect(screen.getByRole("dialog", { name: "Confirm Your Visit" })).toBeTruthy();
    expect(screen.getByText("Did your hub day happen?")).toBeTruthy();
    expect(screen.queryByRole("img", { name: /back to you/i })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("The full hub day")).toBeTruthy();
    expect(
      screen.getByText(
        "This closes your booking: the split, its transfer, then the promise kept. You may be asked to approve more than once, on each network."
      )
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Yes, Confirm My Visit" })).toBeEnabled();
  });

  it("shows the split first when the issuer proposed a return", () => {
    openSheet("returnProposed", true);
    expect(screen.getByText("Your visit was cut short")).toBeTruthy();
    expect(screen.getByRole("img")).toBeTruthy();
    // The whole voucher comes back: nothing was delivered, so there's nothing to tick.
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Approve Split and Confirm" })).toBeEnabled();
  });
});

// PRD-1670: Confirm Your Visit shows the steward's report and starts the split from it.
describe("Confirm Your Visit with the steward's report", () => {
  const report = {
    visitedOn: "2026-12-04",
    checkedIn: true,
    usableHours: 2,
    ofHours: 4,
    photos: 2,
    note: "The hub lost power at noon.",
  };
  /** A hub day whose issuer proposed half its voucher back, or none for a full day. */
  /** `authorized` marks a `RedemptionReturnAuthorized` read beside the ceiling the escrow keeps. */
  function hubDay(ceiling: bigint | null, authorized?: boolean) {
    const stage = ceiling === null || ceiling === 0n ? "readyToClose" : "returnProposed";
    const snapshot = bookingStorySnapshot("hubDay", stage);
    const view = serviceBookingView(
      {
        snapshot:
          ceiling === null && authorized === undefined
            ? snapshot
            : {
                ...snapshot,
                voucherSetups: snapshot.voucherSetups.map((row) => ({
                  ...row,
                  destination: row.destination && {
                    ...row.destination,
                    issuerReturnCeiling: ceiling ?? 0n,
                    ...(authorized === undefined ? {} : { issuerReturnAuthorized: authorized }),
                  },
                })),
              },
        coreState: bookingStoryCoreState("hubDay", stage),
        issuer: VOUCHER_STORY_ISSUERS.techAndSun,
        approval: VOUCHER_STORY_APPROVALS.techAndSunBootstrap,
        held: vouchers(10),
        visitReport: report,
      },
      intl
    );
    if (!view) throw new Error("No hub day view");
    return view;
  }
  const render = (view: ReturnType<typeof hubDay>, onApprove = vi.fn()) => {
    renderWithProviders(
      <ServiceSplitSheet
        open
        onOpenChange={() => undefined}
        view={view}
        title="Hub day, up to 4 hours"
        confirms
        isPending={false}
        onApprove={onApprove}
        onReport={null}
        report={view.split!.refund > 0n ? report : { ...report, usableHours: 4, note: undefined }}
      />
    );
    return onApprove;
  };

  it("shows a full day's report and releases everything", async () => {
    const onApprove = render(hubDay(null));
    expect(screen.getByText("Day of your visit")).toBeTruthy();
    expect(screen.getByText("Tech and Sun says you checked in")).toBeTruthy();
    expect(screen.getByText("4 of 4 hours")).toBeTruthy();
    expect(screen.getByText("2 photos")).toBeTruthy();
    // Nothing comes back from a full day, so there is no return to change.
    expect(screen.queryByLabelText("Change what comes back")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Yes, Confirm My Visit" }));
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ refund: 0n }));
  });

  it("starts a day cut short from the issuer's proposed return", async () => {
    const onApprove = render(hubDay(vouchers(0.5)));
    expect(screen.getByText("2 of 4 hours")).toBeTruthy();
    expect(screen.getByText("The hub lost power at noon.")).toBeTruthy();
    expect(screen.getByLabelText("Change what comes back")).toHaveValue("0.5");
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Approve Split and Confirm" }));
    expect(onApprove).toHaveBeenCalledWith(
      expect.objectContaining({ refund: vouchers(0.5), release: vouchers(0.5) })
    );
  });

  // The split can't open before the issuer's authorizeReturn ceiling exists: a day cut short with no
  // ceiling yet shows the report and waits on the issuer's return.
  it("waits on the issuer's return before opening the split of a day cut short", async () => {
    const onApprove = vi.fn();
    renderWithProviders(
      <ServiceSplitSheet
        open
        onOpenChange={() => undefined}
        view={hubDay(null)}
        title="Hub day, up to 4 hours"
        confirms
        isPending={false}
        onApprove={onApprove}
        onReport={null}
        report={report}
      />
    );
    expect(screen.getByText("2 of 4 hours")).toBeTruthy();
    expect(screen.getByText("Waiting on Tech and Sun's return")).toBeTruthy();
    expect(screen.queryByRole("img", { name: /back to you/i })).toBeNull();
    expect(screen.queryByLabelText("Change what comes back")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    const approve = screen.getByRole("button", { name: "Approve Split and Confirm" });
    expect(approve).toBeDisabled();
    await userEvent.click(approve);
    expect(onApprove).not.toHaveBeenCalled();
  });

  // CodeRabbit on the PRD-1670 design note: the escrow accepts a return authorized at zero, and
  // keeps only the ceiling, so the split opens on the authorization itself, not on a ceiling above
  // zero.
  describe("the issuer's return authorization", () => {
    const sheet = (view: ReturnType<typeof hubDay>) =>
      renderWithProviders(
        <ServiceSplitSheet
          open
          onOpenChange={() => undefined}
          view={view}
          title="Hub day, up to 4 hours"
          confirms
          isPending={false}
          onApprove={vi.fn()}
          onReport={null}
          report={report}
        />
      );

    it("opens the split of a day cut short once a return is authorized at zero", () => {
      const view = hubDay(0n, true);
      expect(view.split).toMatchObject({ ceiling: 0n, refund: 0n, returnAuthorized: true });
      expect(view.band.needsYou).toBe(true);
      sheet(view);
      expect(screen.queryByText("Waiting on Tech and Sun's return")).toBeNull();
      expect(screen.getByRole("button", { name: /Confirm/ })).toBeEnabled();
    });

    it("keeps a day cut short waiting while no return is authorized", () => {
      const view = hubDay(0n, false);
      expect(view.split).toMatchObject({ ceiling: 0n, returnAuthorized: false });
      expect(view.band).toMatchObject({ needsYou: false, tone: "waiting" });
      sheet(view);
      expect(screen.getByText("Waiting on Tech and Sun's return")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Approve Split and Confirm" })).toBeDisabled();
    });
  });

  // A report still loading or unreadable could hide a day cut short: approving it as a full day
  // can't be undone, so the split waits for the report and offers Retry.
  it("holds the split while the visit report can't be read, and offers Retry", async () => {
    const retry = vi.fn();
    const onApprove = vi.fn();
    renderWithProviders(
      <ServiceSplitSheet
        open
        onOpenChange={() => undefined}
        view={hubDay(vouchers(0.5))}
        title="Hub day, up to 4 hours"
        confirms
        isPending={false}
        onApprove={onApprove}
        onReport={null}
        report={null}
        reportRead={{ loading: false, unreadable: true, retry }}
      />
    );
    expect(screen.getByText("We couldn't read the visit report")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve Split and Confirm" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(onApprove).not.toHaveBeenCalled();
  });

  it("lets the member change the split within the issuer's ceiling before approving", async () => {
    const onApprove = render(hubDay(vouchers(0.5)));
    const back = screen.getByLabelText("Change what comes back");
    await userEvent.clear(back);
    await userEvent.type(back, "0.6");
    // More than the issuer let come back: the split can't be approved.
    expect(screen.getByText("From 0 to 0.5")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve Split and Confirm" })).toBeDisabled();
    await userEvent.clear(back);
    await userEvent.type(back, "0.25");
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(screen.getByRole("button", { name: "Approve Split and Confirm" }));
    expect(onApprove).toHaveBeenCalledWith(
      expect.objectContaining({ refund: vouchers(0.25), release: vouchers(0.75) })
    );
  });
});
