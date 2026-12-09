import type { VoucherBooking } from "@green-goods/shared/modules/commitment-pooling/pool-console";

/** What a booking under way can ask of the steward. */
export type VoucherBookingAct = "report" | "send" | "propose" | "retry";

/** A visit reported shorter than its day: part of its vouchers come back to the member. */
export const visitCutShort = (service: VoucherBooking["service"]) =>
  service.kind === "visit" &&
  service.report !== null &&
  service.report.usableHours < service.report.ofHours;

/** Whether the issuer authorized a return, even at zero: a ceiling above zero says it too. */
const returnAuthorized = (range: { returnCeiling?: bigint; returnAuthorized?: boolean }) =>
  range.returnAuthorized ?? (range.returnCeiling ?? 0n) > 0n;

/**
 * The act a booking under way waits on the steward for, in Review Promises: the same transfer
 * again after a return failed, a proposed return once the service stopped early, and a hub day's
 * visit through its queue states (PRD-1669): Report Due, then Send for Confirmation while the
 * report is attached but not sent, then Propose Return when it was reported cut short and no
 * return is authorized yet, even at zero. Reported and ready, it waits on the member. A visit
 * sent with no report readable waits on the member too: its promise is frozen once it went for
 * confirmation, so evidence can't be added. Hub days are undated passes (ruled 5 December 2026),
 * so a started visit's report is due at once; `_now`, the chain's time, gates nothing here.
 */
export function voucherBookingAct(booking: VoucherBooking, _now: number): VoucherBookingAct | null {
  const { service, stage } = booking;
  if (
    stage.kind === "return-failed" ||
    stage.kind === "transfer-failed" ||
    stage.kind === "transfer-pending"
  )
    return "retry";
  // Once a return is authorized, even at zero, the booking waits on its holder's split.
  if (stage.kind === "ended-early") return returnAuthorized(stage) ? null : "propose";
  if (service.kind !== "visit") return null;
  // A report and its send land only on an Accepted promise: a disputed one refuses both.
  const writable = booking.accepted !== false;
  if (service.report === null) return service.sent || !writable ? null : "report";
  // Reported but not sent: the evidence landed and submitForConfirmation didn't, so the member
  // can't confirm until a pool steward sends it.
  if (!service.sent) return writable ? "send" : null;
  // Cut short with no return authorized yet: the member's split waits on the issuer's return.
  return visitCutShort(service) && service.returnLimit !== null && !returnAuthorized(service)
    ? "propose"
    : null;
}

/**
 * A return the issuer may propose or raise without anyone waiting on it, beside the offer's row:
 * on a units booking still running (the live read gives each one a ceiling before the final
 * split), and up to the limit once one was proposed on a booking that ended early or a visit cut
 * short.
 */
export function voucherBookingOptionalAct(booking: VoucherBooking): "propose" | null {
  const { service, stage } = booking;
  if (stage.kind === "ended-early")
    return returnAuthorized(stage) && stage.returnCeiling < stage.returnLimit ? "propose" : null;
  if (stage.kind !== "in-progress") return null;
  if (service.kind === "units") return service.returnLimit !== null ? "propose" : null;
  return service.kind === "visit" &&
    visitCutShort(service) &&
    service.returnLimit !== null &&
    returnAuthorized(service) &&
    service.returnCeiling < service.returnLimit
    ? "propose"
    : null;
}
