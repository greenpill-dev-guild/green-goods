/**
 * Whether an issuer authorized a voucher booking's return (PRD-1669), even at zero, where nothing
 * comes back: the escrow keeps only the ceiling, so a zero reads the same either way and the
 * answer is its `RedemptionReturnAuthorized` event. Read only for the bookings it decides.
 *
 * @module modules/commitment-pooling/voucher-return-authorization
 */

import { logger } from "../app/logger";
import type { ServiceLiveChain } from "./service-access-live-chain";
import type { ServiceLiveRoute } from "./service-access-live-config";
import type { VoucherBooking } from "./voucher-console";

/** Setups whose return was authorized: an authorization is permanent, so a true one is kept. */
const authorizedSetups = new Set<string>();

/**
 * Whether the issuer authorized a return, even at zero, for each booking where it decides the row:
 * a visit reported cut short, or a booking that ended early, while the escrow's ceiling reads 0.
 * The escrow keeps only the ceiling, so it is read from `RedemptionReturnAuthorized`. False when a
 * lookup failed, so the read is marked incomplete; each booking left unknown keeps its Propose
 * Return, which raising from zero again can't harm.
 */
export async function readReturnAuthorizations(
  bookings: VoucherBooking[],
  route: ServiceLiveRoute,
  chain: ServiceLiveChain
): Promise<boolean> {
  let complete = true;
  await Promise.all(
    bookings.map(async (booking) => {
      const { service, stage } = booking;
      const range =
        stage.kind === "ended-early"
          ? stage
          : service.kind === "visit" &&
              service.report !== null &&
              service.report.usableHours < service.report.ofHours
            ? service
            : null;
      if (!range || range.returnAuthorized !== undefined || !chain.returnAuthorized) return;
      const key = `${route.destination.address}:${booking.setupId}`.toLowerCase();
      let authorized = authorizedSetups.has(key);
      if (!authorized) {
        try {
          authorized = await chain.returnAuthorized(
            route.destination.address,
            booking.setupId,
            route.destination.receipt.blockNumber
          );
        } catch (error) {
          logger.warn("Voucher return authorization is unreadable", { error, booking });
          complete = false;
          return;
        }
        if (authorized) authorizedSetups.add(key);
      }
      range.returnAuthorized = authorized;
    })
  );
  return complete;
}
