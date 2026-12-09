import { Button } from "@green-goods/shared/components/Button";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import { cycleStanding } from "@green-goods/shared/commitment-pooling";
import type { PoolConsoleController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { selectCycleEndAct } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { CommitmentCycleRecord } from "@green-goods/shared/modules/commitment-pooling/types-core";
import { useRef, useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardTitle } from "@/components/AdminCard";
import { AdminListRow } from "@/components/AdminListRow";
import { PoolCampaignsDialog } from "./PoolCampaignsDialog";
import { summarizePoolCycles } from "./poolCommitmentRows";
import { cycleName, cycleStateChip, formatUnixDate } from "./poolPresentation";

export interface PoolCyclesCardProps {
  console: PoolConsoleController;
  onStartSeason: () => void;
  onOpenSeason: (cycle: CommitmentCycleRecord) => void;
  onStartCampaign: () => void;
  onOpenCampaign: (cycle: CommitmentCycleRecord) => void;
  onCancelCycle: (cycle: CommitmentCycleRecord) => void;
  /** Reconcile an Open cycle whose commitments have all finished. */
  onEndCycle: (cycle: CommitmentCycleRecord) => void;
  /** Archive a Reconciled cycle, which is final. */
  onArchiveCycle: (cycle: CommitmentCycleRecord) => void;
}

/**
 * Season and Campaigns card (Garden-Promises.dc.html): one card with Season on
 * the left half (name, meta, progress bar, and season action) and Campaigns on
 * the right half (up to two campaigns, footer "N open, N waiting, N finished",
 * and "Show All N" opening the Medium Campaigns dialog so finished cycles are
 * always reachable).
 */
export function PoolCyclesCard({
  console: pool,
  onStartSeason,
  onOpenSeason,
  onStartCampaign,
  onOpenCampaign,
  onCancelCycle,
  onEndCycle,
  onArchiveCycle,
}: PoolCyclesCardProps) {
  const { formatMessage, locale } = useIntl();
  const { model, now, cycleNames, isOnline, isActing } = pool;
  const [campaignsOpen, setCampaignsOpen] = useState(false);
  const showAllRef = useRef<HTMLButtonElement>(null);
  const season = model.season;
  const actDisabled = !isOnline || isActing;
  const canOpenCycle = model.status === "open" || model.status === "ready";

  const counts = summarizePoolCycles(model.campaigns, model.finishedCycles, now);
  const previewCampaigns = model.campaigns.slice(0, 2);
  const showAllVisible = counts.totalCount > previewCampaigns.length;

  const footerParts = [
    counts.openCount > 0
      ? formatMessage(
          { id: "hub.garden.pool.cycle.footerOpen", defaultMessage: "{count} open" },
          { count: counts.openCount }
        )
      : null,
    counts.waitingCount > 0
      ? formatMessage(
          { id: "hub.garden.pool.cycle.footerWaiting", defaultMessage: "{count} waiting" },
          { count: counts.waitingCount }
        )
      : null,
    counts.finishedCount > 0
      ? formatMessage(
          { id: "hub.garden.pool.cycle.footerFinished", defaultMessage: "{count} finished" },
          { count: counts.finishedCount }
        )
      : null,
  ].filter(Boolean);

  const seasonMade = season ? Number(season.commitmentsAccepted) : 0;
  const seasonKept = season ? Number(season.commitmentsFulfilled) : 0;
  const seasonBarPct =
    seasonMade > 0 ? Math.min(100, Math.round((seasonKept / seasonMade) * 100)) : 0;

  const endBlockedNote = (cycle: CommitmentCycleRecord) => {
    const act = selectCycleEndAct(cycle);
    if (act?.kind !== "end-blocked") return null;
    return (
      <p className="type-meta text-text-soft">
        {formatMessage(
          {
            id: "hub.garden.pool.cycle.endBlocked",
            defaultMessage:
              "{count, plural, one {# promise is still live.} other {# promises are still live.}} It can end once each is kept, canceled or expired.",
          },
          { count: act.liveCommitments.toString() }
        )}
      </p>
    );
  };

  const endedNote = (cycle: CommitmentCycleRecord) =>
    cycleStanding(cycle, now) === "ended" ? (
      <p className="type-meta text-warning-dark">
        {formatMessage(
          {
            id: "hub.garden.pool.cycle.endedOpen",
            defaultMessage:
              "Ended {date}. New promises can still land in it, each already past due, until it ends.",
          },
          { date: formatUnixDate(cycle.endTime, locale, "—") }
        )}
      </p>
    ) : null;

  return (
    <>
      <AdminCard
        variant="elevated"
        data-component="PoolCyclesCard"
        className="grid grid-cols-1 gap-4 p-4 sm:p-5 lg:grid-cols-2 lg:gap-6 lg:px-6"
      >
        {/* Left half: Season */}
        <div className="flex min-w-0 flex-col items-start gap-2" data-testid="pool-cycles-season">
          <div className="flex flex-wrap items-center gap-2">
            <AdminCardTitle as="h2">
              {formatMessage({
                id: "hub.garden.pool.cycle.season",
                defaultMessage: "Season",
              })}
            </AdminCardTitle>
            {season ? (
              <StatusBadge
                variant={cycleStateChip(season, model.isPaused, now, formatMessage).variant}
                size="sm"
                showIcon={false}
              >
                {cycleStateChip(season, model.isPaused, now, formatMessage).label}
              </StatusBadge>
            ) : null}
          </div>

          {season ? (
            <>
              <div className="w-full min-w-0">
                <p
                  className="truncate type-body font-semibold text-text-strong"
                  title={cycleName(season, cycleNames, formatMessage)}
                >
                  {cycleName(season, cycleNames, formatMessage)}
                </p>
                <p className="type-meta text-text-sub">
                  {season.state === "SEEDED"
                    ? formatMessage(
                        {
                          id: "hub.garden.pool.cycle.seededMeta",
                          defaultMessage:
                            "Runs {start} – {end} · terms written · nobody can commit yet",
                        },
                        {
                          start: formatUnixDate(season.startTime, locale, "—"),
                          end: formatUnixDate(season.endTime, locale, "—"),
                        }
                      )
                    : formatMessage(
                        {
                          id: "hub.garden.pool.cycle.meta",
                          defaultMessage:
                            "{made, plural, one {# promise} other {# promises}} · {kept} kept · runs through {end}",
                        },
                        {
                          made: season.commitmentsAccepted.toString(),
                          kept: season.commitmentsFulfilled.toString(),
                          end: formatUnixDate(season.endTime, locale, "—"),
                        }
                      )}
                </p>
              </div>

              <div
                role="img"
                aria-label={formatMessage(
                  {
                    id: "hub.garden.pool.cycle.progressLabel",
                    defaultMessage: "{kept} of {made} promises kept",
                  },
                  { kept: seasonKept, made: seasonMade }
                )}
                className="h-2 w-full overflow-hidden rounded-full bg-bg-weak"
              >
                <div
                  className="h-full rounded-full bg-text-sub"
                  style={{ width: `${seasonBarPct}%` }}
                />
              </div>

              {endedNote(season)}
              {endBlockedNote(season)}

              {season.state === "SEEDED" ? (
                <p className="type-meta text-text-soft">
                  {formatMessage({
                    id: "hub.garden.pool.cycle.seededNote",
                    defaultMessage:
                      "Opening tells everyone the season has begun, and is the moment neighbors can start offering help and asking for it. Until then this season is only written down.",
                  })}
                </p>
              ) : null}

              <div className="mt-1 flex flex-wrap items-center gap-2">
                {selectCycleEndAct(season)?.kind === "end" ? (
                  <Button
                    type="button"
                    emphasis="secondary"
                    size="sm"
                    onClick={() => onEndCycle(season)}
                    disabled={actDisabled}
                  >
                    {formatMessage({
                      id: "hub.garden.pool.cycle.act.endSeason",
                      defaultMessage: "End Season…",
                    })}
                  </Button>
                ) : null}
                {season.state === "SEEDED" ? (
                  <Button
                    type="button"
                    emphasis="primary"
                    size="sm"
                    onClick={() => onOpenSeason(season)}
                    disabled={actDisabled || !canOpenCycle}
                  >
                    {formatMessage({
                      id: "hub.garden.pool.cycle.act.openSeason",
                      defaultMessage: "Open to the Garden",
                    })}
                  </Button>
                ) : null}
                {(season.state === "SEEDED" || season.state === "OPEN") &&
                season.liveCommitmentCount === 0n ? (
                  <Button
                    type="button"
                    emphasis="tertiary"
                    size="sm"
                    onClick={() => onCancelCycle(season)}
                    disabled={actDisabled}
                  >
                    {formatMessage({
                      id: "hub.garden.pool.cycle.act.cancelSeason",
                      defaultMessage: "Cancel Season…",
                    })}
                  </Button>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <div className="w-full min-w-0">
                <p className="type-body font-semibold text-text-strong">
                  {formatMessage({
                    id: "hub.garden.pool.cycle.noSeason",
                    defaultMessage: "No season running",
                  })}
                </p>
                <p className="mt-0.5 type-meta text-text-sub">
                  {formatMessage({
                    id: "hub.garden.pool.cycle.noSeasonMeta",
                    defaultMessage:
                      "A season is the pool's main rhythm: one at a time, with campaigns beside it.",
                  })}
                </p>
              </div>
              <Button
                type="button"
                emphasis="primary"
                size="sm"
                onClick={onStartSeason}
                disabled={actDisabled || !model.canSeedSeason}
              >
                {formatMessage({
                  id: "hub.garden.pool.cycle.act.startSeason",
                  defaultMessage: "Start Season",
                })}
              </Button>
            </>
          )}
        </div>

        {/* Right half: Campaigns */}
        <div className="flex min-w-0 flex-col gap-1 border-t border-stroke-soft pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
          <div className="flex min-h-6 items-center justify-between gap-2">
            <h3 className="type-title-sm font-semibold text-text-strong">
              {formatMessage({
                id: "hub.garden.pool.cycle.campaignsTitle",
                defaultMessage: "Campaigns",
              })}
            </h3>
            <Button
              type="button"
              emphasis="tertiary"
              size="compact"
              onClick={onStartCampaign}
              disabled={actDisabled || !model.canStartCampaign}
            >
              {formatMessage({
                id: "hub.garden.pool.cycle.act.startCampaign",
                defaultMessage: "Start Campaign",
              })}
            </Button>
          </div>

          {previewCampaigns.length > 0 ? (
            <ul className="divide-y divide-stroke-soft border-t border-stroke-soft">
              {previewCampaigns.map((cycle) => {
                const name = cycleName(cycle, cycleNames, formatMessage);
                const chip = cycleStateChip(cycle, model.isPaused, now, formatMessage);
                const made = Number(cycle.commitmentsAccepted);
                const kept = Number(cycle.commitmentsFulfilled);
                return (
                  <li key={cycle.id} data-testid={`pool-cycle-${cycle.cycleId.toString()}`}>
                    <AdminListRow
                      onClick={() => setCampaignsOpen(true)}
                      className="flex min-h-10 w-full items-center gap-2 rounded-none border-0 bg-transparent px-0 py-2 text-left"
                    >
                      <span
                        title={name}
                        className="min-w-0 flex-1 truncate type-body font-medium text-text-strong"
                      >
                        {name}
                      </span>
                      {cycle.state !== "SEEDED" ? (
                        <span className="shrink-0 whitespace-nowrap type-meta text-text-sub">
                          {formatMessage(
                            {
                              id: "hub.garden.pool.cycle.campaignKept",
                              defaultMessage: "{kept} of {made} kept",
                            },
                            { kept, made }
                          )}
                        </span>
                      ) : null}
                      <StatusBadge variant={chip.variant} size="sm" showIcon={false}>
                        {chip.label}
                      </StatusBadge>
                    </AdminListRow>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="border-t border-stroke-soft pt-2 type-meta text-text-sub">
              {formatMessage({
                id: "hub.garden.pool.cycle.campaignsEmptyShort",
                defaultMessage:
                  "None yet. Campaigns are shorter pushes that run beside the season.",
              })}
            </p>
          )}

          {counts.totalCount > 0 ? (
            <div className="mt-auto flex items-center justify-between gap-2 border-t border-stroke-soft pt-1.5">
              <span className="type-meta text-text-sub">{footerParts.join(", ")}</span>
              {showAllVisible ? (
                <Button
                  ref={showAllRef}
                  type="button"
                  emphasis="tertiary"
                  size="compact"
                  onClick={() => setCampaignsOpen(true)}
                >
                  {formatMessage(
                    {
                      id: "hub.garden.pool.cycle.showAll",
                      defaultMessage: "Show All {count}",
                    },
                    { count: counts.totalCount }
                  )}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </AdminCard>

      <PoolCampaignsDialog
        open={campaignsOpen}
        onOpenChange={setCampaignsOpen}
        console={pool}
        returnFocusRef={showAllRef}
        onOpenCampaign={onOpenCampaign}
        onCancelCycle={onCancelCycle}
        onEndCycle={onEndCycle}
        onArchiveCycle={onArchiveCycle}
      />
    </>
  );
}
