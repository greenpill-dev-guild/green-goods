import { Button } from "@green-goods/shared/components/Button";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import { cycleStanding } from "@green-goods/shared/commitment-pooling";
import type { PoolConsoleController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { selectCycleEndAct } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { CommitmentCycleRecord } from "@green-goods/shared/modules/commitment-pooling/types-core";
import type { RefObject } from "react";
import { useIntl } from "react-intl";
import { AdminDialog } from "@/components/AdminDialog";
import { summarizePoolCycles } from "./poolCommitmentRows";
import { cycleName, formatUnixDate } from "./poolPresentation";

export interface PoolCampaignsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  console: PoolConsoleController;
  tone?: "garden" | "community";
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
  onOpenCampaign: (cycle: CommitmentCycleRecord) => void;
  onCancelCycle: (cycle: CommitmentCycleRecord) => void;
  onEndCycle: (cycle: CommitmentCycleRecord) => void;
  onArchiveCycle: (cycle: CommitmentCycleRecord) => void;
}

/**
 * Medium (672px) Campaigns dialog (Dialog-Details.dc.html, kind="campaigns"):
 * lists Open, Waiting to Open, and Finished cycles so every finished season or
 * campaign remains reachable with Archive… and every active campaign exposes its acts.
 */
export function PoolCampaignsDialog({
  open,
  onOpenChange,
  console: pool,
  tone = "garden",
  returnFocusRef,
  onOpenCampaign,
  onCancelCycle,
  onEndCycle,
  onArchiveCycle,
}: PoolCampaignsDialogProps) {
  const { formatMessage, locale } = useIntl();
  const { model, now, cycleNames, isOnline, isActing } = pool;
  const actDisabled = !isOnline || isActing;
  const counts = summarizePoolCycles(model.campaigns, model.finishedCycles, now);

  const openCampaigns = model.campaigns.filter((cycle) => cycle.state !== "SEEDED");
  const waitingCampaigns = model.campaigns.filter((cycle) => cycle.state === "SEEDED");
  const finishedCycles = model.finishedCycles;
  const closeAnd =
    (fn: (cycle: CommitmentCycleRecord) => void, cycle: CommitmentCycleRecord) => () => {
      onOpenChange(false);
      fn(cycle);
    };

  const endBlockedNote = (cycle: CommitmentCycleRecord) => {
    const act = selectCycleEndAct(cycle);
    if (act?.kind !== "end-blocked") return null;
    return (
      <p className="mt-0.5 type-meta text-text-soft">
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
      <p className="mt-0.5 type-meta text-warning-dark">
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
    <AdminDialog
      open={open}
      onOpenChange={onOpenChange}
      title={formatMessage({
        id: "hub.garden.pool.cycle.dialog.title",
        defaultMessage: "Campaigns",
      })}
      description={formatMessage(
        {
          id: "hub.garden.pool.cycle.dialog.subtitle",
          defaultMessage: "{open} open · {waiting} waiting to open · {finished} finished",
        },
        { open: counts.openCount, waiting: counts.waitingCount, finished: counts.finishedCount }
      )}
      size="medium"
      tone={tone}
      bodyClassName="space-y-6"
      finalFocusRef={returnFocusRef}
    >
      {openCampaigns.length > 0 ? (
        <section className="space-y-2">
          <h2 className="type-title-sm font-semibold text-text-strong">
            {formatMessage({ id: "hub.garden.pool.cycle.dialog.open", defaultMessage: "Open" })}
            <span className="ml-2 type-meta font-normal text-text-sub">{openCampaigns.length}</span>
          </h2>
          <ul className="divide-y divide-stroke-soft border-t border-stroke-soft">
            {openCampaigns.map((cycle) => {
              const name = cycleName(cycle, cycleNames, formatMessage);
              const canEnd = selectCycleEndAct(cycle)?.kind === "end";
              const canCancel = cycle.liveCommitmentCount === 0n;
              return (
                <li
                  key={cycle.id}
                  data-testid={`pool-dialog-cycle-${cycle.cycleId.toString()}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5"
                >
                  <div className="min-w-0 flex-1 basis-60">
                    <span
                      id={`pool-dialog-cycle-name-${cycle.cycleId.toString()}`}
                      title={name}
                      className="block truncate type-body font-semibold text-text-strong"
                    >
                      {name}
                    </span>
                    <p className="type-meta text-text-sub">
                      {formatMessage(
                        {
                          id: "hub.garden.pool.cycle.meta",
                          defaultMessage:
                            "{made, plural, one {# promise} other {# promises}} · {kept} kept · runs through {end}",
                        },
                        {
                          made: cycle.commitmentsAccepted.toString(),
                          kept: cycle.commitmentsFulfilled.toString(),
                          end: formatUnixDate(cycle.endTime, locale, "—"),
                        }
                      )}
                    </p>
                    {endedNote(cycle)}
                    {endBlockedNote(cycle)}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {canCancel ? (
                      <Button
                        type="button"
                        emphasis="tertiary"
                        tone="danger"
                        size="compact"
                        disabled={actDisabled}
                        onClick={closeAnd(onCancelCycle, cycle)}
                      >
                        {formatMessage({
                          id: "hub.garden.pool.cycle.act.cancel",
                          defaultMessage: "Cancel Campaign…",
                        })}
                      </Button>
                    ) : null}
                    {canEnd ? (
                      <Button
                        type="button"
                        emphasis="secondary"
                        size="compact"
                        disabled={actDisabled}
                        onClick={closeAnd(onEndCycle, cycle)}
                        aria-labelledby={`pool-dialog-cycle-end-${cycle.cycleId.toString()} pool-dialog-cycle-name-${cycle.cycleId.toString()}`}
                      >
                        <span id={`pool-dialog-cycle-end-${cycle.cycleId.toString()}`}>
                          {formatMessage({
                            id: "hub.garden.pool.cycle.act.end",
                            defaultMessage: "End Campaign…",
                          })}
                        </span>
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {waitingCampaigns.length > 0 ? (
        <section className="space-y-2">
          <h2 className="type-title-sm font-semibold text-text-strong">
            {formatMessage({
              id: "hub.garden.pool.cycle.dialog.waiting",
              defaultMessage: "Waiting to Open",
            })}
            <span className="ml-2 type-meta font-normal text-text-sub">
              {waitingCampaigns.length}
            </span>
          </h2>
          <ul className="divide-y divide-stroke-soft border-t border-stroke-soft">
            {waitingCampaigns.map((cycle) => {
              const name = cycleName(cycle, cycleNames, formatMessage);
              const canCancel = cycle.liveCommitmentCount === 0n;
              return (
                <li
                  key={cycle.id}
                  data-testid={`pool-dialog-cycle-${cycle.cycleId.toString()}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5"
                >
                  <div className="min-w-0 flex-1 basis-60">
                    <span
                      title={name}
                      className="block truncate type-body font-semibold text-text-strong"
                    >
                      {name}
                    </span>
                    <p className="type-meta text-text-sub">
                      {formatMessage(
                        {
                          id: "hub.garden.pool.cycle.seededMeta",
                          defaultMessage:
                            "Runs {start} – {end} · terms written · nobody can commit yet",
                        },
                        {
                          start: formatUnixDate(cycle.startTime, locale, "—"),
                          end: formatUnixDate(cycle.endTime, locale, "—"),
                        }
                      )}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {canCancel ? (
                      <Button
                        type="button"
                        emphasis="tertiary"
                        tone="danger"
                        size="compact"
                        disabled={actDisabled}
                        onClick={closeAnd(onCancelCycle, cycle)}
                      >
                        {formatMessage({
                          id: "hub.garden.pool.cycle.act.cancel",
                          defaultMessage: "Cancel Campaign…",
                        })}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      emphasis="secondary"
                      size="compact"
                      disabled={actDisabled || model.status !== "open"}
                      onClick={closeAnd(onOpenCampaign, cycle)}
                    >
                      {formatMessage({
                        id: "hub.garden.pool.cycle.act.open",
                        defaultMessage: "Open Campaign",
                      })}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {finishedCycles.length > 0 ? (
        <section className="space-y-2">
          <h2 className="type-title-sm font-semibold text-text-strong">
            {formatMessage({
              id: "hub.garden.pool.cycle.dialog.finished",
              defaultMessage: "Finished",
            })}
            <span className="ml-2 type-meta font-normal text-text-sub">
              {finishedCycles.length}
            </span>
          </h2>
          <ul className="divide-y divide-stroke-soft border-t border-stroke-soft">
            {finishedCycles.map((cycle) => {
              const name = cycleName(cycle, cycleNames, formatMessage);
              const canArchive = selectCycleEndAct(cycle)?.kind === "archive";
              return (
                <li
                  key={cycle.id}
                  data-testid={`pool-dialog-cycle-${cycle.cycleId.toString()}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5"
                >
                  <div className="min-w-0 flex-1 basis-60">
                    <div className="flex items-center gap-2">
                      <span
                        id={`pool-dialog-cycle-name-${cycle.cycleId.toString()}`}
                        title={name}
                        className="min-w-0 truncate type-body font-semibold text-text-strong"
                      >
                        {name}
                      </span>
                      <StatusBadge variant="neutral" size="sm" showIcon={false}>
                        {cycle.cycleType === "CAMPAIGN"
                          ? formatMessage({
                              id: "hub.garden.pool.cycle.campaign",
                              defaultMessage: "Campaign",
                            })
                          : formatMessage({
                              id: "hub.garden.pool.cycle.season",
                              defaultMessage: "Season",
                            })}
                      </StatusBadge>
                    </div>
                    <p className="type-meta text-text-sub">
                      {formatMessage(
                        {
                          id: "hub.garden.pool.cycle.finishedMeta",
                          defaultMessage:
                            "{made, plural, one {# promise} other {# promises}} · {kept} kept · ended {end}",
                        },
                        {
                          made: cycle.commitmentsAccepted.toString(),
                          kept: cycle.commitmentsFulfilled.toString(),
                          end: formatUnixDate(cycle.endTime, locale, "—"),
                        }
                      )}
                    </p>
                  </div>
                  {canArchive ? (
                    <Button
                      type="button"
                      emphasis="secondary"
                      size="compact"
                      disabled={actDisabled}
                      onClick={closeAnd(onArchiveCycle, cycle)}
                      aria-labelledby={`pool-dialog-cycle-archive-${cycle.cycleId.toString()} pool-dialog-cycle-name-${cycle.cycleId.toString()}`}
                    >
                      <span id={`pool-dialog-cycle-archive-${cycle.cycleId.toString()}`}>
                        {formatMessage({
                          id: "hub.garden.pool.cycle.act.archive",
                          defaultMessage: "Archive…",
                        })}
                      </span>
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </AdminDialog>
  );
}
