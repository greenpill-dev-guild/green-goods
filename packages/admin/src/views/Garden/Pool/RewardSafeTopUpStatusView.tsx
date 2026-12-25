import {
  rewardSafeAddressExplorerUrl,
  type RewardSafeTopUpState,
  type RewardSafeTopUpTarget,
} from "@green-goods/shared/commitment-pooling";
import { Alert } from "@green-goods/shared/components/Alert";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import type { Address } from "@green-goods/shared/types/domain";
import { RiExternalLinkLine, RiTimeLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { shortAddress } from "./poolFundingPresentation";
import { shortTxHash } from "./rewardSafeTopUpPresentation";

const EXPLORER_LINK_CLASS =
  "inline-flex min-h-11 items-center gap-1 underline decoration-stroke-soft underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--tone-focus-ring,var(--primary-base)))]";

/** Clickable non-editable link to the garden's registered Arbitrum One reward Safe on Arbiscan. */
export function RewardSafeAddressLink({ target }: { target: { safe: Address; chainId: number } }) {
  const { formatMessage } = useIntl();
  const href = rewardSafeAddressExplorerUrl(target.safe, target.chainId);
  return (
    <a
      className={EXPLORER_LINK_CLASS}
      href={href}
      target="_blank"
      rel="noreferrer"
      title={target.safe}
    >
      {shortAddress(target.safe)}
      <RiExternalLinkLine className="h-4 w-4" aria-hidden="true" />
      <span className="sr-only">
        {formatMessage({
          id: "hub.garden.pool.topUp.opensArbiscan",
          defaultMessage: "Opens on Arbiscan",
        })}
      </span>
    </a>
  );
}

/** Clickable Arbiscan receipt link showing a compact hash preview and full hash tooltip. */
export function RewardSafeTxLink({ hash, url }: { hash: string; url: string }) {
  const { formatMessage } = useIntl();
  return (
    <a className={EXPLORER_LINK_CLASS} href={url} target="_blank" rel="noreferrer" title={hash}>
      {formatMessage({
        id: "hub.garden.pool.topUp.viewOnArbiscan",
        defaultMessage: "View on Arbiscan",
      })}
      <span className="type-meta text-text-sub">({shortTxHash(hash)})</span>
      <RiExternalLinkLine className="h-4 w-4" aria-hidden="true" />
    </a>
  );
}

export type ActiveTopUpStatusState = Extract<
  RewardSafeTopUpState,
  { status: "waiting-wallet" | "pending-tx" | "unconfirmed" | "confirmed" }
>;

export interface RewardSafeTopUpStatusViewProps {
  txState: ActiveTopUpStatusState;
  rewardTarget: RewardSafeTopUpTarget;
  account: Address | null;
  amountText: string;
  safeBalanceText: string;
  safeBalanceFetching: boolean;
}

/** Renders waiting-wallet, pending-tx, unconfirmed, and confirmed states of a Safe top-up. */
export function RewardSafeTopUpStatusView({
  txState,
  rewardTarget,
  account,
  amountText,
  safeBalanceText,
  safeBalanceFetching,
}: RewardSafeTopUpStatusViewProps) {
  const { formatMessage } = useIntl();
  const txHash = "transactionHash" in txState ? txState.transactionHash : null;
  const explorerUrl = "explorerUrl" in txState ? txState.explorerUrl : null;

  return (
    <div className="space-y-4">
      {txState.status === "waiting-wallet" ? (
        <Alert
          variant="info"
          title={formatMessage({
            id: "hub.garden.pool.topUp.waitingWalletTitle",
            defaultMessage: "Confirm in your wallet",
          })}
        >
          {formatMessage(
            {
              id: "hub.garden.pool.topUp.waitingWalletBody",
              defaultMessage:
                "Approve the transfer of {amount} USDC to this garden's reward Safe in your wallet.",
            },
            { amount: amountText }
          )}
        </Alert>
      ) : null}

      {txState.status === "pending-tx" ? (
        <Alert
          variant="info"
          title={formatMessage({
            id: "hub.garden.pool.topUp.pendingTxTitle",
            defaultMessage: "Confirming...",
          })}
        >
          {formatMessage(
            {
              id: "hub.garden.pool.topUp.pendingTxBody",
              defaultMessage:
                "Your transfer of {amount} USDC was submitted to Arbitrum One. Waiting for confirmation.",
            },
            { amount: amountText }
          )}
        </Alert>
      ) : null}

      {txState.status === "unconfirmed" ? (
        <>
          <Alert
            variant="warning"
            title={
              txState.awaiting === "safe-signers"
                ? formatMessage({
                    id: "hub.garden.pool.topUp.unconfirmedSafeSignersTitle",
                    defaultMessage: "Waiting for the Safe's signers",
                  })
                : txState.transactionHash
                  ? formatMessage({
                      id: "hub.garden.pool.topUp.unconfirmedTitle",
                      defaultMessage: "Still confirming...",
                    })
                  : formatMessage({
                      id: "hub.garden.pool.topUp.unconfirmedNoHashTitle",
                      defaultMessage: "Check your wallet before sending again",
                    })
            }
          >
            {txState.transactionHash
              ? formatMessage(
                  {
                    id: "hub.garden.pool.topUp.unconfirmedBody",
                    defaultMessage:
                      "Your transfer of {amount} USDC was submitted and may still confirm. Check its status instead of sending again.",
                  },
                  { amount: amountText }
                )
              : formatMessage(
                  {
                    id: "hub.garden.pool.topUp.unconfirmedNoHashBody",
                    defaultMessage:
                      "Your transfer of {amount} USDC was interrupted before a transaction hash was recorded. Check your wallet's activity and the Safe balance before clearing this notice or sending again.",
                  },
                  { amount: amountText }
                )}
          </Alert>
          {txState.checkError ? (
            <Alert variant="error" title={txState.checkError.title}>
              {txState.checkError.message}
            </Alert>
          ) : null}
        </>
      ) : null}

      {txState.status === "confirmed" ? (
        <Alert
          variant="success"
          title={formatMessage({
            id: "hub.garden.pool.topUp.confirmedTitle",
            defaultMessage: "Deposit confirmed",
          })}
        >
          {formatMessage(
            {
              id: "hub.garden.pool.topUp.confirmedBody",
              defaultMessage: "Sent {amount} USDC to this garden's reward Safe on Arbitrum One.",
            },
            { amount: amountText }
          )}
        </Alert>
      ) : null}

      <FactList frame="inset">
        <FactRow
          label={
            txState.status === "confirmed"
              ? formatMessage({
                  id: "hub.garden.pool.topUp.amountDeposited",
                  defaultMessage: "Amount deposited",
                })
              : formatMessage({
                  id: "hub.garden.pool.topUp.amount",
                  defaultMessage: "Amount",
                })
          }
          value={`${amountText} USDC`}
        />
        {txState.status === "pending-tx" || txState.status === "unconfirmed" ? (
          <FactRow
            label={formatMessage({
              id: "hub.garden.pool.topUp.statusLabel",
              defaultMessage: "Status",
            })}
            value={
              <StatusBadge
                variant="warning"
                size="sm"
                icon={<RiTimeLine className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                {formatMessage({
                  id: "hub.garden.pool.topUp.statusPending",
                  defaultMessage: "Pending confirmation",
                })}
              </StatusBadge>
            }
          />
        ) : null}
        {account && txState.status === "waiting-wallet" ? (
          <FactRow
            label={formatMessage({
              id: "hub.garden.pool.topUp.fromWallet",
              defaultMessage: "From wallet",
            })}
            value={<span title={account}>{shortAddress(account)}</span>}
          />
        ) : null}
        <FactRow
          label={formatMessage({
            id: "hub.garden.pool.topUp.toRewardSafe",
            defaultMessage: "To reward Safe",
          })}
          value={<RewardSafeAddressLink target={rewardTarget} />}
        />
        {txState.status === "confirmed" ? (
          <FactRow
            label={formatMessage({
              id: "hub.garden.pool.topUp.updatedSafeBalance",
              defaultMessage: "Updated Safe balance",
            })}
            value={
              safeBalanceFetching
                ? formatMessage({
                    id: "hub.garden.pool.topUp.updatingBalance",
                    defaultMessage: "Updating...",
                  })
                : safeBalanceText
            }
          />
        ) : null}
        {txHash && explorerUrl ? (
          <FactRow
            label={
              txState.status === "confirmed"
                ? formatMessage({
                    id: "hub.garden.pool.topUp.receipt",
                    defaultMessage: "Receipt",
                  })
                : formatMessage({
                    id: "hub.garden.pool.topUp.transaction",
                    defaultMessage: "Transaction",
                  })
            }
            value={<RewardSafeTxLink hash={txHash} url={explorerUrl} />}
          />
        ) : null}
      </FactList>
    </div>
  );
}
