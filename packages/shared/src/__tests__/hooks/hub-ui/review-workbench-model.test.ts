/**
 * buildReviewStageModel — stage counts and visibility
 *
 * A count on the rail means "waiting on you", so it reads the unfiltered
 * queues: a search never shifts it (#563 review P2). Assessments and Hypercerts
 * list records, which wait on no one, and carry no count (DL-082).
 */

import { describe, expect, it } from "vitest";

import {
  buildReviewStageModel,
  getReviewRefreshFailures,
  hasReviewStageDataError,
  resolveReviewRouteState,
  resolveReviewSheetSelection,
  selectReviewStageContent,
} from "../../../hooks/hub-ui/review/review.workbenchModel";

const baseInput = {
  requestedStage: "work" as const,
  canManage: true,
  canReview: true,
};

describe("buildReviewStageModel stageCounts", () => {
  it.each([
    "work",
    "certify",
  ] as const)("counts pending work only, whichever stage is open (%s)", (requestedStage) => {
    const { stageCounts } = buildReviewStageModel({
      ...baseInput,
      requestedStage,
      works: [{ status: "pending" }, { status: "pending" }, { status: "approved" }],
    });

    expect(stageCounts.work).toBe(2);
    // Approved work is a scope of the Work tab, not a queue of its own.
    expect(stageCounts.assess).toBeUndefined();
    expect(stageCounts.certify).toBeUndefined();
  });

  it("counts the Confirm stage from the confirmation queue and shows it only to a steward", () => {
    const steward = buildReviewStageModel({
      ...baseInput,
      canConfirm: true,
      confirmCount: 3,
      works: [],
    });
    expect(steward.fallbackStage).toBe("work");
    expect(steward.stageCounts.confirm).toBe(3);
    expect(steward.stageVisibility.confirm).toBe(true);
    expect(steward.stages.map((stage) => stage.id)).toEqual([
      "work",
      "confirm",
      "assess",
      "certify",
    ]);

    const evaluator = buildReviewStageModel({
      ...baseInput,
      canManage: false,
      canConfirm: false,
      confirmCount: 3,
      requestedStage: "confirm",
      works: [],
    });
    expect(evaluator.stageVisibility.confirm).toBe(false);
    // A stage the reader cannot see clamps to a visible one, never to an empty Confirm.
    expect(evaluator.stage).not.toBe("confirm");
  });
});

describe("getReviewRefreshFailures", () => {
  const failed = new Error("read failed");
  const read = {
    assessmentsError: null,
    assessments: [{}],
    hypercertsError: null,
    hypercerts: [{}],
  };

  it.each([
    ["nothing, while every read is current", {}, [false, false]],
    ["only the assessments whose refresh failed", { assessmentsError: failed }, [true, false]],
    ["only the hypercerts whose refresh failed", { hypercertsError: failed }, [false, true]],
    [
      "nothing for a tab with no earlier read to keep, which says it could not be read instead",
      { hypercertsError: failed, hypercerts: [] },
      [false, false],
    ],
  ])("marks %s", (_case, changes, marked) => {
    const failures = getReviewRefreshFailures({ ...read, ...changes });
    expect([failures.assessmentsRefreshFailed, failures.hypercertsRefreshFailed]).toEqual(marked);
  });
});

describe("hasReviewStageDataError", () => {
  const failed = new Error("read failed");
  const held = [{}, {}];
  const read = {
    error: null,
    worksError: null,
    assessmentsError: null,
    assessments: [],
    fetchingAssessments: false,
    hypercertsError: null,
    hypercerts: [],
    hypercertsLoading: false,
  };

  // A failed read is not an empty list, and each tab answers for its own read:
  // an outage in one source must not blank a tab whose records loaded.
  it.each([
    ["a garden that could not be read marks every stage", "assess", { error: failed }, true],
    [
      "a garden whose refresh failed keeps the assessments already read",
      "assess",
      { error: failed, assessments: held },
      false,
    ],
    [
      "a garden whose refresh failed keeps the hypercerts already read",
      "certify",
      { error: failed, hypercerts: held },
      false,
    ],
    [
      "a garden whose refresh failed waits for the first assessment read",
      "assess",
      { error: failed, fetchingAssessments: true },
      false,
    ],
    [
      "a garden whose refresh failed waits for the first hypercert read",
      "certify",
      { error: failed, hypercertsLoading: true },
      false,
    ],
    [
      "a garden that could not be read marks the Work tab whatever the record tabs hold",
      "work",
      { error: failed, assessments: held, hypercerts: held },
      true,
    ],
    ["a failed work read marks the Work tab", "work", { worksError: failed }, true],
    [
      "a failed work read leaves the Assessments tab alone",
      "assess",
      { worksError: failed },
      false,
    ],
    [
      "a failed work read leaves the Hypercerts tab alone",
      "certify",
      { worksError: failed },
      false,
    ],
    [
      "a failed assessment read with nothing to show marks the Assessments tab",
      "assess",
      { assessmentsError: failed },
      true,
    ],
    [
      "a failed refresh keeps the assessments already read",
      "assess",
      { assessmentsError: failed, assessments: held },
      false,
    ],
    [
      "a failed assessment read leaves the Work tab reviewable",
      "work",
      { assessmentsError: failed },
      false,
    ],
    [
      "a failed hypercert read with nothing to show marks the Hypercerts tab",
      "certify",
      { hypercertsError: failed },
      true,
    ],
    [
      "a failed refresh keeps the hypercerts already read",
      "certify",
      { hypercertsError: failed, hypercerts: held },
      false,
    ],
    [
      "a failed hypercert read leaves the Work tab reviewable",
      "work",
      { hypercertsError: failed },
      false,
    ],
    [
      "the Confirm stage answers for its own queue",
      "confirm",
      { worksError: failed, assessmentsError: failed, hypercertsError: failed },
      false,
    ],
  ] as const)("%s", (_label, stage, overrides, expected) => {
    expect(hasReviewStageDataError(stage, { ...read, ...overrides })).toBe(expected);
  });
});

