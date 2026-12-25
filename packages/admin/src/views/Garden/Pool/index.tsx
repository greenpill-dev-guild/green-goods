import { useIssuerSafeThreshold } from "@green-goods/shared/commitment-pooling";
import {
  usePoolConsoleController,
  useVoucherConsole,
} from "@green-goods/shared/hooks/admin-ui/pool/usePoolConsoleController";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import type { Address } from "@green-goods/shared/types/domain";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { isCancelableCommitment } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { useNavigate, useSearchParams } from "react-router-dom";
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
import { PoolPayoutsCard } from "./PoolPayoutsCard";
import { PoolUsdcPayoutsCard } from "./PoolUsdcPayoutsCard";
import { PoolRefreshAlert } from "./PoolRefreshAlert";
import { PoolStatsCard } from "./PoolStatsCard";
import { PoolStatusCard } from "./PoolStatusCard";
import { PoolStatusCasts, PoolVoucherNotice } from "./PoolStatusCasts";
import { VoucherReserveCard } from "./VoucherReserveCard";
import {
  currentGroup,
  formatKeptThisSeasonNote,
  summarizeKeptThisSeason,
  withVoucherRecovery,
} from "./poolCommitmentRows";
import type { ConfirmDialog, CycleDialog, FlowState, ReasonDialog } from "./poolDialogState";
import { queueBookingsDue } from "./voucherQueue";

export interface GardenPoolTabProps {
  garden: { id: Address; name: string };
  chainId: number;
  canManage: boolean;
  /** True while a route-backed modal (promise inspector or seed flow) covers this tab. */
  overlayOpen?: boolean;
}

/**
 * Garden → Promises tab (Garden-Promises.dc.html, PRD-1693):
 * Full-width 5-tile stat strip above a two-column layout with a 400px right rail.
 * Left column holds Season & Campaigns and the scroll-inside Offers and Requests
 * list; right rail holds scroll-inside Review Promises, Pool summary, and Your
 * Reserve summary, each opening its Medium (672px) detail dialog.
 */
