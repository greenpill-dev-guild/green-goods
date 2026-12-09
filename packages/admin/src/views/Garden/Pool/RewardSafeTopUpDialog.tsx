import {
  type RewardSafeTopUpState,
  type RewardSafeTopUpTarget,
  type RewardSafeTopUpUnavailableReason,
  useRewardSafeTopUp,
  validateRewardSafeTopUpAmount,
} from "@green-goods/shared/commitment-pooling";
import { Alert } from "@green-goods/shared/components/Alert";
import type { Address } from "@green-goods/shared/types/domain";
import { type RefObject, useEffect, useState } from "react";
import { useIntl } from "react-intl";
import { AdminDialog } from "@/components/AdminDialog";
import { PoolTarget, type PoolWriteTarget } from "./PoolTarget";
import {
  buildTopUpDialogActions,
  formatUsdcAmount,
  topUpAmountErrorMessage,
  unavailableReasonMessage,
} from "./rewardSafeTopUpPresentation";
import { RewardSafeTopUpAmountStep } from "./RewardSafeTopUpAmountStep";
import { RewardSafeTopUpReviewStep } from "./RewardSafeTopUpReviewStep";
import {
  type ActiveTopUpStatusState,
  RewardSafeTopUpStatusView,
} from "./RewardSafeTopUpStatusView";

export interface RewardSafeTopUpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target?: PoolWriteTarget;
  tone?: "garden" | "community";
  returnFocusRef?: RefObject<HTMLElement | null>;
  rewardTarget: RewardSafeTopUpTarget | null;
  unavailableReason: RewardSafeTopUpUnavailableReason | null;
  account: Address | null;
  isOnline: boolean;
  safeBalance: bigint | null;
  safeBalanceLoading: boolean;
  safeBalanceFetching: boolean;
  safeBalanceError: boolean;
  walletBalance: bigint | null;
  walletBalanceLoading: boolean;
  walletBalanceError: boolean;
  walletChainId: number | null;
  isWrongNetwork: boolean;
  isSwitchingNetwork: boolean;
  txState: RewardSafeTopUpState;
  isSending: boolean;
  isCheckingStatus: boolean;
  onSwitchNetwork: () => void | Promise<unknown>;
  onSend: (amount: bigint) => void | Promise<unknown>;
  onCheckStatus: () => void | Promise<unknown>;
  onClearUnconfirmed?: () => void;
  onReset: () => void;
  initialStep?: "amount" | "review";
  initialAmount?: string;
}

function isStatusState(state: RewardSafeTopUpState): state is ActiveTopUpStatusState {
  return (
    state.status === "waiting-wallet" ||
    state.status === "pending-tx" ||
    state.status === "unconfirmed" ||
    state.status === "confirmed"
  );
}

/**
 * Medium (672px) dialog for topping up a garden's registered Arbitrum One reward Safe with native
 * USDC (PRD-1696): enter amount, review non-editable destination Safe and source wallet, sign,
 * track pending/unconfirmed receipts without duplicating sends, and view the Arbiscan receipt.
 */
