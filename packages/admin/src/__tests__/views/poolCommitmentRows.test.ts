import {
  commitmentFixture,
  cycleFixture,
} from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import { buildCommitmentMetadata } from "@green-goods/shared/modules/commitment-pooling/metadata";
import { createIntl, createIntlCache } from "react-intl";
import { describe, expect, it } from "vitest";
import {
  commitmentRewardDisplay,
  type PoolCommitmentEntry,
  formatKeptThisSeasonNote,
  selectPoolCommitmentRows,
  summarizeKeptThisSeason,
} from "@/views/Garden/Pool/poolCommitmentRows";

const open = commitmentFixture({ id: "open", commitmentId: 1n });
const confirmed = commitmentFixture({ id: "confirmed", commitmentId: 2n });
const past = commitmentFixture({ id: "past", commitmentId: 3n });
const model = {
  groups: { open: [open], confirmed: [confirmed], past: [past] },
  dueLive: [open],
  needsRecovery: [open, confirmed],
};
const titleOf = (row: typeof open) =>
  ({ open: "Water trees", confirmed: "Collect seeds", past: "Plant trees" })[row.id] ?? "Survey";
const idOf = (entry: PoolCommitmentEntry) =>
  entry.kind === "single" ? entry.record.id : entry.displayGroupId;

