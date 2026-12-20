import { Button } from "@green-goods/shared/components/Button";
import { TextInput } from "@green-goods/shared/components/Form/ControlPrimitives";
import type { Address } from "@green-goods/shared/types/domain";
import { type ReactNode, useId } from "react";
import { useIntl } from "react-intl";
import { isQrScanSupported, QRScanner } from "./QRScanner";

interface GuidedAddressStepProps {
  /** Where to find the address. Folded away once one is saved. */
  guideTitle: string;
  guide: ReactNode;
  saved: boolean;
  label: string;
  input: string;
  /** Why the address can't be used, when it can't. */
  error?: string;
  hint?: string;
  chainId: number;
  /** Said when a scanned code isn't an address on this network. */
  invalidScanMessage: string;
  scanning: boolean;
  onInput: (input: string) => void;
  onScan: (address: Address) => void;
  onScanningChange: (scanning: boolean) => void;
}

/** The first step of a guided send: where to find the one address it goes to, then paste or scan it. */
export function GuidedAddressStep({
  guideTitle,
  guide,
  saved,
  label,
  input,
  error,
  hint,
  chainId,
  invalidScanMessage,
  scanning,
  onInput,
  onScan,
  onScanningChange,
}: GuidedAddressStepProps) {
  const { formatMessage } = useIntl();
  const fieldId = useId();
  const messageId = `${fieldId}-message`;
  return (
    <div className="space-y-4 p-4">
      {saved ? null : (
        <div className="space-y-3 rounded-lg border border-stroke-soft-200 bg-bg-weak-50 p-4">
          <h3 className="text-sm font-semibold text-text-strong-950">{guideTitle}</h3>
          {guide}
        </div>
      )}
      <div className="space-y-2">
        <label className="block text-sm font-medium text-text-strong-950" htmlFor={fieldId}>
          {label}
        </label>
        <TextInput
          id={fieldId}
          value={input}
          placeholder="0x…"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={Boolean(error)}
          aria-describedby={error || hint ? messageId : undefined}
          onChange={(event) => onInput(event.target.value)}
        />
        {error || hint ? (
          <p
            id={messageId}
            className={error ? "text-sm text-error-dark" : "text-sm text-text-sub-600"}
          >
            {error ?? hint}
          </p>
        ) : null}
        {isQrScanSupported() && !scanning ? (
          <Button type="button" emphasis="secondary" onClick={() => onScanningChange(true)}>
            {formatMessage({ id: "app.send.qr.scan" })}
          </Button>
        ) : null}
        {scanning ? (
          <QRScanner
            deposit={{ chainId, invalidMessage: invalidScanMessage }}
            onResult={onScan}
            onClose={() => onScanningChange(false)}
          />
        ) : null}
      </div>
      {saved ? (
        <details className="rounded-lg border border-stroke-soft-200 bg-bg-weak-50 px-4">
          <summary className="cursor-pointer py-3 text-sm font-medium text-text-strong-950">
            {guideTitle}
          </summary>
          <div className="space-y-3 pb-4">{guide}</div>
        </details>
      ) : null}
    </div>
  );
}
