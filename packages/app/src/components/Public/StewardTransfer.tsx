import { logger } from "@green-goods/shared/modules/app/logger";
import { trackStorageError } from "@green-goods/shared/modules/app/error-categories";
import { TextInput } from "@green-goods/shared/components/Form/ControlPrimitives";
import { Button } from "@green-goods/shared/components/Button";
import {
  FormattedAmountInput,
  useFormattedAmountInput,
} from "@green-goods/shared/components/Form/FormattedAmountInput";
import { getStablecoinSendableTokens } from "@green-goods/shared/config/tokens";
import { mayStillLand } from "@green-goods/shared/utils/errors/tx-error-classifier";
import { useSendToken } from "@green-goods/shared/hooks/blockchain/useSendToken";
import { useErc20Balance } from "@green-goods/shared/hooks/blockchain/useErc20Balance";
import { SEND_STAGE_WORDS } from "@green-goods/shared/modules/transactions/send-stage";
import { WEEKLY_STEWARD_PILOT } from "@green-goods/shared/public-contracts/steward-pilot";
import { useState, useEffect, useMemo } from "react";
import type { useCampaignCookieJarWithdraw } from "@green-goods/shared/hooks/cookie-jar/useCampaignCookieJar";
import { stewardTransferStorage, type TransferHold } from "./stewardClaimStorage";
import { useIntl } from "react-intl";
import type { Address } from "@green-goods/shared/types/domain";
import { formatUnits, isAddress, isAddressEqual, zeroAddress } from "viem";

function reportHoldError(error: unknown, operation: string) {
  // Browser error messages can contain database keys. Keep only the type and operation.
  const failure = new Error("Steward transfer " + operation + " failed");
  if (error instanceof Error || error instanceof DOMException) failure.name = error.name;
  const source = "StewardTransfer." + operation;
  logger.error(failure.message, { source, errorType: failure.name });
  trackStorageError(failure, { source });
}

const token = getStablecoinSendableTokens(WEEKLY_STEWARD_PILOT.chainId).find(
  (asset) => asset.symbol === "USDC" && asset.supported
);