export function RewardSafeTopUpDialog({
  open,
  onOpenChange,
  target,
  tone = "garden",
  returnFocusRef,
  rewardTarget,
  unavailableReason,
  account,
  isOnline,
  safeBalance,
  safeBalanceLoading,
  safeBalanceFetching,
  safeBalanceError,
  walletBalance,
  walletBalanceLoading,
  walletBalanceError,
  walletChainId,
  isWrongNetwork,
  isSwitchingNetwork,
  txState,
  isSending,
  isCheckingStatus,
  onSwitchNetwork,
  onSend,
  onCheckStatus,
  onClearUnconfirmed,
  onReset,
  initialStep = "amount",
  initialAmount = "",
}: RewardSafeTopUpDialogProps) {
  const intl = useIntl();
  const { formatMessage, locale } = intl;
  const [step, setStep] = useState<"amount" | "review">(initialStep);
  const [amountInput, setAmountInput] = useState(initialAmount);
  const [submittedEmpty, setSubmittedEmpty] = useState(false);

  useEffect(() => {
    if (!open) {
      setStep(initialStep);
      setAmountInput(initialAmount);
      setSubmittedEmpty(false);
    }
  }, [initialAmount, initialStep, open]);

  const decimals = rewardTarget?.token.decimals ?? 6;
  const validation = validateRewardSafeTopUpAmount(amountInput, { decimals, walletBalance });
  const parsedAmount = validation.valid ? validation.amount : null;
  const effectiveAmount = parsedAmount ?? ("amount" in txState ? txState.amount : null);
  const displayAmount =
    effectiveAmount !== null ? formatUsdcAmount(effectiveAmount, decimals, locale) : null;

  const showFieldError = !validation.valid && (validation.reason !== "empty" || submittedEmpty);
  const fieldError = showFieldError ? topUpAmountErrorMessage(validation.reason, intl) : undefined;

  const canProceedToReview =
    Boolean(rewardTarget && account && isOnline && !isWrongNetwork) &&
    walletBalance !== null &&
    validation.valid;
  const canSubmitSend =
    Boolean(rewardTarget && account && isOnline && !isWrongNetwork) &&
    walletBalance !== null &&
    effectiveAmount !== null &&
    effectiveAmount > 0n &&
    effectiveAmount <= walletBalance;

  const safeBalanceText =
    safeBalance !== null
      ? `${formatUsdcAmount(safeBalance, decimals, locale)} USDC`
      : safeBalanceLoading
        ? formatMessage({ id: "hub.garden.pool.topUp.checking", defaultMessage: "Checking..." })
        : safeBalanceError
          ? formatMessage({
              id: "hub.garden.pool.topUp.unavailable",
              defaultMessage: "Unavailable",
            })
          : "--";

  const showReviewStep =
    step === "review" ||
    txState.status === "declined" ||
    txState.status === "reverted" ||
    txState.status === "failed";

  const handleClose = () => {
    if (isSending || isSwitchingNetwork) return;
    if (txState.status !== "unconfirmed") onReset();
    onOpenChange(false);
  };

  const handleReview = () => {
    if (!validation.valid) {
      if (validation.reason === "empty") setSubmittedEmpty(true);
      return;
    }
    if (txState.status !== "idle" && txState.status !== "unconfirmed") onReset();
    setStep("review");
  };

  const handleBack = () => {
    if (txState.status !== "idle" && txState.status !== "unconfirmed") onReset();
    setStep("amount");
  };

  const handleSend = () => {
    if (!canSubmitSend || effectiveAmount === null) return;
    void onSend(effectiveAmount);
  };

  const resetToAmountStep = (action: () => void) => {
    action();
    setAmountInput("");
    setSubmittedEmpty(false);
    setStep("amount");
  };

  const actions = buildTopUpDialogActions({
    intl,
    hasTarget: rewardTarget !== null,
    step: showReviewStep ? "review" : "amount",
    txState,
    formattedAmount: displayAmount,
    accountConnected: account !== null,
    isOnline,
    isWrongNetwork,
    isSwitchingNetwork,
    isCheckingStatus,
    canProceedToReview,
    canSubmitSend,
    onClose: handleClose,
    onBack: handleBack,
    onReview: handleReview,
    onSwitchNetwork: () => void onSwitchNetwork(),
    onSend: handleSend,
    onCheckStatus: () => void onCheckStatus(),
    onClearUnconfirmed: onClearUnconfirmed
      ? () => resetToAmountStep(onClearUnconfirmed)
      : undefined,
    onTopUpAgain: () => resetToAmountStep(onReset),
  });

  return (
    <AdminDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) handleClose();
      }}
      title={formatMessage({
        id: "hub.garden.pool.topUp.dialogTitle",
        defaultMessage: "Top Up Reward Safe",
      })}
      target={target ? <PoolTarget target={target} /> : undefined}
      description={formatMessage({
        id: "hub.garden.pool.topUp.dialogDescription",
        defaultMessage: "Send native USDC on Arbitrum One to this garden's registered reward Safe.",
      })}
      size="medium"
      tone={tone}
      bodyClassName="space-y-4"
      preventClose={isSending || isSwitchingNetwork}
      finalFocusRef={returnFocusRef}
      actions={actions}
    >
      {!rewardTarget ? (
        <Alert
          variant="info"
          title={formatMessage({
            id: "hub.garden.pool.topUp.unavailableTitle",
            defaultMessage: "Reward Safe top-up unavailable",
          })}
        >
          {unavailableReasonMessage(unavailableReason, intl)}
        </Alert>
      ) : isStatusState(txState) ? (
        <RewardSafeTopUpStatusView
          txState={txState}
          rewardTarget={rewardTarget}
          account={account}
          amountText={displayAmount ?? "0"}
          safeBalanceText={safeBalanceText}
          safeBalanceFetching={safeBalanceFetching}
        />
      ) : showReviewStep ? (
        <RewardSafeTopUpReviewStep
          rewardTarget={rewardTarget}
          account={account}
          amount={effectiveAmount}
          amountText={displayAmount ?? "0"}
          safeBalance={safeBalance}
          isOnline={isOnline}
          isWrongNetwork={isWrongNetwork}
          walletChainId={walletChainId}
          txState={txState}
        />
      ) : (
        <RewardSafeTopUpAmountStep
          rewardTarget={rewardTarget}
          account={account}
          isOnline={isOnline}
          isWrongNetwork={isWrongNetwork}
          walletChainId={walletChainId}
          safeBalanceText={safeBalanceText}
          walletBalance={walletBalance}
          walletBalanceLoading={walletBalanceLoading}
          walletBalanceError={walletBalanceError}
          amountInput={amountInput}
          fieldError={fieldError}
          onAmountChange={(value) => {
            setAmountInput(value);
            if (submittedEmpty) setSubmittedEmpty(false);
            if (txState.status !== "idle") onReset();
          }}
        />
      )}
    </AdminDialog>
  );
}

