/**
 * What the voucher console reads about its bookings beyond their escrow (PRD-1669): each
 * promise's due date and lead, a hub day's report, and whether a return was authorized where a
 * zero ceiling decides the row. None of it decides custody; a part that can't be read leaves the
 * console's read incomplete.
 *
 * @module modules/commitment-pooling/voucher-console-hub-days
 */

import type { Address } from "../../types/domain";
import { logger } from "../app/logger";
import type { GraphQLReader } from "../data/graphql-client";
import type { ServiceLiveChain } from "./service-access-live-chain";
import type { ServiceLiveRoute } from "./service-access-live-config";
import type { VoucherBooking } from "./voucher-console";
import type { Dependencies } from "./voucher-console-live-context";
import { readVoucherPromiseFacts } from "./voucher-promise-facts";
import { readReturnAuthorizations } from "./voucher-return-authorization";
import { readVoucherVisitReports } from "./voucher-visit-report";

/**
 * An evidence document by CID. The document store loads only when a hub day's evidence is read:
 * it binds the IPFS gateway as it loads, which the rest of the console never needs.
 */
async function readEvidenceDocument(
  cid: string,
  options?: { timeoutMs?: number }
): Promise<unknown> {
  const { commitmentDocumentStore } = await import("./document-store");
  return commitmentDocumentStore.readJson(cid, options);
}

/** Fills each booking's due date, report and authorization in place; false when any was unread. */
export async function readBookingHubDays(
  bookings: VoucherBooking[],
  input: { chainId: number; garden: Address },
  context: { route: ServiceLiveRoute; chain: ServiceLiveChain; reader: GraphQLReader },
  deps: Pick<Dependencies, "readJson" | "roleChanges">
): Promise<boolean> {
  const { route, chain, reader } = context;
  // Each promise's lead and due date; without them a booking shows no due date and only a
  // steward's evidence can be its report.
  const facts = await readVoucherPromiseFacts(
    { chainId: input.chainId, commitmentIds: bookings.map((booking) => booking.commitmentId) },
    reader
  ).catch((error: unknown) => {
    logger.warn("Voucher bookings' promises are unreadable", { error, garden: input.garden });
    return null;
  });
  for (const booking of bookings) booking.dueAt = facts?.get(booking.commitmentId)?.dueAt;
  // A hub day's report is evidence on its promise; reading it never decides custody.
  const visits = bookings.filter((booking) => booking.service.kind === "visit");
  const evidence = await readVoucherVisitReports(
    {
      chainId: input.chainId,
      garden: input.garden,
      promises: visits.map(({ commitmentId, service }) => ({
        commitmentId,
        leadProvider: facts?.get(commitmentId)?.leadProvider ?? null,
        hours: service.kind === "visit" ? service.hours : undefined,
      })),
    },
    { reader, readJson: deps.readJson ?? readEvidenceDocument, roleChanges: deps.roleChanges }
  ).catch((error: unknown) => {
    logger.warn("Hub-day visit reports are unavailable", { error, garden: input.garden });
    return { reports: new Map<bigint, never>(), unreadable: true };
  });
  for (const booking of visits)
    if (booking.service.kind === "visit")
      booking.service.report = evidence.reports.get(booking.commitmentId) ?? null;
  const authorizations = await readReturnAuthorizations(bookings, route, chain);
  return facts !== null && !evidence.unreadable && authorizations;
}
