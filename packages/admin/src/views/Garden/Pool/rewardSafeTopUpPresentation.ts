import type { SheetActionsProps } from "@green-goods/shared/components/Dialog/SheetActions";
import type {
  RewardSafeTopUpAmountError,
  RewardSafeTopUpState,
  RewardSafeTopUpUnavailableReason,
} from "@green-goods/shared/commitment-pooling";
import { getChainName, isChainSupported } from "@green-goods/shared/config/chains";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import type { IntlShape } from "react-intl";
import { formatUnits } from "viem";

/** Formats a USDC base-unit balance for display (up to 6 decimal places, locale-aware). */
export function formatUsdcAmount(amount: bigint, decimals: number, locale: string): string {
  return formatTokenAmount(amount, decimals, decimals, locale);
}

/** Formats a USDC base-unit balance as a dot-decimal string for the amount input field. */
export function formatUsdcInput(amount: bigint, decimals: number): string {
  return formatUnits(amount, decimals);
}

/** Shortens a 0x transaction hash for compact fact rows while keeping full hash in `title`. */
export function shortTxHash(hash: string): string {
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

/** Single-line validation error message for the top-up amount field. */
export function topUpAmountErrorMessage(
  reason: RewardSafeTopUpAmountError | null,
  intl: IntlShape
): string | undefined {
  if (!reason || reason === "empty") return undefined;
  switch (reason) {
    case "invalid-format":
      return intl.formatMessage({
        id: "hub.garden.pool.topUp.error.invalidFormat",
        defaultMessage: "Enter a valid USDC amount.",
      });
    case "too-many-decimals":
      return intl.formatMessage({
        id: "hub.garden.pool.topUp.error.tooManyDecimals",
        defaultMessage: "USDC supports up to 6 decimal places.",
      });
    case "not-positive":
      return intl.formatMessage({
        id: "hub.garden.pool.topUp.error.notPositive",
        defaultMessage: "Enter an amount greater than 0.",
      });
    case "insufficient-balance":
      return intl.formatMessage({
        id: "hub.garden.pool.topUp.error.insufficientBalance",
        defaultMessage: "Exceeds your wallet's USDC balance.",
      });
  }
}

/** Explains why a garden's reward Safe cannot be topped up yet. */
export function unavailableReasonMessage(
  reason: RewardSafeTopUpUnavailableReason | null,
  intl: IntlShape
): string {
  switch (reason) {
    case "unsupported-chain":
      return intl.formatMessage({
        id: "hub.garden.pool.topUp.unsupportedChain",
        defaultMessage: "Reward Safe top-up is only available for native USDC on Arbitrum One.",
      });
    case "token-unavailable":
      return intl.formatMessage({
        id: "hub.garden.pool.topUp.tokenUnavailable",
        defaultMessage: "USDC is not configured on this network.",
      });
    default:
      return intl.formatMessage({
        id: "hub.garden.pool.topUp.noRegisteredSafe",
        defaultMessage:
          "This garden has no registered reward Safe on Arbitrum One yet. Top-up is unavailable until a Safe is registered.",
      });
  }
}

/** Names the connected network when known, falling back to generic wording for unlisted chains. */
export function wrongNetworkMessage(walletChainId: number | null, intl: IntlShape): string {
  if (walletChainId !== null && isChainSupported(walletChainId)) {
    return intl.formatMessage(
      {
        id: "hub.garden.pool.topUp.wrongNetworkBody",
        defaultMessage: "Your wallet is on {network}. Switch to Arbitrum One to top up USDC.",
      },
      { network: getChainName(walletChainId) }
    );
  }
  return intl.formatMessage({
    id: "hub.garden.pool.topUp.wrongNetworkBodyUnnamed",
    defaultMessage: "Your wallet is on another network. Switch to Arbitrum One to top up USDC.",
  });
}

export interface BuildTopUpActionsInput {
  intl: IntlShape;
  hasTarget: boolean;
  step: "amount" | "review";
  txState: RewardSafeTopUpState;
  formattedAmount: string | null;
  accountConnected: boolean;
  isOnline: boolean;
  isWrongNetwork: boolean;
  isSwitchingNetwork: boolean;
  isCheckingStatus: boolean;
  canProceedToReview: boolean;
  canSubmitSend: boolean;
  onClose: () => void;
  onBack: () => void;
  onReview: () => void;
  onSwitchNetwork: () => void;
  onSend: () => void;
  onCheckStatus: () => void;
  onClearUnconfirmed?: () => void;
  onTopUpAgain: () => void;
}

/** Builds SheetActions props for every state of RewardSafeTopUpDialog (DL-189). */
export function buildTopUpDialogActions(input: BuildTopUpActionsInput): SheetActionsProps {
  const { intl, hasTarget, step, txState } = input;
  const doneLabel = intl.formatMessage({
    id: "hub.garden.pool.topUp.done",
    defaultMessage: "Done",
  });
  const cancelLabel = intl.formatMessage({ id: "app.common.cancel", defaultMessage: "Cancel" });

  if (!hasTarget) {
    return {
      primary: { label: doneLabel, onClick: input.onClose },
      ...(input.onClearUnconfirmed
        ? {
            secondary: {
              label: intl.formatMessage({
                id: "hub.garden.pool.topUp.clearUnconfirmed",
                defaultMessage: "Clear Notice",
              }),
              onClick: input.onClearUnconfirmed,
            },
          }
        : {}),
    };
  }

  if (txState.status === "waiting-wallet") {
    return {
      primary: {
        label: intl.formatMessage({
          id: "hub.garden.pool.topUp.waitingWalletButton",
          defaultMessage: "Confirm in Wallet...",
        }),
        loading: true,
      },
    };
  }

  if (txState.status === "pending-tx") {
    return {
      primary: {
        label: intl.formatMessage({
          id: "hub.garden.pool.topUp.pendingTxTitle",
          defaultMessage: "Confirming...",
        }),
        loading: true,
      },
    };
  }

  if (txState.status === "unconfirmed") {
    if (txState.transactionHash) {
      return {
        primary: {
          label: intl.formatMessage({
            id: "hub.garden.pool.topUp.checkStatus",
            defaultMessage: "Check Status",
          }),
          onClick: input.onCheckStatus,
          loading: input.isCheckingStatus,
          disabled: !input.isOnline,
        },
        secondary: { label: doneLabel, onClick: input.onClose },
      };
    }
    return {
      primary: { label: doneLabel, onClick: input.onClose },
      ...(input.onClearUnconfirmed
        ? {
            secondary: {
              label: intl.formatMessage({
                id: "hub.garden.pool.topUp.clearUnconfirmed",
                defaultMessage: "Clear Notice",
              }),
              onClick: input.onClearUnconfirmed,
            },
          }
        : {}),
    };
  }

  if (txState.status === "confirmed") {
    return {
      primary: { label: doneLabel, onClick: input.onClose },
      secondary: {
        label: intl.formatMessage({
          id: "hub.garden.pool.topUp.topUpAgain",
          defaultMessage: "Top Up Again",
        }),
        onClick: input.onTopUpAgain,
      },
    };
  }

  const switchAction = {
    label: intl.formatMessage({
      id: "hub.garden.pool.topUp.switchNetwork",
      defaultMessage: "Switch to Arbitrum One",
    }),
    onClick: input.onSwitchNetwork,
    loading: input.isSwitchingNetwork,
    disabled: !input.isOnline,
  };

  if (step === "review") {
    return {
      layout: "steps",
      secondary: {
        label: intl.formatMessage({ id: "hub.garden.pool.topUp.back", defaultMessage: "Back" }),
        onClick: input.onBack,
      },
      primary: input.isWrongNetwork
        ? switchAction
        : {
            label: intl.formatMessage(
              {
                id: "hub.garden.pool.topUp.sendAction",
                defaultMessage: "Send {amount} USDC",
              },
              { amount: input.formattedAmount ?? "0" }
            ),
            onClick: input.onSend,
            disabled: !input.canSubmitSend,
          },
    };
  }

  return {
    secondary: { label: cancelLabel, onClick: input.onClose },
    primary:
      input.accountConnected && input.isWrongNetwork
        ? switchAction
        : {
            label: intl.formatMessage({
              id: "hub.garden.pool.topUp.reviewAction",
              defaultMessage: "Review Top-Up",
            }),
            onClick: input.onReview,
            disabled: !input.canProceedToReview,
          },
  };
}
