import { Button } from "@green-goods/shared/components/Button";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import type {
  PoolConsoleController,
  VoucherConsoleView,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import {
  isStillWaiting,
  useWaitingForApproval,
  type WaitingRow,
} from "@green-goods/shared/hooks/admin-ui/pool/useWaitingForApproval";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import {
  type IssuerSafeThreshold,
  selectCanApproveBooking,
  selectVoucherAskStage,
  type StandingApprovalTerms,
  standingApprovalCovers,
  type VoucherAsk,
  type VoucherBooking,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type {
  CommitmentReadModel,
  PoolClaimRequestRow,
} from "@green-goods/shared/modules/commitment-pooling/types-core";
import { type ReactNode, useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";
import { AdminDialog, type AdminDialogProps } from "@/components/AdminDialog";
import { acceptAndStartNotice } from "./acceptAndStartNotice";
import type { PoolWriteTarget } from "./PoolTarget";
import { claimsQueueCopy } from "./poolCommitmentRows";
import { VoucherAcceptDialog, VoucherApproveDialog } from "./VoucherAskDialogs";
import { type VoucherBookingAct, VoucherBookingDialogs } from "./VoucherBookingDialogs";
import { VoucherRowAct } from "./VoucherRowAct";
import { WaitingBookingRow } from "./WaitingBookingRow";
import { WaitingForApprovalRow, type VoucherAskRowView } from "./WaitingForApprovalRow";
import { voucherBookingAct } from "./voucherBookingActs";
import { voucherAskAct, voucherAskDetail, voucherAskTag } from "./voucherPresentation";
import {
  bookingRowKey,
  emptyQueueVisit,
  type QueueDone,
  queueBookedTag,
  waitsOnMember,
  queueBookingTag,
  queueDoneLabel,
  queueDoneTag,
  reconcileQueueVisit,
  recordQueueDone,
} from "./voucherQueue";

export interface PoolClaimsCardProps {
  console: PoolConsoleController;
  /** The voucher bookings in the pool: their asks, and the bookings under way. */
  vouchers: VoucherConsoleView;
  /** The pool an acceptance or a visit report writes to, named in its dialog. */
  target: PoolWriteTarget;
  /** The issuer Safe's signature rule, read from the Safe, for its dialogs. */
  safe?: IssuerSafeThreshold;
  tone?: AdminDialogProps["tone"];
  onDecline: (row: PoolClaimRequestRow) => void;
  /** Open the ask's promise, at its waiting list. */
  onOpen: (row: PoolClaimRequestRow) => void;
  /** Open the promise a booking under way is for. */
  onOpenPromise: (commitment: CommitmentReadModel) => void;
  /**
   * The pool has closed or been composted: no ask can be decided, but a booking can still owe a
   * transfer, so only booking rows show.
   */
  bookingsOnly?: boolean;
  /** Optional controlled open state for the phone "Review All" sheet (e.g. from the To Review tile). */
  sheetOpen?: boolean;
  onSheetOpenChange?: (open: boolean) => void;
}

/** A Safe file changes nothing until the signers execute it, so only a sent act has an outcome. */
const sendsDirectly = (issuer: VoucherBooking["issuer"]) => issuer.execution !== "safe-file";

/**
 * Review Promises (Garden-Promises.dc.html, PRD-1025, DL-077, DL-217):
 * scroll-inside right-rail queue of everything waiting on the steward, oldest
 * first, as decision cards on fill. On phones, shows 3 items then "Review All N"
 * opening a full bottom sheet.
 */
export function PoolClaimsCard({
  console: pool,
  vouchers,
  target,
  safe,
  tone,
  onDecline,
  onOpen,
  onOpenPromise,
  bookingsOnly = false,
  sheetOpen: controlledSheetOpen,
  onSheetOpenChange,
}: PoolClaimsCardProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const isPhone = useMediaQuery("(max-width: 639px)");
  const { titles, model, isOnline, isActing, claimInFlight, acts, chainId } = pool;
  const approvals = useWaitingForApproval(pool);
  const [approving, setApproving] = useState<VoucherAsk | null>(null);
  const [accepting, setAccepting] = useState<VoucherAsk | null>(null);
  const [bookingAct, setBookingAct] = useState<VoucherBookingAct>(null);
  const [internalSheetOpen, setInternalSheetOpen] = useState(false);
  const sheetOpen = controlledSheetOpen ?? internalSheetOpen;
  const setSheetOpen = (next: boolean) => {
    setInternalSheetOpen(next);
    onSheetOpenChange?.(next);
  };
  const closeSheetAnd = (fn: () => void) => () => {
    setSheetOpen(false);
    fn();
  };
  const acceptAndStart = async (ask: VoucherAsk, now: number) => {
    const outcome = await acts.acceptAndStartBooking(ask, now);
    if (outcome !== "started") toastService.info(acceptAndStartNotice(outcome, intl));
  };
  // Each booking's ask as last read this visit, by its row: an accepted ask leaves the voucher
  // read, and its row still reads Accepted, "Booking · …", while the visit keeps it.
  const visit = `${chainId}:${pool.garden.toLowerCase()}`;
  const [seen, setSeen] = useState({ visit, asks: new Map<string, VoucherAsk>() });
  const known = seen.visit === visit ? seen.asks : new Map<string, VoucherAsk>();
  const live = approvals.rows.flatMap((item) => {
    const ask = vouchers.askFor(item.row.claim.commitmentId, item.row.claim.claimant);
    return ask ? [[item.key, ask] as const] : [];
  });
  if (seen.visit !== visit || live.some(([key, ask]) => known.get(key) !== ask)) {
    setSeen({ visit, asks: new Map([...known, ...live]) });
  }
  // The queue's own visit: its order across asks and bookings, the bookings that came due,
  // and the acts sent from it. Taken while rendering, as the asks' visit is.
  const [queue, setQueue] = useState(() => emptyQueueVisit(visit));
  // The asks' visit takes its first read one render after the pool's; until then the queue
  // waits, so asks and bookings read together keep the asks first.
  const askRows = bookingsOnly ? [] : approvals.rows;
  const asksRead =
    bookingsOnly || (!pool.isLoading && (approvals.rows.length > 0 || pool.claims.length === 0));
  const nextQueue = asksRead
    ? reconcileQueueVisit(queue, {
        pool: visit,
        askKeys: askRows.map((item) => item.key),
        vouchers,
      })
    : queue;
  if (nextQueue !== queue) setQueue(nextQueue);
  const record = (key: string, act: QueueDone["act"], claimHash?: string) =>
    setQueue((current) => recordQueueDone(current, key, { act, at: Date.now(), claimHash }));

  const askOf = (item: WaitingRow) =>
    vouchers.askFor(item.row.claim.commitmentId, item.row.claim.claimant) ??
    (isStillWaiting(item.state) ? undefined : known.get(item.key));
  // One decision at a time: the wallet asks for one, from this card or the inspector.
  const disabled = !isOnline || isActing || claimInFlight;
  const nowMs = vouchers.now * 1000;
  const untitled = (commitmentId: bigint) =>
    formatMessage(
      { id: "hub.garden.pool.row.untitled", defaultMessage: "Promise {id}" },
      { id: commitmentId.toString() }
    );
  const titleOf = (commitment: PoolClaimRequestRow["commitment"]) =>
    (commitment.metadataCID && titles.get(commitment.metadataCID.trim())?.title) ??
    untitled(commitment.commitmentId);
  const promiseOf = (commitmentId: bigint) =>
    pool.commitments.find((row) => row.commitmentId === commitmentId) ??
    pool.claims.find((row) => row.claim.commitmentId === commitmentId)?.commitment;
  const titleById = (commitmentId: bigint) => {
    const promise = promiseOf(commitmentId);
    return promise ? titleOf(promise) : untitled(commitmentId);
  };
  // Read live: the account, or the Safe's owners, can change while an approval is open.
  const approves = (ask: VoucherAsk) =>
    selectCanApproveBooking({ ask, issuer: vouchers.snapshot.issuer, safe, viewer: pool.viewer });
  const approveOffer = async (ask: VoucherAsk, terms: StandingApprovalTerms) => {
    if (!approves(ask))
      throw new Error("Only an owner of the issuer's Safe can approve this offer's bookings");
    await vouchers.acts.approveOffer(ask, terms);
    // Approved only once it is: a Safe that needs more than this signature still waits on others.
    const completes = safe?.status === "observed" && safe.threshold === 1;
    if (sendsDirectly(ask.issuer) && completes)
      record(bookingRowKey({ ...ask, holder: ask.buyer }), "approve", ask.claimHash);
  };
  const bookingActs: Pick<VoucherConsoleView, "acts"> = {
    acts: {
      ...vouchers.acts,
      // A report goes from the steward's own account (PRD-1668), never as a Safe file.
      reportVisit: async (booking, entry) => {
        await vouchers.acts.reportVisit(booking, entry);
        // With no entry the report was already on the promise: only its send went out.
        record(bookingRowKey(booking), entry ? "report" : "send");
      },
      proposeReturn: async (booking, ceiling) => {
        await vouchers.acts.proposeReturn(booking, ceiling);
        if (sendsDirectly(booking.issuer)) record(bookingRowKey(booking), "propose");
      },
    },
  };
  // The open act follows its booking as the read has it now (another Safe owner can raise the
  // return ceiling meanwhile), and closes once the booking leaves the read.
  const openBooking = bookingAct && vouchers.bookingFor(bookingAct.booking.commitmentId);
  if (bookingAct && !openBooking) setBookingAct(null);
  const openAct: VoucherBookingAct =
    bookingAct && openBooking ? { kind: bookingAct.kind, booking: openBooking } : null;
  // A booking as the read has it now, if it is still the same person's.
  const liveBooking = (booking: VoucherBooking) => {
    const now = vouchers.bookingFor(booking.commitmentId);
    return now && bookingRowKey(now) === bookingRowKey(booking) ? now : undefined;
  };

  const voucherView = (item: WaitingRow): VoucherAskRowView | undefined => {
    const ask = askOf(item);
    if (!ask) return undefined;
    const stage = selectVoucherAskStage(ask, vouchers.now);
    // A live standing approval already covers the booking: it deposits without the Safe.
    const standing = vouchers.standingApprovalFor(ask);
    const covered =
      stage === "needs-approval" && standingApprovalCovers(standing ?? null, vouchers.now);
    const act = covered ? null : voucherAskAct(stage, approves(ask));
    const done = queue.done.get(item.key);
    // The Safe's approval sent here holds as its outcome until accepting is the next act, and
    // only for the ask it answered.
    const outcome =
      done?.act === "approve" && done.claimHash === ask.claimHash && act !== "accept"
        ? { label: queueDoneLabel("approve", formatMessage), at: done.at }
        : undefined;
    const booked = vouchers.bookingFor(ask.commitmentId);
    const live = {
      tag:
        covered && standing
          ? {
              label: formatMessage(
                {
                  id: "hub.garden.pool.voucher.tag.offerApproved",
                  defaultMessage: "Offer approved, {remaining} of {capacity} left",
                },
                { remaining: standing.remaining, capacity: standing.capacity }
              ),
              tone: "neutral" as const,
            }
          : voucherAskTag(ask, stage, approves(ask), formatMessage),
      detail: voucherAskDetail(ask, stage, intl, nowMs),
    };
    return {
      ...live,
      outcome,
      // Once approved here, the line says what the booking waits on next, when the read says.
      settled: outcome
        ? act === "approve"
          ? null
          : live
        : booked && bookingRowKey(booked) === item.key
          ? queueBookedTag(booked, vouchers, intl, nowMs)
          : null,
      act:
        outcome || act === null
          ? null
          : act === "approve"
            ? {
                label: formatMessage({
                  id: "hub.garden.pool.voucher.act.approveOffer",
                  defaultMessage: "Approve Offer…",
                }),
                onAct: closeSheetAnd(() => setApproving(ask)),
                escrow: true,
              }
            : {
                label: formatMessage({
                  id: "hub.garden.pool.voucher.act.acceptStart",
                  defaultMessage: "Accept and Start…",
                }),
                onAct: closeSheetAnd(() => setAccepting(ask)),
              },
    };
  };

  // One row a person and promise, in the order first seen: their ask, then their booking's act.
  const asks = new Map(askRows.map((item) => [item.key, item]));
  const order = [...queue.order, ...[...asks.keys()].filter((key) => !queue.order.includes(key))];
  let waiting = 0;
  let decidedCount = 0;
  const rows: ReactNode[] = order.flatMap((key) => {
    const item = asks.get(key);
    const tracked = queue.bookings.get(key);
    const booking = tracked ? (liveBooking(tracked) ?? tracked) : undefined;
    const due = tracked && liveBooking(tracked) ? voucherBookingAct(booking!, vouchers.now) : null;
    const done = queue.done.get(key);
    const doneHere = done && done.act !== "approve" ? done : undefined;
    if (booking && (due || doneHere || !item)) {
      // A visit's report and its send for confirmation write to the pool, which must be Open, so a
      // paused or closed pool holds them; the escrow's acts go.
      const held = (due === "report" || due === "send") && (model.isPaused || bookingsOnly);
      const state =
        due && due !== doneHere?.act
          ? ({
              status: "waiting",
              act: held ? null : (
                <VoucherRowAct
                  booking={booking}
                  act={due}
                  disabled={disabled}
                  onOpen={(kind) => {
                    setSheetOpen(false);
                    setBookingAct({ kind, booking });
                  }}
                  onRetry={vouchers.acts.retryTransfer}
                />
              ),
            } as const)
          : doneHere
            ? ({
                status: "done",
                label: queueDoneLabel(doneHere.act, formatMessage),
                at: doneHere.at,
              } as const)
            : waitsOnMember(booking)
              ? ({ status: "member" } as const)
              : ({ status: "gone" } as const);
      if (state.status === "waiting") waiting += 1;
      else if (state.status !== "member") decidedCount += 1;
      const promise = promiseOf(booking.commitmentId);
      return [
        <WaitingBookingRow
          key={key}
          booking={booking}
          title={titleById(booking.commitmentId)}
          isNew={queue.arrived.has(key)}
          state={state}
          tagFor={(name) =>
            state.status === "waiting"
              ? queueBookingTag(booking, due!, vouchers, intl, nowMs)
              : doneHere
                ? queueDoneTag(booking, doneHere.act, name, formatMessage)
                : // A hub day sent for confirmation reads as waiting on the member.
                  waitsOnMember(booking)
                  ? queueBookedTag(booking, vouchers, intl, nowMs)
                  : null
          }
          nowMs={nowMs}
          onOpen={promise ? closeSheetAnd(() => onOpenPromise(promise)) : undefined}
        />,
      ];
    }
    if (!item) return [];
    const voucher = voucherView(item);
    if (isStillWaiting(item.state) && !voucher?.outcome) waiting += 1;
    else decidedCount += 1;
    return [
      <WaitingForApprovalRow
        key={key}
        item={item}
        title={titleOf(item.row.commitment)}
        chainId={chainId}
        paused={model.isPaused}
        disabled={disabled}
        onOpen={closeSheetAnd(() => onOpen(item.row))}
        onApprove={() =>
          void acts
            .acceptClaim(item.row.claim.commitmentId, item.row.claim.claimant)
            .catch(() => undefined)
        }
        onDecline={closeSheetAnd(() => onDecline(item.row))}
        voucher={voucher}
      />,
    ];
  });

  const hasVoucherRows =
    vouchers.snapshot.status === "observed" &&
    (vouchers.snapshot.asks.length > 0 || vouchers.snapshot.bookings.length > 0);
  const { description, queueMeta } = claimsQueueCopy({
    bookingsOnly,
    isPaused: model.isPaused,
    waiting,
    decidedCount,
    hasVoucherRows,
    formatMessage,
  });
  const visibleRows = isPhone && rows.length > 3 ? rows.slice(0, 3) : rows;

  const reviewTitle = formatMessage({
    id: "hub.garden.pool.approvals.title",
    defaultMessage: "Review Promises",
  });

  return (
    <div className="relative min-w-0 lg:min-h-[452px] lg:flex-1">
      <AdminCard
        variant="elevated"
        density="none"
        scrollable
        data-component="PoolClaimsCard"
        data-testid="pool-claims"
        id="pool-claims"
        className="min-h-0 lg:absolute lg:inset-0"
      >
        <AdminCardHeader className="flex-col items-start gap-1 sm:px-6 sm:pt-5 sm:pb-3">
          <div className="flex w-full items-center justify-between gap-3">
            <AdminCardTitle as="h2">{reviewTitle}</AdminCardTitle>
            <span className="shrink-0 type-meta text-text-sub">{queueMeta}</span>
          </div>
          {rows.length > 0 ? <p className="type-meta text-text-soft">{description}</p> : null}
        </AdminCardHeader>
        <AdminCardBody scrollable className="flex flex-col gap-2">
          {rows.length === 0 ? (
            <div className="flex min-h-40 flex-1 flex-col items-center justify-center gap-1 px-4 py-6 text-center">
              <p className="type-title-md font-semibold text-text-strong">
                {formatMessage({
                  id: "hub.garden.pool.approvals.empty",
                  defaultMessage: "Nothing to review.",
                })}
              </p>
              <p className="max-w-64 type-body text-text-sub">
                {formatMessage({
                  id: "hub.garden.pool.approvals.emptyBody",
                  defaultMessage: "Asks to take a promise up show here as soon as they arrive.",
                })}
              </p>
            </div>
          ) : (
            <>
              <ul className="flex flex-col gap-2">{visibleRows}</ul>
              {isPhone && rows.length > 3 ? (
                <Button
                  type="button"
                  emphasis="tertiary"
                  size="sm"
                  className="self-start"
                  onClick={() => setSheetOpen(true)}
                >
                  {formatMessage(
                    {
                      id: "hub.garden.pool.approvals.reviewAll",
                      defaultMessage: "Review All {count}",
                    },
                    { count: rows.length }
                  )}
                </Button>
              ) : null}
            </>
          )}
        </AdminCardBody>
        <AdminDialog
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          title={reviewTitle}
          description={queueMeta}
          size="medium"
          sheetSize="full"
          tone={tone}
        >
          <ul className="flex flex-col gap-2">{rows}</ul>
        </AdminDialog>
        <VoucherApproveDialog
          ask={approving}
          title={approving ? titleById(approving.commitmentId) : ""}
          safe={safe}
          standing={approving ? vouchers.standingApprovalFor(approving) : undefined}
          nowMs={nowMs}
          disabled={disabled || (approving !== null && !approves(approving))}
          tone={tone}
          onClose={() => setApproving(null)}
          onApprove={approveOffer}
        />
        <VoucherAcceptDialog
          ask={accepting}
          title={accepting ? titleById(accepting.commitmentId) : ""}
          target={target}
          now={vouchers.now}
          phase={
            accepting
              ? pool.claimPhase(accepting.commitmentId, accepting.buyer)
              : { status: "idle" }
          }
          start={accepting ? pool.voucherStartFor(accepting.commitmentId, accepting.buyer) : null}
          chainId={chainId}
          disabled={disabled}
          tone={tone}
          onClose={() => setAccepting(null)}
          onAccept={acceptAndStart}
        />
        <VoucherBookingDialogs
          open={openAct}
          title={openAct ? titleById(openAct.booking.commitmentId) : ""}
          vouchers={bookingActs}
          safe={safe}
          target={target}
          nowMs={nowMs}
          disabled={disabled}
          tone={tone}
          onClose={() => setBookingAct(null)}
        />
      </AdminCard>
    </div>
  );
}
