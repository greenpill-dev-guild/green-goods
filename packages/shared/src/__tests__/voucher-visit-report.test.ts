/**
 * Hub-day visit reports (PRD-1669): hub days are undated passes, so the day of a visit is the one
 * its report records; a report is evidence on the promise with a valid `visit` field, attached by
 * a steward of the promise's pool or its lead provider before the promise went
 * ReadyForConfirmation. Any other evidence stays ordinary evidence.
 */

import { describe, expect, it, vi } from "vitest";
import type { GraphQLReader } from "../modules/data/graphql-client";
import type { Address } from "../types/domain";
import { SERVICE_LIVE_ROUTES } from "../modules/commitment-pooling/service-access-live-config";
import { buildCommitmentEvidenceDocument } from "../modules/commitment-pooling/evidence";
import {
  isVisitDay,
  parseVoucherVisitReport,
  readVoucherVisitReports,
  voucherVisitHours,
  voucherVisitReportRecord,
} from "../modules/commitment-pooling/voucher-visit-report";

const report = (visit: Record<string, unknown> = {}, doc: Record<string, unknown> = {}) => ({
  version: 1,
  note: "Mara worked the whole day from the hub.",
  media: [
    { cid: "bafy-photo-1", mime: "image/jpeg", kind: "photo" },
    { cid: "bafy-photo-2", mime: "image/jpeg", kind: "photo" },
    { cid: "bafy-clip", mime: "video/mp4", kind: "video" },
  ],
  visit: {
    visitedOn: "2026-12-04",
    checkedIn: true,
    usableHours: 4,
    ofHours: 4,
    ...visit,
  },
  ...doc,
});

describe("a visit report", () => {
  it("parses the day, attendance, hours, photos and note from an evidence document", () => {
    expect(parseVoucherVisitReport(report())).toEqual({
      visitedOn: "2026-12-04",
      checkedIn: true,
      usableHours: 4,
      ofHours: 4,
      photos: 2,
      note: "Mara worked the whole day from the hub.",
    });
  });

  it("leaves ordinary evidence, and any malformed report, as no report", () => {
    expect(parseVoucherVisitReport({ version: 1, note: "Fixed the inverter" })).toBeNull();
    expect(parseVoucherVisitReport(report({ visitedOn: "2026-02-30" }))).toBeNull();
    expect(parseVoucherVisitReport(report({ visitedOn: "4 Dec 2026" }))).toBeNull();
    expect(parseVoucherVisitReport(report({ usableHours: 5 }))).toBeNull();
    expect(parseVoucherVisitReport(report({ ofHours: 0, usableHours: 0 }))).toBeNull();
    expect(parseVoucherVisitReport(report({ checkedIn: "yes" }))).toBeNull();
    expect(parseVoucherVisitReport(report({}, { version: 2 }))).toBeNull();
    // The earlier draft's field is not a report.
    const { visit, ...rest } = report();
    expect(parseVoucherVisitReport({ ...rest, visitReport: visit })).toBeNull();
    expect(parseVoucherVisitReport("not a document")).toBeNull();
  });

  it("knows a calendar day only when it exists", () => {
    expect(isVisitDay("2028-02-29")).toBe(true);
    expect(isVisitDay("2026-02-29")).toBe(false);
    expect(isVisitDay("2026-12-4")).toBe(false);
  });
});

// PRD-1668: what Report Visit pins is what the read takes back as the report.
describe("writing a visit report", () => {
  it("builds an evidence document that reads back as the same report", () => {
    const visit = voucherVisitReportRecord(
      { visitedOn: "2026-12-04", checkedIn: false, usableHours: 2.5 },
      4
    );
    const document = buildCommitmentEvidenceDocument({
      visit,
      media: [{ cid: "bafy-photo-1", mime: "image/jpeg", kind: "photo" }],
    });
    expect(parseVoucherVisitReport(document)).toEqual({
      visitedOn: "2026-12-04",
      checkedIn: false,
      usableHours: 2.5,
      ofHours: 4,
      photos: 1,
    });
  });

  it("refuses to build a report outside the day or the day's hours", () => {
    expect(() =>
      voucherVisitReportRecord({ visitedOn: "2026-13-01", checkedIn: true, usableHours: 1 }, 4)
    ).toThrow("malformed");
    expect(() =>
      voucherVisitReportRecord({ visitedOn: "2026-12-04", checkedIn: true, usableHours: 4.5 }, 4)
    ).toThrow("malformed");
  });
});

