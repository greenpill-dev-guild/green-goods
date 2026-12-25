import { track } from "@green-goods/shared/modules/app/posthog";
import {
  isInAppCameraSupported,
  type PickerHandoffSurface,
  pickerHandoff,
} from "@green-goods/shared/modules/work/media-processing";
import {
  type ChangeEvent,
  type MouseEvent,
  type Ref,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import { CameraCapture } from "./CameraCapture";
import { beginPickerHandoff } from "./PickerInput";

export interface CameraInputProps {
  /** Callers open the camera by clicking this input, by id or through `inputRef`. */
  id: string;
  inputRef?: Ref<HTMLInputElement>;
  accept: string;
  surface: PickerHandoffSurface;
  disabled?: boolean;
  /** How many more photos the step can hold; the in-app camera stops there. */
  maxPhotos?: number;
  /** Auto-close immediately after capturing 1 photo on single-photo actions. */
  autoCloseOnSingleCapture?: boolean;
  /** The photos taken here, or the one the phone's camera app returned; empty on a cancel. */
  onFiles: (files: File[]) => void;
}

/**
 * The camera's hidden input. A click opens the in-app camera (CameraCapture) wherever the browser
 * can stream the camera, so the app stays in front (PRD-1012); elsewhere, and when the camera here
 * cannot start, the input opens the phone's camera app as before, with the handoff written so a
 * closed app is noticed when it starts again (MediaPickerNotice).
 */
export function CameraInput({
  id,
  inputRef,
  accept,
  surface,
  disabled = false,
  maxPhotos,
  autoCloseOnSingleCapture = false,
  onFiles,
}: CameraInputProps) {
  const ownRef = useRef<HTMLInputElement | null>(null);
  useImperativeHandle(inputRef, () => ownRef.current as HTMLInputElement, []);
  const [cameraOpen, setCameraOpen] = useState(false);
  // Set while the camera hands over to the phone's camera, so that click opens it.
  const phoneCameraNext = useRef(false);

  const handleClick = (event: MouseEvent<HTMLInputElement>) => {
    if (!phoneCameraNext.current && isInAppCameraSupported()) {
      event.preventDefault();
      setCameraOpen(true);
      track("media_camera_opened", { surface, mode: "in_app" }, { includeSessionId: false });
      return;
    }
    const fallback = phoneCameraNext.current;
    phoneCameraNext.current = false;
    beginPickerHandoff(event.currentTarget, surface, "camera");
    track(
      "media_camera_opened",
      { surface, mode: "phone", reason: fallback ? "in_app_failed" : "unsupported" },
      { includeSessionId: false }
    );
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    pickerHandoff.end();
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    onFiles(files);
  };

  return (
    <>
      <input
        ref={ownRef}
        id={id}
        type="file"
        accept={accept}
        capture="environment"
        disabled={disabled}
        onClick={handleClick}
        onChange={handleChange}
      />
      <CameraCapture
        open={cameraOpen}
        surface={surface}
        maxPhotos={maxPhotos}
        autoCloseOnSingleCapture={autoCloseOnSingleCapture}
        onClose={() => setCameraOpen(false)}
        onDone={onFiles}
        onUsePhoneCamera={() => {
          setCameraOpen(false);
          phoneCameraNext.current = true;
          ownRef.current?.click();
        }}
      />
    </>
  );
}
