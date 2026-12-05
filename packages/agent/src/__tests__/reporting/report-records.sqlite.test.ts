import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The SQLite lane loads no shared setup: PostHog is stood in for here.
const mockPostHog = vi.hoisted(() => ({ capture: vi.fn(), shutdown: vi.fn() }));
vi.mock("posthog-node", () => ({
  PostHog: vi.fn().mockImplementation(function PostHogMock() {
    return mockPostHog;
  }),
}));

import { initAgentAnalytics, resetAgentAnalyticsForTests } from "../../services/analytics";
import { type ClaimedJob, enqueueJob } from "../../services/reporting/jobs";
import { countStuckReports, REPORT_STUCK_AFTER_MS } from "../../services/reporting/report-records";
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
    await countStuckReports(harness.core, {} as ClaimedJob);

    expect(recorded("reports_stuck_counted").at(-1)).toMatchObject({
      stuck_total: 1,
      stuck_work_sending: 1,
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
