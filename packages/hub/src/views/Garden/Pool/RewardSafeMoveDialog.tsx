import {
  type RewardSafeSweepRead,
  type RewardSafeSweepStep,
  rewardSafeSweepNeedsSync,
  rewardSafeSweepSeatedElsewhere,
  useRewardSafeSweep,
} from "@green-goods/shared/commitment-pooling";
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { Address } from "@green-goods/shared/types/domain";
import { type RefObject, useState } from "react";
import { useIntl } from "react-intl";
import { AdminDialog } from "@/components/AdminDialog";
import { PoolTarget, type PoolWriteTarget } from "./PoolTarget";
import { buildMoveDialogActions } from "./rewardSafeMovePresentation";
import { toastRewardSafeMoveOutcome } from "./rewardSafeMoveToasts";
import { formatUsdcAmount } from "./rewardSafeTopUpPresentation";
import { RewardSafeAddressLink } from "./RewardSafeTopUpStatusView";

const same = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a && b) && a?.toLowerCase() === b?.toLowerCase();

export interface RewardSafeMoveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target?: PoolWriteTarget;
  tone?: "garden" | "community";
  returnFocusRef?: RefObject<HTMLElement | null>;
  chainId: number;
  /** The garden's retired Safe, which the move empties. */
  from: Address;
  /** The garden's current Safe, which receives the balance. */
  to: Address | null;
  decimals: number;
  /** Whoever is reading, who moves only as a steward of the garden. */
  account: Address | null;
  isOnline: boolean;
  /** Where the move stands, read afresh; null until it reads. */
  read: RewardSafeSweepRead | null;
  isReading: boolean;
  readFailed: boolean;
  isMoving: boolean;
  /** Which signature the steward's move is on, while it runs. */
  step: RewardSafeSweepStep | null;
  /** What the steward's move sent, once it moved the balance; null before. */
  moved: bigint | null;
  onMove: () => void;
  onRecheck: () => void;
}

/**
 * Small dialog that moves everything a garden's retired reward Safe holds to its current Safe. A
 * garden gets a new Safe when its signing rule changes, and rewards are paid only from the current
 * one. The steward's signatures bring the old Safe's signers up to date when needed, then move the
 * balance; on the old two-seat rule, one steward approves and another runs it.
 */
