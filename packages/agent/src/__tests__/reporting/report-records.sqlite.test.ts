import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The SQLite lane loads no shared setup: PostHog is stood in for here.
const mockPostHog = vi.hoisted(() => ({ capture: vi.fn(), shutdown: vi.fn() }));
vi.mock("posthog-node", () => ({
  PostHog: vi.fn().mockImplementation(function PostHogMock() {
    return mockPostHog;
  }),
}));

import { initAgentAnalytics, resetAgentAnalyticsForTests } from "../../services/analytics";
import { afterTransaction, inTransaction } from "../../services/reporting/database";
import { type ClaimedJob, enqueueJob } from "../../services/reporting/jobs";
import {
  countStuckReports,
  recordReportStage,
  REPORT_STUCK_AFTER_MS,
} from "../../services/reporting/report-records";
import {
  adaAccount,
  confirmLinkAndPublish,
  openSigningPage,
  reportOutcome,
  reserve,
} from "./support/flows";
import { Harness } from "./support/harness";

let harness: Harness;

const recorded = (event: string) =>
  mockPostHog.capture.mock.calls
    .map(([capture]) => capture as { event: string; properties: Record<string, unknown> })
    .filter((capture) => capture.event === event)
    .map((capture) => capture.properties);

beforeEach(() => {
  resetAgentAnalyticsForTests();
  mockPostHog.capture.mockReset();
  initAgentAnalytics({ apiKey: "phc_agent_test", enabled: true });
  harness = new Harness();
});

afterEach(() => {
  harness.close();
  resetAgentAnalyticsForTests();
});

describe("a report's records (PRD-1508)", () => {
  it("records each stage its publication enters, once, with nothing it reported", async () => {
    await confirmLinkAndPublish(harness);
    const { browser, view, envelope } = await openSigningPage(harness);
    const attempt = await reserve(browser, view, envelope);
    const hash = harness.chain.submit({
      attester: adaAccount.address,
      to: envelope.call.to,
      data: envelope.call.data,
    });
    await reportOutcome(browser, view, envelope, attempt.body.attemptId, {
      kind: "broadcast",
      transactionHash: hash,
    });
    await harness.drain();

    const stages = recorded("report_stage_changed");
    expect(stages.map((stage) => stage.stage)).toContain("published");
    expect(stages[0]).toMatchObject({ report_kind: "work", previous_stage: null });
    // One record per stage entered: a stage is never recorded twice in a row.
    for (let i = 1; i < stages.length; i += 1)
      expect(stages[i]?.previous_stage).toBe(stages[i - 1]?.stage);
    const sent = JSON.stringify(stages).toLowerCase();
    expect(sent).not.toContain("baobab");
    expect(sent).not.toContain(adaAccount.address.toLowerCase());
    // The operation id is published as the work's client id: the records carry a keyed id instead.
    const operationId = view.operation?.operationId ?? "";
    expect(sent).not.toContain(operationId.toLowerCase());
    expect(new Set(stages.map((stage) => stage.operation_id)).size).toBe(1);
  });

  it("records nothing for a write that rolls back", () => {
    expect(() =>
      inTransaction(harness.core.db, () => {
        recordReportStage(
          harness.core,
          { id: "op-rolled-back", kind: "work" },
          "sending",
          "prepared"
        );
        throw new Error("budget refused");
      })
    ).toThrow("budget refused");
    inTransaction(harness.core.db, () => {
      recordReportStage(harness.core, { id: "op-kept", kind: "work" }, "sending", "prepared");
    });

    expect(recorded("report_stage_changed")).toHaveLength(1);
  });

  it("runs a write's effects only once it commits, whatever its savepoints and effects do", () => {
    const db = harness.core.db;
    const ran: string[] = [];
    const result = inTransaction(db, () => {
      afterTransaction(db, () => ran.push("kept"));
      // A savepoint that rolls back drops what it queued, though the outer write goes on.
      try {
        inTransaction(db, () => {
          afterTransaction(db, () => ran.push("rolled back"));
          throw new Error("savepoint refused");
        });
      } catch {}
      afterTransaction(db, () => {
        throw new Error("effect failed");
      });
      afterTransaction(db, () => ran.push("after a failed effect"));
      expect(ran).toEqual([]);
      return "committed";
    });

    // An effect that throws never makes the committed write look failed, nor stops the rest.
    expect(result).toBe("committed");
    expect(ran).toEqual(["kept", "after a failed effect"]);

    // A transaction opened some other way holds nothing for a later commit to send.
    db.transaction(() => afterTransaction(db, () => ran.push("raw")))();
    inTransaction(db, () => undefined);
    expect(ran).toEqual(["kept", "after a failed effect", "raw"]);
  });

  it("counts reports stuck in a stage they should pass, and records a count of zero too", async () => {
    enqueueJob(harness.core, { kind: "report_stuck_count", subjectId: "reports", dedupeKey: "a" });
    await harness.drain();
    expect(recorded("reports_stuck_counted")).toEqual([
      expect.objectContaining({ stuck_total: 0, stuck_after_ms: REPORT_STUCK_AFTER_MS }),
    ]);

    // A send reserved and never answered sits in a stage it should pass.
    await confirmLinkAndPublish(harness);
    const { browser, view, envelope } = await openSigningPage(harness);
    await reserve(browser, view, envelope);
    harness.clock.advance(REPORT_STUCK_AFTER_MS + 1);
    // Counted at this moment: a drain would also run the watch that settles a stale send.
    await countStuckReports(harness.core, { payload: {} } as unknown as ClaimedJob);

    expect(recorded("reports_stuck_counted").at(-1)).toMatchObject({
      stuck_total: 1,
      stuck_work_sending: 1,
    });

    // A report its gardener gave up on is abandoned, not stuck.
    harness.core.db.run("UPDATE work_drafts SET lifecycle = 'cancelled'");
    await countStuckReports(harness.core, { payload: { slot: 7 } } as unknown as ClaimedJob);
    expect(recorded("reports_stuck_counted").at(-1)).toMatchObject({
      stuck_total: 0,
      count_slot: 7,
    });
  });

  it("does not count a report waiting on its owner's signature as stuck", async () => {
    await confirmLinkAndPublish(harness);
    await openSigningPage(harness);
    harness.clock.advance(REPORT_STUCK_AFTER_MS + 1);
    enqueueJob(harness.core, { kind: "report_stuck_count", subjectId: "reports", dedupeKey: "p" });
    await harness.drain();

    expect(recorded("reports_stuck_counted").at(-1)).toMatchObject({ stuck_total: 0 });
  });
});