describe("which bookings are hub days", () => {
  const route = SERVICE_LIVE_ROUTES[0]!;
  const asset = (symbol: string) => route.assets.find((a) => a.symbol === symbol)!;

  it("is a booking whose voucher redeems for hub visits and whose offer counts hours", () => {
    const tsv = asset("TSV");
    const booking = { token: tsv.token, issuer: tsv.issuer, serviceUnits: 4n, unitLabel: "hours" };
    expect(voucherVisitHours(booking)).toBe(4);
    expect(voucherVisitHours({ ...booking, unitLabel: "seat days" })).toBeNull();
  });

  it("leaves every other booking a plain count of units", () => {
    const ggv = asset("GGV");
    expect(
      voucherVisitHours({
        token: ggv.token,
        issuer: ggv.issuer,
        serviceUnits: 4n,
        unitLabel: "hours",
      })
    ).toBeNull();
  });
});

/** Evidence CIDs in the shape a pinned document has: bare CIDv1, as the chain records them. */
const CID = {
  REPORT: `bafybei${"a".repeat(52)}`,
  SHORT: `bafybei${"b".repeat(52)}`,
  PHOTO_NOTE: `bafybei${"c".repeat(52)}`,
  MALFORMED: `bafybei${"d".repeat(52)}`,
  UNPINNED: `bafybei${"e".repeat(52)}`,
};

