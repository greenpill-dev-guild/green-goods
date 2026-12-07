import type { VoucherBooking } from "@green-goods/shared/modules/commitment-pooling/pool-console";

/** What a booking under way can ask of the steward. */
export type VoucherBookingAct = "report" | "send" | "propose" | "retry";

/** A visit reported shorter than its day: part of its vouchers come back to the member. */
export const visitCutShort = (service: VoucherBooking["service"]) =>
  service.kind === "visit" &&
  service.report !== null &&
  service.report.usableHours < service.report.ofHours;

/**
 * The act a booking under way waits on the steward for, in Review Promises: the same transfer
 * again after a return failed, a proposed return once the service stopped early, and a hub day's
 * visit through its queue states (PRD-1669): Report Due, then Send for Confirmation while the
 * report is attached but not sent, then Propose Return when it was reported cut short and the
 * escrow has no return ceiling yet. Reported and ready, it waits on the member. Hub days are
 * undated passes (ruled 5 December 2026), so a started visit's report is due at once, with no
 * calendar gate; `_now`, the chain's time, gates nothing here.
 */
export function voucherBookingAct(booking: VoucherBooking, _now: number): VoucherBookingAct | null {
  const { service, stage } = booking;
  if (
    stage.kind === "return-failed" ||
    stage.kind === "transfer-failed" ||
    stage.kind === "transfer-pending"
  )
    return "retry";
  // Once a return is proposed the booking waits on its holder's split, not on the steward.
  if (stage.kind === "ended-early") return stage.returnCeiling === 0n ? "propose" : null;
  if (service.kind !== "visit") return null;
  if (service.report === null) return "report";
  // Reported but not sent: the evidence landed and submitForConfirmation didn't, so the member
  // can't confirm until a pool steward sends it.
  if (!service.sent) return "send";
  // Cut short with no return ceiling yet: the member's split waits on the issuer's return.
  return visitCutShort(service) && service.returnLimit !== null && service.returnCeiling === 0n
    ? "propose"
    : null;
}

/**
 * A return the issuer may still raise, within its limit, once one was proposed: optional, so it
 * waits on no one and stays on the offer's row. A units booking still running no longer offers
 * one; the return follows the visit's report.
 */
export function voucherBookingOptionalAct(booking: VoucherBooking): "propose" | null {
  const { service, stage } = booking;
  if (stage.kind === "ended-early")
    return stage.returnCeiling > 0n && stage.returnCeiling < stage.returnLimit ? "propose" : null;
  return stage.kind === "in-progress" &&
    service.kind === "visit" &&
    visitCutShort(service) &&
    service.returnLimit !== null &&
    service.returnCeiling > 0n &&
    service.returnCeiling < service.returnLimit
    ? "propose"
    : null;
}