export function GardenPoolTab({
  garden,
  chainId,
  canManage,
  overlayOpen = false,
}: GardenPoolTabProps) {
  const { formatMessage } = useIntl();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const groupParam = searchParams.get("group");
  const [scope, setScope] = useState<PoolCommitmentScope>("open");
  const [focus, setFocus] = useState<PoolCommitmentFocus>(null);
  const [flow, setFlow] = useState<FlowState>(null);
  const [reasonDialog, setReasonDialog] = useState<ReasonDialog>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialog>(null);
  const [cycleDialog, setCycleDialog] = useState<CycleDialog>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cancelManyOpen, setCancelManyOpen] = useState(false);
  const [fundingOpen, setFundingOpen] = useState(false);
  const [reviewSheetOpen, setReviewSheetOpen] = useState(false);
  const [openGroupKey, setOpenGroupKey] = useState<string | null>(() =>
    overlayOpen ? null : groupParam
  );
  const poolPaused =
    Boolean(overlayOpen || openGroupKey || cancelManyOpen || settingsOpen || fundingOpen) ||
    Boolean(reviewSheetOpen || flow || reasonDialog || confirmDialog || cycleDialog);
  const pool = usePoolConsoleController({ chainId, garden: garden.id, paused: poolPaused });
  const vouchers = useVoucherConsole({ chainId, garden: garden.id, paused: overlayOpen });
  const issuer = vouchers.snapshot.issuer;
  const issuerSafe = useIssuerSafeThreshold({
    chainId: issuer?.chainId ?? chainId,
    safe: issuer?.safe,
  }).data;
  const tone = "garden" as const;
  const isProtocolPool = pool.pool?.poolType === "PROTOCOL";
  const target = { gardenName: garden.name, isProtocol: isProtocolPool };
  const fundingDetailsButtonRef = useRef<HTMLButtonElement>(null);
  const isPhone = useMediaQuery("(max-width: 639px)");
  const { model } = pool;

  // Clear any open group while an overlay covers the tab, and reopen via `?group=<key>` on return.
  useEffect(() => {
    if (overlayOpen) setOpenGroupKey((prev) => (prev === null ? prev : null));
    else if (groupParam && openGroupKey !== groupParam) setOpenGroupKey(groupParam);
  }, [overlayOpen, groupParam, openGroupKey]);

  const closeGroup = useCallback(() => {
    setOpenGroupKey(null);
    if (searchParams.has("group")) {
      const next = new URLSearchParams(searchParams);
      next.delete("group");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const openCommitment = useCallback(
    (commitment: CommitmentReadModel, focus?: "waiting", group?: string) =>
      navigate(
        adminRoutes.gardenPoolCommitment(
          commitment.commitmentId.toString(),
          { gardenId: garden.id },
          { focus, group }
        )
      ),
    [navigate, garden.id]
  );
  const openSeed = useCallback(
    () => navigate(adminRoutes.gardenPoolSeed({ gardenId: garden.id })),
    [navigate, garden.id]
  );
  const openSeedFrom = useCallback(
    (from: CommitmentReadModel) =>
      navigate(
        adminRoutes.gardenPoolSeed({ gardenId: garden.id }, { from: from.commitmentId.toString() })
      ),
    [navigate, garden.id]
  );
  const jumpTo = (id: string) =>
    typeof document !== "undefined" &&
    document.getElementById(id)?.scrollIntoView({ block: "start" });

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
  const refreshNote =
    !overlayOpen && pool.refreshFailed ? (
      <PoolRefreshAlert subject="pool" readAt={pool.readAt} onRetry={() => void pool.refetch()} />
    ) : null;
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

  const canSeed = model.status === "open" && pool.isOnline;
  const preOpen = model.status === "not-ready";
  const finished = model.status === "closed" || model.status === "composted";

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

  const reviewCount = preOpen
    ? 0
    : model.counts.claimsWaiting + queueBookingsDue(vouchers, pool.claims);
  const pastDueCount = preOpen ? 0 : model.counts.pastDue;
  const recoveryCount = preOpen
    ? 0
    : withVoucherRecovery(model, pool.commitments, vouchers).counts.needsRecovery;
  const openCount = preOpen ? 0 : model.groups.open.length;
  const keptSummary = summarizeKeptThisSeason({
    season: preOpen ? null : model.season,
    campaigns: preOpen ? [] : model.campaigns,
    commitments: pool.commitments,
    confirmed: model.groups.confirmed,
  });
  const seasonKept = keptSummary.kept;
  const keptNote = formatKeptThisSeasonNote(keptSummary, formatMessage);

  const statStrip = !finished ? (
    <PoolStatsCard
      label={formatMessage({
        id: "hub.garden.pool.summary.label",
        defaultMessage: "What needs you",
      })}
      stats={[
        {
          id: "claims",
          count: reviewCount,
          label: formatMessage({
            id: "hub.garden.pool.summary.waiting",
            defaultMessage: "To review",
          }),
          note:
            reviewCount > 0
              ? formatMessage({
                  id: "hub.garden.pool.summary.note.waiting",
                  defaultMessage: "Waiting on you",
                })
              : formatMessage({
                  id: "hub.garden.pool.summary.note.nothingWaiting",
                  defaultMessage: "Nothing waiting",
                }),
          onOpen: preOpen
            ? undefined
            : () => {
                if (isPhone && reviewCount > 3) {
                  setReviewSheetOpen(true);
                  return;
                }
                jumpTo("pool-claims");
              },
        },
        {
          id: "pastDue",
          count: pastDueCount,
          label: formatMessage({
            id: "hub.garden.pool.summary.pastDue",
            defaultMessage: "Past due",
          }),
          note:
            pastDueCount > 0
              ? formatMessage({
                  id: "hub.garden.pool.summary.note.canBeExpired",
                  defaultMessage: "Can be expired",
                })
              : formatMessage({
                  id: "hub.garden.pool.summary.note.nothingDue",
                  defaultMessage: "Nothing due",
                }),
          onOpen: preOpen ? undefined : () => openFocus("pastDue"),
        },
        {
          id: "recovery",
          count: recoveryCount,
          label: formatMessage({
            id: "hub.garden.pool.summary.recovery",
            defaultMessage: "Needs recovery",
          }),
          note:
            recoveryCount > 0
              ? formatMessage({
                  id: "hub.garden.pool.summary.note.didNotFinish",
                  defaultMessage: "Did not finish sending",
                })
              : formatMessage({
                  id: "hub.garden.pool.summary.note.nothingStuck",
                  defaultMessage: "Nothing stuck",
                }),
          onOpen: preOpen ? undefined : () => openFocus("recovery"),
        },
        {
          id: "open",
          count: openCount,
          label: formatMessage({ id: "hub.garden.pool.summary.open", defaultMessage: "Open" }),
          note:
            openCount > 0
              ? formatMessage({
                  id: "hub.garden.pool.summary.note.offersAndRequests",
                  defaultMessage: "Offers and requests",
                })
              : formatMessage({
                  id: "hub.garden.pool.summary.note.noPromises",
                  defaultMessage: "No promises yet",
                }),
          onOpen: preOpen
            ? undefined
            : () => {
                setFocus(null);
                setScope("open");
                jumpTo("pool-commitments");
              },
        },
        {
          id: "kept",
          count: seasonKept,
          label: formatMessage({
            id: "hub.garden.pool.summary.keptThisSeason",
            defaultMessage: "Kept This Season",
          }),
          note: keptNote,
          onOpen: preOpen
            ? undefined
            : () => {
                if (model.season) {
                  setScope("confirmed");
                  setFocus("keptThisSeason");
                } else {
                  setFocus(null);
                  setScope("past");
                }
                jumpTo("pool-commitments");
              },
        },
      ]}
    />
  ) : null;

  const showVoucherNotice =
    !overlayOpen &&
    pool.chainId === 42161 &&
    !vouchers.isLoading &&
    (vouchers.snapshot.status === "unavailable" ||
      Boolean(vouchers.snapshot.incomplete) ||
      Boolean(vouchers.refreshFailed));

  return (
    <div className="garden-tab-shell" data-component="GardenPoolTab" data-region="garden-pool">
      {statStrip}
      <div className="garden-tab-layout garden-tab-layout--wide-rail garden-tab-layout--lead-scroll">
        {showVoucherNotice || refreshNote ? (
          <div className="garden-tab-notice space-y-3">
            {refreshNote}
            <PoolVoucherNotice chainId={pool.chainId} vouchers={vouchers} hidden={overlayOpen} />
          </div>
        ) : null}

        {(!preOpen && (!finished || queueBookingsDue(vouchers, [], ["retry", "propose"]) > 0)) ||
        pool.payouts.available ||
        pool.payouts.run ||
        pool.usdcPayouts.available ? (
          <div className="garden-tab-lead space-y-4">
            <PoolPayoutsCard console={pool} titleOf={payoutTitle} tone={tone} target={target} />
            <PoolUsdcPayoutsCard console={pool} titleOf={payoutTitle} tone={tone} target={target} />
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
                sheetOpen={reviewSheetOpen}
                onSheetOpenChange={setReviewSheetOpen}
              />
            ) : null}
          </div>
        ) : null}

        <div className="garden-tab-main">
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
              onCancelMany={
                !finished && pool.commitments.filter(isCancelableCommitment).length >= 2
                  ? () => setCancelManyOpen(true)
                  : undefined
              }
              tone={tone}
            />
          ) : null}
        </div>

        <aside className="garden-tab-rail flex flex-col gap-section">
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
            onSetUp={() => setFlow({ intent: "first-run" })}
            onOpenFundingDetails={() => setFundingOpen(true)}
            detailsButtonRef={fundingDetailsButtonRef}
            protocolContext={isProtocolPool}
            target={target}
          />
          {vouchers.snapshot.reserve && !preOpen && !finished ? (
            <VoucherReserveCard
              reserve={vouchers.snapshot.reserve}
              safe={issuerSafe}
              disabled={!pool.isOnline || pool.isActing}
              tone={tone}
              onRaiseAllowance={vouchers.acts.raiseAllowance}
            />
          ) : null}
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
          cancelManyOpen={cancelManyOpen}
          setCancelManyOpen={setCancelManyOpen}
        />
        {fundingDialog}
        {uploadConsent}
        {!overlayOpen && openGroup ? (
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
            onClose={closeGroup}
            onOpenCommitment={(c) => {
              setOpenGroupKey(null);
              openCommitment(c, undefined, openGroup.key);
            }}
            onSeedNew={(from) => {
              setOpenGroupKey(null);
              openSeedFrom(from);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
