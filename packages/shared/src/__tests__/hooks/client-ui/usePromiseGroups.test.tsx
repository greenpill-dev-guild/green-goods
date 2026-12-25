/** @vitest-environment happy-dom */
// TEST-QUALITY: allow-small-test-file - the due clock's wiring into the Promises tab's group rows; how a set folds into one row and the count rule itself are proven in commitment-group-browsing.

/**
 * The Promises tab's group rows count a set's copies on the chain's clock, as the group's page
 * does (PRD-1347): a copy past due but still open on chain is ended, never available. No wallet
 * runtime is mounted here, so the device's clock stands in for the chain's.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  type CountedPoolListEntry,
  usePastDuePromises,
  usePoolPromiseEntries,
} from "../../../hooks/client-ui/pool/usePromiseGroups";
import type { CommitmentMetadataV1 } from "../../../modules/commitment-pooling/metadata";
import type {
  CommitmentCycleRecord,
  CommitmentReadModel,
} from "../../../modules/commitment-pooling/types-core";
import type { Address } from "../../../types/domain";
import { commitmentFixture, cycleFixture } from "../../test-utils/commitment-pooling-fixtures";
import { renderHookWithProviders } from "../../test-utils/render-helpers";

const STEWARD = "0x1111111111111111111111111111111111111111" as Address;
const LINA = "0x2222222222222222222222222222222222222222" as Address;
const OMAR = "0x3333333333333333333333333333333333333333" as Address;

const mocks = vi.hoisted(() => ({
  /** The pool's cycles; undefined while unread. */
  cycles: undefined as CommitmentCycleRecord[] | undefined,
  cyclesLoading: false,
  /**
   * The pool's requests waiting on a steward, by copy; `failed` when that read failed, `paused`
   * when its first read waits for a connection.
   */
  asks: [] as bigint[] | "loading" | "failed" | "paused",
  metadata: new Map<string, CommitmentMetadataV1>([
    ["cid-dated", { version: 1, title: "Water survey", displayGroup: { version: 1, id: "dated" } }],
    ["cid-season", { version: 1, title: "Seed swap", displayGroup: { version: 1, id: "season" } }],
  ]),
}));

vi.mock("../../../hooks/commitment-pooling/useCommitmentMetadata", () => ({
  useCommitmentMetadata: () => ({ byCID: mocks.metadata, isLoading: false }),
}));
vi.mock("../../../hooks/commitment-pooling/usePoolClaimRequests", () => ({
  usePoolClaimRequests: () => {
    // TanStack reports a first read waiting for a connection neither loading nor failed.
    const data = Array.isArray(mocks.asks)
      ? mocks.asks.map((commitmentId) => ({ claim: { commitmentId } }))
      : undefined;
    return {
      data,
      isError: mocks.asks === "failed",
      fetchStatus: mocks.asks === "loading" ? "fetching" : "idle",
    };
  },
}));
vi.mock("../../../hooks/commitment-pooling/useCommitmentPooling", () => ({
  useCommitmentCycles: () => ({
    data: mocks.cycles,
    isError: false,
    fetchStatus: mocks.cyclesLoading ? "fetching" : "idle",
    refetch: vi.fn(),
  }),
}));

/** A copy of one of the steward's sets of requests, open on chain unless told otherwise. */
const copy = (id: number, metadataCID: string, overrides: Partial<CommitmentReadModel> = {}) =>
  commitmentFixture({
    commitmentId: BigInt(id),
    direction: "REQUEST",
    onchainState: "REQUESTED",
    derivedState: "REQUESTED",
    creator: STEWARD,
    leadProvider: null,
    metadataCID,
    ...overrides,
  });

/** A minute ago on the device's clock. */
const aMinuteAgo = () => BigInt(Math.floor(Date.now() / 1000)) - 60n;

/** The Promises tab with every copy listed, as Status: All and Kind: All list them. */
const render = (commitments: CommitmentReadModel[]) => {
  const rows = commitments.map((commitment) => ({ commitment }));
  return renderHookWithProviders(() =>
    usePoolPromiseEntries({ chainId: 42161, poolId: 7n, rows, commitments, viewer: LINA })
  );
};

const groupOf = (entries: readonly CountedPoolListEntry<unknown>[], displayGroupId: string) => {
  const entry = entries.find(
    (each) => each.kind === "group" && each.group.displayGroupId === displayGroupId
  );
  if (entry?.kind !== "group") throw new Error(`expected the ${displayGroupId} set as one row`);
  return entry;
};
const countsOf = (entries: readonly CountedPoolListEntry<unknown>[], displayGroupId: string) =>
  groupOf(entries, displayGroupId).group.counts;

