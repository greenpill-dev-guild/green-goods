/**
 * Taking a photo inside the app. Handing a capture to the phone's camera app puts the installed
 * app in the background, where Android can close it and the photo never comes back (PRD-1012).
 * A live preview in the page keeps the app in front, so the photo arrives in the same page.
 */

/** Big enough for the 2048px the photo is compressed to, and no bigger, to keep memory low. */
const IN_APP_CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: { ideal: "environment" },
    width: { ideal: 2048 },
    height: { ideal: 1536 },
  },
};

const CAMERA_JPEG_QUALITY = 0.92;

/** Why the in-app camera could not start: denied permission, or no camera it could open. */
export type CameraStartFailure = "denied" | "unavailable";

export function isInAppCameraSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof document !== "undefined"
  );
}

export function classifyCameraError(error: unknown): CameraStartFailure {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  return name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable";
}

/**
 * Whether this site may use the camera, read without asking: `granted` opens straight into the
 * preview, `prompt` means opening it asks, `denied` means the browser will not ask again. A
 * browser that cannot say gives `unknown`, and opening the camera finds out.
 */
export type CameraPermission = "granted" | "prompt" | "denied" | "unknown";

export async function readCameraPermission(): Promise<CameraPermission> {
  try {
    const status = await navigator.permissions?.query({ name: "camera" as PermissionName });
    const state = status?.state;
    return state === "granted" || state === "prompt" || state === "denied" ? state : "unknown";
  } catch {
    // Firefox and older Safari do not know the camera permission by name.
    return "unknown";
  }
}

/**
 * Calls `onChange` whenever the site's camera permission changes, as when the person turns the
 * camera on in settings while this page waits. Resolves to the cleanup; a browser that cannot
 * report the permission reports nothing.
 */
export async function watchCameraPermission(
  onChange: (state: CameraPermission) => void
): Promise<() => void> {
  try {
    const status = await navigator.permissions?.query({ name: "camera" as PermissionName });
    if (!status) return () => undefined;
    status.onchange = () => onChange(status.state);
    return () => {
      status.onchange = null;
    };
  } catch {
    return () => undefined;
  }
}

/**
 * Chrome's `<usermedia>` element (Chrome 151): a browser-drawn button that, pressed after the
 * camera was blocked, lets the person turn it back on without leaving the page. Its label is the
 * browser's own.
 */
interface UserMediaElement extends HTMLElement {
  setConstraints(constraints: { video?: MediaTrackConstraints }): void;
  readonly stream: MediaStream | null;
  onstream: ((event: Event) => void) | null;
}

export function isUserMediaElementSupported(): boolean {
  return typeof window !== "undefined" && "HTMLUserMediaElement" in window;
}

/**
 * Makes a `<usermedia>` element ask for the camera alone. Once the person allows it, the stream it
 * opened is closed and `onAllowed` runs, so the camera opens again the usual way; `onRefused`
 * runs when they dismiss it or it fails. Returns the cleanup.
 */
export function askForCameraWith(
  element: HTMLElement,
  handlers: { onAllowed: () => void; onRefused: (reason: "cancel" | "error") => void }
): () => void {
  const control = element as UserMediaElement;
  control.setConstraints({ video: IN_APP_CAMERA_CONSTRAINTS.video as MediaTrackConstraints });
  control.onstream = () => {
    stopCameraStream(control.stream);
    handlers.onAllowed();
  };
  control.oncancel = () => handlers.onRefused("cancel");
  control.onerror = () => handlers.onRefused("error");
  return () => {
    control.onstream = null;
    control.oncancel = null;
    control.onerror = null;
  };
}

export function openCameraStream(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia(IN_APP_CAMERA_CONSTRAINTS);
}

/** Turns the camera off: the phone's camera light goes out and its memory is released. */
export function stopCameraStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * The preview's current frame as a JPEG photo. Drawn through a canvas, the photo carries no
 * location or camera details, as every published photo must not (PRD-956).
 */
export async function captureCameraFrame(
  video: HTMLVideoElement,
  now: number = Date.now()
): Promise<File> {
  const { videoWidth: width, videoHeight: height } = video;
  if (!width || !height) throw new Error("The camera has no picture yet");

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The camera picture could not be drawn");
    context.drawImage(video, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", CAMERA_JPEG_QUALITY)
    );
    if (!blob) throw new Error("The camera picture could not be saved");
    return new File([blob], `camera-${now}.jpg`, { type: "image/jpeg", lastModified: now });
  } finally {
    // Release the canvas's bitmap now rather than whenever it is collected.
    canvas.width = 0;
    canvas.height = 0;
  }
}
