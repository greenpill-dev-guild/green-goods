import { Button } from "@green-goods/shared/components/Button";
import type { Address } from "@green-goods/shared/types/domain";
import { RiArrowRightUpLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { GuidedAddressStep } from "./GuidedAddressStep";
import { VALR_CASH_OUT_NETWORK, VALR_URL } from "./valrCashOut";

export function OpenValrLink() {
  const { formatMessage } = useIntl();
  return (
    <Button asChild emphasis="secondary" trailingIcon={<RiArrowRightUpLine aria-hidden />}>
      <a href={VALR_URL} target="_blank" rel="noopener noreferrer">
        {formatMessage({ id: "app.cashOut.openValr" })}
      </a>
    </Button>
  );
}

interface ValrDepositStepProps {
  input: string;
  invalid: boolean;
  saved: boolean;
  scanning: boolean;
  onInput: (input: string) => void;
  onScan: (address: Address) => void;
  onScanningChange: (scanning: boolean) => void;
}

export function ValrDepositStep({
  input,
  invalid,
  saved,
  scanning,
  onInput,
  onScan,
  onScanningChange,
}: ValrDepositStepProps) {
  const { formatMessage } = useIntl();
  const invalidMessage = formatMessage({ id: "app.cashOut.invalidAddress" });
  return (
    <GuidedAddressStep
      guideTitle={formatMessage({ id: "app.cashOut.depositTitle" })}
      guide={
        <>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-text-sub-600">
            <li>{formatMessage({ id: "app.cashOut.depositAccount" })}</li>
            <li>{formatMessage({ id: "app.cashOut.depositNetwork" })}</li>
            <li>{formatMessage({ id: "app.cashOut.depositCopy" })}</li>
          </ol>
          <OpenValrLink />
        </>
      }
      saved={saved}
      label={formatMessage({ id: "app.cashOut.address" })}
      input={input}
      error={invalid ? invalidMessage : undefined}
      chainId={VALR_CASH_OUT_NETWORK.id}
      invalidScanMessage={invalidMessage}
      scanning={scanning}
      onInput={onInput}
      onScan={onScan}
      onScanningChange={onScanningChange}
    />
  );
}
