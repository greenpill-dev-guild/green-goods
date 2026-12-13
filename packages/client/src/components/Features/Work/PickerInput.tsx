import {
  type PickerHandoffSurface,
  pickerHandoff,
  type WorkMediaSource,
} from "@green-goods/shared/modules/work/media-processing";
import type { ChangeEvent, MouseEvent, Ref } from "react";

/**
 * Writes the handoff as a picker opens over the app (PRD-1012). A picker closed without a choice
 * fires `cancel` on its input, which also clears it, so a later reload does not read as a closed
 * app. Whichever of `cancel` and `change` comes first takes the other's listener away, so picks
 * do not pile listeners up on the input.
 */
export function beginPickerHandoff(
  input: HTMLInputElement,
  surface: PickerHandoffSurface,
  source: WorkMediaSource
): void {
  pickerHandoff.begin(surface, source);
  const picked = () => input.removeEventListener("cancel", cancelled);
  const cancelled = () => {
    input.removeEventListener("change", picked);
    pickerHandoff.end();
  };
  input.addEventListener("cancel", cancelled, { once: true });
  input.addEventListener("change", picked, { once: true });
}

export interface PickerInputProps {
  /** Callers open the picker by clicking this input, by id or through `inputRef`. */
  id: string;
  inputRef?: Ref<HTMLInputElement>;
  accept: string;
  surface: PickerHandoffSurface;
  source: Exclude<WorkMediaSource, "camera">;
  disabled?: boolean;
  /** What was picked; empty when the picker came back with nothing. */
  onFiles: (files: File[]) => void;
}

/**
 * A media step's hidden photo or document picker. It writes the handoff as the phone's picker
 * opens and clears it when the picker returns, so a phone that closes the app meanwhile is noticed
 * when it starts again (MediaPickerNotice). The camera has its own input (CameraInput).
 */
export function PickerInput({
  id,
  inputRef,
  accept,
  surface,
  source,
  disabled = false,
  onFiles,
}: PickerInputProps) {
  return (
    <input
      ref={inputRef}
      id={id}
      type="file"
      accept={accept}
      multiple
      disabled={disabled}
      onClick={(event: MouseEvent<HTMLInputElement>) =>
        beginPickerHandoff(event.currentTarget, surface, source)
      }
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        pickerHandoff.end();
        const files = event.target.files ? Array.from(event.target.files) : [];
        event.target.value = "";
        onFiles(files);
      }}
    />
  );
}
