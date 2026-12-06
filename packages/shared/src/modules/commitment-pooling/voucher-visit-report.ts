/**
 * A hub day's visit report (PRD-1669): what the steward records about a visit, kept as evidence
 * on the hub-day promise. Hub days are undated passes (ruled 5 December 2026): the offers carry
 * no visit date, and a promise's due date is its deadline, so the day of the visit is the one the
 * report records.
 *
 * The report is an ordinary evidence document (`evidence.ts`, version 1) with a `visitReport`
 * field beside its note and photos, so the promise's evidence timeline still shows it, and a
 * reader that doesn't know the field skips it. Evidence that doesn't parse as a visit report
 * stays ordinary evidence.
 *
 * @module modules/commitment-pooling/voucher-visit-report
 */

import type { Address } from "../../types/domain";
import { logger } from "../app/logger";
import type { GraphQLReader } from "../data/graphql-client";
import { serviceTuple } from "./service-access-chain-values";
import { SERVICE_ISSUER_ROUTES } from "./service-issuer-metadata";
import type { ServiceIssuerRoute } from "./service-issuer-types";
import type { CommitmentVisitReportRecord } from "./evidence";
import type { VoucherVisitReport, VoucherVisitReportEntry } from "./voucher-console";

/** Bumped only for a change old readers cannot understand. */
const VOUCHER_VISIT_REPORT_VERSION = 1;
/** The issuer catalog's unit for a voucher that redeems for visits to a hub (Tech and Sun's). */
const VISIT_SERVICE_UNIT = "hub visits";
const HOURS_LABEL = "hours";
const MAX_HOURS = 24;
const MAX_NOTE = 2000;
const EVIDENCE_LIMIT = 500;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A calendar day, `YYYY-MM-DD`, that exists. */
export function isVisitDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

