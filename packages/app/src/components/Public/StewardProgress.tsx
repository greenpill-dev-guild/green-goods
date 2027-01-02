import { useId } from "react";
import { useIntl } from "react-intl";

export function StewardProgress({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (n: number) => void;
}) {
  const { formatMessage: t } = useIntl();
  const hint = useId();
  const start = t({ id: "public.cookies.startingPoint" });
  const goal = t({ id: "public.cookies.goal" });
  const unanswered = t({ id: "public.cookies.progressUnset" });
  // A range always has a numeric DOM value. Only an explicit gesture commits it,
  // including a tap at the midpoint where no native change event fires.
  return (
    <div className="grid gap-2 py-3">
      <div className="flex justify-between gap-6 font-medium text-text-strong-950">
        <span className="max-w-[45%]">{start}</span>
        <span className="max-w-[45%] text-right">{goal}</span>
      </div>
      <input
        type="range"
        className="steward-progress h-12 w-full cursor-pointer accent-primary-action focus-visible:outline-2 focus-visible:outline-primary-action"
        min={0}
        max={10}
        step={1}
        aria-label={t({ id: "public.cookies.progress" })}
        aria-describedby={hint}
        aria-valuetext={
          value === null ? unanswered : value === 0 ? start : value === 10 ? goal : undefined
        }
        data-unanswered={value === null || undefined}
        value={value ?? 5}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
        onPointerUp={(event) => {
          if (event.isPrimary && event.button === 0) onChange(event.currentTarget.valueAsNumber);
        }}
        onClick={(event) => {
          if (event.detail === 0) onChange(event.currentTarget.valueAsNumber);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onChange(event.currentTarget.valueAsNumber);
          }
        }}
      />
      <p className="text-center type-meta text-text-sub-600" id={hint} aria-live="polite">
        {value === null ? unanswered : t({ id: "public.cookies.progressSelected" })}
      </p>
    </div>
  );
}