export function StewardTransfer({
  account,
  reconcile,
}: {
  account: Address;
  reconcile?: ReturnType<typeof useCampaignCookieJarWithdraw>["reconcile"];
}) {
  const { formatMessage: t } = useIntl();

  const [address, setAddress] = useState("");
  const [amount, setAmount] = useState<string>(WEEKLY_STEWARD_PILOT.amount);
  const [review, setReview] = useState(false);
  const send = useSendToken();
  const balance = useErc20Balance({
    address: account,
    token: token?.address,
    chainId: token?.chainId,
    query: { enabled: Boolean(token) },
  });
  const { parsedAmount, formatErrorId } = useFormattedAmountInput(amount, token?.decimals ?? 6);
  const storage = useMemo(
    () => token && stewardTransferStorage(token.chainId, token.address, account),
    [account]
  );
  const [held, setHeld] = useState<TransferHold | null>();
  const [failed, setFailed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    let active = true;
    storage
      ?.read()
      .then((value) => {
        if (active) setHeld(value);
      })
      .catch((error) => {
        reportHoldError(error, "read");
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [storage]);
  if (!token || !storage) return null;
  async function checkHold() {
    if (!held || !storage || checking) return;
    setChecking(true);
    try {
      // If a wallet answers during the check, verify that new reference once.
      // Further changes leave the newest hold in place for the next check.
      for (let attempt = 0; attempt < 2; attempt++) {
        const latest = await storage.read();
        setHeld(latest);
        if (!latest || latest.id !== held.id) return;
        let sent = false;
        if (latest.reference) {
          const result = await reconcile?.({
            hash: latest.reference.hash,
            broadcastReference: latest.reference,
            sponsored: latest.reference.kind === "user-operation",
            confirmation: "pending",
          });
          if (!result || result.status === "unresolved") return;
          sent = result.status === "confirmed";
        } else if (held.reference) return;
        if (!(await storage.release(latest))) continue;
        setConfirmed(sent);
        send.reset();
        setReview(false);
        setHeld(null);
        void balance.refetch();
        return;
      }
      setHeld(await storage.read());
    } catch (error) {
      reportHoldError(error, "recover");
      setFailed(true);
    } finally {
      setChecking(false);
    }
  }
  const to =
    isAddress(address) &&
    ![account, zeroAddress, token.address].some((a) => isAddressEqual(address, a))
      ? address
      : null;
  const valid = Boolean(
    to &&
      !formatErrorId &&
      parsedAmount &&
      parsedAmount > 0n &&
      balance.data &&
      parsedAmount <= balance.data.value
  );
  function transfer() {
    if (!valid || !token || !storage || !to || !parsedAmount || held !== null || send.isPending)
      return;
    const intent = {
      id: crypto.randomUUID(),
      amount: formatUnits(parsedAmount, token.decimals),
      to,
    };
    async function clear() {
      try {
        await storage!.clear(intent.id);
      } catch (error) {
        reportHoldError(error, "clear");
        setFailed(true);
        return;
      }
      setHeld((current) => (current?.id === intent.id ? null : current));
    }
    send.mutate(
      {
        token,
        to,
        amount: parsedAmount,
        hold: {
          record: async (reference) => {
            try {
              const submission = { ...intent, reference };
              await storage.record(submission);
              setHeld(submission);
            } catch (error) {
              reportHoldError(error, "record");
              setFailed(true);
              throw error;
            }
          },
          clear,
        },
      },
      {
        onSuccess: (result) => {
          if (result.confirmation !== "pending" && !result.awaiting) void clear();
        },
      }
    );
  }
  const notice = send.notice;
  const waiting =
    notice === "safe-signers" ||
    notice === "still-confirming" ||
    mayStillLand(send.error) ||
    send.data?.confirmation === "pending";
  return (
    <details className="mt-3 type-body ph-no-capture">
      <summary className="cursor-pointer font-medium text-text-strong-950">
        {t({ id: "public.cookies.transfer" })}
      </summary>
      <div className="mt-3 grid gap-3">
        <p>{t({ id: "public.cookies.network" })}</p>
        {failed ? (
          <p role="alert">{t({ id: "public.cookies.storageError" })}</p>
        ) : held && !send.isPending ? (
          <>
            <p role="status">{t({ id: "public.cookies.transferHold" }, { amount: held.amount })}</p>
            <p className="break-all font-mono">{held.to}</p>
            {notice === "stopped" && <p>{t(SEND_STAGE_WORDS.wallet.stopped)}</p>}
            <Button loading={checking} onClick={() => void checkHold()}>
              {t({
                id: held.reference
                  ? "public.cookies.checkTransfer"
                  : "public.cookies.transferRejected",
              })}
            </Button>
          </>
        ) : notice === "wallet" || notice === "confirming" ? (
          <p role="status">{t(SEND_STAGE_WORDS[notice].label)}</p>
        ) : notice === "stopped" ? (
          <p role="status">{t(SEND_STAGE_WORDS.wallet.stopped)}</p>
        ) : waiting ? (
          <p role="status">
            {t(SEND_STAGE_WORDS[notice === "safe-signers" ? notice : "still-confirming"].detail)}
          </p>
        ) : send.isSuccess || confirmed ? (
          <p role="status">{t({ id: "public.cookies.sent" })}</p>
        ) : (
          <>
            {balance.data && (
              <p>
                {t({ id: "public.cookies.transferBalance" }, { amount: balance.data.formatted })}
              </p>
            )}
            <Button
              emphasis="tertiary"
              disabled={balance.isFetching || send.isPending}
              onClick={() => void balance.refetch()}
            >
              {t({ id: "public.cookies.refresh" })}
            </Button>
            {review && to && parsedAmount ? (
              <>
                {notice === "wallet-slow" && (
                  <>
                    <p role="status">{t(SEND_STAGE_WORDS.wallet.detail)}</p>
                    <Button type="button" emphasis="tertiary" onClick={send.cancelWalletWait}>
                      {t({ id: "app.common.cancel" })}
                    </Button>
                  </>
                )}
                <p className="break-all">
                  {t(
                    { id: "app.send.confirm.description" },
                    {
                      recipient: to,
                      symbol: "USDC",
                      amount: formatUnits(parsedAmount, token.decimals),
                    }
                  )}
                </p>
                <Button disabled={!valid || send.isPending || held !== null} onClick={transfer}>
                  {t({ id: "app.send.confirm.title" })}
                </Button>
                <Button
                  emphasis="tertiary"
                  disabled={send.isPending}
                  onClick={() => setReview(false)}
                >
                  {t({ id: "app.login.button.back" })}
                </Button>
              </>
            ) : (
              <>
                <label className="grid gap-1">
                  {t({ id: "public.cookies.destination" })}
                  <TextInput
                    surface="editorial"
                    value={address}
                    autoComplete="off"
                    onChange={(event) => setAddress(event.target.value.trim())}
                  />
                </label>
                {address && !to && (
                  <p role="alert">{t({ id: "public.cookies.invalidDestination" })}</p>
                )}
                <label htmlFor={"send-" + account}>
                  {t({ id: "app.send.review.amount" })} (USDC)
                </label>
                <FormattedAmountInput
                  id={"send-" + account}
                  value={amount}
                  onValueChange={setAmount}
                  error={formatErrorId ? t({ id: formatErrorId }) : undefined}
                />
                {parsedAmount && balance.data && parsedAmount > balance.data.value ? (
                  <p role="alert">{t({ id: "public.cookies.insufficient" })}</p>
                ) : null}
                <Button disabled={!valid} onClick={() => setReview(true)}>
                  {t({ id: "app.send.reviewCta" })}
                </Button>
              </>
            )}
          </>
        )}
      </div>
    </details>
  );
}
