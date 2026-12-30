import { IconButton } from "@green-goods/shared/components/IconButton";
import { useAsyncSetup } from "@green-goods/shared/hooks/utils/useAsyncEffect";
import { useDocumentEvent, useWindowEvent } from "@green-goods/shared/hooks/utils/useEventListener";
import { logger } from "@green-goods/shared/modules/app/logger";
import { track } from "@green-goods/shared/modules/app/posthog";
import { mediaResourceManager } from "@green-goods/shared/modules/job-queue/media-resource-manager";
import { cn } from "@green-goods/shared/utils/styles/cn";
import {
  type CameraPermission,
  captureCameraFrame,
  classifyCameraError,
  openCameraStream,
  type PickerHandoffSurface,
  readCameraPermission,
  stopCameraStream,
  watchCameraPermission,
} from "@green-goods/shared/modules/work/media-processing";
import * as Dialog from "@radix-ui/react-dialog";
import { RiCloseLine } from "@remixicon/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useIntl } from "react-intl";
import {
  type CameraPhase,
  CameraPhaseNotice,
  CameraShootingBar,
  type TakenPhoto,
  viewerControl,
} from "./CameraOverlays";

/**
 * Marks the history entry the open camera adds. It copies the entry under it, router state
 * included, so going back lands on the same address and state with the camera closed.
 */
const CAMERA_HISTORY_MARK = "greenGoodsCameraOpen";
const isCameraEntry = () =>
  Boolean((window.history.state as Record<string, unknown> | null)?.[CAMERA_HISTORY_MARK]);

/**
 * Remembers, for this tab, that a camera prompt was dismissed. Safari then refuses the camera
 * unasked for as long as the page lives, in later openings too, while its setting still says Ask;
 * an app opened again starts a new session and is asked again. A camera that opens forgets it.
 */
const PROMPT_DISMISSED_KEY = "gg:camera-prompt-dismissed";
// Without session storage nothing is remembered, and a block shows the setting's steps.
const storageUnavailable = (error: unknown) =>
  logger.warn("[Camera] Session storage is unavailable for the dismissed prompt", { error });
function markPromptDismissed(): void {
  try {
    sessionStorage.setItem(PROMPT_DISMISSED_KEY, "1");
  } catch (error) {
    storageUnavailable(error);
  }
}
function forgetPromptDismissed(): void {
  try {
    sessionStorage.removeItem(PROMPT_DISMISSED_KEY);
  } catch (error) {
    storageUnavailable(error);
  }
}
function wasPromptDismissed(): boolean {
  try {
    return sessionStorage.getItem(PROMPT_DISMISSED_KEY) === "1";
  } catch (error) {
    storageUnavailable(error);
    return false;
  }
}

export interface CameraCaptureProps {
  open: boolean;
  surface: PickerHandoffSurface;
  /** How many more photos the step can hold; the shutter stops there. */
  maxPhotos?: number;
  /** Auto-close immediately after taking the photo on single-photo quick-log actions. */
  autoCloseOnSingleCapture?: boolean;
  /** Closes the camera; the photos taken are handed over first, through `onDone`. */
  onClose: () => void;
  /** The photos taken, once; empty when the camera closed without one. */
  onDone: (files: File[]) => void;
  /** Hands the capture to the phone's own camera app, when the camera here cannot start. */
  onUsePhoneCamera: () => void;
}

/**
 * The in-app camera (PRD-1012): a full-screen viewfinder in the photo viewer's dialect, so Green
 * Goods stays in front while the camera is open and Android has no reason to close it. A camera
 * the site may use opens straight into the preview; otherwise opening it asks. Each press of the
 * shutter adds a photo to the strip, and leaving keeps every photo taken. When the browser will
 * not ask again, or no camera starts, it says how to fix that and offers the phone's camera.
 */
