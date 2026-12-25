import { voucherBookingEscrow } from "@green-goods/shared/commitment-pooling";
import { bookingDeposited, recoveryAct } from "./serviceBookingStage";
import type {
  BookingContext,
  BookingTracker,
  ServiceBookingView,
  ServiceConfirmExtras,
  ServicePhase,
  ServiceStep,
  ServiceStepState,
  ServiceTransfer,
} from "./serviceBookingTypes";

function phase(
  id: ServicePhase["id"],
  title: string,
  who: string,
  steps: ServiceStep[]
): ServicePhase {
  const state: ServiceStepState = steps.some((s) => s.state === "fail")
    ? "fail"
    : steps.some((s) => s.state === "warn")
      ? "warn"
      : steps.every((s) => s.state === "done")
        ? "done"
        : steps.some((s) => s.state === "now" || s.state === "done")
          ? "now"
          : "todo";
  return { id, title, who, state, steps };
}

/** The booking's steps grouped into phases, each naming who acts (V2). */
export function bookingPhases(ctx: BookingContext): ServicePhase[] {
  const { t, stage, profile, member, pos, setup, one, n, units, date } = ctx;
  if (!setup) return [];
  const d = setup.destination;
  const final = d?.finalAllocation ?? null;
  const at = (i: number): ServiceStepState => (pos > i ? "done" : pos === i ? "now" : "todo");
  const step = (
    id: string,
    text: string,
    state: ServiceStepState,
    stateLabel = t(`pu.s.${state}`)
  ): ServiceStep => ({ id, text, state, stateLabel });
  const canceled = stage === "canceling" || stage === "canceled";
  // Decision 3 sets the deadline seven days from agreeing, so the agreement's day reads from it.
  const agreedAt = ctx.deadline !== null ? ctx.deadline - 7n * 86_400n : null;
  const phases = [
    phase("booked", t("rd.p.booked"), t("rd.who.booked"), [
      step(
        "agreed",
        agreedAt !== null ? t("rd.sub.agreed", { date: date(agreedAt) }) : t("pay.j.agree"),
        "done"
      ),
      step(
        "requestSent",
        t("wait.requestSent"),
        setup.source.authorizationDispatched ? "done" : "now"
      ),
      step(
        "requestArrived",
        t("wait.requestArrived"),
        d && d.result.phase !== "none"
          ? "done"
          : setup.source.authorizationDispatched
            ? "now"
            : "todo"
      ),
      step(
        "approved",
        t("rd.sub.approved"),
        d?.result.issuerApproved ? "done" : canceled ? "todo" : at(0)
      ),
      step(
        "deposited",
        one ? t("rd.sub.depositedM") : t("rd.sub.deposited", { n }),
        (d?.result.depositedUnits ?? 0n) > 0n ? "done" : canceled ? "todo" : at(1)
      ),
      step(
        "confirmed",
        t("rd.sub.confirmed"),
        setup.source.setupResult?.depositedUnits === units ? "done" : canceled ? "todo" : at(2)
      ),
    ]),
  ];
  if (canceled)
    return [
      ...phases,
      phase("canceled", t("rd.p.canceled"), t("rd.who.you"), [
        step("cancelAsked", t("rd.sub.cancelAsked"), "done"),
        step(
          "returned",
          one ? t("rd.sub.returnedM") : t("rd.sub.returned", { n }),
          stage === "canceled" ? "done" : "now"
        ),
      ]),
    ];
  const visit = ctx.input.schedule;
  const deliveredText =
    profile === "access"
      ? t("rd.sub.lessons", { done: ctx.daysDone ?? 0, of: ctx.accessDays })
      : profile === "hubDay" && visit?.visitAt && visit.from && visit.to
        ? t("rd.sub.session", { date: date(visit.visitAt), from: visit.from, to: visit.to })
        : profile === "minutes" && ctx.reported
          ? t("rd.sub.minutes", { done: Number(ctx.delivered), of: Number(ctx.serviceUnits) })
          : t("rd.who.sunReports");
  const flagged =
    stage === "problemReported" || stage === "returnProposed" || stage === "returnDue";
  return [
    ...phases,
    // A member approves their own bookings; the garden's stewards accept them.
    phase("accepted", t("rd.p.accepted"), t(member ? "rd.who.stewards" : "rd.who.sun"), [
      step(
        "accepted",
        t(member ? "rd.sub.acceptedM" : "rd.sub.accepted"),
        stage === "termsChanged" ? "warn" : at(3)
      ),
      step("started", t("rd.sub.started"), at(4)),
    ]),
    phase(
      "delivery",
      t(
        profile === "access"
          ? "rd.p.lessons"
          : profile === "minutes"
            ? "rd.p.lesson"
            : "rd.p.session"
      ),
      t("rd.who.sunReports"),
      [
        step(
          "delivered",
          deliveredText,
          flagged ? "warn" : at(5),
          stage === "problemReported"
            ? t("pu.s.disputed")
            : stage === "returnProposed"
              ? t("pu.s.review")
              : undefined
        ),
      ]
    ),
    // A full delivery closes with the member's confirmation; an early end, with the stewards'.
    phase("close", t("rd.p.close"), t("rd.who.youThen"), [
      step(
        "split",
        t("rd.sub.split"),
        final ? "done" : stage === "readyToClose" || stage === "returnProposed" ? "now" : "todo"
      ),
      step(
        "transfers",
        t("rd.sub.transfers"),
        stage === "closed"
          ? "done"
          : stage === "returnFailed"
            ? "fail"
            : stage === "transfersPending"
              ? "now"
              : "todo"
      ),
      ctx.refund === 0n
        ? step("kept", t("rd.sub.kept"), ctx.kept ? "done" : final ? "now" : "todo")
        : step("closedEarly", t("rd.sub.closedEarly"), ctx.endedEarly ? "done" : "todo"),
    ]),
  ];
}

