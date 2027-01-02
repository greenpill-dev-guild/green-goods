import { RiMicLine, RiStopFill } from "@remixicon/react";
import { useState } from "react";
import { useIntl } from "react-intl";
import { Button } from "@green-goods/shared/components/Button";
import { useAudioRecorder } from "@green-goods/shared/hooks/utils/useAudioRecorder";
import {
  WEEKLY_STEWARD_PILOT as pilot,
  describeStewardAudio,
} from "@green-goods/shared/public-contracts/steward-pilot";
import type { SurveyDraft } from "./stewardClaimStorage";
type Recording = NonNullable<SurveyDraft["recording"]>;
export function StoryRecorder({ onReady }: { onReady: (recording: Recording) => void }) {
  const { formatMessage: t } = useIntl();
  const [invalid, setInvalid] = useState(false);
  const [reading, setReading] = useState(false);
  const recorder = useAudioRecorder({
    maxDuration: pilot.recordingSeconds,
    allowMp4: true,
    // Closing stops the microphone. Keep the captured part in the same draft.
    completeOnUnmount: true,
    onRecordingComplete: async (file) => {
      setReading(true);
      try {
        if (file.size > pilot.recordingBytes) throw new Error();
        const note = describeStewardAudio(new Uint8Array(await file.arrayBuffer()));
        if (!note) throw new Error();
        onReady({ file, note });
      } catch {
        setInvalid(true);
      } finally {
        setReading(false);
      }
    },
  });
  return (
    <>
      {recorder.isRecording ? (
        <Button
          type="button"
          tone="danger"
          leadingIcon={<RiStopFill aria-hidden="true" />}
          onClick={recorder.stop}
        >
          {t({ id: "public.cookies.stop" })} · {recorder.elapsed}s
        </Button>
      ) : (
        <Button
          type="button"
          loading={reading || recorder.isRequesting}
          leadingIcon={<RiMicLine aria-hidden="true" />}
          onClick={() => {
            setInvalid(false);
            void recorder.start();
          }}
        >
          {t({ id: "public.cookies.record" })}
        </Button>
      )}
      {recorder.isRequesting && <p role="status">{t({ id: "public.cookies.permission" })}</p>}
      {(recorder.error || invalid) && (
        <p role="alert" className="text-error-dark">
          {t({ id: "public.cookies.micError" })}
        </p>
      )}
    </>
  );
}
