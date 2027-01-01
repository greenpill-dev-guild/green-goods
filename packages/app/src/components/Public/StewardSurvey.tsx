import { StoryRecorder } from "./StoryRecorder";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SurveyDraft } from "./stewardClaimStorage";
import { useIntl } from "react-intl";
import { AudioPlayer } from "@green-goods/shared/components/Audio/AudioPlayer";
import { Button } from "@green-goods/shared/components/Button";
import { DialogShell } from "@green-goods/shared/components/Dialog/DialogShell";
import type { SheetActionsProps } from "@green-goods/shared/components/Dialog/SheetActions";
import { Textarea, TextInput } from "@green-goods/shared/components/Form/ControlPrimitives";
import { isHash } from "viem";
import { useStepFocus } from "@green-goods/shared/hooks/utils/useStepFocus";
import {
  WEEKLY_STEWARD_PILOT,
  type StewardReflection,
} from "@green-goods/shared/public-contracts/steward-pilot";
import { StewardTriangle, type TrianglePoint } from "./StewardTriangle";
import { StewardProgress } from "./StewardProgress";

type Recording = NonNullable<SurveyDraft["recording"]>;
export type SurveyAnswers = Omit<StewardReflection, "nonce">;
export type ClaimStage =
  | "draft"
  | "checking"
  | "unavailable"
  | "saving"
  | "retry"
  | "saved"
  | "pending";
const pilot = WEEKLY_STEWARD_PILOT;

const steps = [
  { label: "public.cookies.week", prompt: "public.cookies.story" },
  { label: "public.cookies.priorities", prompt: "public.cookies.guidance" },
  { label: "public.cookies.topic", prompt: "public.cookies.focus" },
  { label: "public.cookies.season", prompt: "public.cookies.progress" },
];

const resultLabels = {
  pending: "public.cookies.confirmPayment",
  saved: "public.cookies.saved",
  retry: "public.cookies.retrySave",
  saving: "public.cookies.saving",
};