describe("pool commitment row projection", () => {
  it.each([
    { scope: "open" as const, focus: null, search: "", ids: ["open"] },
    { scope: "confirmed" as const, focus: null, search: "", ids: ["confirmed"] },
    { scope: "past" as const, focus: "pastDue" as const, search: "", ids: ["open"] },
    { scope: "open" as const, focus: "recovery" as const, search: "collect", ids: ["confirmed"] },
    { scope: "open" as const, focus: null, search: "  WATER  ", ids: ["open"] },
    { scope: "open" as const, focus: null, search: "plant", ids: [] },
  ])("uses $focus/$scope with search '$search'", ({ scope, focus, search, ids }) => {
    const rows = selectPoolCommitmentRows({
      model,
      commitments: [open, confirmed, past],
      metadataByCID: new Map(),
      scope,
      focus,
      search,
      titleOf,
    });
    expect(rows.map(idOf)).toEqual(ids);
  });

  it("folds copies made together into one row that counts the whole group, while attention names each", () => {
    const survey = (id: string, commitmentId: bigint, onchainState: typeof open.onchainState) =>
      commitmentFixture({ id, commitmentId, onchainState, metadataCID: "bafy-survey" });
    const available = survey("a", 11n, "REQUESTED");
    const taken = survey("b", 12n, "ACCEPTED");
    const kept = survey("c", 13n, "FULFILLED");
    const metadataByCID = new Map([
      [
        "bafy-survey",
        buildCommitmentMetadata({
          title: "Household water survey",
          displayGroup: { version: 1, id: "group-00000001" },
        }),
      ],
    ]);
    const grouped = {
      groups: { open: [available, taken, open], confirmed: [kept], past: [] },
      dueLive: [taken],
      needsRecovery: [],
    };
    const select = (scope: "open" | "confirmed", focus: "pastDue" | null = null) =>
      selectPoolCommitmentRows({
        model: grouped,
        commitments: [available, taken, kept, open],
        metadataByCID,
        scope,
        focus,
        search: "",
        titleOf,
      });

    const [group, single] = select("open");
    expect(group).toMatchObject({
      kind: "group",
      displayGroupId: "group-00000001",
      counts: { published: 3, available: 1, inProgress: 1, kept: 1, ended: 0 },
    });
    expect(single).toEqual({ kind: "single", record: open });
    // The kept copy's scope shows the same group, with the same counts.
    expect(select("confirmed").map(idOf)).toEqual(["group-00000001"]);
    // A past-due copy surfaces on its own.
    expect(select("open", "pastDue")).toEqual([{ kind: "single", record: taken }]);
  });

  // A copy whose booking waited on the steward kept a row of its own beside its group; the
  // act moved to Review Promises, so the list shows each promise once (hub-day review, 18 Nov).
  it("folds every copy into its group's one row", () => {
    const hubDay = (id: string, commitmentId: bigint) =>
      commitmentFixture({ id, commitmentId, onchainState: "ACCEPTED", metadataCID: "bafy-hub" });
    const first = hubDay("a", 21n);
    const second = hubDay("b", 22n);
    const rows = selectPoolCommitmentRows({
      model: {
        groups: { open: [first, second], confirmed: [], past: [] },
        dueLive: [],
        needsRecovery: [],
      },
      commitments: [first, second],
      metadataByCID: new Map([
        [
          "bafy-hub",
          buildCommitmentMetadata({
            title: "Hub day",
            displayGroup: { version: 1, id: "group-00000002" },
          }),
        ],
      ]),
      scope: "open",
      focus: null,
      search: "",
      titleOf,
    }).map(idOf);
    expect(rows).toEqual(["group-00000002"]);
  });

  it("filters keptThisSeason focus to confirmed promises in the current season cycle", () => {
    const seasonKept = commitmentFixture({
      id: "kept-s2",
      commitmentId: 31n,
      onchainState: "FULFILLED",
      cycleId: 2n,
    });
    const olderKept = commitmentFixture({
      id: "kept-s1",
      commitmentId: 32n,
      onchainState: "FULFILLED",
      cycleId: 1n,
    });
    const rows = selectPoolCommitmentRows({
      model: {
        groups: { open: [], confirmed: [seasonKept, olderKept], past: [] },
        dueLive: [],
        needsRecovery: [],
      },
      commitments: [seasonKept, olderKept],
      metadataByCID: new Map(),
      scope: "confirmed",
      focus: "keptThisSeason",
      seasonCycleId: 2n,
      search: "",
      titleOf,
    });
    expect(rows.map(idOf)).toEqual(["kept-s2"]);
  });

  describe("Kept This Season summary and note", () => {
    const intl = createIntl({ locale: "en", messages: {} }, createIntlCache());
    const COUNTERPARTY = "0x00000000000000000000000000000000000000a1" as const;

    it("derives kept <= made from current-season rows and formats 'of {made} made' with no campaigns", () => {
      const season = cycleFixture({
        cycleId: 12n,
        cycleType: "SEASON",
        state: "OPEN",
        // Deliberately inconsistent cycle counters to prove the view derives from rows.
        commitmentsAccepted: 1n,
        commitmentsFulfilled: 3n,
      });
      const keptOne = commitmentFixture({
        id: "s-kept-1",
        commitmentId: 101n,
        cycleId: 12n,
        onchainState: "FULFILLED",
        derivedState: "FULFILLED",
        counterparty: COUNTERPARTY,
      });
      const keptTwo = commitmentFixture({
        id: "s-kept-2",
        commitmentId: 102n,
        cycleId: 12n,
        onchainState: "FULFILLED",
        derivedState: "FULFILLED",
        counterparty: COUNTERPARTY,
      });
      const active = commitmentFixture({
        id: "s-active",
        commitmentId: 103n,
        cycleId: 12n,
        onchainState: "ACCEPTED",
        derivedState: "ACTIVE",
        counterparty: COUNTERPARTY,
      });
      const expiredAccepted = commitmentFixture({
        id: "s-expired-accepted",
        commitmentId: 104n,
        cycleId: 12n,
        onchainState: "EXPIRED",
        derivedState: "EXPIRED",
        counterparty: COUNTERPARTY,
      });
      const unclaimedRequest = commitmentFixture({
        id: "s-requested",
        commitmentId: 105n,
        cycleId: 12n,
        onchainState: "REQUESTED",
        derivedState: "REQUESTED",
        counterparty: null,
        leadProvider: null,
      });
      const unclaimedCancelled = commitmentFixture({
        id: "s-cancelled-open",
        commitmentId: 106n,
        cycleId: 12n,
        onchainState: "CANCELLED",
        derivedState: "CANCELLED",
        counterparty: null,
        acceptanceAt: null,
      });
      const olderKept = commitmentFixture({
        id: "old-kept",
        commitmentId: 107n,
        cycleId: 11n,
        onchainState: "FULFILLED",
        derivedState: "FULFILLED",
        counterparty: COUNTERPARTY,
      });

      const commitments = [
        keptOne,
        keptTwo,
        active,
        expiredAccepted,
        unclaimedRequest,
        unclaimedCancelled,
        olderKept,
      ];
      const confirmed = [keptOne, keptTwo, olderKept];

      const summary = summarizeKeptThisSeason({
        season,
        campaigns: [],
        commitments,
        confirmed,
      });
      const openedRows = selectPoolCommitmentRows({
        model: {
          groups: {
            open: [active, unclaimedRequest],
            confirmed,
            past: [expiredAccepted, unclaimedCancelled],
          },
          dueLive: [],
          needsRecovery: [],
        },
        commitments,
        metadataByCID: new Map(),
        scope: "confirmed",
        focus: "keptThisSeason",
        seasonCycleId: season.cycleId,
        search: "",
        titleOf,
      });

      expect(summary).toEqual({ hasSeason: true, kept: 2, made: 4, campaignKept: 0 });
      expect(summary.kept).toBeLessThanOrEqual(summary.made);
      expect(openedRows.map(idOf)).toEqual(["s-kept-1", "s-kept-2"]);
      expect(summary.kept).toBe(openedRows.length);
      expect(formatKeptThisSeasonNote(summary, intl.formatMessage)).toBe("of 4 made");
    });

    it("counts kept promises in open campaigns separately in the note without mixing them into the season count", () => {
      const season = cycleFixture({ cycleId: 12n, cycleType: "SEASON", state: "OPEN" });
      const openCampaign = cycleFixture({ cycleId: 13n, cycleType: "CAMPAIGN", state: "OPEN" });
      const seededCampaign = cycleFixture({ cycleId: 14n, cycleType: "CAMPAIGN", state: "SEEDED" });
      const closedCampaign = cycleFixture({
        cycleId: 15n,
        cycleType: "CAMPAIGN",
        state: "RECONCILED",
      });

      const seasonKept = commitmentFixture({
        id: "s-kept",
        commitmentId: 201n,
        cycleId: 12n,
        onchainState: "FULFILLED",
        derivedState: "FULFILLED",
        counterparty: COUNTERPARTY,
      });
      const seasonActive = commitmentFixture({
        id: "s-active",
        commitmentId: 202n,
        cycleId: 12n,
        onchainState: "ACCEPTED",
        derivedState: "ACTIVE",
        counterparty: COUNTERPARTY,
      });
      const campaignKeptOne = commitmentFixture({
        id: "c-kept-1",
        commitmentId: 203n,
        cycleId: 13n,
        onchainState: "FULFILLED",
        derivedState: "FULFILLED",
        counterparty: COUNTERPARTY,
      });
      const campaignKeptTwo = commitmentFixture({
        id: "c-kept-2",
        commitmentId: 204n,
        cycleId: 13n,
        onchainState: "FULFILLED",
        derivedState: "FULFILLED",
        counterparty: COUNTERPARTY,
      });
      const closedCampaignKept = commitmentFixture({
        id: "closed-c-kept",
        commitmentId: 205n,
        cycleId: 15n,
        onchainState: "FULFILLED",
        derivedState: "FULFILLED",
        counterparty: COUNTERPARTY,
      });

      const commitments = [
        seasonKept,
        seasonActive,
        campaignKeptOne,
        campaignKeptTwo,
        closedCampaignKept,
      ];
      const confirmed = [seasonKept, campaignKeptOne, campaignKeptTwo, closedCampaignKept];

      const summary = summarizeKeptThisSeason({
        season,
        campaigns: [openCampaign, seededCampaign, closedCampaign],
        commitments,
        confirmed,
      });

      expect(summary).toEqual({ hasSeason: true, kept: 1, made: 2, campaignKept: 2 });
      expect(summary.kept).toBeLessThanOrEqual(summary.made);
      expect(formatKeptThisSeasonNote(summary, intl.formatMessage)).toBe(
        "of 2 · 2 more in campaigns"
      );
    });

    it("returns zero counts and 'No season yet' when no season is running", () => {
      const openCampaign = cycleFixture({ cycleId: 13n, cycleType: "CAMPAIGN", state: "OPEN" });
      const campaignKept = commitmentFixture({
        id: "c-kept",
        commitmentId: 301n,
        cycleId: 13n,
        onchainState: "FULFILLED",
        derivedState: "FULFILLED",
        counterparty: COUNTERPARTY,
      });

      const summary = summarizeKeptThisSeason({
        season: null,
        campaigns: [openCampaign],
        commitments: [campaignKept],
        confirmed: [campaignKept],
      });
      const openedRows = selectPoolCommitmentRows({
        model: {
          groups: { open: [], confirmed: [campaignKept], past: [] },
          dueLive: [],
          needsRecovery: [],
        },
        commitments: [campaignKept],
        metadataByCID: new Map(),
        scope: "confirmed",
        focus: "keptThisSeason",
        seasonCycleId: null,
        search: "",
        titleOf,
      });

      expect(summary).toEqual({ hasSeason: false, kept: 0, made: 0, campaignKept: 0 });
      expect(summary.kept).toBeLessThanOrEqual(summary.made);
      expect(openedRows).toEqual([]);
      expect(formatKeptThisSeasonNote(summary, intl.formatMessage)).toBe("No season yet");
    });
  });
});