export function CameraCapture({
  open,
  surface,
  maxPhotos = Number.POSITIVE_INFINITY,
  autoCloseOnSingleCapture = false,
  onClose,
  onDone,
  onUsePhoneCamera,
}: CameraCaptureProps) {
  const { formatMessage } = useIntl();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const flashRef = useRef<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<CameraPhase>("opening");
  const [attempt, setAttempt] = useState(0);
  const [photos, setPhotos] = useState<TakenPhoto[]>([]);
  // The photos as of now, for leaving right after a shutter press, before the next render.
  const photosRef = useRef<TakenPhoto[]>([]);
  const replacePhotos = (next: TakenPhoto[]) => {
    photosRef.current = next;
    setPhotos(next);
  };
  // A photo still being saved; leaving waits for it so it is handed over, not dropped.
  const pendingCaptureRef = useRef<Promise<void> | null>(null);
  // The thumbnails' blob URLs, tracked per camera and revoked when a photo is removed, when the
  // camera closes, and when it leaves the page some other way, such as the back button.
  const thumbnailTrackingId = `camera-capture-${useId()}`;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      mediaResourceManager.cleanupUrls(thumbnailTrackingId);
    };
  }, [thumbnailTrackingId]);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureFailed, setCaptureFailed] = useState(false);
  const atLimit = photos.length >= maxPhotos;

  // Each reason is reported once per opening, however often a return to the app retries it.
  const reportedRef = useRef<string | null>(null);
  // True once the camera prompt has been closed without an answer in this opening.
  const declinedRef = useRef(false);
  // Blocked after a prompt was dismissed in this tab, however the browser then reports it
  // (Safari's permission reads "denied" once it refuses unasked): the setting was never changed,
  // so this block gets its own steps.
  const [blockedAfterDismissal, setBlockedAfterDismissal] = useState(false);
  const fail = useCallback(
    (next: "blocked" | "declined" | "unavailable" | "stopped", reason: string, error?: unknown) => {
      if (reportedRef.current !== reason) {
        reportedRef.current = reason;
        logger.warn("[Camera] The in-app camera could not start", { reason, error });
        track("media_camera_failed", { surface, reason }, { includeSessionId: false });
      }
      setBlockedAfterDismissal(next === "blocked" && wasPromptDismissed());
      setPhase(next);
    },
    [surface]
  );

  // The stream and the preview can be ready in either order; whichever comes second joins them.
  // After a decline the preview mounts only once the camera is on, so the join can come from the
  // preview's own ref and has to handle a failure itself.
  const attachPreview = useCallback(
    (video: HTMLVideoElement | null) => {
      videoRef.current = video;
      const stream = streamRef.current;
      if (!video || !stream || video.srcObject === stream) return;
      try {
        video.srcObject = stream;
      } catch (error) {
        // A preview that cannot show the stream must not leave the camera on behind it.
        streamRef.current = null;
        stopCameraStream(stream);
        return fail("unavailable", "preview", error);
      }
      void video.play().catch(() => undefined);
    },
    [fail]
  );

  // The camera runs only while open, and goes off the moment it closes. Try Again runs it again.
  useAsyncSetup(
    async (signal) => {
      if (!open) return;
      setCaptureFailed(false);
      const permission: CameraPermission = await readCameraPermission();
      if (signal.aborted) return;
      // The browser will not ask again, so opening the camera would only be refused.
      if (permission === "denied") return fail("blocked", "denied");
      // After a decline the screen in view stays while the browser answers: Safari refuses at once,
      // and that screen already says to choose Allow, so the prompt hint would only flash.
      if (!declinedRef.current) setPhase(permission === "prompt" ? "asking" : "opening");

      let stream: MediaStream;
      try {
        stream = await openCameraStream();
      } catch (error) {
        if (signal.aborted) return;
        if (classifyCameraError(error) === "unavailable")
          return fail("unavailable", "unavailable", error);
        // A prompt closed without an answer can be asked again; only a refusal the browser keeps
        // needs the setting.
        const asked = await readCameraPermission();
        if (signal.aborted) return;
        if (asked !== "prompt") return fail("blocked", "denied", error);
        // Refused again in the same opening, often with no prompt at all: Safari keeps a Cancel
        // for the rest of the page's life, and Chrome stops asking after a few dismissals. Another
        // Try Again would only be refused, so this gets the steps and the phone's camera.
        if (declinedRef.current) return fail("blocked", "dismissed_again", error);
        declinedRef.current = true;
        markPromptDismissed();
        return fail("declined", "dismissed", error);
      }
      if (signal.aborted) return stopCameraStream(stream);
      streamRef.current = stream;
      // Allowed after all: a later refusal is a first one again, and a later block (a Deny set in
      // Settings, say) is about the setting, not an old dismissal.
      declinedRef.current = false;
      forgetPromptDismissed();
      // A camera that stops by itself (unplugged, or taken by another app) says so instead of
      // leaving the last picture frozen. Stopping it here does not count: that fires no `ended`.
      for (const track of stream.getVideoTracks()) {
        track.addEventListener("ended", () => fail("stopped", "ended"), { once: true });
      }
      attachPreview(videoRef.current);
      // The preview could not take the stream, which is already off.
      if (streamRef.current !== stream) return;
      // The viewfinder goes live with the preview's first picture (onLoadedData), not before:
      // a photo taken earlier would have nothing in it.
      setPhase("opening");
      return () => {
        streamRef.current = null;
        stopCameraStream(stream);
        if (videoRef.current) videoRef.current.srcObject = null;
      };
    },
    [open, attempt]
  );

  // A camera that could not open is tried again, with no press of Try Again, when the person turns
  // it on in settings while this page waits, and whenever they come back to the app. After a
  // dismissed prompt only the settings change counts: coming back would ask again unasked, and
  // Chrome blocks the camera for a while after a few dismissals.
  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const canResume = open && (phase === "blocked" || phase === "unavailable" || phase === "stopped");
  useAsyncSetup(async () => {
    if (!canResume) return;
    return watchCameraPermission((state) => {
      if (state !== "denied") retry();
    });
  }, [canResume, retry]);
  useDocumentEvent("visibilitychange", () => {
    if (
      canResume &&
      !declinedRef.current &&
      !blockedAfterDismissal &&
      document.visibilityState === "visible"
    ) {
      retry();
    }
  });

  // Android's back gesture closes the camera, as the phone's own camera app does, and keeps every
  // photo taken. Without this, back left the page and the photos in the strip with it.
  const closingRef = useRef(false);
  // True while this camera's open history entry is its own, not one a reload restored.
  const ownsEntryRef = useRef(false);
  useEffect(() => {
    if (!open) return;
    closingRef.current = false;
    ownsEntryRef.current = true;
    // StrictMode runs this twice; the second run finds the entry already there.
    if (!isCameraEntry()) {
      window.history.pushState(
        { ...(window.history.state ?? {}), [CAMERA_HISTORY_MARK]: true },
        ""
      );
    }
  }, [open]);
  // A camera taken off the page while open, with the page still there (the step it sits in goes
  // away), takes its history entry with it, so Back does not stop on the same page first. Leaving
  // by back has already left the entry. A navigation while open is not covered: the new page's
  // entry is already on top by then, and the camera's stays under it.
  useEffect(
    () => () => {
      if (ownsEntryRef.current && !closingRef.current && isCameraEntry()) window.history.back();
    },
    []
  );
  useWindowEvent("popstate", () => {
    if (open && !closingRef.current && !isCameraEntry()) void finish();
  });

  /**
   * Leaving keeps every photo taken, including one still being saved: they go to the step, once
   * however many ways leaving is pressed, and the camera resets. Leaving any way but back also
   * takes the camera's history entry away. Handing over to the phone's camera hands over nothing,
   * since that is no cancel and the phone's camera brings its own photo.
   */
  const finish = async ({ handingOver = false } = {}) => {
    if (closingRef.current) return;
    closingRef.current = true;
    ownsEntryRef.current = false;
    if (isCameraEntry()) window.history.back();
    if (pendingCaptureRef.current) await pendingCaptureRef.current;
    const files = photosRef.current.map((photo) => photo.file);
    reportedRef.current = null;
    declinedRef.current = false;
    mediaResourceManager.cleanupUrls(thumbnailTrackingId);
    replacePhotos([]);
    setPhase("opening");
    onClose();
    if (files.length > 0 || !handingOver) onDone(files);
  };

  const capture = async (video: HTMLVideoElement) => {
    let captured = false;
    try {
      const file = await captureCameraFrame(video);
      // A camera that left the page meanwhile has no strip to add to, nor thumbnails to revoke.
      if (!mountedRef.current) return;
      const url = mediaResourceManager.createUrl(file, thumbnailTrackingId);
      replacePhotos([...photosRef.current, { file, url }]);
      captured = true;
      if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        flashRef.current?.animate([{ opacity: 0.6 }, { opacity: 0 }], { duration: 180 });
      }
    } catch (error) {
      logger.warn("[Camera] The photo could not be taken", { error });
      track("media_camera_failed", { surface, reason: "capture" }, { includeSessionId: false });
      setCaptureFailed(true);
    } finally {
      pendingCaptureRef.current = null;
      setIsCapturing(false);
    }
    // Single-photo quick-log actions return to Media immediately without an extra Done tap.
    if (captured && autoCloseOnSingleCapture && maxPhotos === 1 && mountedRef.current) {
      void finish();
    }
  };

  const takePhoto = () => {
    const video = videoRef.current;
    if (!video || phase !== "live" || pendingCaptureRef.current || atLimit) return;
    setIsCapturing(true);
    setCaptureFailed(false);
    pendingCaptureRef.current = capture(video);
  };

  const removePhoto = (photo: TakenPhoto) => {
    mediaResourceManager.cleanupUrl(photo.url);
    replacePhotos(photosRef.current.filter((item) => item !== photo));
  };

  const showsViewfinder = phase === "opening" || phase === "asking" || phase === "live";

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) void finish();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          className="fixed inset-0 z-modal"
          style={{ backgroundColor: "var(--color-scrim-obscure)" }}
        />
        <Dialog.Content
          data-testid="camera-capture"
          aria-describedby={undefined}
          // Full screen, so nothing lies outside it: only close, Done or Escape leave, and each
          // keeps the photos taken.
          onFocusOutside={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          className="fixed inset-0 z-modal flex justify-center pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,var(--safe-area-bottom))] px-4 focus:outline-none"
        >
          <Dialog.Title className="sr-only">
            {formatMessage({ id: "app.garden.camera.title" })}
          </Dialog.Title>
          <div className="relative h-full w-full max-w-3xl overflow-hidden rounded-[var(--radius-lg)] border border-static-white/10 bg-static-black">
            {showsViewfinder ? (
              // biome-ignore lint/a11y/useMediaCaption: a live camera preview has no caption track
              <video
                ref={attachPreview}
                aria-label={formatMessage({ id: "app.garden.camera.preview" })}
                className="absolute inset-0 h-full w-full object-cover"
                muted
                playsInline
                onLoadedData={() =>
                  setPhase((current) =>
                    current === "opening" || current === "asking" ? "live" : current
                  )
                }
              />
            ) : null}
            <div
              ref={flashRef}
              className="pointer-events-none absolute inset-0 bg-static-white opacity-0"
            />
            <CameraPhaseNotice
              phase={phase}
              onUsePhoneCamera={() => {
                // Nothing is being saved here, so this finishes at once, inside the press, as the
                // phone's camera needs.
                void finish({ handingOver: true });
                onUsePhoneCamera();
              }}
              surface={surface}
              onTryAgain={retry}
              blockedAfterDismissal={phase === "blocked" && blockedAfterDismissal}
              holdsPhotos={photos.length > 0}
            />

            {/* Top bar: how many photos so far, and the way out (which keeps them). */}
            {/* Over the live picture the bar fades into it; over a notice it is the frame's own
                black, so a notice that scrolls passes under the close button cleanly. */}
            <div
              className={cn(
                "absolute inset-x-0 top-0 flex items-center justify-between p-4",
                showsViewfinder
                  ? "bg-gradient-to-b from-static-black/55 to-transparent"
                  : "bg-static-black"
              )}
            >
              <span role="status" className="type-label text-static-white">
                {photos.length > 0
                  ? formatMessage({ id: "app.garden.camera.count" }, { count: photos.length })
                  : null}
              </span>
              <IconButton
                type="button"
                emphasis="secondary"
                className={viewerControl}
                aria-label={formatMessage({ id: "app.common.close" })}
                icon={<RiCloseLine className="h-6 w-6" aria-hidden="true" />}
                onClick={() => void finish()}
              />
            </div>

            {showsViewfinder ? (
              <CameraShootingBar
                photos={photos}
                note={captureFailed ? "captureFailed" : atLimit ? "atLimit" : null}
                canShoot={phase === "live" && !atLimit}
                isCapturing={isCapturing}
                onShoot={takePhoto}
                onRemove={removePhoto}
                onDone={() => void finish()}
              />
            ) : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