describe("usePoolPromiseEntries", () => {
  beforeEach(() => {
    mocks.cycles = undefined;
    mocks.cyclesLoading = false;
    mocks.asks = [];
  });

  // PRD-1492: a reviewed set's copy with someone's request on it read as available here and on
  // Take Part, while the group's page held its act because a second ask never goes to that copy.
  it("counts a reviewed set's asked-for copies as waiting on a steward, as the group's page does", () => {
    mocks.asks = [11n];
    const reviewed = (id: number) =>
      copy(id, "cid-dated", { claimMode: "APPROVAL_GATED", dueDate: aMinuteAgo() + 3600n });
    const { result, rerender } = render([reviewed(11), reviewed(12)]);

    expect(countsOf(result.current, "dated")).toMatchObject({ available: 1, requested: 1 });
    expect(groupOf(result.current, "dated").availability).toBe("known");

    // Requests that could not be read leave a reviewed set's availability unknown, and so do
    // requests whose first read waits for a connection (Codex on #1610).
    mocks.asks = "loading";
    rerender();
    expect(groupOf(result.current, "dated").availability).toBe("loading");
    mocks.asks = "failed";
    rerender();
    expect(groupOf(result.current, "dated").availability).toBe("unknown");
    mocks.asks = "paused";
    rerender();
    expect(groupOf(result.current, "dated").availability).toBe("unknown");
  });

  it("counts a set past its due date as ended, none available, as the group's page does", () => {
    // Copies of a set share their due date, so they lapse together.
    const dueDate = aMinuteAgo();
    const { result } = render([
      copy(11, "cid-dated", { dueDate }),
      copy(12, "cid-dated", { dueDate }),
      copy(13, "cid-dated", {
        dueDate,
        onchainState: "ACCEPTED",
        derivedState: "ACTIVE",
        leadProvider: OMAR,
      }),
    ]);

    // Anyone may expire an untaken copy now; the one taken up keeps its count.
    expect(countsOf(result.current, "dated")).toMatchObject({
      published: 3,
      available: 0,
      inProgress: 1,
      ended: 2,
    });
  });

  it("holds only the set waiting for an unread season end", () => {
    mocks.cyclesLoading = true;
    const lapsed = aMinuteAgo();
    const { result, rerender } = render([
      // Without due dates of their own, these fall due when season 5 ends.
      copy(21, "cid-season", { cycleId: 5n }),
      copy(22, "cid-season", { cycleId: 5n }),
      copy(11, "cid-dated", { dueDate: lapsed }),
      copy(12, "cid-dated", { dueDate: lapsed }),
    ]);

    expect(groupOf(result.current, "season").availability).toBe("loading");
    expect(groupOf(result.current, "dated").availability).toBe("known");
    expect(countsOf(result.current, "dated")).toMatchObject({ available: 0, ended: 2 });

    mocks.cycles = [];
    mocks.cyclesLoading = false;
    rerender();
    expect(groupOf(result.current, "season").availability).toBe("unknown");

    mocks.cycles = [cycleFixture({ cycleId: 5n, endTime: lapsed })];
    rerender();
    expect(groupOf(result.current, "season").availability).toBe("known");
    expect(countsOf(result.current, "season")).toMatchObject({ available: 0, ended: 2 });
  });
});

describe("usePastDuePromises", () => {
  beforeEach(() => {
    mocks.cycles = undefined;
  });

  it("marks only untaken promises whose due date has passed, once that date is known", () => {
    const lapsed = aMinuteAgo();
    const commitments = [
      copy(31, "cid-dated", { dueDate: lapsed }),
      copy(32, "cid-dated", { dueDate: lapsed + 3600n }),
      copy(33, "cid-dated", {
        dueDate: lapsed,
        onchainState: "ACCEPTED",
        derivedState: "ACTIVE",
        leadProvider: OMAR,
      }),
      // Falls due when this pool's season 5 ends, which is still unread.
      copy(34, "cid-season", { cycleId: 5n, poolId: 7n }),
      // Another pool's season 5 is a different season: this pool's cycles never date it.
      copy(35, "cid-season", { cycleId: 5n, poolId: 8n }),
    ];
    const { result, rerender } = renderHookWithProviders(() =>
      usePastDuePromises({ chainId: 42161, poolId: 7n, commitments })
    );

    // The taken-up copy's due date is its team's business; the undated one waits for its season.
    expect([...result.current]).toEqual([commitments[0].id]);

    mocks.cycles = [cycleFixture({ cycleId: 5n, endTime: lapsed })];
    rerender();
    expect([...result.current].sort()).toEqual([commitments[0].id, commitments[3].id].sort());
  });
});
