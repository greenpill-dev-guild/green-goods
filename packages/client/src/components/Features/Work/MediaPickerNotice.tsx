import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import { useDocumentEvent, useWindowEvent } from "@green-goods/shared/hooks/utils/useEventListener";
import { track } from "@green-goods/shared/modules/app/posthog";
import {
  type PickerHandoffSurface,
  pickerHandoff,
} from "@green-goods/shared/modules/work/media-processing";
import { useEffect } from "react";
import { useIntl } from "react-intl";

/** Chrome marks a page it reloaded after discarding it; other browsers leave this undefined. */
function wasDiscarded(): boolean | null {
  if (typeof document === "undefined") return null;
  const discarded = (document as Document & { wasDiscarded?: boolean }).wasDiscarded;
  return typeof discarded === "boolean" ? discarded : null;
}

/**
 * Says so when the phone closed the app while one of the media step's pickers was open
 * (PRD-1012): the step's draft came back, but what was being picked did not. It also clears the
 * handoff when this page comes back to the front, since the app was not closed then. Renders
 * nothing.
 */
export function MediaPickerNotice({ surface }: { surface: PickerHandoffSurface }) {
  const { formatMessage } = useIntl();

  useEffect(() => {
    const lost = pickerHandoff.takeLost(surface);
    if (!lost) return;
    track(
      "media_picker_lost",
      {
        surface,
        source: lost.source,
        age_ms: lost.ageMs,
        was_discarded: wasDiscarded(),
        is_standalone:
          typeof window !== "undefined" &&
          window.matchMedia?.("(display-mode: standalone)").matches === true,
      },
      { includeSessionId: false }
    );
    toastService.info({
      title: formatMessage({
        id:
          lost.source === "camera"
            ? "app.garden.upload.lostPhotoTitle"
            : "app.garden.upload.lostFilesTitle",
      }),
      message: formatMessage({
        id:
          lost.source === "camera"
            ? "app.garden.upload.lostPhotoMessage"
            : "app.garden.upload.lostFilesMessage",
      }),
      context: "mediaUpload",
    });
  }, [formatMessage, surface]);

  useDocumentEvent("visibilitychange", () => {
    if (document.visibilityState === "visible") pickerHandoff.end();
  });
  // A page that unloads on purpose (a reload, leaving the app) was not closed by the phone, which
  // ends a page without this event.
  useWindowEvent("pagehide", () => pickerHandoff.end());

  return null;
}