export function RewardSafeMoveDialog({
  open,
  onOpenChange,
  target,
  tone = "garden",
  returnFocusRef,
  chainId,
  from,
  to,
  decimals,
  account,
  isOnline,
  read,
  isReading,
  readFailed,
  isMoving,
  step,
  moved,
  onMove,
  onRecheck,
}: RewardSafeMoveDialogProps) {
  const { formatMessage, locale } = useIntl();
  const ready = read?.status === "ready" ? read : null;
  const refusal = read?.status === "refused" ? read.refusal : null;
  const shownAmount = ready?.amount ?? moved;
  const amountText =
    shownAmount !== null && shownAmount !== undefined
      ? `${formatUsdcAmount(shownAmount, decimals, locale)} USDC`
      : null;
  const isSteward = ready?.viewerWearsHat === true;
  const seated = Boolean(ready?.owners.some((owner) => same(owner, account)));
  const needsSync = Boolean(ready && account && rewardSafeSweepNeedsSync(ready, account));
  const viewerApproved = Boolean(ready?.approvedBy.some((owner) => same(owner, account)));
  const othersApproved = ready
    ? ready.approvedBy.filter((owner) => !same(owner, account)).length
    : 0;
  // The steward's call runs the move when, with theirs, enough of the old Safe's signers approved.
  const completes = Boolean(ready) && othersApproved + 1 >= (ready?.threshold ?? 1);
  const waitingOnOthers = isSteward && !needsSync && viewerApproved && !completes;
  // Another current steward holds a seat and this one has none: the seated steward moves it.
  const seatedElsewhere = Boolean(
    ready && account && rewardSafeSweepSeatedElsewhere(ready, account)
  );
  const otherSeats = ready
    ? ready.seatedStewards.filter((owner) => !same(owner, account)).length
    : 0;
  const canAct = isSteward && !waitingOnOthers && !seatedElsewhere;
  const signatures = needsSync ? (ready?.staleSigners.length ?? 0) + (seated ? 0 : 1) + 1 : 1;

  const close = () => {
    if (!isMoving) onOpenChange(false);
  };
  const actions = buildMoveDialogActions({
    formatMessage,
    step,
    moved: moved !== null,
    acting: canAct || (read === null && isReading),
    waitingOnOthers,
    amountText,
    completes,
    signatures: ready ? signatures : null,
    isMoving,
    isReading,
    canMove: isOnline && ready !== null && !readFailed,
    isOnline,
    onMove,
    onClose: close,
    onRecheck,
  });
  const checkAgain = formatMessage({
    id: "hub.garden.pool.safeShares.checkAgain",
    defaultMessage: "Check Again",
  });

  return (
    <AdminDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) close();
      }}
      title={formatMessage({
        id: "hub.garden.pool.rewardSafeMove.dialogTitle",
        defaultMessage: "Move USDC to the Current Safe",
      })}
      target={target ? <PoolTarget target={target} /> : undefined}
      description={formatMessage({
        id: "hub.garden.pool.rewardSafeMove.dialogDescription",
        defaultMessage:
          "Moves everything in this garden's earlier Safe to its current Safe, which pays promise rewards.",
      })}
      size="small"
      tone={tone}
      bodyClassName="space-y-4"
      preventClose={isMoving}
      finalFocusRef={returnFocusRef}
      actions={actions}
    >
      <FactList frame="inset">
        <FactRow
          label={formatMessage({
            id: "hub.garden.pool.rewardSafeMove.from",
            defaultMessage: "From earlier Safe",
          })}
          value={<RewardSafeAddressLink target={{ safe: from, chainId }} />}
        />
        <FactRow
          label={formatMessage({
            id: "hub.garden.pool.rewardSafeMove.to",
            defaultMessage: "To current Safe",
          })}
          value={to ? <RewardSafeAddressLink target={{ safe: to, chainId }} /> : "--"}
        />
        <FactRow
          label={formatMessage({ id: "hub.garden.pool.topUp.amount", defaultMessage: "Amount" })}
          value={
            amountText ??
            (isReading
              ? formatMessage({
                  id: "hub.garden.pool.topUp.checking",
                  defaultMessage: "Checking...",
                })
              : "--")
          }
        />
      </FactList>

      {moved !== null ? (
        <Alert variant="success">
          {formatMessage(
            {
              id: "hub.garden.pool.rewardSafeMove.moved",
              defaultMessage: "Moved {amount} to the current Safe.",
            },
            { amount: `${formatUsdcAmount(moved, decimals, locale)} USDC` }
          )}
        </Alert>
      ) : null}
      {moved === null && (readFailed || refusal === "unreadable" || refusal === "same-safe") ? (
        <Alert
          variant="error"
          action={
            <Button
              type="button"
              emphasis="secondary"
              size="compact"
              disabled={!isOnline}
              onClick={onRecheck}
            >
              {checkAgain}
            </Button>
          }
        >
          {formatMessage({
            id: "hub.garden.pool.rewardSafeMove.readError",
            defaultMessage: "Couldn't read the earlier Safe. Nothing can be moved until it reads.",
          })}
        </Alert>
      ) : null}
      {moved === null && refusal === "nothing-to-move" ? (
        <Alert variant="info">
          {formatMessage({
            id: "hub.garden.pool.rewardSafeMove.nothingToMove",
            defaultMessage: "The earlier Safe holds no USDC, so there's nothing to move.",
          })}
        </Alert>
      ) : null}
      {moved === null && isSteward && seatedElsewhere ? (
        <Alert variant="info">
          {formatMessage(
            {
              id: "hub.garden.pool.rewardSafeMove.otherSteward",
              defaultMessage:
                "{count, plural, one {Another steward already has a seat on the earlier Safe, so they move it.} other {# other stewards already have seats on the earlier Safe, so they move it.}}",
            },
            { count: otherSeats }
          )}
        </Alert>
      ) : null}
      {ready && !isSteward ? (
        <Alert variant="info">
          {formatMessage({
            id: "hub.garden.pool.rewardSafeMove.notSteward",
            defaultMessage: "Only a steward of this garden can move USDC out of its earlier Safe.",
          })}
        </Alert>
      ) : null}
      {moved === null && canAct && needsSync ? (
        <p className="type-body text-text-sub">
          {formatMessage({
            id: "hub.garden.pool.rewardSafeMove.syncNote",
            defaultMessage: "First your account brings the earlier Safe's signers up to date.",
          })}
        </p>
      ) : null}
      {moved === null && canAct && !completes ? (
        <p className="type-body text-text-sub">
          {formatMessage({
            id: "hub.garden.pool.rewardSafeMove.approveNote",
            defaultMessage:
              "The earlier Safe needs another steward's approval too. Once they approve, either of you moves it.",
          })}
        </p>
      ) : null}
      {ready && ready.threshold > 1 ? (
        <p className="type-body text-text-sub">
          {formatMessage(
            {
              id: "hub.garden.pool.rewardSafeMove.approvals",
              defaultMessage:
                "{approvals} of {threshold} signers of the earlier Safe have approved this move.",
            },
            { approvals: ready.approvedBy.length, threshold: ready.threshold }
          )}
        </p>
      ) : null}
    </AdminDialog>
  );
}

export interface RewardSafeMoveModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chainId: number;
  garden: Address;
  /** The retired Safe to empty. */
  safe: Address;
  target?: PoolWriteTarget;
  tone?: "garden" | "community";
  returnFocusRef?: RefObject<HTMLElement | null>;
}

/** Reads the move and sends the steward's step, mounted only while the dialog is open. */
export function RewardSafeMoveModal({
  open,
  onOpenChange,
  chainId,
  garden,
  safe,
  target,
  tone = "garden",
  returnFocusRef,
}: RewardSafeMoveModalProps) {
  const { formatMessage, locale } = useIntl();
  const sweep = useRewardSafeSweep({ chainId, garden, safe, enabled: open });
  const [moved, setMoved] = useState<bigint | null>(null);

  const move = async () => {
    const current = sweep.read;
    const intent =
      current && current.status === "ready"
        ? current.approvedBy.filter((owner) => !same(owner, sweep.account)).length + 1 >=
          current.threshold
          ? "move"
          : "approve"
        : "approve";
    const outcome = await sweep.move(intent);
    toastRewardSafeMoveOutcome(outcome, { formatMessage, locale, decimals: sweep.decimals });
    if (outcome.status === "moved") setMoved(outcome.amount);
    if (outcome.status === "unconfirmed") onOpenChange(false);
  };

  return (
    <RewardSafeMoveDialog
      open={open}
      onOpenChange={onOpenChange}
      target={target}
      tone={tone}
      returnFocusRef={returnFocusRef}
      chainId={chainId}
      from={safe}
      to={sweep.destination}
      decimals={sweep.decimals}
      account={sweep.account}
      isOnline={sweep.isOnline}
      read={sweep.read}
      isReading={sweep.isReading}
      readFailed={sweep.readFailed}
      isMoving={sweep.isMoving}
      step={sweep.step}
      moved={moved}
      onMove={() => void move()}
      onRecheck={sweep.recheck}
    />
  );
}
