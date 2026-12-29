import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { DialogShell } from "@green-goods/shared/components/Dialog/DialogShell";
import { IconButton } from "@green-goods/shared/components/IconButton";
import type { SendableTokenBalance } from "@green-goods/shared/hooks/blockchain/useSendableTokens";
import type { useSendToken } from "@green-goods/shared/hooks/blockchain/useSendToken";
import { useSendFlowController } from "@green-goods/shared/hooks/client-ui/wallet/useSendFlowController";
import type { Address } from "@green-goods/shared/types/domain";
import { formatAddress } from "@green-goods/shared/utils/app/text";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import { RiPencilLine, RiWallet3Line } from "@remixicon/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { formatUnits } from "viem";
import { AmountStep } from "./AmountStep";
import { GoodDollarFeeStatus } from "./GoodDollarFeeStatus";
import { GuidedAddressStep } from "./GuidedAddressStep";
import { GuidedSendReceipt } from "./GuidedSendReceipt";
import {
  GUIDED_SEND_BODY_CLASSNAME,
  type GuidedSendOutcome,
  sendFailure,
  trackGuidedSend,
} from "./guidedSend";
import { OwnWalletReviewStep } from "./OwnWalletReviewStep";
import { OWN_WALLET_NETWORK, ownWalletAddress, readOwnWallet, saveOwnWallet } from "./ownWallet";

interface OwnWalletSendProps {
  account: Address;
  token: SendableTokenBalance;
  /** The Celo account is ready to send. */
  canSend: boolean;
  isOnline: boolean;
  sendMutation: ReturnType<typeof useSendToken>;
}

