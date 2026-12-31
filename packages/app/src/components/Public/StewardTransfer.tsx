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
import { useState } from "react";
import { useIntl } from "react-intl";
import { type Address, formatUnits, isAddress, isAddressEqual, zeroAddress } from "viem";

export function StewardTransfer({ account }: { account: Address }) {
  const { formatMessage: t } = useIntl();
  const token = getStablecoinSendableTokens(WEEKLY_STEWARD_PILOT.chainId).find(
    (asset) => asset.symbol === "USDC" && asset.supported
  );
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
  if (!token) return null;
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
  const notice = send.notice;
  const waiting =
    notice === "safe-signers" ||
    notice === "still-confirming" ||
    mayStillLand(send.error) ||
    send.data?.confirmation === "pending";
  return (
    <details className="mt-3 text-sm ph-no-capture">
      <summary className="cursor-pointer font-medium text-text-strong-950">
        {t({ id: "public.cookies.transfer" })}
      </summary>
      <div className="mt-3 grid gap-3">
        <p>{t({ id: "public.cookies.network" })}</p>
        {notice === "stopped" ? (
          <p role="status">{t(SEND_STAGE_WORDS.wallet.stopped)}</p>
        ) : waiting ? (
          <p role="status">
            {t(SEND_STAGE_WORDS[notice === "safe-signers" ? notice : "still-confirming"].detail)}
          </p>
        ) : send.isSuccess ? (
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
                <Button
                  disabled={!valid || send.isPending}
                  onClick={() => {
                    if (valid) send.mutate({ token, to, amount: parsedAmount });
                  }}
                >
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
