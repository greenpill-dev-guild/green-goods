import { Button } from "@green-goods/shared/components/Button";
import { IconButton } from "@green-goods/shared/components/IconButton";
import { track } from "@green-goods/shared/modules/app/posthog";
import {
  askForCameraWith,
  isUserMediaElementSupported,
  type PickerHandoffSurface,
} from "@green-goods/shared/modules/work/media-processing";
import { cn } from "@green-goods/shared/utils/styles/cn";
import {
  RiCameraLine,
  RiCameraOffLine,
  RiCloseLine,
  RiErrorWarningLine,
  RiLoader4Line,
} from "@remixicon/react";
import { createElement, type ReactNode, useEffect, useRef } from "react";
import { useIntl } from "react-intl";

/**
 * What the viewfinder shows: `opening` while a camera this site may already use starts, `asking`
 * while the browser asks for it, `live` once the preview has a picture, `declined` when the
 * prompt closed without an answer and can ask again, `blocked` when the browser will not ask
 * again, `unavailable` when no camera could start, and `stopped` when it stopped by itself.
 */
export type CameraPhase =
  | "opening"
  | "asking"
  | "live"
  | "declined"
  | "blocked"
  | "unavailable"
  | "stopped";

/** Each notice's icon and copy, for the phases that say why there is no picture. */
const NOTICES = {
  declined: {
    Icon: RiCameraLine,
    title: "app.garden.camera.declinedTitle",
    body: "app.garden.camera.declinedBody",
  },
  blocked: {
    Icon: RiCameraOffLine,
    title: "app.garden.camera.blockedTitle",
    body: "app.garden.camera.blockedBody",
  },
  unavailable: {
    Icon: RiErrorWarningLine,
    title: "app.garden.camera.unavailableTitle",
    body: "app.garden.camera.unavailableBody",
  },
  stopped: {
    Icon: RiErrorWarningLine,
    title: "app.garden.camera.stoppedTitle",
    body: "app.garden.camera.stoppedBody",
  },
} as const;

export interface TakenPhoto {
  file: File;
  url: string;
}

/** The photo viewer's round controls over the dark frame (ImagePreviewDialog, app variant). */
export const viewerControl =
  "border-static-white/25 bg-static-white/12 text-static-white hover:bg-static-white/22";

/**
 * A centred message over the dark frame: asking for access, or why the camera cannot open. It
 * starts below the close button and scrolls when a small phone cannot hold all of it.
 */
function CameraNotice({
  icon,
  title,
  body,
  steps,
  children,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  steps?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="absolute inset-0 overflow-y-auto overscroll-contain px-6 pt-20 pb-6">
      <div className="mx-auto flex min-h-full w-full max-w-sm flex-col items-center justify-center gap-3 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-static-white/12 text-static-white">
          {icon}
        </span>
        <h2 className="type-title-md text-static-white">{title}</h2>
        <p className="type-body text-static-white/72">{body}</p>
        {steps}
        {children ? <div className="mt-3 flex w-full flex-col gap-2">{children}</div> : null}
      </div>
    </div>
  );
}

/** The device whose settings the blocked camera's steps name. */
type SettingsDevice = "android" | "ios" | "desktop";

function settingsDevice(): SettingsDevice {
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/android/i.test(agent)) return "android";
  // iPadOS reports a Mac; its touch screen gives it away.
  if (/iphone|ipad|ipod/i.test(agent) || (/macintosh/i.test(agent) && navigator.maxTouchPoints > 1))
    return "ios";
  return "desktop";
}

const SETTINGS_STEP_IDS: Record<SettingsDevice, readonly string[]> = {
  android: [
    "app.garden.camera.steps.android.site",
    "app.garden.camera.steps.android.allow",
    "app.garden.camera.steps.android.phone",
  ],
  ios: ["app.garden.camera.steps.ios.open", "app.garden.camera.steps.ios.allow"],
  desktop: ["app.garden.camera.steps.desktop.open", "app.garden.camera.steps.desktop.allow"],
};

/** Opened from the Home Screen, not in a browser tab. iOS reports it on `navigator.standalone`. */
function isInstalledApp(): boolean {
  if (typeof window === "undefined") return false;
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.("(display-mode: standalone)").matches === true
  );
}

/**
 * An iPhone keeps a dismissed prompt's refusal until the page loads again, while its Safari setting
 * still says Ask, so the way back is to reopen the installed app, or to reload the page in a tab.
 */
const IOS_AFTER_DISMISSAL_STEP_IDS = {
  installed: ["app.garden.camera.steps.ios.reopen", "app.garden.camera.steps.ios.reopenAllow"],
  tab: ["app.garden.camera.steps.ios.reload", "app.garden.camera.steps.ios.reopenAllow"],
} as const;

