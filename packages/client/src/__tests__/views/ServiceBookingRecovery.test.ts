import type {
  ServiceAccessAction,
  ServiceAccessSnapshot,
} from "@green-goods/shared/commitment-pooling";
import en from "@green-goods/shared/i18n/en";
import { createIntl } from "react-intl";
import { describe, expect, it } from "vitest";
import {
  type BookingStoryStage,
  bookingStoryCoreState,
  bookingStorySnapshot,
} from "../../../../shared/.storybook/voucherBookingFixtures";
import {
  VOUCHER_STORY_APPROVALS,
  VOUCHER_STORY_ISSUERS,
  vouchers,
} from "../../../../shared/.storybook/voucherPilotFixtures";
import {
  cancelStep,
  depositStep,
  runServiceAct,
  serviceActOffered,
} from "../../views/Home/Garden/Commitment/serviceActs";
import { serviceBookingView } from "../../views/Home/Garden/Commitment/serviceBooking";

/**
 * A booking act that stopped partway leaves the booking at a stage whose own act is done: the
 * page keeps a way to finish it for as long as the shared selector offers the rest.
 */
const intl = createIntl({ locale: "en", messages: en as Record<string, string> });

function view(snapshot: ServiceAccessSnapshot, stage: BookingStoryStage) {
  const booking = serviceBookingView(
    {
      snapshot,
      coreState: bookingStoryCoreState("hubDay", stage),
      issuer: VOUCHER_STORY_ISSUERS.techAndSun,
      approval: VOUCHER_STORY_APPROVALS.techAndSunBootstrap,
      held: vouchers(9),
    },
    intl
  );
  if (!booking) throw new Error(`No hub day booking at ${stage}`);
  return booking;
}

