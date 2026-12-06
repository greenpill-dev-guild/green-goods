/**
 * Hub-day visit reports (PRD-1669): hub days are undated passes, so the day of a visit is the one
 * its report records; a report is evidence on the promise whose payload parses as one, and any
 * other evidence stays ordinary evidence.
 */

import { describe, expect, it, vi } from "vitest";
import type { GraphQLReader } from "../modules/data/graphql-client";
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
  visitReport: {
    version: 1,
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
    expect(parseVoucherVisitReport(report({ version: 2 }))).toBeNull();
    expect(parseVoucherVisitReport(report({}, { version: 2 }))).toBeNull();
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
    const visitReport = voucherVisitReportRecord(
      { visitedOn: "2026-12-04", checkedIn: false, usableHours: 2.5 },
      4
    );
    const document = buildCommitmentEvidenceDocument({
      visitReport,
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

describe("reading visit reports from a promise's evidence", () => {
  const event = (commitmentId: string, cid: string, timestamp: number) => ({
    id: `42161-${cid}`,
    chainId: 42161,
    commitmentId,
    actor: "0x2aa64e6d80390f5c017f0313cb908051be2fd35e",
    data: cid,
    timestamp,
  });
  const reader = (events: unknown[]): GraphQLReader =>
    ({
      query: vi.fn(async () => ({ data: { CommitmentEvent: events } })),
    }) as unknown as GraphQLReader;
  const documents: Record<string, unknown> = {
    "bafy-report": report(),
    "bafy-photo-note": { version: 1, note: "Panels cleaned" },
    "bafy-malformed": report({ usableHours: 9 }),
  };
  const readJson = vi.fn(async (cid: string) => {
    if (cid in documents) return documents[cid];
    throw new Error("gateway timeout");
  });

  it("takes each promise's newest evidence that parses as a report", async () => {
    const { reports, unreadable } = await readVoucherVisitReports(
      { chainId: 42161, commitmentIds: [63n, 64n] },
      {
        reader: reader([
          event("63", "bafy-photo-note", 300),
          event("63", "bafy-report", 200),
          event("64", "bafy-malformed", 250),
        ]),
        readJson,
      }
    );
    expect(reports.get(63n)).toMatchObject({ visitedOn: "2026-12-04", usableHours: 4 });
    // A malformed report is ordinary evidence, so promise 64 still waits for one.
    expect(reports.has(64n)).toBe(false);
    expect(unreadable).toBe(false);
  });

  it("says when evidence couldn't be read, so a missing report isn't taken as none", async () => {
    const { reports, unreadable } = await readVoucherVisitReports(
      { chainId: 42161, commitmentIds: [65n] },
      { reader: reader([event("65", "bafy-unpinned", 400)]), readJson }
    );
    expect(reports.size).toBe(0);
    expect(unreadable).toBe(true);
  });

  it("refuses evidence from another chain or promise", async () => {
    await expect(
      readVoucherVisitReports(
        { chainId: 42161, commitmentIds: [63n] },
        { reader: reader([event("99", "bafy-report", 100)]), readJson }
      )
    ).rejects.toThrow("scope mismatch");
  });

  it("asks nothing when no booking is a hub day", async () => {
    const quiet = reader([]);
    await readVoucherVisitReports(
      { chainId: 42161, commitmentIds: [] },
      { reader: quiet, readJson }
    );
    expect(quiet.query).not.toHaveBeenCalled();
  });
});