describe("Review workbench routing policy", () => {
  it.each([
    "work",
    "assess",
    "confirm",
    "certify",
  ] as const)("routes the %s stage to its matching queue", (stage) => {
    expect(selectReviewStageContent(stage)).toBe(stage);
  });

  it("prioritizes a route-backed work inspector over persisted selection", () => {
    expect(
      resolveReviewSheetSelection({
        routeWorkId: "route-work",
        routeCertificationId: "certification",
        activeWorkDetailId: "active-work",
        hasSelectedCertification: true,
      })
    ).toEqual({ kind: "work", id: "route-work" });
  });

  it("closes the inspector after the detail route leaves, despite retained work selection", () => {
    expect(
      resolveReviewSheetSelection({
        activeWorkDetailId: "active-work",
        hasSelectedCertification: true,
      })
    ).toBeNull();
  });

  it.each([
    ["certification route", { routeCertificationId: "certification" }, "certification"],
  ] as const)("resolves a %s inspector", (_label, overrides, kind) => {
    expect(
      resolveReviewSheetSelection({
        activeWorkDetailId: null,
        hasSelectedCertification: false,
        ...overrides,
      })
    ).toEqual({ kind });
  });

  it("does not reopen an assessment from retained selection after its route closes", () => {
    expect(
      resolveReviewSheetSelection({
        activeWorkDetailId: null,
        hasSelectedCertification: true,
      })
    ).toBeNull();
  });

  it("returns no inspector without route or selection state", () => {
    expect(
      resolveReviewSheetSelection({
        activeWorkDetailId: null,
        hasSelectedCertification: false,
      })
    ).toBeNull();
  });
});

/**
 * Two-click investigation — what does the model do at a full-page create route?
 *
 * Hypothesis under test (Explore agent): navigating to /review/assess/create makes
 * the stage-sync effect (requestedStage !== stage) replace-navigate to the bare
 * stage, stripping /create and forcing a second click. The effect only fires
 * when stage diverges from requestedStage — so this pins WHEN that happens.
 */
describe("Review create-route stage resolution (two-click investigation)", () => {
  const routeStateFor = (pathname: string) =>
    resolveReviewRouteState({
      pathname,
      sortParam: null,
      routedWorkIdParam: undefined,
      routedAssessmentIdParam: undefined,
      activeContentId: null,
    });

  it.each(["/review/confirm", "/review/confirm/9"])("resolves %s to Confirm", (path) => {
    expect(routeStateFor(path).requestedStage).toBe("confirm");
  });

  it("treats /review/assess/create as the assess stage with no sheet content", () => {
    const s = routeStateFor("/review/assess/create");
    expect(s.requestedStage).toBe("assess");
    expect(s.routeSheetContentId).toBeNull();
  });

  it("does NOT diverge stage from requestedStage when the steward can assess (no redirect)", () => {
    const { stage } = buildReviewStageModel({
      requestedStage: "assess",
      canManage: true,
      canReview: true,
      works: [],
    });
    // stage === requestedStage → the effect's `requestedStage === stage` guard
    // returns early → no redirect. So a permitted steward does NOT hit the
    // stripping mechanism — the two-click cause for them lies elsewhere.
    expect(stage).toBe("assess");
  });

  it("clamps stage to a visible fallback when the viewer cannot assess (a legitimate permission redirect, not the two-click bug)", () => {
    const { stage } = buildReviewStageModel({
      requestedStage: "assess",
      canManage: true,
      canReview: false,
      works: [],
    });
    expect(stage).not.toBe("assess");
    expect(stage).toBe("work"); // first visible stage
  });
});