export function StewardSurvey({
  missingReference,
  releaseError,
  onUnsent,
  initial,
  onDraft,
  open,
  onOpenChange,
  stage,
  busy,
  disabled,
  claimError,
  onRetry,
  onClaim,
}: {
  initial: SurveyDraft | null;
  onDraft: (draft: SurveyDraft) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stage: ClaimStage;
  busy: boolean;
  disabled: boolean;
  claimError?: string;
  onRetry: (hash?: string) => void;
  missingReference: boolean;
  releaseError: boolean;
  onUnsent: () => void;
  onClaim: (answers: SurveyAnswers, file?: File) => void;
}) {
  const { formatMessage: t } = useIntl();
  const [manualHash, setManualHash] = useState("");
  // This owner stays mounted when the dialog portal closes or changes layout.
  const [step, setStep] = useState(initial?.step ?? 0);
  const heading = useStepFocus<HTMLHeadingElement>(step);
  useLayoutEffect(() => {
    const body = heading.current?.closest('[data-slot="body"]');
    if (body) body.scrollTop = 0;
  }, [heading, step, open]);
  const [mode, setMode] = useState<"voice" | "text">(initial?.mode ?? "voice");
  const [story, setStory] = useState(initial?.story ?? "");
  const [recording, setRecording] = useState<Recording | null>(initial?.recording ?? null);
  const [priorities, setPriorities] = useState<TrianglePoint | null>(initial?.priorities ?? null);
  const [topic, setTopic] = useState<TrianglePoint | null>(initial?.topic ?? null);
  const [progress, setProgress] = useState<number | null>(initial?.progress ?? null);
  const voice = mode === "voice";
  const hasStory = voice ? Boolean(recording) : Boolean(story.trim());
  const complete = [hasStory, Boolean(priorities), Boolean(topic), progress !== null];
  const last = step === steps.length - 1;
  const retry = stage === "retry" || stage === "pending";
  const hasDraft = retry || step > 0 || story.length > 0 || recording !== null || mode === "text";
  const result = stage === "saving" || retry || stage === "saved";
  const hadDraft = useRef(Boolean(initial));
  useEffect(() => {
    if (result) return;
    if (hasDraft || hadDraft.current)
      onDraft({ step, mode, story, recording, priorities, topic, progress });
    hadDraft.current = hasDraft;
  }, [result, hasDraft, onDraft, step, mode, story, recording, priorities, topic, progress]);
  function finish() {
    if (busy || disabled || !hasStory || !priorities || !topic || progress === null) return;
    const [communityNeeds, existingPlans, unexpectedChallenges] = priorities;
    const [connecting, practical, sharing] = topic;
    onClaim(
      {
        story: voice ? "" : story.trim(),
        audio: voice ? recording?.note : undefined,
        communityNeeds,
        existingPlans,
        unexpectedChallenges,
        connecting,
        practical,
        sharing,
        progress,
      },
      voice ? recording?.file : undefined
    );
  }
  const actions: SheetActionsProps = {
    layout: "steps",
    secondary:
      !result && step > 0
        ? { label: t({ id: "app.common.back" }), disabled: busy, onClick: () => setStep(step - 1) }
        : undefined,
    primary: result
      ? {
          label: t({ id: retry ? "app.common.retry" : "app.common.done" }),
          loading: busy,
          disabled:
            retry && (missingReference || Boolean(manualHash.trim())) && !isHash(manualHash.trim()),
          onClick: retry
            ? () => onRetry(manualHash.trim() || undefined)
            : () => onOpenChange(false),
        }
      : last
        ? {
            label: t({ id: "public.cookies.weeklyClaim" }, { amount: pilot.amount }),
            disabled: disabled || !complete.every(Boolean),
            loading: busy,
            onClick: finish,
          }
        : {
            label: t({ id: "app.common.next" }),
            disabled: !complete[step],
            onClick: () => setStep(step + 1),
          },
  };
  return (
    <>
      <Button
        type="button"
        className="w-full"
        disabled={disabled && !result && !hasDraft}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          onOpenChange(true);
        }}
      >
        {t({ id: hasDraft ? "public.cookies.resumeClaim" : "public.cookies.startClaim" })}
      </Button>
      <DialogShell
        open={open}
        onOpenChange={onOpenChange}
        preventClose={busy}
        title={t({ id: "public.cookies.claimTitle" }, { amount: pilot.amount })}
        description={
          !result ? (
            <span className="mt-2 grid gap-2">
              <span className="type-meta font-medium text-primary-on-surface" aria-live="polite">
                {t(
                  { id: "app.common.stepProgress" },
                  { current: step + 1, total: steps.length, label: t({ id: steps[step].label }) }
                )}
              </span>
              <span className="flex gap-1" aria-hidden="true">
                {steps.map(({ label }, index) => (
                  <span
                    key={label}
                    className={
                      "h-1 flex-1 rounded-full " +
                      (index <= step ? "bg-primary-action" : "bg-stroke-soft-200")
                    }
                  />
                ))}
              </span>
            </span>
          ) : undefined
        }
        size="lg"
        sheetSize="full"
        className="steward-claim-dialog ph-no-capture"
        actions={actions}
      >
        {result ? (
          <div className="grid gap-4">
            <p role="status" className="type-body leading-relaxed">
              {t({ id: resultLabels[stage] })}
            </p>
            {retry && (
              <>
                <label className="grid gap-2">
                  {t({ id: "public.cookies.recoverHash" })}
                  <TextInput
                    autoComplete="off"
                    value={manualHash}
                    onChange={(event) => setManualHash(event.target.value)}
                    placeholder="0x…"
                  />
                </label>
                {releaseError && <p role="alert">{t({ id: "public.cookies.releaseError" })}</p>}
                {missingReference && !disabled && (
                  <Button
                    type="button"
                    emphasis="secondary"
                    disabled={busy}
                    onClick={() => {
                      setManualHash("");
                      onUnsent();
                    }}
                  >
                    {t({ id: "public.cookies.unsent" })}
                  </Button>
                )}
              </>
            )}
          </div>
        ) : (
          <fieldset disabled={busy} className="grid min-w-0 gap-4 type-body text-text-sub-600">
            <legend className="sr-only">{t({ id: "public.cookies.week" })}</legend>
            <h3
              tabIndex={-1}
              ref={heading}
              className="scroll-mt-24 type-title-md font-semibold leading-snug text-text-strong-950 outline-none"
            >
              {t({ id: steps[step].prompt })}
            </h3>
            {step === 0 && (
              <>
                <p>{t({ id: "public.cookies.prompt" })}</p>
                <p className="type-meta leading-relaxed text-text-sub-600">
                  {t({ id: "public.cookies.privacy" })}
                </p>
                {voice ? (
                  recording ? (
                    <>
                      <AudioPlayer file={recording.file} compact />
                      <Button type="button" emphasis="secondary" onClick={() => setRecording(null)}>
                        {t({ id: "public.cookies.discard" })}
                      </Button>
                    </>
                  ) : (
                    <>
                      {open && <StoryRecorder onReady={setRecording} />}
                      <p className="text-center type-meta text-text-sub-600">
                        {t({ id: "public.cookies.limit" }, { seconds: pilot.recordingSeconds })}
                      </p>
                    </>
                  )
                ) : (
                  <label className="grid gap-2">
                    {t({ id: "public.cookies.typed" })}
                    <Textarea
                      surface="editorial"
                      rows={5}
                      maxLength={800}
                      required
                      value={story}
                      onChange={(event) => setStory(event.target.value)}
                    />
                  </label>
                )}
                <Button
                  type="button"
                  emphasis="tertiary"
                  onClick={() => setMode(voice ? "text" : "voice")}
                >
                  {t({ id: voice ? "public.cookies.typeInstead" : "public.cookies.useVoice" })}
                </Button>
              </>
            )}
            {step === 1 && (
              <>
                <p>{t({ id: "public.cookies.priorityExample" })}</p>
                <StewardTriangle
                  point={priorities}
                  onChange={setPriorities}
                  labels={[
                    t({ id: "public.cookies.communityNeeds" }),
                    t({ id: "public.cookies.existingPlans" }),
                    t({ id: "public.cookies.unexpectedChallenges" }),
                  ]}
                />
              </>
            )}
            {step === 2 && (
              <>
                <p>{t({ id: "public.cookies.focusExample" })}</p>
                <StewardTriangle
                  point={topic}
                  onChange={setTopic}
                  labels={[
                    t({ id: "public.cookies.connecting" }),
                    t({ id: "public.cookies.practical" }),
                    t({ id: "public.cookies.sharing" }),
                  ]}
                />
              </>
            )}
            {last && (
              <>
                <p>{t({ id: "public.cookies.progressHint" })}</p>
                <StewardProgress value={progress} onChange={setProgress} />
                <p className="type-meta leading-relaxed text-text-sub-600">
                  {t({ id: voice ? "public.cookies.sendVoice" : "public.cookies.sendText" })}
                </p>
                {stage === "unavailable" ? (
                  <p role="alert">{t({ id: "public.cookies.unavailable" })}</p>
                ) : (
                  claimError && (
                    <p role="alert" className="text-error-dark">
                      {claimError}
                    </p>
                  )
                )}
              </>
            )}
          </fieldset>
        )}
      </DialogShell>
    </>
  );
}