/** Each transfer the split fixed, with its own pill: pending until it arrives (V4). */
export function bookingTransfers(ctx: BookingContext): ServiceTransfer[] {
  const { t, refund, release, values } = ctx;
  const final = ctx.setup?.destination?.finalAllocation;
  if (!final) return [];
  const pill = (state: string): Pick<ServiceTransfer, "state" | "stateLabel"> =>
    state === "succeeded"
      ? { state: "succeeded", stateLabel: t("rd.leg.done") }
      : state === "failed"
        ? { state: "failed", stateLabel: t("rd.leg.failed") }
        : { state: "pending", stateLabel: t("rd.leg.pending") };
  const transfers: ServiceTransfer[] = [];
  if (refund > 0n)
    transfers.push({
      id: "refund",
      label: t("rd.leg.back", { n: values.back! }),
      detail:
        final.refund.state === "failed"
          ? t("rd.leg.backFail", { n: values.back! })
          : t("rd.leg.backSub"),
      ...pill(final.refund.state),
    });
  if (release > 0n)
    transfers.push({
      id: "release",
      label: t("rd.leg.rel", { n: values.rel! }),
      detail:
        final.release.state === "failed"
          ? t("rd.leg.relFail", { n: values.rel! })
          : t("rd.leg.relSub"),
      ...pill(final.release.state),
    });
  return transfers;
}

/** Chains, Safes and record numbers, only under Transaction details (D2). */
export function bookingDetails(ctx: BookingContext): string[] {
  const a = ctx.setup?.authorization;
  if (!a) return [];
  const custody = ctx.setup?.destination ? voucherBookingEscrow(ctx.setup) : null;
  return [
    ctx.t(
      !custody
        ? "wait.custodyUnknown"
        : custody.held > 0n
          ? "rd.x.escrow"
          : custody.stage === "closed"
            ? "wait.custodyClosed"
            : "wait.custodyBefore"
    ),
    ctx.t("rd.x.record", { id: a.commitmentId.toString(), v: a.termsRevision.toString() }),
    ctx.t("rd.x.receipts"),
  ];
}

/** Progress and proof: the delivered count once someone reported it, else pending, booked or not. */
export function bookingDelivery(ctx: BookingContext): ServiceBookingView["delivery"] {
  const counted = ctx.reported || (ctx.profile === "access" && ctx.daysDone !== null);
  if (ctx.pos < 5 || !counted) return "pending";
  if (ctx.profile === "access")
    return { label: ctx.t("rd.prog.lessons"), done: ctx.daysDone ?? 0, of: ctx.accessDays };
  return {
    label: ctx.t(ctx.profile === "minutes" ? "rd.prog.minutes" : "rd.prog.session"),
    done: Number(ctx.delivered),
    of: Number(ctx.serviceUnits),
  };
}

