import { Button } from "@green-goods/shared/components/Button";
import { WEEKLY_STEWARD_PILOT } from "@green-goods/shared/public-contracts/steward-pilot";
import { useId, type KeyboardEvent, type PointerEvent } from "react";
import { useIntl } from "react-intl";

// Top, bottom left, bottom right.
export type TrianglePoint = readonly [number, number, number];

const total = WEEKLY_STEWARD_PILOT.triangleTotal;
const third = total / 3;
const equal: TrianglePoint = [third, third, third];
const corners: TrianglePoint[] = [
  [total, 0, 0],
  [0, total, 0],
  [0, 0, total],
];

function pointAt(x: number, y: number): TrianglePoint {
  // Aim near the intersection of the three medians to snap to exact thirds.
  if (Math.hypot(x - 144, y - 110) <= 14) return equal;
  const top = Math.max(0, Math.min(total, Math.round(((160 - y) * total) / 150)));
  const right = Math.max(0, Math.min(total - top, Math.round(((x - 18) * total) / 252 - top / 2)));
  return [top, total - top - right, right];
}

export function StewardTriangle({
  labels,
  point,
  onChange,
}: {
  labels: readonly [string, string, string];
  point: TrianglePoint | null;
  onChange: (point: TrianglePoint) => void;
}) {
  const { formatMessage: t } = useIntl();
  const hint = useId();
  const value = point ?? equal;
  const evenlySplit = point?.every((n) => n === third) ?? false;
  const [top, left, right] = value;
  const x = 18 + (252 * (right + top / 2)) / total;
  const y = 160 - (150 * top) / total;

  function place(event: PointerEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    onChange(
      pointAt(
        ((event.clientX - rect.left) * 288) / rect.width,
        ((event.clientY - rect.top) * 172) / rect.height
      )
    );
  }
  function move(event: KeyboardEvent<HTMLButtonElement>) {
    const next: Record<string, TrianglePoint> = {
      ArrowLeft:
        right > 0 ? [top, left + 1, right - 1] : top > 0 ? [top - 1, left + 1, right] : value,
      ArrowRight:
        left > 0 ? [top, left - 1, right + 1] : top > 0 ? [top - 1, left, right + 1] : value,
      ArrowUp:
        top === total
          ? value
          : left > right
            ? [top + 1, left - 1, right]
            : [top + 1, left, right - 1],
      ArrowDown:
        top === 0 ? value : left > right ? [top - 1, left, right + 1] : [top - 1, left + 1, right],
    };
    const target = next[event.key];
    if (!target) return;
    event.preventDefault();
    onChange(target);
  }

  const label = (i: number) => (
    <Button
      type="button"
      emphasis="tertiary"
      size="sm"
      className={
        "min-w-0 whitespace-normal px-1 " +
        (i === 1
          ? "w-full max-w-28 justify-self-start"
          : i === 2
            ? "w-full max-w-28 justify-self-end"
            : "")
      }
      aria-pressed={point?.[i] === total}
      onClick={() => onChange(corners[i])}
    >
      {labels[i]}
    </Button>
  );
  return (
    <div className="grid min-w-0 gap-2">
      <p className="text-text-sub-600">{t({ id: "public.cookies.triangleTip" })}</p>
      <div className="mx-auto grid w-full max-w-[22rem] grid-cols-2">
        <div className="col-span-2 text-center">{label(0)}</div>
        <button
          type="button"
          data-pressable="media"
          className="col-span-2 mx-auto block aspect-[288/172] w-full max-w-72 touch-none cursor-crosshair rounded-lg focus-visible:outline-2"
          aria-label={t({ id: "public.cookies.place" })}
          aria-describedby={hint}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            place(event);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) place(event);
          }}
          onKeyDown={move}
          onClick={(event) => {
            if (event.detail === 0) onChange(equal);
          }}
        >
          <svg
            className="block w-full text-primary-on-surface"
            viewBox="0 0 288 172"
            aria-hidden="true"
          >
            <path
              d="M144 10 18 160H270Z"
              fill="currentColor"
              fillOpacity=".07"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <path
              d="M144 10V160M18 160 207 85M270 160 81 85"
              fill="none"
              stroke="currentColor"
              strokeOpacity=".35"
              strokeDasharray="3 4"
            />
            {[
              [144, 10],
              [18, 160],
              [270, 160],
            ].map(([cx, cy]) => (
              <circle key={cx} cx={cx} cy={cy} r="4" fill="currentColor" />
            ))}
            <circle cx="144" cy="110" r="7" fill="none" stroke="currentColor" strokeOpacity=".55" />
            <circle cx="144" cy="110" r="2" fill="currentColor" />
            {point && (
              <circle
                cx={x}
                cy={y}
                r="9"
                fill="currentColor"
                className="stroke-bg-white-0"
                strokeWidth="3"
              />
            )}
          </svg>
        </button>
        {label(1)}
        {label(2)}
        <Button
          type="button"
          emphasis={evenlySplit ? "primary" : "secondary"}
          size="sm"
          className="col-span-2 justify-self-center"
          aria-pressed={evenlySplit}
          onClick={() => onChange(equal)}
        >
          {t({ id: "public.cookies.equalMix" })}
        </Button>
      </div>
      <span id={hint} className="sr-only">
        {t({ id: "public.cookies.arrows" })}
      </span>
      <p aria-live="polite" className="sr-only">
        {evenlySplit
          ? t({ id: "public.cookies.equalMix" })
          : point
            ? labels
                .map((name, i) => name + " " + Math.round((point[i] * 100) / total) + "%")
                .join(" · ")
            : t({ id: "public.cookies.unanswered" })}
      </p>
    </div>
  );
}
