import type { VoucherBooking } from "@green-goods/shared/modules/commitment-pooling/pool-console";

/** What a booking under way can ask of the steward. */
export type VoucherBookingAct = "report" | "send" | "propose" | "retry";

/**
 * The act a booking under way waits on the steward for, in Review Promises: the same transfer
 * again after a return failed, a proposed return once the service stopped early, and a visit's
 * report until it lands. Hub days are undated passes (ruled 5 December 2026), so a started visit's
 * report is due at once, with no calendar gate; `_now`, the chain's time, gates nothing here.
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
  return service.sent ? null : "send";
}

/**
 * A return the issuer may propose while a units booking still runs (the live read gives each one
 * a ceiling before the final split): optional, so it waits on no one and stays on the offer's row.
 */
export function voucherBookingOptionalAct(booking: VoucherBooking): "propose" | null {
  const { service, stage } = booking;
  // A return already proposed on a booking that ended early can still be raised to its limit.
  if (stage.kind === "ended-early")
    return stage.returnCeiling > 0n && stage.returnCeiling < stage.returnLimit ? "propose" : null;
  if (stage.kind !== "in-progress") return null;
  if (service.kind === "units") return service.returnLimit !== null ? "propose" : null;
  // A reported visit cut short can still get its return proposed, beside its row.
  return service.kind === "visit" &&
    service.report !== null &&
    service.report.usableHours < service.report.ofHours &&
    service.returnLimit !== null &&
    service.returnCeiling < service.returnLimit
    ? "propose"
    : null;
}