describe("reading visit reports from a promise's evidence", () => {
  const GARDEN = "0x6166e1964447e0959bc7c8d543db3ab82db65044" as Address;
  const LEAD = "0x2aa64e6d80390f5c017f0313cb908051be2fd35e" as Address;
  const STEWARD = "0x58cdcd3be7d834d34fdf5feffe2a692544ddd3ce" as Address;
  const CONTRIBUTOR = "0x1111111111111111111111111111111111111111" as Address;
  let tx = 0;
  const event = (
    commitmentId: string,
    cid: string | null,
    timestamp: number,
    over: { actor?: Address; type?: string; tx?: string; logIndex?: number } = {}
  ) => {
    const hash = over.tx ?? `0x${(++tx).toString(16).padStart(64, "0")}`;
    return {
      id: `42161-${hash}-${over.logIndex ?? 0}`,
      chainId: 42161,
      commitmentId,
      eventType: over.type ?? "EVIDENCE_ATTACHED",
      actor: over.actor ?? LEAD,
      data: cid,
      txHash: hash,
      timestamp,
    };
  };
  const reader = (events: unknown[]): GraphQLReader =>
    ({
      query: vi.fn(async () => ({ data: { CommitmentEvent: events } })),
    }) as unknown as GraphQLReader;
  const documents: Record<string, unknown> = {
    [CID.REPORT]: report(),
    [CID.SHORT]: report({ usableHours: 2 }),
    [CID.PHOTO_NOTE]: { version: 1, note: "Panels cleaned" },
    [CID.MALFORMED]: report({ usableHours: 9 }),
  };
  const readJson = vi.fn(async (cid: string) => {
    if (cid in documents) return documents[cid];
    throw new Error("gateway timeout");
  });
  /** The steward held Steward from second 100 until it was revoked at second 500. */
  const roleChanges = vi.fn(async () => [
    { id: "r2", account: STEWARD, role: "steward" as const, kind: "revoked" as const, at: 500_000 },
    { id: "r1", account: STEWARD, role: "steward" as const, kind: "joined" as const, at: 100_000 },
  ]);
  const read = (
    events: unknown[],
    promises: { commitmentId: bigint; leadProvider: Address | null }[] = [
      { commitmentId: 63n, leadProvider: LEAD },
    ]
  ) =>
    readVoucherVisitReports(
      { chainId: 42161, garden: GARDEN, promises },
      { reader: reader(events), readJson, roleChanges }
    );

  it("takes each promise's newest evidence that parses as a report", async () => {
    const { reports, unreadable } = await read(
      [
        event("63", CID.PHOTO_NOTE, 300),
        event("63", CID.REPORT, 200),
        event("64", CID.MALFORMED, 250),
      ],
      [
        { commitmentId: 63n, leadProvider: LEAD },
        { commitmentId: 64n, leadProvider: LEAD },
      ]
    );
    expect(reports.get(63n)).toMatchObject({ visitedOn: "2026-12-04", usableHours: 4 });
    // A malformed report is ordinary evidence, so promise 64 still waits for one.
    expect(reports.has(64n)).toBe(false);
    expect(unreadable).toBe(false);
  });

  it("counts a report from a steward of the pool when they held the role, or from the lead", async () => {
    const steward = (at: number) =>
      read([event("63", CID.REPORT, at, { actor: STEWARD })]).then(({ reports }) =>
        reports.has(63n)
      );
    expect(await steward(300)).toBe(true);
    // Before the grant, in its own second, and after the revoke, they were no steward.
    expect(await steward(50)).toBe(false);
    expect(await steward(100)).toBe(false);
    expect(await steward(600)).toBe(false);
    const contributor = await read([event("63", CID.REPORT, 300, { actor: CONTRIBUTOR })]);
    expect(contributor.reports.has(63n)).toBe(false);
    // The lead's report needs no role history.
    roleChanges.mockClear();
    expect((await read([event("63", CID.REPORT, 300)])).reports.has(63n)).toBe(true);
    expect(roleChanges).not.toHaveBeenCalled();
  });

  it("takes the latest report attached before the promise went ReadyForConfirmation", async () => {
    const send = `0x${"f".repeat(64)}`;
    const { reports } = await read([
      event("63", CID.SHORT, 400),
      event("63", null, 300, { type: "READY_FOR_CONFIRMATION", tx: send, logIndex: 4 }),
      event("63", CID.REPORT, 300, { tx: send, logIndex: 3 }),
      event("63", CID.SHORT, 200),
    ]);
    // The report sent with Add and Send counts; the one attached after the send doesn't.
    expect(reports.get(63n)).toMatchObject({ usableHours: 4 });
  });

  it("says when evidence or the role history couldn't be read, so no report isn't taken as none", async () => {
    const missing = await read([event("63", CID.UNPINNED, 400)]);
    expect(missing.reports.size).toBe(0);
    expect(missing.unreadable).toBe(true);
    roleChanges.mockRejectedValueOnce(new Error("indexer down"));
    const roles = await read([event("63", CID.REPORT, 300, { actor: STEWARD })]);
    expect(roles).toMatchObject({ unreadable: true });
    expect(roles.reports.size).toBe(0);
  });

  it("counts a report from the garden's Owner, as from a Steward", async () => {
    const OWNER = "0x3333333333333333333333333333333333333333" as Address;
    const { reports } = await readVoucherVisitReports(
      { chainId: 42161, garden: GARDEN, promises: [{ commitmentId: 63n, leadProvider: LEAD }] },
      {
        reader: reader([event("63", CID.REPORT, 300, { actor: OWNER })]),
        readJson,
        roleChanges: async () => [
          {
            id: "o1",
            account: OWNER,
            role: "owner" as const,
            kind: "joined" as const,
            at: 100_000,
          },
        ],
      }
    );
    expect(reports.get(63n)).toMatchObject({ usableHours: 4 });
  });

  // A report's CID is fetched only through the configured gateways: a bare CID or ipfs://.
  it("reads a bare or ipfs:// CID, and never fetches any other reference", async () => {
    const fetched = vi.fn(async () => report());
    const readFrom = (data: string) =>
      readVoucherVisitReports(
        { chainId: 42161, garden: GARDEN, promises: [{ commitmentId: 63n, leadProvider: LEAD }] },
        { reader: reader([event("63", data, 300)]), readJson: fetched, roleChanges }
      );
    expect((await readFrom(`ipfs://${CID.SHORT}`)).reports.has(63n)).toBe(true);
    expect(fetched).toHaveBeenCalledWith(CID.SHORT, { timeoutMs: expect.any(Number) });
    fetched.mockClear();
    for (const data of [`https://evil.example/${CID.REPORT}`, "bafy-not-a-cid", "../etc"]) {
      expect((await readFrom(data)).reports.has(63n)).toBe(false);
    }
    expect(fetched).not.toHaveBeenCalled();
  });

  it("reads each document once, and takes a report only for the visit's own hours", async () => {
    const once = vi.fn(async () => report());
    const readWith = (hours: number) =>
      readVoucherVisitReports(
        {
          chainId: 42161,
          garden: GARDEN,
          promises: [{ commitmentId: 63n, leadProvider: LEAD, hours }],
        },
        { reader: reader([event("63", CID.REPORT, 300)]), readJson: once, roleChanges }
      );
    expect((await readWith(4)).reports.has(63n)).toBe(true);
    // A report for an 8-hour day on a 4-hour booking is ordinary evidence.
    expect((await readWith(8)).reports.has(63n)).toBe(false);
    expect(once).toHaveBeenCalledTimes(1);
  });

  it("refuses evidence from another chain or promise", async () => {
    await expect(read([event("99", CID.REPORT, 100)])).rejects.toThrow("scope mismatch");
  });

  it("asks nothing when no booking is a hub day", async () => {
    const quiet = reader([]);
    await readVoucherVisitReports(
      { chainId: 42161, garden: GARDEN, promises: [] },
      { reader: quiet, readJson }
    );
    expect(quiet.query).not.toHaveBeenCalled();
  });
});