const hours = (value: unknown, max: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;

/**
 * The visit report in an evidence document, or null when the document holds none or holds one
 * that is malformed: a day that doesn't exist, hours outside the day, or a missing check-in.
 */
export function parseVoucherVisitReport(raw: unknown): VoucherVisitReport | null {
  if (!raw || typeof raw !== "object") return null;
  const doc = raw as Record<string, unknown>;
  const visit = doc.visitReport as Record<string, unknown> | undefined;
  if (
    doc.version !== 1 ||
    !visit ||
    typeof visit !== "object" ||
    visit.version !== VOUCHER_VISIT_REPORT_VERSION ||
    !isVisitDay(visit.visitedOn) ||
    typeof visit.checkedIn !== "boolean" ||
    !hours(visit.ofHours, MAX_HOURS) ||
    visit.ofHours === 0 ||
    !hours(visit.usableHours, visit.ofHours)
  )
    return null;
  const photos = Array.isArray(doc.media)
    ? doc.media.filter(
        (entry) =>
          entry &&
          typeof entry === "object" &&
          typeof (entry as Record<string, unknown>).cid === "string" &&
          (entry as Record<string, unknown>).kind !== "video"
      ).length
    : 0;
  const note = typeof doc.note === "string" ? doc.note.trim().slice(0, MAX_NOTE) : "";
  return {
    visitedOn: visit.visitedOn,
    checkedIn: visit.checkedIn,
    usableHours: visit.usableHours,
    ofHours: visit.ofHours,
    photos,
    ...(note ? { note } : {}),
  };
}

/**
 * The report record the steward's entry pins as evidence, checked as a reader will check it: a
 * day that exists, attendance, and usable hours within the visit's hours. Throws on anything else,
 * so a malformed report is never sent.
 */
export function voucherVisitReportRecord(
  entry: Pick<VoucherVisitReportEntry, "visitedOn" | "checkedIn" | "usableHours">,
  ofHours: number
): CommitmentVisitReportRecord {
  const record = {
    version: VOUCHER_VISIT_REPORT_VERSION,
    visitedOn: entry.visitedOn,
    checkedIn: entry.checkedIn,
    usableHours: entry.usableHours,
    ofHours,
  } as const;
  if (!parseVoucherVisitReport({ version: 1, visitReport: record }))
    throw new Error("Visit report is malformed");
  return record;
}

/**
 * The hours a booking's visit runs, when the booking is a hub day: its voucher is catalogued as
 * redeeming for hub visits and its offer counts hours. Null for any other booking, which stays a
 * plain count of units.
 */
export function voucherVisitHours(
  booking: { token: Address; issuer: Address; serviceUnits: bigint; unitLabel: string },
  routes: readonly ServiceIssuerRoute[] = SERVICE_ISSUER_ROUTES
): number | null {
  const asset = routes
    .flatMap((route) => route.assets)
    .find(
      (candidate) =>
        same(candidate.token.address, booking.token) && same(candidate.ownerReserve, booking.issuer)
    );
  if (asset?.service.unit !== VISIT_SERVICE_UNIT || booking.unitLabel.trim() !== HOURS_LABEL)
    return null;
  const day = Number(booking.serviceUnits);
  return Number.isInteger(day) && day > 0 && day <= MAX_HOURS ? day : null;
}

/**
 * Each promise's visit report: the newest evidence attached to it whose payload parses as one.
 * Only a pool steward, the lead provider or a contributor can attach evidence
 * (`ProofLib.attachEvidence`), and an offer's only contributor is its lead provider, so the chain
 * already holds who may report. `unreadable` is true when some evidence couldn't be fetched, so
 * a promise without a report may still have one.
 */
export async function readVoucherVisitReports(
  input: { chainId: number; commitmentIds: readonly bigint[] },
  deps: { reader: GraphQLReader; readJson: (cid: string) => Promise<unknown> }
): Promise<{ reports: Map<bigint, VoucherVisitReport>; unreadable: boolean }> {
  const reports = new Map<bigint, VoucherVisitReport>();
  if (!input.commitmentIds.length) return { reports, unreadable: false };
  const result = await deps.reader.query<{ CommitmentEvent: unknown[] }>(
    `query VoucherVisitEvidence($keys: [String!]!) {
      CommitmentEvent(where: {commitmentEntityId: {_in: $keys}, eventType: {_eq: EVIDENCE_ATTACHED}}, order_by: [{timestamp: desc}, {id: desc}], limit: ${EVIDENCE_LIMIT + 1}) {
        id chainId commitmentId actor data timestamp
      }
    }`,
    { keys: input.commitmentIds.map((id) => `${input.chainId}-${id}`) },
    "voucherVisitEvidence"
  );
  if (result.error) throw result.error;
  if (!Array.isArray(result.data.CommitmentEvent)) throw new Error("Visit evidence unavailable");
  const wanted = new Set(input.commitmentIds.map(String));
  // Newest first, so the first report each promise yields is its latest.
  const events = result.data.CommitmentEvent.slice(0, EVIDENCE_LIMIT).map((value) => {
    const row = serviceTuple(value, [
      "id",
      "chainId",
      "commitmentId",
      "actor",
      "data",
      "timestamp",
    ]);
    if (row.chainId !== input.chainId || !wanted.has(String(row.commitmentId)))
      throw new Error("Visit evidence scope mismatch");
    return { commitmentId: BigInt(String(row.commitmentId)), cid: row.data, actor: row.actor };
  });
  let unreadable = result.data.CommitmentEvent.length > EVIDENCE_LIMIT;
  const byPromise = new Map<bigint, { cid: string }[]>();
  for (const event of events) {
    if (typeof event.cid !== "string" || !event.cid.trim() || typeof event.actor !== "string")
      continue;
    byPromise.set(event.commitmentId, [
      ...(byPromise.get(event.commitmentId) ?? []),
      { cid: event.cid.trim() },
    ]);
  }
  await Promise.all(
    [...byPromise].map(async ([commitmentId, evidence]) => {
      for (const { cid } of evidence) {
        let raw: unknown;
        try {
          raw = await deps.readJson(cid);
        } catch (error) {
          logger.warn("Visit evidence is unreadable", { error, cid });
          unreadable = true;
          continue;
        }
        const report = parseVoucherVisitReport(raw);
        if (report) {
          reports.set(commitmentId, report);
          return;
        }
      }
    })
  );
  return { reports, unreadable };
}
