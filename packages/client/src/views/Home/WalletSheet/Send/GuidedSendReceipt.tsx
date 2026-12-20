import { Button } from "@green-goods/shared/components/Button";
import { RiArrowRightUpLine, RiCheckboxCircleLine } from "@remixicon/react";

/** A confirmed guided send: what went out, what to do next, and its receipt. */
export function GuidedSendReceipt({
  title,
  nextStep,
  saved,
  receiptLabel,
  receiptUrl,
}: {
  title: string;
  nextStep: string;
  /** Said only when the address was kept for next time. */
  saved?: string;
  receiptLabel: string;
  receiptUrl: string;
}) {
  return (
    <>
      <div
        className="flex items-start gap-3 rounded-lg border border-stroke-soft-200 bg-bg-weak-50 p-4"
        role="status"
      >
        <RiCheckboxCircleLine className="size-5 shrink-0 text-primary-on-surface" aria-hidden />
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-text-strong-950">{title}</h3>
          <p className="text-sm text-text-sub-600">{nextStep}</p>
          {saved ? <p className="text-sm text-text-sub-600">{saved}</p> : null}
        </div>
      </div>
      <Button asChild emphasis="secondary" trailingIcon={<RiArrowRightUpLine aria-hidden />}>
        <a href={receiptUrl} target="_blank" rel="noopener noreferrer">
          {receiptLabel}
        </a>
      </Button>
    </>
  );
}