/** Book, Deposit, Service and Done: the same four markers on every service (DL-191). */
function trackerMarkers(ctx: BookingContext): string[] {
  return [ctx.t("tr.book"), ctx.t("tr.deposit"), ctx.t("tr.service"), ctx.t("tr.done")];
}

/**
 * Where the booking sits on the PWA's own tracker, and who the current marker waits on when the
 * step isn't the reader's: the issuer approves, the issuer or the garden's stewards accept, the
 * network carries a request, a start, a cancellation or a transfer, and the stewards review a
 * reported problem. An act of the reader's that stopped partway makes the step theirs again. A
 * canceled booking has left the way, so it has no tracker.
 */
export function bookingTracker(ctx: BookingContext): BookingTracker | null {
  const { t, stage, member, setup } = ctx;
  if (stage === "canceled") return null;
  const markers = trackerMarkers(ctx);
  const resumable = recoveryAct(stage, setup) !== null;
  const yours = (at: BookingTracker["at"]): BookingTracker => ({ markers, at, waiting: null });
  const waits = (at: BookingTracker["at"], waiting: string): BookingTracker => ({
    markers,
    at,
    waiting: resumable ? null : waiting,
  });
  const approver = t("tr.waiting");
  const stewards = t("tr.waitingStewards");
  const accepter = member ? stewards : approver;
  const confirming = t("tr.confirming");
  const deposited = bookingDeposited(setup);
  // The promise's own Confirm It Was Kept waits on the reader once the split is final.
  const confirmDue = ctx.input.coreState === "READY_FOR_CONFIRMATION";
  switch (stage) {
    case "open":
    case "notEnough":
    case "requestNotSent":
      return yours(1);
    case "requestInTransit":
    case "waitingApproval":
      return waits(2, approver);
    case "readyToDeposit":
    case "allowanceShort":
      return yours(2);
    // The deposit's confirmation and the acceptance are one wait to the reader.
    case "confirmingDeposit":
    case "waitingAcceptance":
      return waits(3, accepter);
    case "termsChanged":
      return yours(deposited ? 3 : 2);
    case "canceling":
      return waits(deposited ? 3 : 2, confirming);
    // The steward who accepted is sending the start (DL-193).
    case "stewardStarting":
      return waits(3, accepter);
    case "starting":
    case "inProgress":
    case "acceptedFirst":
      return yours(3);
    case "activationInTransit":
      return waits(3, confirming);
    case "problemReported":
      return { markers, at: ctx.reported ? 4 : 3, waiting: stewards };
    case "readyToClose":
    case "returnProposed":
      // While the split waits on others: the issuer's return, or the stewards' send.
      if (ctx.splitWaits) return waits(4, ctx.splitWaits.returnAwaited ? approver : stewards);
      return yours(4);
    case "returnFailed":
      return yours(4);
    // The issuer proposes what comes back before the split is the reader's.
    case "returnDue":
      return waits(4, approver);
    case "transfersPending":
      return confirmDue ? yours(4) : waits(4, confirming);
    case "closed":
      if (ctx.kept || ctx.endedEarly) return { markers, at: 5, waiting: null };
      return confirmDue ? yours(4) : waits(4, stewards);
  }
}

/** Promise kept? once the split is final: the tracker at its last marker and the approved split. */
export function bookingConfirm(ctx: BookingContext): ServiceConfirmExtras | null {
  const final = ctx.setup?.destination?.finalAllocation;
  if (!final) return null;
  const { t } = ctx;
  // Settlement and confirming are separate: the transfers may finish before the member confirms.
  const arrived = [final.release.state, final.refund.state].every(
    (state) => state === "succeeded" || state === "not-required"
  );
  return {
    tracker: { markers: trackerMarkers(ctx), at: 4, waiting: null },
    split: {
      label: t("rd.sh.splitDone"),
      value: t("rd.sh.splitDoneV", { rel: ctx.values.rel }),
      detail: t(arrived ? "rd.sh.splitArrived" : "rd.sh.splitDoneS"),
    },
    note: t("rd.sh.confirmNote"),
    passkey: t("c.passkey"),
  };
}
