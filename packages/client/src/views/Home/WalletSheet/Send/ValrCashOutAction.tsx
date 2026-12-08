import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { DialogShell } from "@green-goods/shared/components/Dialog/DialogShell";
import type { SendableTokenBalance } from "@green-goods/shared/hooks/blockchain/useSendableTokens";
import type { useSendToken } from "@green-goods/shared/hooks/blockchain/useSendToken";
import { useSendFlowController } from "@green-goods/shared/hooks/client-ui/wallet/useSendFlowController";
import { SEND_STAGE_WORDS } from "@green-goods/shared/modules/transactions/send-stage";
import type { Address } from "@green-goods/shared/types/domain";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import { mayStillLand } from "@green-goods/shared/utils/errors/tx-error-classifier";
import { RiArrowRightUpLine, RiBankLine, RiCheckboxCircleLine } from "@remixicon/react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useIntl } from "react-intl";
import { AmountStep } from "./AmountStep";
import { OpenValrLink, ValrDepositStep } from "./ValrDepositStep";
import {
  estimateRand,
  fetchRandReferenceRate,
  readValrDepositAddress,
  saveValrDepositAddress,
  VALR_CASH_OUT_NETWORK,
  valrDepositAddress,
  ZAR_RATE_QUERY_KEY,
} from "./valrCashOut";

interface CashOutProps {
  account: Address;
  sponsored: boolean;
  token: SendableTokenBalance;
  isOnline: boolean;
  sendMutation: ReturnType<typeof useSendToken>;
}