/**
 * Where this device keeps the camera setting, as numbered rows whose number sits in the same
 * round chip as the notice's icon, then that the camera opens on return. After a dismissed prompt
 * an iPhone gets the steps to reload instead, with the setting as a fallback; and since coming
 * back does not retry then, no device promises that the camera opens by itself. Reloading drops
 * the photos the camera still holds, so with any taken, closing the camera (which keeps them)
 * comes first.
 */
function SettingsSteps({
  afterDismissal,
  holdsPhotos,
}: {
  afterDismissal: boolean;
  holdsPhotos: boolean;
}) {
  const { formatMessage } = useIntl();
  const site = typeof window === "undefined" ? "" : window.location.hostname;
  const device = settingsDevice();
  const reload = afterDismissal && device === "ios";
  const stepIds: readonly string[] = reload
    ? [
        ...(holdsPhotos ? ["app.garden.camera.steps.ios.keepPhotos"] : []),
        ...IOS_AFTER_DISMISSAL_STEP_IDS[isInstalledApp() ? "installed" : "tab"],
      ]
    : SETTINGS_STEP_IDS[device];
  const footnoteId = reload
    ? "app.garden.camera.steps.ios.stillOff"
    : afterDismissal
      ? null
      : "app.garden.camera.steps.resume";
  return (
    <div className="mt-2 flex w-full flex-col gap-3">
      <ol className="flex flex-col gap-3 text-left">
        {stepIds.map((id, index) => (
          <li key={id} className="flex gap-3">
            <span
              aria-hidden="true"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-static-white/12 type-label-sm text-static-white"
            >
              {index + 1}
            </span>
            <span className="type-body text-static-white/90">
              {formatMessage({ id }, { site })}
            </span>
          </li>
        ))}
      </ol>
      {footnoteId ? (
        <p className="type-meta text-static-white/72">{formatMessage({ id: footnoteId })}</p>
      ) : null}
    </div>
  );
}

/**
 * Chrome's own Turn On button (`<usermedia>`): pressed after the camera was blocked, it lets the
 * person allow it again without leaving the page. Chrome draws its label; it is dressed here as
 * the main action.
 */
function TurnOnCamera({
  surface,
  onAllowed,
}: {
  surface: PickerHandoffSurface;
  onAllowed: () => void;
}) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const report = (outcome: string) =>
      track("media_camera_turn_on", { surface, outcome }, { includeSessionId: false });
    return askForCameraWith(ref.current, {
      onAllowed: () => {
        report("allowed");
        onAllowed();
      },
      onRefused: report,
    });
  }, [surface, onAllowed]);
  return createElement("usermedia", {
    ref,
    "data-testid": "camera-turn-on",
    className:
      "min-h-12 w-full rounded-[var(--radius-lg)] bg-[rgb(var(--primary-action))] px-5 font-medium text-[rgb(var(--primary-action-foreground))] [font-size:var(--gg-label-md)] opacity-100",
  });
}

/**
 * What lies over the frame before the preview is live: a spinner while the camera starts, the
 * line beside the browser's own prompt, or why the camera cannot open. A blocked camera offers
 * Chrome's Turn On button where there is one, and otherwise this device's steps to the setting;
 * the phone's camera is always a way on.
 */