describe("a voucher booking's unfinished acts", () => {
  it("offers Send the Transfers until every transfer of an approved split is sent", () => {
    // The member approved the split, then declined the transfer's prompt.
    const unsent = bookingStorySnapshot("hubDay", "transfersPending", { legsSent: false });
    expect(view(unsent, "transfersPending").primary).toEqual({
      kind: "send",
      label: "Send the Transfers",
    });
    expect(serviceActOffered("send", unsent, null)).toBe(true);
    // It waits on the reader now, so the band says so and the tracker shows no clock.
    expect(view(unsent, "transfersPending").band).toMatchObject({
      needsYou: true,
      tone: "attention",
    });
    expect(view(unsent, "transfersPending").tracker).toMatchObject({ at: 4, waiting: null });
    // Once sent, the transfer shows as pending until it arrives, with nothing left to do.
    const sent = bookingStorySnapshot("hubDay", "transfersPending");
    expect(view(sent, "transfersPending").primary).toBeNull();
    expect(view(sent, "transfersPending").band.needsYou).toBe(false);
  });

  it("keeps a recorded cancellation resumable until it is sent to the escrow", () => {
    const recorded = bookingStorySnapshot("hubDay", "canceling", { cancelSent: false });
    const booking = view(recorded, "canceling");
    expect(booking.stage).toBe("canceling");
    expect(booking.primary?.label).toBe("Cancel Booking");
    expect(booking.band.needsYou).toBe(true);
    expect(booking.tracker?.waiting).toBeNull();
    expect(serviceActOffered("cancel", recorded, null)).toBe(true);
    expect(cancelStep(recorded)).toMatchObject({
      action: "dispatchVoucherSetupCommand",
      kind: "decision",
    });
    expect(view(bookingStorySnapshot("hubDay", "canceling"), "canceling").primary).toBeNull();
  });

  it("retries a deposit the escrow kept, through the stored retry instead of an inert Deposit", async () => {
    const kept = bookingStorySnapshot("hubDay", "readyToDeposit", { depositRetry: true });
    expect(depositStep(kept)).toMatchObject({
      action: "retryVoucherSetupAction",
      setupId: kept.currentVoucherSetupId,
    });
    expect(serviceActOffered("deposit", kept, null)).toBe(true);
    const sent: ServiceAccessAction[] = [];
    const retried = bookingStorySnapshot("hubDay", "confirmingDeposit");
    const end = await runServiceAct(kept, depositStep, async (action) => {
      sent.push(action);
      return { snapshot: retried };
    });
    expect(end).toBe("done");
    expect(sent.map((action) => action.action)).toEqual(["retryVoucherSetupAction"]);
  });

  // PRD-1599: the escrow tried the deposit when the booking arrived, and the capped allowance ran out.
  it("asks the member to raise the capped allowance, then lets the escrow take the kept deposit", async () => {
    const short = bookingStorySnapshot("hubDay", "readyToDeposit", { depositRetry: true });
    const row = short.voucherSetups.find((v) => v.setupId === short.currentVoucherSetupId)!;
    row.destination!.allowance = 0n;
    row.holderFunds = { allowance: 0n, balance: row.authorization.voucherUnits * 3n };
    row.availableActions = [...row.availableActions, "approveVoucherAllowance"];
    const booking = view(short, "readyToDeposit");
    expect(booking.stage).toBe("allowanceShort");
    expect(booking.band.needsYou).toBe(true);
    expect(booking.primary?.kind).toBe("deposit");
    expect(booking.band.sentence).toContain("Allow more");
    const sent: ServiceAccessAction[] = [];
    const raised = structuredClone(short);
    const raisedRow = raised.voucherSetups.find((v) => v.setupId === raised.currentVoucherSetupId)!;
    raisedRow.destination!.allowance = raisedRow.authorization.voucherUnits * 3n;
    raisedRow.holderFunds = { allowance: raisedRow.authorization.voucherUnits * 3n, balance: 0n };
    raisedRow.availableActions = raisedRow.availableActions.filter(
      (a) => a !== "approveVoucherAllowance"
    );
    const end = await runServiceAct(short, depositStep, async (action) => {
      sent.push(action);
      return {
        snapshot:
          action.action === "approveVoucherAllowance"
            ? raised
            : bookingStorySnapshot("hubDay", "confirmingDeposit"),
      };
    });
    expect(end).toBe("done");
    expect(sent.map((action) => action.action)).toEqual([
      "approveVoucherAllowance",
      "retryVoucherSetupAction",
    ]);
  });

  it("offers the deposit's confirmation again only when it didn't reach the source", () => {
    const stuck = bookingStorySnapshot("hubDay", "confirmingDeposit", { ackStuck: true });
    const booking = view(stuck, "confirmingDeposit");
    expect(booking.primary).toEqual({ kind: "retryConfirm", label: "Retry Confirmation" });
    expect(booking.band.needsYou).toBe(true);
    expect(booking.tracker).toMatchObject({ at: 3, waiting: null });
    // The sentence says what stopped and what the act does, not the acceptance wait.
    expect(booking.band.sentence).toBe(
      "Your voucher is held for this booking, but the confirmation that it arrived didn't reach Green Goods. Retry Confirmation sends it again."
    );
    expect(booking.secondary?.label).toBe("Cancel Booking");
    expect(serviceActOffered("retryConfirm", stuck, null)).toBe(true);
    // Ten vouchers are counted as ten.
    const many = serviceBookingView(
      {
        snapshot: bookingStorySnapshot("access", "confirmingDeposit", { ackStuck: true }),
        coreState: "OFFERED",
        issuer: VOUCHER_STORY_ISSUERS.greenGoods,
        approval: VOUCHER_STORY_APPROVALS.greenGoods,
        held: vouchers(10),
      },
      intl
    )!;
    expect(many.band.sentence).toMatch(
      /^Your 10 vouchers are held for this booking, but the confirmation that they arrived/
    );
    const confirming = bookingStorySnapshot("hubDay", "confirmingDeposit");
    expect(view(confirming, "confirmingDeposit").primary).toBeNull();
    expect(serviceActOffered("retryConfirm", confirming, null)).toBe(false);
  });
});