// Settlement never marks the promise itself paid, so a finished G$ payout read as still owed, and a
// kept promise read as paid before anything was sent (19 December 2026).
describe("a promise row's reward", () => {
  const { formatMessage } = createIntl(
    { locale: "en", onError: () => undefined },
    createIntlCache()
  );
  const note = (overrides: Parameters<typeof commitmentFixture>[0]) =>
    commitmentRewardDisplay(
      commitmentFixture({
        considerationRail: "CELO_SETTLEMENT",
        considerationAmount: 10n ** 18n,
        considerationPaid: false,
        onchainState: "FULFILLED",
        ...overrides,
      }),
      "en",
      formatMessage
    )?.note;

  it.each([
    ["kept, its payout complete", { payoutPlanStatus: "COMPLETE" }, "paid"],
    ["kept, its payout still on the way", { payoutPlanStatus: "PENDING" }, "not paid yet"],
    ["kept, its payout canceled or refused", { payoutPlanStatus: "FAILED" }, "not paid yet"],
    ["kept, with no payout yet", { payoutPlanStatus: null }, "not paid yet"],
    ["still to be kept", { onchainState: "ACCEPTED", payoutPlanStatus: null }, "reward"],
    // Its amount is USDC, and its receipts live with the reward payer, not on the promise.
    ["paid in USDC alone as no G$ reward", { considerationRail: "ARBITRUM_EXTERNAL" }, undefined],
  ] as const)("reads a reward %s", (_name, overrides, expected) => {
    expect(note(overrides)).toBe(expected);
  });
});
