import { Alert } from "@green-goods/shared/components/Alert";
import { useIssuerSafeThreshold } from "@green-goods/shared/commitment-pooling";
import {
  usePoolConsoleController,
  useVoucherConsole,
} from "@green-goods/shared/hooks/admin-ui/pool/usePoolConsoleController";
import type { Address } from "@green-goods/shared/types/domain";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import { useCallback, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { useNavigate } from "react-router-dom";
import { AdminCard } from "@/components/AdminCard";
import { AdminUploadConsentDialog } from "@/components/AdminUploadConsentDialog";
import { GroupDialogs } from "./Group/GroupDialogs";
import { PoolClaimsCard } from "./PoolClaimsCard";
import {
  type PoolCommitmentFocus,
  type PoolCommitmentScope,
  PoolCommitmentsCard,
} from "./PoolCommitmentsCard";
import { PoolCyclesCard } from "./PoolCyclesCard";
import { PoolDialogs } from "./PoolDialogs";
import { PoolFundingDialog } from "./PoolFundingDialog";
import { PoolFundingSection } from "./PoolFundingSection";
import { PoolNotReadyCard } from "./PoolNotReadyCard";
import { PoolStatsCard } from "./PoolStatsCard";
import { PoolPayoutsCard } from "./PoolPayoutsCard";
import { PoolRefreshAlert } from "./PoolRefreshAlert";
import { PoolStatusCard } from "./PoolStatusCard";
import { PoolStatusCasts } from "./PoolStatusCasts";
import { VoucherReserveCard } from "./VoucherReserveCard";
import { currentGroup, withVoucherRecovery } from "./poolCommitmentRows";
import { queueBookingsDue } from "./voucherQueue";
import type { ConfirmDialog, CycleDialog, FlowState, ReasonDialog } from "./poolDialogState";

export interface GardenPoolTabProps {
  garden: { id: Address; name: string };
  chainId: number;
  canManage: boolean;
}

/**
 * W7, the steward's pool console (uiux-spec §6.2), which the Garden workspace
 * shows as its Promises tab (DL-077). Two columns: what needs the steward, the
 * season and its campaigns, and Offers and Asks on the left; Review
 * Promises, Your Reserve, Pool Status and Pool Funding on the right, which is
 * 37.5% of the width (PRD-1025 D8–D10). Below two columns Review Promises
 * comes first, then the left column, then the rest of the right (decision 4
 * of the 18 November 2026 hub-day review). Every act goes through the controller
 * in shared; every reasoned act through the one reason dialog; every row opens
 * in the Garden workspace's left inspector, route-backed.
 *
 * The console lives here and nowhere else, and it only ever acts on the pool
 * of the garden the workspace has selected. The protocol pool is the Green
 * Goods Community Garden's own pool, so it is managed from that garden, in
 * protocol context because the pool says it is the protocol's, not because of
 * where the console was mounted.
 */
export function GardenPoolTab({ garden, chainId, canManage }: GardenPoolTabProps) {
  const { formatMessage } = useIntl();
  const navigate = useNavigate();
  const pool = usePoolConsoleController({ chainId, garden: garden.id });
  // The voucher bookings in this garden's pool and its issuer's reserve (PRD-1297 surface 6).
  const vouchers = useVoucherConsole({ chainId, garden: garden.id });
  // Its issuer Safe's signature rule, read from the Safe, never written into copy (task 13).
  const issuer = vouchers.snapshot.issuer;
  const issuerSafe = useIssuerSafeThreshold({
    chainId: issuer?.chainId ?? chainId,
    safe: issuer?.safe,
  }).data;
  const tone = "garden" as const;
  const isProtocolPool = pool.pool?.poolType === "PROTOCOL";
  const target = { gardenName: garden.name, isProtocol: isProtocolPool };
  const [scope, setScope] = useState<PoolCommitmentScope>("open");
  const [focus, setFocus] = useState<PoolCommitmentFocus>(null);
  const [flow, setFlow] = useState<FlowState>(null);
  const [reasonDialog, setReasonDialog] = useState<ReasonDialog>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialog>(null);
  const [cycleDialog, setCycleDialog] = useState<CycleDialog>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fundingOpen, setFundingOpen] = useState(false);
  // The open group, by key: its counts follow the pool as it refreshes.
  const [openGroupKey, setOpenGroupKey] = useState<string | null>(null);
  const fundingDetailsButtonRef = useRef<HTMLButtonElement>(null);
  const { model } = pool;

  const openCommitment = useCallback(
    (commitment: CommitmentReadModel, focus?: "waiting") => {
      navigate(
        adminRoutes.gardenPoolCommitment(
          commitment.commitmentId.toString(),
          { gardenId: garden.id },
          { focus }
        )
      );
    },
    [navigate, garden.id]
  );
  const openSeed = useCallback(() => {
    navigate(adminRoutes.gardenPoolSeed({ gardenId: garden.id }));
  }, [navigate, garden.id]);
  const openSeedFrom = useCallback(
    (from: CommitmentReadModel) => {
      navigate(
        adminRoutes.gardenPoolSeed({ gardenId: garden.id }, { from: from.commitmentId.toString() })
      );
    },
    [navigate, garden.id]
  );
  const jumpTo = (id: string) => {
    if (typeof document === "undefined") return;
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  };

  const casts = <PoolStatusCasts pool={pool} canManage={canManage} />;
  const fundingCard = (
    <AdminCard variant="elevated">
      <PoolFundingSection
        funding={pool.funding}
        protocolContext={isProtocolPool}
        onOpenDetails={() => setFundingOpen(true)}
        detailsButtonRef={fundingDetailsButtonRef}
      />
    </AdminCard>
  );
  const fundingDialog = (
    <PoolFundingDialog
      open={fundingOpen}
      onOpenChange={setFundingOpen}
      funding={pool.funding}
      protocolContext={isProtocolPool}
      tone={tone}
      returnFocusRef={fundingDetailsButtonRef}
    />
  );
  const refreshNote = pool.refreshFailed ? (
    <PoolRefreshAlert subject="pool" readAt={pool.readAt} onRetry={() => void pool.refetch()} />
  ) : null;
  // Report Visit pins the steward's photos and report, so it asks the upload policy first. Review
  // Promises, where stewards report, needs it as much as any other view of the pool.
  const uploadConsent = <AdminUploadConsentDialog prompt={vouchers.uploadPolicy ?? null} />;
  if (!canManage) {
    return (
      <div className="space-y-4" data-component="GardenPoolReaderView">
        {refreshNote}
        {casts}
        {fundingCard}
        {fundingDialog}
        {uploadConsent}
      </div>
    );
  }
  if (pool.isLoading || pool.isError || model.status === "unregistered") return casts;
  if (pool.availability.status !== "available" && pool.pool === null) return casts;

  // canManage is guaranteed by the guard above; only pool state and the
  // connection decide whether seeding is offered.
  const canSeed = model.status === "open" && pool.isOnline;
  const preOpen = model.status === "not-ready";
  const finished = model.status === "closed" || model.status === "composted";

  const statusCard = (
    <PoolStatusCard
      console={pool}
      onEditSettings={() => setSettingsOpen(true)}
      onPause={() => setReasonDialog({ kind: "pause" })}
      onClosePool={() => setConfirmDialog("close")}
      onCompostPool={() => setConfirmDialog("compost")}
      onReopenPool={() => setConfirmDialog("reopen")}
      onReviewLive={() => {
        setFocus(null);
        setScope("open");
        jumpTo("pool-commitments");
      }}
      protocolContext={isProtocolPool}
    />
  );

  // Each count lands on exactly what it counts (interaction-patterns §5).
  const openFocus = (next: PoolCommitmentFocus) => {
    setScope("open");
    setFocus(next);
    jumpTo("pool-commitments");
  };
  const openGroup = openGroupKey ? currentGroup(pool.commitments, pool.titles, openGroupKey) : null;
  const payoutTitle = (commitmentId: bigint, metadataCID: string | null) =>
    (metadataCID && pool.titles.get(metadataCID.trim())?.title) ||
    formatMessage(
      { id: "hub.garden.pool.row.untitled", defaultMessage: "Promise {id}" },
      { id: commitmentId.toString() }
    );
  const summary =
    !preOpen && !finished ? (
      <PoolStatsCard
        label={formatMessage({
          id: "hub.garden.pool.summary.label",
          defaultMessage: "What needs you",
        })}
        stats={[
          {
            id: "claims",
            // Review Promises holds the booking acts as well as the asks.
            count: model.counts.claimsWaiting + queueBookingsDue(vouchers, pool.claims),
            label: formatMessage({
              id: "hub.garden.pool.summary.waiting",
              defaultMessage: "To review",
            }),
            onOpen: () => jumpTo("pool-claims"),
          },
          {
            id: "recovery",
            count: withVoucherRecovery(model, pool.commitments, vouchers).counts.needsRecovery,
            label: formatMessage({
              id: "hub.garden.pool.summary.recovery",
              defaultMessage: "Needs recovery",
            }),
            onOpen: () => openFocus("recovery"),
          },
          {
            id: "pastDue",
            count: model.counts.pastDue,
            label: formatMessage({
              id: "hub.garden.pool.summary.pastDue",
              defaultMessage: "Past due",
            }),
            onOpen: () => openFocus("pastDue"),
          },
        ]}
      />
    ) : null;

  // The voucher read failed or came back short: either way it warns about what the queue shows.
  // A failed read names its cause, because a contract change never clears on refresh.
  const voucherNotice =
    pool.chainId !== 42161 ? null : vouchers.snapshot.status === "unavailable" ? (
      <Alert variant="warning">
        {vouchers.snapshot.reason === "route-changed"
          ? formatMessage({
              id: "hub.garden.pool.voucher.live.routeChanged",
              defaultMessage:
                "Voucher bookings can’t be shown because the voucher contracts changed and need a team review. Don’t approve or accept a booking until the review is done.",
            })
          : vouchers.snapshot.reason === "chain-unreadable"
            ? formatMessage({
                id: "hub.garden.pool.voucher.live.chainUnavailable",
                defaultMessage:
                  "Voucher bookings couldn’t be read from the network. Try again in a few minutes before approving or accepting a booking.",
              })
            : formatMessage({
                id: "hub.garden.pool.voucher.live.indexerUnavailable",
                defaultMessage:
                  "Voucher bookings could not be loaded. The indexer may still be catching up. Refresh before approving or accepting a booking.",
              })}
      </Alert>
    ) : vouchers.snapshot.incomplete ? (
      <Alert variant="warning">
        {formatMessage({
          id: "hub.garden.pool.voucher.live.partial",
          defaultMessage:
            "Voucher discovery is incomplete. Some bookings may be missing while cross-chain messages or the indexer catch up.",
        })}
      </Alert>
    ) : null;

  return (
    <div className="garden-tab-layout" data-component="GardenPoolTab" data-region="garden-pool">
      {/* A voucher read that failed or came back short warns about what the queue shows, so it
          comes first of all on a phone; from two columns a grid area puts it atop the main column. */}
      {voucherNotice || refreshNote ? (
        <div className="garden-tab-notice space-y-3">
          {refreshNote}
          {voucherNotice}
        </div>
      ) : null}
      {/* Everything that waits on the steward, first on a phone and atop the right column from
          two columns: its own cell, so reading order and the eye agree at every width. A closed
          pool keeps it while a booking still owes a transfer, which anyone may retry. */}
      {(!preOpen && (!finished || queueBookingsDue(vouchers, [], ["retry", "propose"]) > 0)) ||
      pool.payouts.available ||
      pool.payouts.run ? (
        <div className="garden-tab-lead space-y-4">
          <PoolPayoutsCard console={pool} titleOf={payoutTitle} tone={tone} target={target} />
          {!preOpen && (!finished || queueBookingsDue(vouchers, [], ["retry", "propose"]) > 0) ? (
            <PoolClaimsCard
              bookingsOnly={finished}
              console={pool}
              vouchers={vouchers}
              target={target}
              safe={issuerSafe}
              tone={tone}
              onDecline={(row) => setReasonDialog({ kind: "decline-claim", row })}
              onOpen={(row) => openCommitment(row.commitment, "waiting")}
              onOpenPromise={(commitment) => openCommitment(commitment)}
            />
          ) : null}
        </div>
      ) : null}
      <div className="garden-tab-main">
        {summary}

        {preOpen ? (
          <PoolNotReadyCard
            isOnline={pool.isOnline}
            onSetUp={() => setFlow({ intent: "first-run" })}
          />
        ) : finished ? null : (
          <PoolCyclesCard
            console={pool}
            onStartSeason={() => setFlow({ intent: "season" })}
            onOpenSeason={(cycle) => setFlow({ intent: "open-season", cycle })}
            onStartCampaign={() => setFlow({ intent: "campaign" })}
            onOpenCampaign={(cycle) => setFlow({ intent: "open-campaign", cycle })}
            onCancelCycle={(cycle) => setReasonDialog({ kind: "cancel-cycle", cycle })}
            onEndCycle={(cycle) => setCycleDialog({ kind: "end", cycle })}
            onArchiveCycle={(cycle) => setCycleDialog({ kind: "archive", cycle })}
          />
        )}

        {!preOpen ? (
          <PoolCommitmentsCard
            console={pool}
            vouchers={vouchers}
            safe={issuerSafe}
            scope={scope}
            onScopeChange={setScope}
            focus={focus}
            onFocusChange={setFocus}
            onOpenCommitment={openCommitment}
            onOpenGroup={(group) => setOpenGroupKey(group.key)}
            onSeed={openSeed}
            canSeed={canSeed}
            tone={tone}
          />
        ) : null}
      </div>

      {/* The rail never moves the list on the left (PRD-1025 D1, D8); on narrow screens it
          comes last. */}
      <aside className="garden-tab-rail flex flex-col gap-section">
        {vouchers.snapshot.reserve && !preOpen && !finished ? (
          <VoucherReserveCard
            reserve={vouchers.snapshot.reserve}
            safe={issuerSafe}
            disabled={!pool.isOnline || pool.isActing}
            tone={tone}
            onRaiseAllowance={vouchers.acts.raiseAllowance}
          />
        ) : null}
        {statusCard}
        {fundingCard}
      </aside>

      <PoolDialogs
        pool={pool}
        target={target}
        tone={tone}
        flow={flow}
        setFlow={setFlow}
        settingsOpen={settingsOpen}
        setSettingsOpen={setSettingsOpen}
        reasonDialog={reasonDialog}
        setReasonDialog={setReasonDialog}
        confirmDialog={confirmDialog}
        setConfirmDialog={setConfirmDialog}
        cycleDialog={cycleDialog}
        setCycleDialog={setCycleDialog}
      />
      {fundingDialog}
      {uploadConsent}
      {openGroup ? (
        <GroupDialogs
          pool={pool}
          vouchers={vouchers}
          safe={issuerSafe}
          group={openGroup}
          title={
            (openGroup.children[0]?.metadataCID &&
              pool.titles.get(openGroup.children[0].metadataCID.trim())?.title) ||
            ""
          }
          isProtocol={isProtocolPool}
          onClose={() => setOpenGroupKey(null)}
          onOpenCommitment={(commitment) => {
            setOpenGroupKey(null);
            openCommitment(commitment);
          }}
          onSeedNew={(from) => {
            setOpenGroupKey(null);
            openSeedFrom(from);
          }}
        />
      ) : null}
    </div>
  );
}
