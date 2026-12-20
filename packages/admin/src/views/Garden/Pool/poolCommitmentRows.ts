import { cycleStanding } from "@green-goods/shared/commitment-pooling";
import type { ItemRowDetail } from "@green-goods/shared/components/Cards/ItemRow/ItemRow";
import type {
  PoolConsoleController,
  VoucherConsoleView,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import type { IntlShape } from "react-intl";
import {
  type DisplayEntry,
  type DisplayGroupEntry,
  groupCommitmentsForDisplay,
} from "@green-goods/shared/modules/commitment-pooling/display-groups";
import { isRewardPaid } from "@green-goods/shared/modules/commitment-pooling/settlement-workflow";
import type {
  CommitmentCycleRecord,
  CommitmentReadModel,
} from "@green-goods/shared/modules/commitment-pooling/types-core";
import { formatGoodDollars } from "./poolPresentation";

export type PoolCommitmentScope = "open" | "confirmed" | "past";

/** A stats count's own list; null is the scope chips' ordinary list. */
export type PoolCommitmentFocus = "pastDue" | "recovery" | "keptThisSeason" | null;

/** One row of Offers and Asks: a promise, or a group of copies made together. */
export type PoolCommitmentEntry = DisplayEntry<CommitmentReadModel>;
export type PoolCommitmentGroup = DisplayGroupEntry<CommitmentReadModel>;

/**
 * The pool's recovery list with the voucher bookings whose return didn't go
 * through added (PRD-1297): anyone can retry the same transfer, so they need
 * recovery like a past-due or disputed promise, and the count follows.
 */
export function withVoucherRecovery<
  M extends Pick<PoolConsoleController["model"], "needsRecovery" | "counts">,
>(
  model: M,
  commitments: readonly CommitmentReadModel[],
  vouchers: Pick<VoucherConsoleView, "bookingFor">
): M {
  const listed = new Set(model.needsRecovery.map((row) => row.id));
  const failed = commitments.filter(
    (row) =>
      !listed.has(row.id) &&
      ["return-failed", "transfer-failed", "transfer-pending"].includes(
        vouchers.bookingFor(row.commitmentId)?.stage.kind ?? ""
      )
  );
  if (failed.length === 0) return model;
  const needsRecovery = [...model.needsRecovery, ...failed];
  return {
    ...model,
    needsRecovery,
    counts: { ...model.counts, needsRecovery: needsRecovery.length },
  };
}

/** A group as the pool reads it now, so an open inspector follows its counts. */
export function currentGroup(
  commitments: readonly CommitmentReadModel[],
  metadataByCID: PoolConsoleController["titles"],
  key: string
): PoolCommitmentGroup | null {
  for (const entry of groupCommitmentsForDisplay({ commitments, metadataByCID })) {
    if (entry.kind === "group" && entry.key === key) return entry;
  }
  return null;
}

/**
 * Keep scope, count focus, and the displayed-title search in one projection.
 *
 * In a scope's list, copies made together fold into one group row (PRD-1022
 * D3) that counts every copy of the group, whichever scope each copy is in; the
 * row sits where the group's first copy in this scope would. A count's own
 * list (past due, needs recovery) names each promise on its own: attention
 * always surfaces one promise at a time. A voucher booking's act waits in
 * Review Promises, never here, so its copy folds into its group like any other
 * (decision 2 of the 18 November 2026 hub-day review).
 */
export function selectPoolCommitmentRows({
  model,
  commitments,
  metadataByCID,
  scope,
  focus,
  seasonCycleId,
  search,
  titleOf,
}: {
  model: Pick<PoolConsoleController["model"], "groups" | "dueLive" | "needsRecovery">;
  /** Every promise in the pool, for whole-group counts. */
  commitments: readonly CommitmentReadModel[];
  metadataByCID: PoolConsoleController["titles"];
  scope: PoolCommitmentScope;
  focus: PoolCommitmentFocus;
  /** Current season's cycleId when filtering for `focus === "keptThisSeason"`. */
  seasonCycleId?: bigint | null;
  search: string;
  titleOf: (row: CommitmentReadModel) => string;
}): PoolCommitmentEntry[] {
  const base =
    focus === "pastDue"
      ? model.dueLive
      : focus === "recovery"
        ? model.needsRecovery
        : focus === "keptThisSeason"
          ? selectKeptThisSeasonRows(model.groups.confirmed, seasonCycleId)
          : model.groups[scope];
  const needle = search.trim().toLowerCase();
  const rows = needle ? base.filter((row) => titleOf(row).toLowerCase().includes(needle)) : base;
  if (focus !== null) return rows.map((record) => ({ kind: "single", record }));

  const groupOf = new Map<string, PoolCommitmentGroup>();
  for (const entry of groupCommitmentsForDisplay({ commitments, metadataByCID })) {
    if (entry.kind === "group") for (const child of entry.children) groupOf.set(child.id, entry);
  }
  const placed = new Set<string>();
  return rows.flatMap((record): PoolCommitmentEntry[] => {
    const group = groupOf.get(record.id);
    if (!group) return [{ kind: "single", record }];
    if (placed.has(group.key)) return [];
    placed.add(group.key);
    return [group];
  });
}

function isMadeCommitment(row: CommitmentReadModel): boolean {
  if (
    row.onchainState === "ACCEPTED" ||
    row.onchainState === "READY_FOR_CONFIRMATION" ||
    row.onchainState === "FULFILLED" ||
    row.onchainState === "DISPUTED" ||
    row.derivedState === "RECONCILED"
  ) {
    return true;
  }
  if (row.onchainState !== "CANCELLED" && row.onchainState !== "EXPIRED") return false;
  return typeof row.acceptanceAt === "number" || Boolean(row.counterparty);
}

/** Confirmed promises belonging to the current season cycle. */
export function selectKeptThisSeasonRows(
  confirmed: readonly CommitmentReadModel[],
  seasonCycleId: bigint | null | undefined
): CommitmentReadModel[] {
  return seasonCycleId === null || seasonCycleId === undefined
    ? []
    : confirmed.filter((row) => row.cycleId === seasonCycleId);
}

/** Derive the "Kept This Season" tile count, made total, and open-campaign kept count from rows. */
export function summarizeKeptThisSeason(params: {
  season: Pick<CommitmentCycleRecord, "cycleId"> | null;
  campaigns: readonly Pick<CommitmentCycleRecord, "cycleId" | "state">[];
  commitments: readonly CommitmentReadModel[];
  confirmed: readonly CommitmentReadModel[];
}): { hasSeason: boolean; kept: number; made: number; campaignKept: number } {
  const { season, campaigns, commitments, confirmed } = params;
  if (!season) return { hasSeason: false, kept: 0, made: 0, campaignKept: 0 };
  const keptRows = selectKeptThisSeasonRows(confirmed, season.cycleId);
  const madeIds = new Set(
    commitments
      .filter((row) => row.cycleId === season.cycleId && isMadeCommitment(row))
      .map((row) => row.id)
  );
  for (const row of keptRows) madeIds.add(row.id);
  const openCampaignIds = new Set(
    campaigns
      .filter((cycle) => cycle.state === "OPEN" && cycle.cycleId !== season.cycleId)
      .map((cycle) => cycle.cycleId)
  );
  const campaignKept = confirmed.filter(
    (row) => row.cycleId !== null && openCampaignIds.has(row.cycleId)
  ).length;
  return {
    hasSeason: true,
    kept: keptRows.length,
    made: Math.max(keptRows.length, madeIds.size),
    campaignKept,
  };
}

/** Format the supporting note under the "Kept This Season" stat tile. */
export function formatKeptThisSeasonNote(
  summary: ReturnType<typeof summarizeKeptThisSeason>,
  formatMessage: IntlShape["formatMessage"]
): string {
  if (!summary.hasSeason) {
    return formatMessage({
      id: "hub.garden.pool.summary.note.noSeason",
      defaultMessage: "No season yet",
    });
  }
  if (summary.campaignKept > 0) {
    return formatMessage(
      {
        id: "hub.garden.pool.summary.note.keptWithCampaigns",
        defaultMessage: "of {made} · {campaignKept} more in campaigns",
      },
      { made: summary.made, campaignKept: summary.campaignKept }
    );
  }
  return formatMessage(
    { id: "hub.garden.pool.summary.note.keptOfMade", defaultMessage: "of {made} made" },
    { made: summary.made }
  );
}

/** Open, waiting-to-open, and finished cycle counts for the Campaigns footer and dialog. */
export function summarizePoolCycles(
  campaigns: readonly CommitmentCycleRecord[],
  finishedCycles: readonly CommitmentCycleRecord[],
  now: bigint
): { openCount: number; waitingCount: number; finishedCount: number; totalCount: number } {
  const openCount = campaigns.filter(
    (cycle) => cycle.state === "OPEN" || cycleStanding(cycle, now) === "ended"
  ).length;
  const waitingCount = campaigns.filter((cycle) => cycle.state === "SEEDED").length;
  const finishedCount = finishedCycles.length;
  return {
    openCount,
    waitingCount,
    finishedCount,
    totalCount: campaigns.length + finishedCount,
  };
}

/** A promise row's G$ reward and whether it was paid; null without one, USDC-only rewards included. */
export function commitmentRewardDisplay(
  commitment: Pick<
    CommitmentReadModel,
    | "considerationAmount"
    | "considerationPaid"
    | "considerationRail"
    | "onchainState"
    | "payoutPlanStatus"
  >,
  locale: string,
  formatMessage: (descriptor: { id: string; defaultMessage: string }) => string
): { amount: string; note: string } | null {
  const wei = commitment.considerationAmount;
  if (commitment.considerationRail !== "CELO_SETTLEMENT" || !wei || wei <= 0n) return null;
  return {
    amount: `${formatGoodDollars(wei, locale)} G$`,
    note: isRewardPaid(commitment)
      ? formatMessage({ id: "hub.garden.pool.row.rewardPaid", defaultMessage: "paid" })
      : commitment.onchainState === "FULFILLED"
        ? formatMessage({ id: "hub.garden.pool.row.rewardOwed", defaultMessage: "not paid yet" })
        : formatMessage({ id: "hub.garden.pool.row.rewardNote", defaultMessage: "reward" }),
  };
}

/** Empty-state title and optional description for the active Offers and Requests scope/search. */
export function selectCommitmentsEmptyCopy(
  scope: PoolCommitmentScope,
  focus: PoolCommitmentFocus,
  search: string,
  formatMessage: (descriptor: { id: string; defaultMessage: string }) => string
): { title: string; description?: string } {
  if (search.trim()) {
    return {
      title: formatMessage({
        id: "hub.garden.pool.commitments.noMatch",
        defaultMessage: "Nothing matches that search.",
      }),
    };
  }
  if (focus === "pastDue") {
    return {
      title: formatMessage({
        id: "hub.garden.pool.promises.emptyDueTitle",
        defaultMessage: "Nothing is past due",
      }),
      description: formatMessage({
        id: "hub.garden.pool.promises.emptyDueBody",
        defaultMessage: "A promise shows here once its due date has passed.",
      }),
    };
  }
  if (focus === "recovery") {
    return {
      title: formatMessage({
        id: "hub.garden.pool.promises.emptyRecoveryTitle",
        defaultMessage: "Nothing needs recovery",
      }),
      description: formatMessage({
        id: "hub.garden.pool.promises.emptyRecoveryBody",
        defaultMessage: "A promise that did not finish sending shows here.",
      }),
    };
  }
  if (scope === "past") {
    return {
      title: formatMessage({
        id: "hub.garden.pool.promises.emptyPastTitle",
        defaultMessage: "Nothing here yet",
      }),
      description: formatMessage({
        id: "hub.garden.pool.promises.emptyPastBody",
        defaultMessage: "Kept, expired and canceled promises show here.",
      }),
    };
  }
  return {
    title: formatMessage({
      id: "hub.garden.pool.commitments.noneInScope",
      defaultMessage: "Nothing here right now.",
    }),
  };
}

export function formatCommitmentProgressNote(
  commitment: Pick<CommitmentReadModel, "requirements" | "requirementsApproved">,
  formatMessage: IntlShape["formatMessage"]
): string | undefined {
  const [target] = commitment.requirements ?? [];
  const [approved] = commitment.requirementsApproved ?? [];
  if (commitment.requirements?.length !== 1 || target === undefined || approved === undefined) {
    return undefined;
  }
  return formatMessage(
    { id: "hub.garden.pool.row.progress" },
    { approved, target: target.requiredCount }
  );
}

export function buildCommitmentDueDetail(params: {
  dueDetail: ItemRowDetail | null;
  isPhone: boolean;
  slotTaken: boolean;
  reward: { amount: string; note: string } | null;
  formatMessage: IntlShape["formatMessage"];
}): ItemRowDetail | null {
  const { dueDetail, isPhone, slotTaken, reward, formatMessage } = params;
  if (!isPhone || slotTaken || !reward) return dueDetail;
  const inlineReward = formatMessage(
    { id: "hub.garden.pool.row.rewardInline", defaultMessage: "{amount} {note}" },
    { amount: reward.amount, note: reward.note }
  );
  if (!dueDetail) return inlineReward;
  if (typeof dueDetail === "string") return `${dueDetail} · ${inlineReward}`;
  return { ...dueDetail, text: `${dueDetail.text} · ${inlineReward}` };
}

export function claimsQueueCopy(params: {
  bookingsOnly: boolean;
  isPaused: boolean;
  waiting: number;
  decidedCount: number;
  hasVoucherRows: boolean;
  formatMessage: IntlShape["formatMessage"];
}): { description: string; queueMeta: string } {
  const { bookingsOnly, isPaused, waiting, decidedCount, hasVoucherRows, formatMessage } = params;
  const description = bookingsOnly
    ? formatMessage({
        id: "hub.garden.pool.approvals.finishedDescription",
        defaultMessage: "Bookings that still owe a transfer or a return.",
      })
    : isPaused
      ? formatMessage({
          id: "hub.garden.pool.claims.paused",
          defaultMessage: "Anyone asking to take a promise up waits while the pool is paused.",
        })
      : decidedCount === 0
        ? hasVoucherRows
          ? formatMessage({
              id: "hub.garden.pool.approvals.bookingsDescription",
              defaultMessage:
                "Everything waiting on you: people asking to take a promise up, bookings to approve, deposits to accept and visits to report.",
            })
          : formatMessage({
              id: "hub.garden.pool.approvals.description",
              defaultMessage:
                "Neighbors asking to take a promise up. Approving one closes the others on that promise.",
            })
        : formatMessage(
            {
              id: "hub.garden.pool.approvals.decidedThisVisit",
              defaultMessage:
                "{waiting, plural, =0 {Nothing waiting now.} other {# waiting.}} {decided, plural, one {# decided this visit; it clears when you leave the Promises tab.} other {# decided this visit; they clear when you leave the Promises tab.}}",
            },
            { waiting, decided: decidedCount }
          );
  const queueMeta =
    waiting > 0
      ? formatMessage(
          {
            id: "hub.garden.pool.approvals.queueMeta",
            defaultMessage: "{count} waiting, oldest first",
          },
          { count: waiting }
        )
      : formatMessage({
          id: "hub.garden.pool.approvals.nothingWaiting",
          defaultMessage: "Nothing waiting",
        });
  return { description, queueMeta };
}

export function buildCommitmentScopeChips(params: {
  openCount: number;
  pastDueCount: number;
  recoveryCount: number;
  keptThisSeasonCount?: number;
  scope: PoolCommitmentScope;
  focus: PoolCommitmentFocus;
  formatMessage: IntlShape["formatMessage"];
  onScopeChange: (scope: PoolCommitmentScope) => void;
  onFocusChange: (focus: PoolCommitmentFocus) => void;
}): Array<{ key: string; label: string; selected: boolean; onToggle: () => void }> {
  const {
    openCount,
    pastDueCount,
    recoveryCount,
    keptThisSeasonCount = 0,
    scope,
    focus,
    formatMessage,
    onScopeChange,
    onFocusChange,
  } = params;
  return [
    {
      key: "open",
      label: `${formatMessage({ id: "hub.garden.pool.commitments.open", defaultMessage: "Open" })} ${openCount}`,
      selected: scope === "open" && focus === null,
      onToggle: () => {
        onFocusChange(null);
        onScopeChange("open");
      },
    },
    ...(pastDueCount > 0 || focus === "pastDue"
      ? [
          {
            key: "pastDue",
            label: formatMessage(
              { id: "hub.garden.pool.commitments.pastDue", defaultMessage: "Past due ({count})" },
              { count: pastDueCount }
            ),
            selected: focus === "pastDue",
            onToggle: () => onFocusChange(focus === "pastDue" ? null : "pastDue"),
          },
        ]
      : []),
    ...(recoveryCount > 0 || focus === "recovery"
      ? [
          {
            key: "recovery",
            label: formatMessage(
              {
                id: "hub.garden.pool.commitments.needsRecovery",
                defaultMessage: "Needs recovery ({count})",
              },
              { count: recoveryCount }
            ),
            selected: focus === "recovery",
            onToggle: () => onFocusChange(focus === "recovery" ? null : "recovery"),
          },
        ]
      : []),
    ...(focus === "keptThisSeason"
      ? [
          {
            key: "keptThisSeason",
            label: formatMessage(
              {
                id: "hub.garden.pool.commitments.keptThisSeason",
                defaultMessage: "Kept this season ({count})",
              },
              { count: keptThisSeasonCount }
            ),
            selected: true,
            onToggle: () => onFocusChange(null),
          },
        ]
      : []),
    {
      key: "confirmed",
      label: formatMessage({
        id: "hub.garden.pool.commitments.confirmed",
        defaultMessage: "Confirmed",
      }),
      selected: scope === "confirmed" && focus === null,
      onToggle: () => {
        onFocusChange(null);
        onScopeChange("confirmed");
      },
    },
    {
      key: "past",
      label: formatMessage({ id: "hub.garden.pool.commitments.past", defaultMessage: "Past" }),
      selected: scope === "past" && focus === null,
      onToggle: () => {
        onFocusChange(null);
        onScopeChange("past");
      },
    },
  ];
}