export function ValrCashOutAction({
  account,
  sponsored,
  token,
  isOnline,
  sendMutation,
}: CashOutProps) {
  const { formatMessage } = useIntl();
  const [open, setOpen] = useState(false);
  const hasBalance = !token.errored && (token.balance ?? 0n) > 0n;
  const reference = useQuery({
    queryKey: ZAR_RATE_QUERY_KEY,
    queryFn: ({ signal }) => fetchRandReferenceRate(signal),
    enabled: isOnline && hasBalance,
    staleTime: 60 * 60 * 1000,
    retry: false,
  });
  const showNudge = (estimateRand(token.balance ?? 0n, token.decimals, reference.data) ?? 0) >= 100;

  return (
    <>
      {hasBalance ? (
        <div className="space-y-2 border-t border-stroke-soft-200 pt-3">
          {showNudge ? (
            <p className="text-sm text-text-sub-600">
              {formatMessage({ id: "app.cashOut.nudge" })}
            </p>
          ) : null}
          <Button
            type="button"
            emphasis="secondary"
            leadingIcon={<RiBankLine aria-hidden />}
            onClick={() => setOpen(true)}
            disabled={sendMutation.isPending}
          >
            {formatMessage({ id: "app.cashOut.title" })}
          </Button>
        </div>
      ) : null}
      {open ? (
        <ValrCashOut
          account={account}
          sponsored={sponsored}
          token={token}
          isOnline={isOnline}
          sendMutation={sendMutation}
          reference={reference.data}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

type CashOutOutcome = { status: "pending" } | { status: "confirmed"; hash: string };

function ValrCashOut({
  account,
  sponsored,
  token,
  isOnline,
  sendMutation,
  reference,
  onClose,
}: CashOutProps & {
  reference: Awaited<ReturnType<typeof fetchRandReferenceRate>> | undefined;
  onClose: () => void;
}) {
  const { formatMessage, formatNumber, locale } = useIntl();
  const [savedAddress] = useState(() => readValrDepositAddress(account));
  const [input, setInput] = useState(savedAddress ?? "");
  const [scanning, setScanning] = useState(false);
  const [outcome, setOutcome] = useState<CashOutOutcome | null>(null);
  const [failed, setFailed] = useState(false);
  const target = valrDepositAddress(input, account);
  const onScan = useCallback((address: Address) => {
    setInput(address);
    setScanning(false);
  }, []);

  const {
    acts,
    amountInput,
    canAdvance,
    canMax,
    isSending,
    recipient,
    selectedToken,
    step,
    validation,
  } = useSendFlowController({
    isOnline,
    tokens: token.errored ? [] : [token],
    sendMutation: {
      isPending: sendMutation.isPending,
      mutate: (params, callbacks) => {
        setFailed(false);
        sendMutation.mutate(params, {
          onSuccess: (result) => {
            callbacks.onSuccess();
            if (result.confirmation === "pending" || result.awaiting) {
              setOutcome({ status: "pending" });
            } else {
              saveValrDepositAddress(account, params.to);
              setOutcome({ status: "confirmed", hash: result.hash });
            }
          },
          onError: (error) => {
            callbacks.onError?.(error);
            if (mayStillLand(error)) setOutcome({ status: "pending" });
            else setFailed(true);
          },
        });
      },
    },
  });

  const chooseAddress = () => {
    if (!target) return;
    acts.startSend(token);
    acts.selectRecipient({ address: target, source: "manual" });
  };
  const estimatedRand = estimateRand(validation.parsedAmount, token.decimals, reference);
  const asset = formatMessage({ id: "app.cashOut.asset" });
  const waitingForWallet = sendMutation.notice === "wallet-slow";
  const sendStatus = waitingForWallet
    ? SEND_STAGE_WORDS.wallet.detail
    : sendMutation.notice === "wallet" || sendMutation.notice === "confirming"
      ? SEND_STAGE_WORDS[sendMutation.notice].label
      : { id: "app.send.sending" };
  const primary = outcome
    ? { label: formatMessage({ id: "app.cashOut.done" }), onClick: onClose }
    : step === "recipient"
      ? {
          label: formatMessage({ id: "app.send.continue" }),
          onClick: chooseAddress,
          disabled: !target || scanning,
        }
      : {
          label: formatMessage({
            id: step === "amount" ? "app.send.reviewCta" : "app.cashOut.send",
          }),
          onClick: step === "amount" ? acts.primary : acts.executeSend,
          disabled: !canAdvance,
          loading: isSending,
        };

  return (
    <DialogShell
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isSending) onClose();
      }}
      title={formatMessage({ id: "app.cashOut.title" })}
      description={asset}
      sheetSize={!outcome && step === "review" ? "full" : "tall"}
      bodyClassName="p-0 sm:p-0"
      preventClose={isSending}
      actions={{
        layout: "steps",
        primary,
        secondary:
          !outcome && step !== "recipient"
            ? {
                label: formatMessage({ id: "app.send.back" }),
                onClick: acts.back,
                disabled: isSending,
              }
            : undefined,
      }}
    >
      {outcome ? (
        <div className="space-y-4 p-4">
          {outcome.status === "confirmed" ? (
            <>
              <div
                className="flex items-start gap-3 rounded-lg border border-stroke-soft-200 bg-bg-weak-50 p-4"
                role="status"
              >
                <RiCheckboxCircleLine
                  className="size-5 shrink-0 text-primary-on-surface"
                  aria-hidden
                />
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-text-strong-950">
                    {formatMessage({ id: "app.cashOut.sent" })}
                  </h3>
                  <p className="text-sm text-text-sub-600">
                    {formatMessage({ id: "app.cashOut.nextSteps" })}
                  </p>
                </div>
              </div>
              <Button asChild emphasis="tertiary" trailingIcon={<RiArrowRightUpLine aria-hidden />}>
                <a
                  href={`${VALR_CASH_OUT_NETWORK.blockExplorers.default.url}/tx/${outcome.hash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {formatMessage({ id: "app.cashOut.receipt" })}
                </a>
              </Button>
            </>
          ) : (
            <Alert variant="info">
              {formatMessage(
                sendMutation.notice === "safe-signers"
                  ? SEND_STAGE_WORDS["safe-signers"].detail
                  : sendMutation.notice === "stopped"
                    ? SEND_STAGE_WORDS.wallet.stopped
                    : { id: "app.cashOut.pending" }
              )}
            </Alert>
          )}
          <OpenValrLink />
        </div>
      ) : null}

      {!outcome && step === "recipient" ? (
        <ValrDepositStep
          input={input}
          saved={savedAddress !== null}
          invalid={Boolean(input.trim() && !target)}
          scanning={scanning}
          onInput={setInput}
          onScan={onScan}
          onScanningChange={setScanning}
        />
      ) : null}

      {!outcome && step === "amount" ? (
        <AmountStep
          lockToken
          tokens={[token]}
          isLoading={false}
          selectedToken={selectedToken}
          onSelectToken={acts.selectToken}
          amountInput={amountInput}
          onAmountChange={acts.changeAmount}
          validation={validation}
          onMax={acts.max}
          canMax={canMax}
        />
      ) : null}

      {!outcome && step === "review" && recipient ? (
        <div className="space-y-4 p-4">
          <FactList>
            <FactRow
              label={formatMessage({ id: "app.cashOut.amount" })}
              value={`${formatTokenAmount(validation.parsedAmount, token.decimals, token.decimals, locale)} USDC`}
            />
            <FactRow
              label={formatMessage({ id: "app.receive.network" })}
              value={VALR_CASH_OUT_NETWORK.name}
            />
            <FactRow
              label={formatMessage({ id: "app.cashOut.estimate" })}
              value={
                estimatedRand === undefined
                  ? formatMessage({ id: "app.balance.unavailable" })
                  : formatNumber(estimatedRand, {
                      style: "currency",
                      currency: "ZAR",
                      currencyDisplay: "narrowSymbol",
                    })
              }
            />
          </FactList>
          <div className="space-y-1 rounded-lg border border-stroke-soft-200 px-3 py-2">
            <p className="text-xs font-medium text-text-sub-600">
              {formatMessage({ id: "app.cashOut.address" })}
            </p>
            <p className="break-all font-mono text-sm text-text-strong-950">{recipient.address}</p>
          </div>
          <Alert variant="warning">{formatMessage({ id: "app.cashOut.checkAddress" })}</Alert>
          <p className="text-sm text-text-sub-600">
            {formatMessage({
              id: sponsored ? "app.cashOut.sponsoredFee" : "app.cashOut.walletFee",
            })}{" "}
            {formatMessage({ id: "app.cashOut.estimateNote" })}
          </p>
          {isSending ? (
            <div className="space-y-2">
              <p className="text-sm text-text-sub-600" role="status">
                {formatMessage(sendStatus)}
              </p>
              {waitingForWallet ? (
                <Button
                  type="button"
                  emphasis="tertiary"
                  size="sm"
                  onClick={sendMutation.cancelWalletWait}
                >
                  {formatMessage({ id: "app.common.cancel" })}
                </Button>
              ) : null}
            </div>
          ) : null}
          {failed && !isSending ? (
            <Alert variant="warning">{formatMessage({ id: "app.celoWallet.sendFailed" })}</Alert>
          ) : null}
        </div>
      ) : null}

      {!outcome && !isOnline ? (
        <div className="p-4">
          <Alert variant="warning">{formatMessage({ id: "app.send.review.offline" })}</Alert>
        </div>
      ) : null}
    </DialogShell>
  );
}
