/**
 * A hub day's visit report (PRD-1669): what the steward records about a visit, kept as evidence
 * on the hub-day promise. Hub days are undated passes (ruled 5 December 2026): the offers carry
 * no visit date, and a promise's due date is its deadline, so the day of the visit is the one the
 * report records.
 *
 * The report is an ordinary evidence document (`CommitmentEvidenceDocumentV1`) with a typed
 * `visit` field beside its note and media, so the promise's evidence timeline still shows it, and
 * a reader that doesn't know the field skips it. Evidence that doesn't parse as a visit report, or
 * that neither a steward of the promise's pool nor its lead provider attached, stays ordinary
 * evidence.
 *
 * @module modules/commitment-pooling/voucher-visit-report
 */

import { isAddress } from "viem";
import type { Address } from "../../types/domain";
import { logger } from "../app/logger";
import { getGardenRoleChanges } from "../data/garden-member-history";
import type { GraphQLReader } from "../data/graphql-client";
import { serviceTuple } from "./service-access-chain-values";
import { SERVICE_ISSUER_ROUTES } from "./service-issuer-metadata";
import type { ServiceIssuerRoute } from "./service-issuer-types";
import type { CommitmentVisitRecord } from "./evidence";
import type { VoucherVisitReport, VoucherVisitReportEntry } from "./voucher-console";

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
  const visit = doc.visit as Record<string, unknown> | undefined;
  if (
    doc.version !== 1 ||
    !visit ||
    typeof visit !== "object" ||
    !isVisitDay(visit.visitedOn) ||
    typeof visit.checkedIn !== "boolean" ||
    !hours(visit.ofHours, MAX_HOURS) ||
    visit.ofHours === 0 ||
    !hours(visit.usableHours, visit.ofHours)
  )
    return null;
  // The report's photos are its media: every entry naming a CID that isn't a video.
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
): CommitmentVisitRecord {
  const record = {
    visitedOn: entry.visitedOn,
    checkedIn: entry.checkedIn,
    usableHours: entry.usableHours,
    ofHours,
  } as const;
  if (!parseVoucherVisitReport({ version: 1, visit: record }))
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

/** Garden roles whose holders steward a pool: `IHatsModule.GardenRole` Steward and Owner. */
const POOL_STEWARD_ROLES = new Set(["steward", "owner"]);

type RoleChanges = Awaited<ReturnType<typeof getGardenRoleChanges>>;

/**
 * An evidence document by CID. The document store loads only when a visit's evidence is read: it
 * binds the IPFS gateway as it loads, which most readers of this module never need.
 */
export async function readVisitEvidenceDocument(cid: string): Promise<unknown> {
  const { commitmentDocumentStore } = await import("./document-store");
  return commitmentDocumentStore.readJson(cid);
}

/**
 * Whether `account` held a pool steward's role when the evidence landed, at `at` seconds. The
 * index orders an attachment and a role change only by second, so a change in that same second
 * can't be placed: a grant then counts for nothing and a revoke counts as taken away.
 */
function stewardedAt(changes: RoleChanges, account: Address, at: number): boolean {
  const held = new Set<string>();
  const ms = at * 1000;
  for (const change of [...changes].reverse()) {
    if (!same(change.account, account) || !POOL_STEWARD_ROLES.has(change.role)) continue;
    if (change.at > ms) break;
    if (change.kind === "revoked") held.delete(change.role);
    else if (change.at < ms) held.add(change.role);
  }
  return held.size > 0;
}

interface EvidenceEvent {
  commitmentId: bigint;
  type: "EVIDENCE_ATTACHED" | "READY_FOR_CONFIRMATION";
  cid: string | null;
  actor: Address | null;
  timestamp: number;
  tx: string;
  logIndex: number;
}

/** Later first: by second, and within one transaction by log index (Add and Send is one). */
const later = (a: EvidenceEvent, b: EvidenceEvent) =>
  b.timestamp - a.timestamp || (a.tx === b.tx ? b.logIndex - a.logIndex : 0);

/**
 * Each promise's visit report: of the evidence its pool's steward or its lead provider attached
 * before the promise went ReadyForConfirmation (all of it, while it hasn't), the latest that
 * parses as one. Contributors and the module owner may attach evidence too
 * (`ProofLib.attachEvidence`), but theirs stays ordinary evidence. A steward is whoever held the
 * garden's Steward or Owner role, by the index's role history, when the evidence landed.
 * `unreadable` is true when some evidence or the role history couldn't be read, so a promise
 * without a report may still have one.
 */
export async function readVoucherVisitReports(
  input: {
    chainId: number;
    garden: Address;
    promises: readonly { commitmentId: bigint; leadProvider: Address | null }[];
  },
  deps: {
    reader: GraphQLReader;
    readJson: (cid: string) => Promise<unknown>;
    roleChanges?: (scope: { garden: Address; chainId: number }) => Promise<RoleChanges>;
  }
): Promise<{ reports: Map<bigint, VoucherVisitReport>; unreadable: boolean }> {
  const reports = new Map<bigint, VoucherVisitReport>();
  if (!input.promises.length) return { reports, unreadable: false };
  const leads = new Map(input.promises.map((p) => [p.commitmentId, p.leadProvider]));
  const result = await deps.reader.query<{ CommitmentEvent: unknown[] }>(
    `query VoucherVisitEvidence($keys: [String!]!) {
      CommitmentEvent(where: {commitmentEntityId: {_in: $keys}, eventType: {_in: [EVIDENCE_ATTACHED, READY_FOR_CONFIRMATION]}}, order_by: [{timestamp: desc}, {id: desc}], limit: ${EVIDENCE_LIMIT + 1}) {
        id chainId commitmentId eventType actor data txHash timestamp
      }
    }`,
    { keys: input.promises.map((p) => `${input.chainId}-${p.commitmentId}`) },
    "voucherVisitEvidence"
  );
  if (result.error) throw result.error;
  if (!Array.isArray(result.data.CommitmentEvent)) throw new Error("Visit evidence unavailable");
  const events = result.data.CommitmentEvent.slice(0, EVIDENCE_LIMIT).map(
    (value): EvidenceEvent => {
      const row = serviceTuple(value, [
        "id",
        "chainId",
        "commitmentId",
        "eventType",
        "actor",
        "data",
        "txHash",
        "timestamp",
      ]);
      const commitmentId = BigInt(String(row.commitmentId));
      if (row.chainId !== input.chainId || !leads.has(commitmentId))
        throw new Error("Visit evidence scope mismatch");
      if (
        (row.eventType !== "EVIDENCE_ATTACHED" && row.eventType !== "READY_FOR_CONFIRMATION") ||
        typeof row.txHash !== "string" ||
        typeof row.timestamp !== "number"
      )
        throw new Error("Malformed visit evidence");
      return {
        commitmentId,
        type: row.eventType,
        cid: typeof row.data === "string" && row.data.trim() ? row.data.trim() : null,
        actor:
          typeof row.actor === "string" && isAddress(row.actor) ? (row.actor as Address) : null,
        timestamp: row.timestamp,
        tx: row.txHash.toLowerCase(),
        logIndex: Number(String(row.id).split("-").at(-1)),
      };
    }
  );
  let unreadable = result.data.CommitmentEvent.length > EVIDENCE_LIMIT;
  const byPromise = new Map<bigint, EvidenceEvent[]>();
  for (const event of [...events].sort(later))
    byPromise.set(event.commitmentId, [...(byPromise.get(event.commitmentId) ?? []), event]);
  // Read the garden's role history only when someone other than a lead attached evidence.
  const needsRoles = events.some(
    (e) =>
      e.type === "EVIDENCE_ATTACHED" && e.actor && !sameLead(leads.get(e.commitmentId), e.actor)
  );
  const roles: RoleChanges | null = needsRoles
    ? await (deps.roleChanges ?? ((scope) => getGardenRoleChanges(scope, deps.reader)))({
        garden: input.garden,
        chainId: input.chainId,
      }).catch((error: unknown) => {
        logger.warn("Visit reporters' roles are unreadable", { error, garden: input.garden });
        unreadable = true;
        return null;
      })
    : [];
  await Promise.all(
    [...byPromise].map(async ([commitmentId, timeline]) => {
      // Later first, so the first ReadyForConfirmation is the latest; evidence after it is no report.
      const ready = timeline.find((e) => e.type === "READY_FOR_CONFIRMATION");
      for (const event of timeline) {
        if (event.type !== "EVIDENCE_ATTACHED" || !event.cid || !event.actor) continue;
        if (ready && later(ready, event) > 0) continue;
        const reporter =
          sameLead(leads.get(commitmentId), event.actor) ||
          (roles !== null && stewardedAt(roles, event.actor, event.timestamp));
        if (!reporter) continue;
        let raw: unknown;
        try {
          raw = await deps.readJson(event.cid);
        } catch (error) {
          logger.warn("Visit evidence is unreadable", { error, cid: event.cid });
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

const sameLead = (lead: Address | null | undefined, actor: Address) =>
  lead !== null && lead !== undefined && same(lead, actor);
