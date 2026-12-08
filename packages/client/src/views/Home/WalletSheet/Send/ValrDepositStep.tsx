import { Button } from "@green-goods/shared/components/Button";
import { TextInput } from "@green-goods/shared/components/Form/ControlPrimitives";
import type { Address } from "@green-goods/shared/types/domain";
import { RiArrowRightUpLine } from "@remixicon/react";
import { useId } from "react";
import { useIntl } from "react-intl";
import { isQrScanSupported, QRScanner } from "./QRScanner";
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
  const fieldId = useId();
  const instructions = (
    <>
      <ol className="list-decimal space-y-2 pl-5 text-sm text-text-sub-600">
        <li>{formatMessage({ id: "app.cashOut.depositAccount" })}</li>
        <li>{formatMessage({ id: "app.cashOut.depositNetwork" })}</li>
        <li>{formatMessage({ id: "app.cashOut.depositCopy" })}</li>
      </ol>
      <OpenValrLink />
    </>
  );
  return (
    <div className="space-y-4 p-4">
      <div className="space-y-2">
        {!saved ? (
          <div className="mb-4 space-y-3 rounded-lg border border-stroke-soft-200 bg-bg-weak-50 p-4">
            <h3 className="text-sm font-semibold text-text-strong-950">
              {formatMessage({ id: "app.cashOut.depositTitle" })}
            </h3>
            {instructions}
          </div>
        ) : null}
        <label className="block text-sm font-medium text-text-strong-950" htmlFor={fieldId}>
          {formatMessage({ id: "app.cashOut.address" })}
        </label>
        <TextInput
          id={fieldId}
          value={input}
          placeholder="0x…"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${fieldId}-error` : undefined}
          onChange={(event) => onInput(event.target.value)}
        />
        {invalid ? (
          <p id={`${fieldId}-error`} className="text-sm text-error-dark">
            {formatMessage({ id: "app.cashOut.invalidAddress" })}
          </p>
        ) : null}
        {isQrScanSupported() && !scanning ? (
          <Button type="button" emphasis="tertiary" onClick={() => onScanningChange(true)}>
            {formatMessage({ id: "app.send.qr.scan" })}
          </Button>
        ) : null}
        {scanning ? (
          <QRScanner
            depositChainId={VALR_CASH_OUT_NETWORK.id}
            onResult={onScan}
            onClose={() => onScanningChange(false)}
          />
        ) : null}
      </div>
      {saved ? (
        <details className="rounded-lg border border-stroke-soft-200 bg-bg-weak-50 px-4">
          <summary className="cursor-pointer py-3 text-sm font-medium text-text-strong-950">
            {formatMessage({ id: "app.cashOut.depositTitle" })}
          </summary>
          <div className="space-y-3 pb-4">{instructions}</div>
        </details>
      ) : null}
    </div>
  );
}
