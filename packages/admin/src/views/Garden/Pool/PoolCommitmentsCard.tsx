import { Button } from "@green-goods/shared/components/Button";
import { CommitmentRow } from "@green-goods/shared/components/Cards/CommitmentRow/CommitmentRow";
import { IconButton } from "@green-goods/shared/components/IconButton";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import type {
  PoolConsoleController,
  VoucherConsoleView,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import type {
  IssuerSafeThreshold,
  VoucherBooking,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import { RiCalendarCloseLine, RiFilterOffLine, RiSeedlingLine } from "@remixicon/react";
import { useMemo, useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";
import { AdminFilterChip } from "@/components/AdminFilterChip";
import { AdminSearchToolbar } from "@/components/AdminSearchToolbar";
import { PersonName } from "@/components/PersonName";
import { CommitmentExpireDialog } from "./CommitmentExpireDialog";
import { PoolGroupRow } from "./PoolGroupRow";
import { GardenPoolTarget } from "./PoolTarget";
import { PoolQueuedRows, isPastDeadline } from "./PoolQueuedRows";
import { VoucherProposeReturnDialog } from "./VoucherProposeReturnDialog";
import { VoucherRowAct } from "./VoucherRowAct";
import {
  buildCommitmentDueDetail,
  buildCommitmentScopeChips,
  commitmentRewardDisplay,
  formatCommitmentProgressNote,
  type PoolCommitmentFocus,
  type PoolCommitmentGroup,
  type PoolCommitmentScope,
  selectCommitmentsEmptyCopy,
  selectKeptThisSeasonRows,
  selectPoolCommitmentRows,
  withVoucherRecovery,
} from "./poolCommitmentRows";
import { commitmentStateChip } from "./poolPresentation";
import { promiseRowDueDetail } from "./poolTime";
import { voucherBookingOptionalAct } from "./voucherBookingActs";
import { voucherOfferRow } from "./voucherPresentation";
import { isVoucherOffer, voucherOfferTakes } from "./voucherQueue";

export type { PoolCommitmentFocus, PoolCommitmentScope } from "./poolCommitmentRows";

const PHONE_INITIAL_ROWS = 10;

export interface PoolCommitmentsCardProps {
  console: PoolConsoleController;
  /** The voucher bookings on the pool's offers, read for how their rows say where each stands. */
  vouchers: VoucherConsoleView;
  /** The issuer Safe's signature rule, read from the Safe, for an optional return's dialog. */
  safe?: IssuerSafeThreshold;
  scope: PoolCommitmentScope;
  onScopeChange: (scope: PoolCommitmentScope) => void;
  focus: PoolCommitmentFocus;
  onFocusChange: (focus: PoolCommitmentFocus) => void;
  onOpenCommitment: (commitment: CommitmentReadModel) => void;
  /** Open a group of copies made together in its inspector. */
  onOpenGroup: (group: PoolCommitmentGroup) => void;
  onSeed: () => void;
  canSeed: boolean;
  /** Open bulk promise cancellation when 2+ cancelable promises exist. */
  onCancelMany?: () => void;
  /** Workspace tone for the expire confirmation this card can open. */
  tone?: "garden" | "community";
}

/**
 * Offers and Requests (Garden-Promises.dc.html, DL-196, DL-217, DL-220):
 * scroll-inside list card with pinned title, scope chips, and search.
 * On phones, lists show 10 rows then Show More.
 */
export function PoolCommitmentsCard({
  console: pool,
  vouchers,
  safe,
  scope,
  onScopeChange,
  focus,
  onFocusChange,
  onOpenCommitment,
  onOpenGroup,
  onSeed,
  canSeed,
  onCancelMany,
  tone,
}: PoolCommitmentsCardProps) {
  const intl = useIntl();
  const { formatMessage, locale } = intl;
  const isPhone = useMediaQuery("(max-width: 639px)");
  const now = Date.now();
  const { titles, isOnline, isActing, acts } = pool;
  const model = withVoucherRecovery(pool.model, pool.commitments, vouchers);
  const expireLabel = formatMessage({
    id: "hub.garden.pool.row.act.expire",
    defaultMessage: "Expire Now…",
  });
  const [search, setSearch] = useState("");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [expireTarget, setExpireTarget] = useState<CommitmentReadModel | null>(null);
  const [proposing, setProposing] = useState<VoucherBooking | null>(null);
  const proposingNow = proposing ? vouchers.bookingFor(proposing.commitmentId) : undefined;
  if (proposing && !proposingNow) setProposing(null);

  const dueIds = useMemo(() => new Set(model.dueLive.map((row) => row.id)), [model.dueLive]);

  const titleOf = (commitment: CommitmentReadModel) =>
    (commitment.metadataCID && titles.get(commitment.metadataCID.trim())?.title) ??
    formatMessage(
      { id: "hub.garden.pool.row.untitled", defaultMessage: "Promise {id}" },
      { id: commitment.commitmentId.toString() }
    );

  const titleById = (commitmentId: bigint) => {
    const commitment = pool.commitments.find((row) => row.commitmentId === commitmentId);
    return commitment ? titleOf(commitment) : "";
  };

  const seasonCycleId = model.season?.cycleId ?? null;
  const keptThisSeasonCount = selectKeptThisSeasonRows(
    model.groups.confirmed,
    seasonCycleId
  ).length;

  const rows = selectPoolCommitmentRows({
    model,
    commitments: pool.commitments,
    metadataByCID: titles,
    scope,
    focus,
    seasonCycleId,
    search,
    titleOf,
  });

  const shownGroups = new Set(
    rows.flatMap((e) =>
      e.kind === "group" && !isPastDeadline(e.children[0]?.dueDate, now) ? [e.displayGroupId] : []
    )
  );
  const foldedJobs = new Set(
    [...pool.queuedGroupCopies].filter(([id]) => shownGroups.has(id)).flatMap(([, ids]) => ids)
  );
  const pendingCreates = pool.queuedCreationRows.filter((row) => !foldedJobs.has(row.jobId));

  const actDisabled = !isOnline || isActing;
  const total = model.groups.open.length + model.groups.confirmed.length + model.groups.past.length;
  const currentKey = `${scope}:${focus ?? ""}:${search}`;
  const showAllPhone = expandedKey === currentKey;
  const visibleRows =
    isPhone && !showAllPhone && rows.length > PHONE_INITIAL_ROWS
      ? rows.slice(0, PHONE_INITIAL_ROWS)
      : rows;
  const visibleCount =
    rows.length + (scope === "open" && focus === null ? pendingCreates.length : 0);

  const emptyCopy = selectCommitmentsEmptyCopy(scope, focus, search, formatMessage);
  const scopeChips = buildCommitmentScopeChips({
    openCount: model.groups.open.length,
    pastDueCount: model.dueLive.length,
    recoveryCount: model.needsRecovery.length,
    keptThisSeasonCount,
    scope,
    focus,
    formatMessage,
    onScopeChange,
    onFocusChange,
  });

  return (
    <>
      <div className="relative min-w-0 lg:min-h-[416px] lg:flex-1">
        <AdminCard
          variant="elevated"
          density="none"
          scrollable
          data-component="PoolCommitmentsCard"
          data-testid="pool-commitments"
          id="pool-commitments"
          className="min-h-0 lg:absolute lg:inset-0"
        >
          <AdminCardHeader className="flex-col items-start gap-3 sm:px-6 sm:pt-5 sm:pb-4">
            <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2">
              <AdminCardTitle as="h2">
                {formatMessage({
                  id: "hub.garden.pool.promises.title",
                  defaultMessage: "Offers and Requests",
                })}
              </AdminCardTitle>
              <span className="mr-auto type-meta text-text-sub">
                {formatMessage(
                  {
                    id: "hub.garden.pool.promises.count",
                    defaultMessage: "{count, plural, =0 {None} one {# promise} other {# promises}}",
                  },
                  { count: visibleCount }
                )}
              </span>
              {onCancelMany ? (
                <Button
                  type="button"
                  emphasis="tertiary"
                  size="sm"
                  onClick={onCancelMany}
                  disabled={!isOnline || isActing}
                >
                  {formatMessage({
                    id: "hub.garden.pool.cancelMany.action",
                    defaultMessage: "Cancel Promises…",
                  })}
                </Button>
              ) : null}
              <Button
                type="button"
                emphasis="secondary"
                size="sm"
                leadingIcon={<RiSeedlingLine className="h-4 w-4" aria-hidden="true" />}
                onClick={onSeed}
                disabled={!canSeed}
              >
                {formatMessage({
                  id: "hub.garden.pool.act.seedPromises",
                  defaultMessage: "Seed Promises",
                })}
              </Button>
            </div>

            <div className="w-full">
              <AdminSearchToolbar
                search={search}
                onSearchChange={setSearch}
                placeholder={formatMessage({
                  id: "hub.garden.pool.promises.search",
                  defaultMessage: "Search promises",
                })}
              >
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  role="group"
                  aria-label={formatMessage({
                    id: "hub.garden.pool.commitments.scope",
                    defaultMessage: "Promise scope",
                  })}
                >
                  {scopeChips.map((chip) => (
                    <AdminFilterChip
                      key={chip.key}
                      label={chip.label}
                      selected={chip.selected}
                      onToggle={chip.onToggle}
                    />
                  ))}
                </div>
              </AdminSearchToolbar>
            </div>
          </AdminCardHeader>

          <AdminCardBody scrollable className="space-y-3">
            {pendingCreates.length > 0 && scope === "open" && focus === null ? (
              <PoolQueuedRows console={pool} rows={pendingCreates} now={now} />
            ) : null}

            {total === 0 && pendingCreates.length === 0 ? (
              <EmptyState
                icon={<RiSeedlingLine />}
                title={formatMessage({
                  id: "hub.garden.pool.commitments.emptyTitle",
                  defaultMessage: "No promises yet",
                })}
                description={formatMessage({
                  id: "hub.garden.pool.commitments.emptyBody",
                  defaultMessage:
                    "Offers and requests between neighbors show up here. Seed the first one to begin.",
                })}
              />
            ) : rows.length === 0 ? (
              <EmptyState
                icon={<RiFilterOffLine />}
                title={emptyCopy.title}
                description={emptyCopy.description}
              />
            ) : (
              <>
                <ul className="@container flex flex-col gap-(--gg-list-gap)">
                  {visibleRows.map((entry) => {
                    if (entry.kind === "group") {
                      const ids = entry.children.map((child) => child.commitmentId);
                      return (
                        <li key={entry.key} data-testid={`pool-group-${entry.displayGroupId}`}>
                          <PoolGroupRow
                            group={entry}
                            voucher={
                              isVoucherOffer(ids, vouchers)
                                ? { takes: voucherOfferTakes(ids, vouchers, formatMessage) }
                                : null
                            }
                            title={titleOf(entry.children[0] as CommitmentReadModel)}
                            unsent={
                              shownGroups.has(entry.displayGroupId)
                                ? (pool.queuedGroupCopies.get(entry.displayGroupId)?.length ?? 0)
                                : 0
                            }
                            finishing={pool.finishingGroupId === entry.displayGroupId}
                            finishDisabled={!isOnline || pool.finishingGroupId !== null}
                            onOpen={() => onOpenGroup(entry)}
                            onFinish={() => void acts.finishCreating(entry.displayGroupId)}
                          />
                        </li>
                      );
                    }
                    const commitment = entry.record;
                    const chip = commitmentStateChip(commitment, formatMessage);
                    const voucher = voucherOfferRow(commitment.commitmentId, vouchers, intl, now);
                    const isDue = dueIds.has(commitment.id) && voucher?.act !== "retry";
                    const optional =
                      !isDue && voucher?.booking
                        ? voucherBookingOptionalAct(voucher.booking)
                        : null;
                    const slotTaken = isDue || optional !== null;
                    const takes = voucher
                      ? voucherOfferTakes([commitment.commitmentId], vouchers, formatMessage)
                      : null;
                    const reward = !takes
                      ? commitmentRewardDisplay(commitment, locale, formatMessage)
                      : null;
                    const due = buildCommitmentDueDetail({
                      dueDetail: promiseRowDueDetail(intl, commitment.dueDate, now),
                      isPhone,
                      slotTaken,
                      reward,
                      formatMessage,
                    });

                    const row = (holderName: string | null) => {
                      const rowNote =
                        voucher?.note ?? formatCommitmentProgressNote(commitment, formatMessage);
                      const rowAmount = !slotTaken
                        ? voucher?.booking && holderName
                          ? {
                              value: holderName,
                              truncate: true,
                              caption: formatMessage({
                                id: "hub.garden.pool.voucher.row.holder",
                                defaultMessage: "booked",
                              }),
                            }
                          : !isPhone && reward
                            ? { value: reward.amount, caption: reward.note }
                            : undefined
                        : undefined;
                      return (
                        <CommitmentRow
                          detailLayout="hub"
                          direction={commitment.direction}
                          title={titleOf(commitment)}
                          status={
                            isDue
                              ? {
                                  label: formatMessage({
                                    id: "hub.garden.pool.row.pastDue",
                                    defaultMessage: "Past due",
                                  }),
                                  tone: "error",
                                }
                              : (voucher?.status ?? { label: chip.label, tone: chip.variant })
                          }
                          note={takes ? undefined : rowNote}
                          service={
                            takes && voucher
                              ? {
                                  takes,
                                  booking: slotTaken && holderName ? holderName : voucher.note,
                                  promisedBy: "",
                                }
                              : undefined
                          }
                          amount={rowAmount}
                          due={due}
                          party={takes ? undefined : { commitment }}
                          onOpen={() => onOpenCommitment(commitment)}
                          action={
                            isDue ? (
                              <>
                                <IconButton
                                  emphasis="secondary"
                                  size={isPhone ? "lg" : "sm"}
                                  className="@[480px]:hidden"
                                  aria-label={expireLabel}
                                  title={expireLabel}
                                  onClick={() => setExpireTarget(commitment)}
                                  disabled={actDisabled}
                                  icon={<RiCalendarCloseLine aria-hidden="true" />}
                                />
                                <Button
                                  type="button"
                                  emphasis="secondary"
                                  size="compact"
                                  className="hidden @[480px]:inline-flex"
                                  onClick={() => setExpireTarget(commitment)}
                                  disabled={actDisabled}
                                >
                                  {expireLabel}
                                </Button>
                              </>
                            ) : optional && voucher?.booking ? (
                              <VoucherRowAct
                                variant="row"
                                booking={voucher.booking}
                                act={optional}
                                disabled={actDisabled}
                                onOpen={() => setProposing(voucher.booking)}
                                onRetry={vouchers.acts.retryTransfer}
                              />
                            ) : undefined
                          }
                        />
                      );
                    };
                    const holderAddress = voucher?.booking?.holder;
                    return (
                      <li
                        key={commitment.id}
                        data-testid={`pool-commitment-${commitment.commitmentId.toString()}`}
                      >
                        {holderAddress ? (
                          <PersonName address={holderAddress}>{(name) => row(name)}</PersonName>
                        ) : (
                          row(null)
                        )}
                      </li>
                    );
                  })}
                </ul>
                {isPhone && !showAllPhone && rows.length > PHONE_INITIAL_ROWS ? (
                  <div className="flex justify-center pt-1">
                    <Button
                      type="button"
                      emphasis="secondary"
                      size="sm"
                      onClick={() => setExpandedKey(currentKey)}
                    >
                      {formatMessage({ id: "app.common.showMore", defaultMessage: "Show More" })}
                    </Button>
                  </div>
                ) : null}
              </>
            )}

            {focus === "pastDue" && rows.length > 0 ? (
              <p className="type-meta text-text-soft">
                {formatMessage({
                  id: "hub.garden.pool.commitments.dueNote",
                  defaultMessage:
                    "Past due alone changes nothing. A row stays live until its expiry goes through; a failed expiry keeps it live.",
                })}
              </p>
            ) : null}
          </AdminCardBody>
        </AdminCard>
      </div>

      <VoucherProposeReturnDialog
        booking={proposingNow ?? null}
        title={proposingNow ? titleById(proposingNow.commitmentId) : ""}
        safe={safe}
        disabled={actDisabled}
        tone={tone}
        onClose={() => setProposing(null)}
        onPropose={vouchers.acts.proposeReturn}
      />

      <CommitmentExpireDialog
        isOpen={expireTarget !== null}
        onClose={() => setExpireTarget(null)}
        title={expireTarget ? titleOf(expireTarget) : ""}
        target={
          expireTarget ? (
            <GardenPoolTarget
              chainId={pool.chainId}
              garden={pool.garden}
              isProtocol={pool.pool?.poolType === "PROTOCOL"}
              record={titleOf(expireTarget)}
            />
          ) : undefined
        }
        tone={tone}
        isLoading={isActing}
        onConfirm={async () => {
          if (!expireTarget) return;
          await acts.expire(expireTarget.commitmentId);
          setExpireTarget(null);
        }}
      />
    </>
  );
}
