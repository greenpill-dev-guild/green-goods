/**
 * The camera opens inside the app, so Android cannot close the app while it is open (PRD-1012),
 * and a picker the phone did close is reported when the app starts again.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { IntlProvider } from "react-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const camera = vi.hoisted(() => ({
  supported: true,
  permission: "granted" as "granted" | "prompt" | "denied" | "unknown",
  turnOn: false,
  open: vi.fn(),
  stop: vi.fn(),
  // The permission's change handler and Chrome's Turn On handlers, as the camera registers them.
  permissionChanged: null as null | ((state: string) => void),
  turnOnAllowed: null as null | (() => void),
  photo: new File(["jpeg"], "camera-1.jpg", { type: "image/jpeg" }),
  capture: vi.fn(),
}));

vi.mock("@green-goods/shared/modules/work/media-processing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/modules/work/media-processing")>()),
  isInAppCameraSupported: () => camera.supported,
  openCameraStream: camera.open,
  readCameraPermission: async () => camera.permission,
  watchCameraPermission: async (onChange: (state: string) => void) => {
    camera.permissionChanged = onChange;
    return () => {
      camera.permissionChanged = null;
    };
  },
  isUserMediaElementSupported: () => camera.turnOn,
  // jsdom has no <usermedia>; the element's own flow is Chrome's.
  askForCameraWith: (_element: HTMLElement, handlers: { onAllowed: () => void }) => {
    camera.turnOnAllowed = handlers.onAllowed;
    return () => undefined;
  },
  // jsdom draws no canvas; the frame's encoding is the browser's.
  captureCameraFrame: () => camera.capture(),
}));

vi.mock("@green-goods/shared/modules/app/posthog", () => ({ track: vi.fn() }));
vi.mock("@green-goods/shared/components/Toast/toast.service", () => ({
  toastService: { info: vi.fn(), error: vi.fn() },
}));
vi.mock("@green-goods/shared/modules/job-queue/media-resource-manager", () => ({
  mediaResourceManager: {
    createUrl: (file: File) => `blob:${file.name}`,
    cleanupUrl: vi.fn(),
    cleanupUrls: vi.fn(),
  },
}));

import enMessages from "@green-goods/shared/i18n/en.json";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import { mediaResourceManager } from "@green-goods/shared/modules/job-queue/media-resource-manager";
import { track } from "@green-goods/shared/modules/app/posthog";
import { pickerHandoff } from "@green-goods/shared/modules/work/media-processing";
import { CameraInput, MediaPickerNotice } from "@/components/Features/Work";

const renderIntl = (ui: ReactElement) =>
  render(
    <IntlProvider locale="en" messages={enMessages}>
      {ui}
    </IntlProvider>
  );

/** What the flow bar does: a programmatic click on the hidden input. Returns whether it went on. */
function pressCamera(id: string): boolean {
  const input = document.getElementById(id) as HTMLInputElement;
  return input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

describe("CameraInput", () => {
  beforeEach(() => {
    localStorage.clear();
    camera.supported = true;
    camera.permission = "granted";
    camera.turnOn = false;
    // Each test starts on a page entry of its own, not one an earlier camera left marked.
    window.history.replaceState(null, "");
    camera.stop.mockReset();
    camera.capture.mockReset().mockImplementation(async () => camera.photo);
    camera.open.mockReset().mockResolvedValue({ getTracks: () => [{ stop: camera.stop }] });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    // jsdom takes only its own MediaStream as a source; the browser shows the camera's.
    vi.spyOn(HTMLMediaElement.prototype, "srcObject", "set").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("keeps shooting inside the app, hands every photo over at Done, and turns the camera off", async () => {
    const onFiles = vi.fn();
    renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="work" onFiles={onFiles} />);

    // The phone's camera app never opens, so nothing is written for a closed app.
    expect(pressCamera("cam")).toBe(false);
    expect(localStorage.length).toBe(0);

    const shutter = await screen.findByRole("button", { name: "Take Photo" });
    // The shutter waits for the preview's first picture: a photo taken earlier would be empty.
    await waitFor(() => expect(camera.open).toHaveBeenCalled());
    expect(shutter).toBeDisabled();
    fireEvent.loadedData(screen.getByLabelText("Camera preview"));
    await waitFor(() => expect(shutter).toBeEnabled());
    fireEvent.click(shutter);
    await screen.findByText("1 photo");
    // Done pressed while the second photo is still saving waits for it, so it is not dropped.
    let saveSecond: () => void = () => undefined;
    camera.capture.mockImplementationOnce(
      () => new Promise<File>((resolve) => (saveSecond = () => resolve(camera.photo)))
    );
    fireEvent.click(shutter);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onFiles).not.toHaveBeenCalled();
    act(() => saveSecond());
    await waitFor(() => expect(onFiles).toHaveBeenCalled());

    expect(onFiles).toHaveBeenCalledWith([camera.photo, camera.photo]);
    await waitFor(() => expect(camera.stop).toHaveBeenCalled());
  });

  it("closes on the back gesture and hands over the photos taken", async () => {
    const onFiles = vi.fn();
    renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="work" onFiles={onFiles} />);
    act(() => void pressCamera("cam"));
    const shutter = await screen.findByRole("button", { name: "Take Photo" });
    // Opening adds a history entry of the camera's own, so back has something to close.
    expect(window.history.state).toEqual(expect.objectContaining({ greenGoodsCameraOpen: true }));
    await waitFor(() => expect(camera.open).toHaveBeenCalled());
    fireEvent.loadedData(screen.getByLabelText("Camera preview"));
    await waitFor(() => expect(shutter).toBeEnabled());
    fireEvent.click(shutter);
    await screen.findByText("1 photo");

    // What Android's back gesture does: the browser leaves the camera's entry, then says so.
    const { greenGoodsCameraOpen: _camera, ...under } = window.history.state ?? {};
    act(() => {
      window.history.replaceState(under, "");
      window.dispatchEvent(new PopStateEvent("popstate", { state: under }));
    });

    await waitFor(() => expect(onFiles).toHaveBeenCalledWith([camera.photo]));
    await waitFor(() => expect(camera.stop).toHaveBeenCalled());
  });

  it("stops the shutter at the step's limit, and lets its thumbnails go on leaving the page", async () => {
    const { unmount } = renderIntl(
      <CameraInput id="cam" accept="image/jpeg" surface="work" maxPhotos={1} onFiles={vi.fn()} />
    );
    act(() => void pressCamera("cam"));
    const shutter = await screen.findByRole("button", { name: "Take Photo" });
    await waitFor(() => expect(camera.open).toHaveBeenCalled());
    fireEvent.loadedData(screen.getByLabelText("Camera preview"));
    await waitFor(() => expect(shutter).toBeEnabled());
    fireEvent.click(shutter);

    expect(
      await screen.findByText("That's all the photos this work can hold.")
    ).toBeInTheDocument();
    expect(shutter).toBeDisabled();

    // Leaving by the back button, not the camera's close: the thumbnails' URLs are still revoked.
    vi.mocked(mediaResourceManager.cleanupUrls).mockClear();
    unmount();
    expect(mediaResourceManager.cleanupUrls).toHaveBeenCalledWith(
      expect.stringMatching(/^camera-capture-/)
    );
  });

  it("does not ask a browser that will not ask again, and hands over to the phone's camera", async () => {
    camera.permission = "denied";
    renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="proof" onFiles={vi.fn()} />);
    const input = document.getElementById("cam") as HTMLInputElement;
    const nativeClicks = vi.fn();
    input.addEventListener("click", (event) => nativeClicks(event.defaultPrevented));

    act(() => void pressCamera("cam"));
    expect(await screen.findByText("Camera access is off")).toBeInTheDocument();
    expect(camera.open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use Phone Camera" }));

    // The second click goes through to the phone's camera, with the handoff written first.
    expect(nativeClicks).toHaveBeenLastCalledWith(false);
    expect(pickerHandoff.takeLost("proof", localStorage, Date.now() + 1, Date.now() + 1)).toEqual(
      expect.objectContaining({ source: "camera" })
    );
  });

  it("opens the camera by itself once access is turned on, or on coming back to the app", async () => {
    camera.permission = "denied";
    renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="work" onFiles={vi.fn()} />);
    act(() => void pressCamera("cam"));
    expect(await screen.findByText(/Site settings/)).toBeInTheDocument();
    expect(screen.getByText("Come back here and the camera opens by itself.")).toBeInTheDocument();

    // Coming back while it is still off tries again and stays on the steps.
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(camera.permissionChanged).not.toBeNull());
    expect(camera.open).not.toHaveBeenCalled();

    // Turned on in settings while the page waits: the viewfinder opens with no press.
    camera.permission = "granted";
    act(() => camera.permissionChanged?.("granted"));
    await waitFor(() => expect(camera.open).toHaveBeenCalledTimes(1));
    expect(await screen.findByLabelText("Camera preview")).toBeInTheDocument();
  });

  it("offers Chrome's Turn On where the browser has it, and opens the camera once allowed", async () => {
    camera.permission = "denied";
    camera.turnOn = true;
    renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="work" onFiles={vi.fn()} />);
    act(() => void pressCamera("cam"));

    expect(await screen.findByTestId("camera-turn-on")).toBeInTheDocument();
    expect(screen.queryByText(/Site settings/)).not.toBeInTheDocument();
    camera.permission = "granted";
    act(() => camera.turnOnAllowed?.());
    await waitFor(() => expect(camera.open).toHaveBeenCalledTimes(1));
  });
});

describe("MediaPickerNotice", () => {
  // This page started a second ago; jsdom's own start time is not a page's.
  let pageStartedAt = 0;
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(toastService.info).mockClear();
    pageStartedAt = Date.now() - 1_000;
    Object.defineProperty(performance, "timeOrigin", { value: pageStartedAt, configurable: true });
  });
  afterEach(() => {
    Reflect.deleteProperty(performance, "timeOrigin");
  });

  it("says the photo was lost when an earlier page's camera never came back", () => {
    pickerHandoff.begin("work", "camera", localStorage, pageStartedAt - 5_000);
    renderIntl(<MediaPickerNotice surface="work" />);

    expect(toastService.info).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Your photo didn't come through" })
    );
    expect(track).toHaveBeenCalledWith(
      "media_picker_lost",
      expect.objectContaining({ surface: "work", source: "camera" }),
      expect.anything()
    );
  });

  it("says nothing for a picker this page opened", () => {
    pickerHandoff.begin("work", "gallery");
    renderIntl(<MediaPickerNotice surface="work" />);
    expect(toastService.info).not.toHaveBeenCalled();
  });
});
