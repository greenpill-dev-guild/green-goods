import { ServiceRouteChangedError } from "./service-access-live-route";
import type { VoucherConsoleSnapshot } from "./voucher-console";

/**
 * Why a live voucher read is unavailable. `route-changed`: a reviewed voucher contract no longer
 * matches its pin and needs a team review; retrying cannot help. `chain-unreadable`: the route or
 * a booking could not be read from chain. `index-unavailable`: the indexer could not list the
 * garden's bookings.
 */
export type VoucherConsoleUnavailableReason = NonNullable<VoucherConsoleSnapshot["reason"]>;

/** A route that no longer matches its pin outranks the stage the read failed at. */
export function unavailableReason(
  error: unknown,
  otherwise: VoucherConsoleUnavailableReason
): VoucherConsoleUnavailableReason {
  return error instanceof ServiceRouteChangedError ? "route-changed" : otherwise;
}