/** Sends G$ from a Green Goods account to the person's own wallet outside the app (PRD-1785). */
export function OwnWalletSendAction(props: OwnWalletSendProps) {
  const { formatMessage } = useIntl();
  const [open, setOpen] = useState(false);
  const { token, canSend, sendMutation } = props;
  const hasBalance = !token.errored && (token.balance ?? 0n) > 0n;

  return (
    <>
      {hasBalance ? (
        <div className="border-t border-stroke-soft-200 pt-3">
          <Button
            type="button"
            emphasis="secondary"
            leadingIcon={<RiWallet3Line aria-hidden />}
            onClick={() => setOpen(true)}
            disabled={!canSend || sendMutation.isPending}
          >
            {formatMessage({ id: "app.ownWallet.title" })}
          </Button>
        </div>
      ) : null}
      {open ? <OwnWalletSend {...props} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function OwnWalletSend({
  account,
  token,
  canSend,
  isOnline,
  sendMutation,
  onClose,
}: OwnWalletSendProps & { onClose: () => void }) {
  const { formatMessage, locale } = useIntl();
  const [savedAddress] = useState(() => readOwnWallet(account));
  const [input, setInput] = useState<string>(savedAddress ?? "");
  const [scanning, setScanning] = useState(false);
  const [outcome, setOutcome] = useState<
    (GuidedSendOutcome & { sent: string; saved: boolean }) | null
  >(null);
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  // G$ may leave only for the one address that passes these checks.
  const { target, eligibleCeloRecipients } = useMemo(() => {
    const address = ownWalletAddress(input, account);
    return {
      target: address,
      eligibleCeloRecipients: new Set(address ? [address.toLowerCase()] : []),
    };
  }, [input, account]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const onScan = useCallback((address: Address) => {
    setInput(address);
    setScanning(false);
  }, []);
  const amountLabel = (amount: bigint) =>
    `${formatTokenAmount(amount, token.decimals, token.decimals, locale)} ${token.symbol}`;

  const {
    acts,
    amountInput,
    canAdvance,
    feeChanged,
    feeError,
    feeInsufficient,
    feeLoading,
    feeQuote,
    isSending,
    recipient,
    retryFee,
    selectedToken,
    step,
    validation,
  } = useSendFlowController({
    isOnline,
    tokens: token.errored ? [] : [token],
    canSendCelo: canSend,
    eligibleCeloRecipients,
    sendMutation: trackGuidedSend(sendMutation, {
      start: () => setFailed(false),
      settle: (settled, to) => {
        const saved = settled.status === "confirmed" && saveOwnWallet(account, to);
        setOutcome({ ...settled, sent: amountLabel(validation.parsedAmount), saved });
      },
      fail: () => setFailed(true),
    }),
  });

  const chooseAddress = () => {
    if (!target) return;
    acts.startSend(token);
    acts.selectRecipient({ address: target, source: "manual" });
  };
  // A saved wallet opens on the amount, before the first paint.
  const startWithSaved = useRef(chooseAddress);
  useLayoutEffect(() => {
    if (savedAddress) startWithSaved.current();
  }, [savedAddress]);

  // The token fee is read again before each step. Nothing has been signed yet, so a slow read never
  // holds the person here: going back or closing stops it, and only a passed check sends.
  const primary = async () => {
    setChecking(true);
    const moved = await acts.primary();
    if (!mounted.current) return;
    setChecking(false);
    if (moved && step === "review") acts.executeSend();
  };

  const invalidAddress = formatMessage({ id: "app.ownWallet.invalidAddress" });
  const addressError =
    !input.trim() || target
      ? undefined
      : isOwnAccount(input, account)
        ? formatMessage({ id: "app.ownWallet.sameAccount" })
        : invalidAddress;

  return (
    <DialogShell
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isSending) onClose();
      }}
      title={formatMessage({ id: "app.ownWallet.title" })}
      description={formatMessage({ id: "app.ownWallet.asset" })}
      sheetSize={!outcome && step !== "amount" ? "full" : "tall"}
      bodyClassName={GUIDED_SEND_BODY_CLASSNAME}
      preventClose={isSending}
      actions={{
        layout: "steps",
        primary: outcome
          ? { label: formatMessage({ id: "app.cashOut.done" }), onClick: onClose }
          : step === "recipient"
            ? {
                label: formatMessage({ id: "app.send.continue" }),
                onClick: chooseAddress,
                disabled: !target || scanning,
              }
            : {
                label: formatMessage({
                  id: step === "amount" ? "app.send.reviewCta" : "app.ownWallet.send",
                }),
                onClick: primary,
                disabled: !canAdvance,
                loading: isSending || checking,
              },
        secondary:
          !outcome && (step === "review" || (step === "amount" && !savedAddress))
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
            <GuidedSendReceipt
              title={formatMessage({ id: "app.ownWallet.sent" }, { amount: outcome.sent })}
              nextStep={formatMessage({ id: "app.ownWallet.nextSteps" })}
              saved={outcome.saved ? formatMessage({ id: "app.ownWallet.saved" }) : undefined}
              receiptLabel={formatMessage({ id: "app.ownWallet.receipt" })}
              receiptUrl={`${OWN_WALLET_NETWORK.blockExplorers.default.url}/tx/${outcome.hash}`}
            />
          ) : (
            <Alert variant="info">{formatMessage({ id: "app.ownWallet.pending" })}</Alert>
          )}
        </div>
      ) : null}

      {!outcome && step === "recipient" ? (
        <GuidedAddressStep
          guideTitle={formatMessage({ id: "app.ownWallet.findTitle" })}
          guide={
            <ol className="list-decimal space-y-2 pl-5 text-sm text-text-sub-600">
              <li>{formatMessage({ id: "app.ownWallet.findOpen" })}</li>
              <li>{formatMessage({ id: "app.ownWallet.findReceive" })}</li>
              <li>{formatMessage({ id: "app.ownWallet.findCopy" })}</li>
            </ol>
          }
          saved={savedAddress !== null}
          label={formatMessage({ id: "app.ownWallet.address" })}
          input={input}
          error={addressError}
          hint={formatMessage({ id: "app.ownWallet.addressHint" })}
          chainId={OWN_WALLET_NETWORK.id}
          invalidScanMessage={invalidAddress}
          scanning={scanning}
          onInput={setInput}
          onScan={onScan}
          onScanningChange={setScanning}
        />
      ) : null}

      {!outcome && step !== "recipient" && token.errored ? (
        <div className="p-4">
          <Alert variant="warning">{formatMessage({ id: "app.celoWallet.balanceError" })}</Alert>
        </div>
      ) : null}

      {!outcome && step === "amount" && recipient && !token.errored ? (
        <>
          <div className="px-4 pt-4">
            <FactList>
              <FactRow
                label={formatMessage({ id: "app.send.review.to" })}
                value={formatAddress(recipient.address)}
                valueTitle={recipient.address}
                action={
                  <IconButton
                    size="compact"
                    emphasis="tertiary"
                    aria-label={formatMessage({ id: "app.ownWallet.change" })}
                    icon={<RiPencilLine />}
                    onClick={acts.editRecipient}
                    disabled={isSending}
                  />
                }
              />
              <FactRow
                label={formatMessage({ id: "app.ownWallet.balance" })}
                value={`${formatTokenAmount(token.balance ?? 0n, token.decimals, undefined, locale)} ${token.symbol}`}
              />
            </FactList>
          </div>
          <AmountStep
            lockToken
            tokens={[token]}
            isLoading={false}
            selectedToken={selectedToken}
            onSelectToken={acts.selectToken}
            amountInput={amountInput}
            onAmountChange={acts.changeAmount}
            validation={validation}
            // The whole balance can go unless G$ charges its fee on top of it.
            canMax={!(feeQuote?.senderPays && feeQuote.fee > 0n)}
            onMax={() => acts.changeAmount(formatUnits(token.balance ?? 0n, token.decimals))}
          />
          <div className="space-y-4 px-4 pb-4">
            {recipient.address === savedAddress ? null : (
              <Alert variant="info">{formatMessage({ id: "app.ownWallet.trySmall" })}</Alert>
            )}
            <GoodDollarFeeStatus
              loading={feeLoading}
              error={feeError}
              insufficient={feeInsufficient}
              isOnline={isOnline}
              onRetry={() => void retryFee()}
            />
          </div>
        </>
      ) : null}

      {!outcome && step === "review" && recipient && !token.errored ? (
        <OwnWalletReviewStep
          to={recipient.address}
          parsedAmount={validation.parsedAmount}
          amountLabel={amountLabel}
          feeQuote={feeQuote}
          isSending={isSending}
          confirming={sendMutation.notice === "confirming"}
          failure={failed ? formatMessage(sendFailure(sendMutation.notice)) : null}
        >
          {feeChanged ? (
            <Alert variant="warning">{formatMessage({ id: "app.celoWallet.fee.changed" })}</Alert>
          ) : null}
          <GoodDollarFeeStatus
            loading={feeLoading}
            error={feeError}
            insufficient={feeInsufficient}
            isOnline={isOnline}
            onRetry={() => void retryFee()}
          />
        </OwnWalletReviewStep>
      ) : null}

      {!outcome && !isOnline ? (
        <div className="p-4">
          <Alert variant="warning">{formatMessage({ id: "app.send.review.offline" })}</Alert>
        </div>
      ) : null}
    </DialogShell>
  );
}

function isOwnAccount(input: string, account: Address) {
  return input.trim().toLowerCase() === account.toLowerCase();
}