export function CameraPhaseNotice({
  phase,
  surface,
  onUsePhoneCamera,
  onTryAgain,
  blockedAfterDismissal = false,
  holdsPhotos = false,
}: {
  phase: CameraPhase;
  surface: PickerHandoffSurface;
  /** Blocked after a prompt was dismissed in this tab: the setting itself was never changed. */
  blockedAfterDismissal?: boolean;
  /** Photos taken in this opening that the camera has not handed over yet. */
  holdsPhotos?: boolean;
  onUsePhoneCamera: () => void;
  /** Opens the camera again; also what Chrome's Turn On button does once allowed. */
  onTryAgain: () => void;
}) {
  const { formatMessage } = useIntl();
  if (phase === "live") return null;
  if (phase === "opening") {
    return (
      <div role="status" className="absolute inset-0 flex items-center justify-center">
        <RiLoader4Line className="h-6 w-6 animate-spin text-static-white/72" aria-hidden="true" />
        <span className="sr-only">{formatMessage({ id: "app.garden.camera.starting" })}</span>
      </div>
    );
  }
  if (phase === "asking") {
    return (
      <CameraNotice
        icon={<RiCameraLine className="h-6 w-6" aria-hidden="true" />}
        title={formatMessage({ id: "app.garden.camera.askingTitle" })}
        body={formatMessage({ id: "app.garden.camera.askingBody" })}
      />
    );
  }
  const { Icon, title, body } = NOTICES[phase];
  const blocked = phase === "blocked";
  const turnOn = blocked && isUserMediaElementSupported();
  // Asking again or starting again is the way on when it can work; otherwise the phone's camera.
  const tryAgainFirst = phase === "declined" || phase === "stopped";
  const phoneCameraButton = (
    <Button
      key="phone"
      type="button"
      emphasis={turnOn || tryAgainFirst ? "secondary" : "primary"}
      size="lg"
      className={turnOn || tryAgainFirst ? viewerControl : undefined}
      onClick={onUsePhoneCamera}
    >
      {formatMessage({ id: "app.garden.camera.usePhoneCamera" })}
    </Button>
  );
  const tryAgainButton = turnOn ? null : (
    <Button
      key="again"
      type="button"
      emphasis={tryAgainFirst ? "primary" : "secondary"}
      size="lg"
      className={tryAgainFirst ? undefined : viewerControl}
      onClick={onTryAgain}
    >
      {formatMessage({ id: "app.common.tryAgain" })}
    </Button>
  );
  return (
    <CameraNotice
      icon={<Icon className="h-6 w-6" aria-hidden="true" />}
      title={formatMessage({ id: title })}
      body={formatMessage({ id: body })}
      steps={
        blocked && !turnOn ? (
          <SettingsSteps afterDismissal={blockedAfterDismissal} holdsPhotos={holdsPhotos} />
        ) : null
      }
    >
      {turnOn ? <TurnOnCamera surface={surface} onAllowed={onTryAgain} /> : null}
      {tryAgainFirst ? [tryAgainButton, phoneCameraButton] : [phoneCameraButton, tryAgainButton]}
    </CameraNotice>
  );
}

/**
 * The bottom of the viewfinder: the photos taken so far, each with its remove, a line when a
 * photo did not save or the step is full, the shutter, and Done once there is a photo to keep.
 */
export function CameraShootingBar({
  photos,
  note,
  canShoot,
  isCapturing,
  onShoot,
  onRemove,
  onDone,
}: {
  photos: readonly TakenPhoto[];
  note: "captureFailed" | "atLimit" | null;
  canShoot: boolean;
  isCapturing: boolean;
  onShoot: () => void;
  onRemove: (photo: TakenPhoto) => void;
  onDone: () => void;
}) {
  const { formatMessage } = useIntl();
  return (
    <div className="absolute inset-x-0 bottom-0 flex flex-col gap-3 bg-gradient-to-t from-static-black/55 to-transparent p-4 pt-10">
      {photos.length > 0 ? (
        <ul className="flex gap-2 overflow-x-auto pt-2">
          {photos.map((photo, index) => (
            <li key={photo.url} className="relative shrink-0">
              <img
                src={photo.url}
                alt={formatMessage({ id: "app.garden.camera.thumbnail" }, { index: index + 1 })}
                className="h-14 w-14 rounded-[var(--radius-md)] border-2 border-static-white/30 object-cover"
              />
              <IconButton
                type="button"
                size="compact"
                emphasis="secondary"
                className={cn("absolute -right-2 -top-2", viewerControl, "bg-static-black/60")}
                aria-label={formatMessage(
                  { id: "app.garden.camera.removePhoto" },
                  { index: index + 1 }
                )}
                icon={<RiCloseLine className="h-4 w-4" aria-hidden="true" />}
                onClick={() => onRemove(photo)}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {note ? (
        <p role="status" className="text-center type-body text-static-white/90">
          {formatMessage({
            id:
              note === "atLimit" ? "app.garden.camera.atLimit" : "app.garden.camera.captureFailed",
          })}
        </p>
      ) : null}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center">
        <span />
        <button
          type="button"
          data-pressable="fab"
          aria-label={formatMessage({ id: "app.garden.camera.take" })}
          aria-busy={isCapturing || undefined}
          disabled={!canShoot || isCapturing}
          onClick={onShoot}
          className="flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-full border-4 border-static-white transition-transform active:scale-95 disabled:opacity-40 motion-reduce:transition-none"
        >
          <span className="h-14 w-14 rounded-full bg-static-white" />
        </button>
        {photos.length > 0 ? (
          <Button type="button" emphasis="primary" className="justify-self-end" onClick={onDone}>
            {formatMessage({ id: "app.common.done" })}
          </Button>
        ) : (
          <span />
        )}
      </div>
    </div>
  );
}