export interface RewardSafeTopUpModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chainId: number;
  garden: Address;
  target?: PoolWriteTarget;
  tone?: "garden" | "community";
  returnFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * Connected wrapper that binds `useRewardSafeTopUp` to `RewardSafeTopUpDialog`.
 * Mount only while open so read-only Pool tests and stories do not require WagmiProvider.
 */
export function RewardSafeTopUpModal({
  open,
  onOpenChange,
  chainId,
  garden,
  target,
  tone = "garden",
  returnFocusRef,
}: RewardSafeTopUpModalProps) {
  const { formatMessage } = useIntl();
  const topUp = useRewardSafeTopUp({ chainId, garden, enabled: open, formatMessage });

  return (
    <RewardSafeTopUpDialog
      open={open}
      onOpenChange={onOpenChange}
      target={target}
      tone={tone}
      returnFocusRef={returnFocusRef}
      rewardTarget={topUp.target}
      unavailableReason={topUp.unavailableReason}
      account={topUp.account}
      isOnline={topUp.isOnline}
      safeBalance={topUp.safeBalance}
      safeBalanceLoading={topUp.safeBalanceLoading}
      safeBalanceFetching={topUp.safeBalanceFetching}
      safeBalanceError={topUp.safeBalanceError}
      walletBalance={topUp.walletBalance}
      walletBalanceLoading={topUp.walletBalanceLoading}
      walletBalanceError={topUp.walletBalanceError}
      walletChainId={topUp.walletChainId}
      isWrongNetwork={topUp.isWrongNetwork}
      isSwitchingNetwork={topUp.isSwitchingNetwork}
      txState={topUp.txState}
      isSending={topUp.isSending}
      isCheckingStatus={topUp.isCheckingStatus}
      onSwitchNetwork={topUp.switchToArbitrum}
      onSend={topUp.sendTopUp}
      onCheckStatus={topUp.checkStatus}
      onClearUnconfirmed={topUp.clearUnconfirmed}
      onReset={topUp.reset}
    />
  );
}
