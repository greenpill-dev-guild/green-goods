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
  // What the browser calls when the camera stops by itself.
  ended: null as null | (() => void),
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
    sessionStorage.clear();
    vi.mocked(track).mockClear();
    camera.supported = true;
    camera.permission = "granted";
    camera.turnOn = false;
    // Each test starts on a page entry of its own, not one an earlier camera left marked.
    window.history.replaceState(null, "");
    camera.stop.mockReset();
    camera.capture.mockReset().mockImplementation(async () => camera.photo);
    const videoTrack = {
      stop: camera.stop,
      addEventListener: (_type: string, onEnded: () => void) => (camera.ended = onEnded),
    };
    camera.open
      .mockReset()
      .mockResolvedValue({ getTracks: () => [videoTrack], getVideoTracks: () => [videoTrack] });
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
    // Pressed twice, and Escape too: the photos are handed over once.
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.keyDown(screen.getByTestId("camera-capture"), { key: "Escape" });
    expect(onFiles).not.toHaveBeenCalled();
    act(() => saveSecond());
    await waitFor(() => expect(onFiles).toHaveBeenCalled());

    expect(onFiles).toHaveBeenCalledTimes(1);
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

  it("stops the shutter at the step's limit, and cleans up when the page takes it away", async () => {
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

    // The page takes the camera away (a redirect): its thumbnails' URLs are revoked, and its
    // history entry goes too, so Back does not stop on the same page first.
    vi.mocked(mediaResourceManager.cleanupUrls).mockClear();
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    unmount();
    expect(mediaResourceManager.cleanupUrls).toHaveBeenCalledWith(
      expect.stringMatching(/^camera-capture-/)
    );
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("auto-closes immediately after one photo on single-photo quick-log actions", async () => {
    const onFiles = vi.fn();
    renderIntl(
      <CameraInput
        id="cam-quick"
        accept="image/jpeg"
        surface="work"
        maxPhotos={1}
        autoCloseOnSingleCapture
        onFiles={onFiles}
      />
    );
    act(() => void pressCamera("cam-quick"));
    const shutter = await screen.findByRole("button", { name: "Take Photo" });
    await waitFor(() => expect(camera.open).toHaveBeenCalled());
    fireEvent.loadedData(screen.getByLabelText("Camera preview"));
    await waitFor(() => expect(shutter).toBeEnabled());
    fireEvent.click(shutter);

    await waitFor(() => expect(onFiles).toHaveBeenCalledWith([camera.photo]));
    await waitFor(() => expect(camera.stop).toHaveBeenCalled());
  });

  it("leaves a camera entry a reload restored alone when the page lets the camera go", () => {
    // The page was reloaded on the camera's entry (Android closed the app while it was open).
    window.history.replaceState({ greenGoodsCameraOpen: true }, "");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    const { unmount } = renderIntl(
      <CameraInput id="cam" accept="image/jpeg" surface="work" onFiles={vi.fn()} />
    );
    unmount();
    expect(back).not.toHaveBeenCalled();
  });

  it("does not ask a browser that will not ask again, and hands over to the phone's camera", async () => {
    camera.permission = "denied";
    const onFiles = vi.fn();
    renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="proof" onFiles={onFiles} />);
    const input = document.getElementById("cam") as HTMLInputElement;
    const nativeClicks = vi.fn();
    input.addEventListener("click", (event) => nativeClicks(event.defaultPrevented));

    act(() => void pressCamera("cam"));
    expect(await screen.findByText("Camera access is off")).toBeInTheDocument();
    expect(camera.open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use Phone Camera" }));

    // The second click goes through to the phone's camera, with the handoff written first. That
    // is no cancel, so the camera here hands over nothing.
    expect(nativeClicks).toHaveBeenLastCalledWith(false);
    expect(onFiles).not.toHaveBeenCalled();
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

  it("asks again after a prompt closed unanswered, says when the camera stops, and reports a cancel", async () => {
    camera.permission = "prompt";
    camera.open.mockRejectedValueOnce(new DOMException("Dismissed", "NotAllowedError"));
    const onFiles = vi.fn();
    renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="work" onFiles={onFiles} />);
    act(() => void pressCamera("cam"));

    // The browser can still ask, so this is no blocked camera and needs no settings.
    expect(await screen.findByText("Camera not allowed yet")).toBeInTheDocument();
    expect(screen.queryByText(/Site settings/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    fireEvent.loadedData(await screen.findByLabelText("Camera preview"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Take Photo" })).toBeEnabled());

    // Another app takes the camera: the frozen picture gives way to a message.
    act(() => camera.ended?.());
    expect(await screen.findByText("The camera stopped")).toBeInTheDocument();

    // The camera was allowed in between, so the next refusal is a first one again, not blocked.
    camera.open.mockRejectedValueOnce(new DOMException("Dismissed", "NotAllowedError"));
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(await screen.findByText("Camera not allowed yet")).toBeInTheDocument();

    // Closed with no photo: the step hears of it as a cancel.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onFiles).toHaveBeenCalledWith([]));
  });

  it("shows the blocked steps when Try Again is refused again instead of looping", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"
    );
    camera.permission = "prompt";
    const refused = new DOMException("Refused", "NotAllowedError");
    let refuseAgain: (error: unknown) => void = () => undefined;
    camera.open.mockRejectedValueOnce(refused).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          refuseAgain = reject;
        })
    );
    const onFiles = vi.fn();
    renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="work" onFiles={onFiles} />);
    act(() => void pressCamera("cam"));

    expect(await screen.findByText("Camera not allowed yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));

    // While the browser answers, the decline stays in view, with no prompt hint flashing over it.
    await waitFor(() => expect(camera.open).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Camera not allowed yet")).toBeInTheDocument();
    expect(screen.queryByText("Choose Allow so you can take photos here.")).not.toBeInTheDocument();

    // Safari refuses with no prompt after a Cancel; the permission still reads "prompt".
    act(() => refuseAgain(refused));
    expect(await screen.findByText("Camera access is off")).toBeInTheDocument();
    expect(camera.open).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Use Phone Camera" })).toBeInTheDocument();
    expect(track).toHaveBeenCalledWith(
      "media_camera_failed",
      expect.objectContaining({ reason: "dismissed_again" }),
      expect.anything()
    );
    // An iPhone tab keeps the refusal until the page loads again, so it says to reload, with the
    // setting only as a fallback, and promises nothing on return.
    expect(screen.getByText("Reload this page.")).toBeInTheDocument();
    expect(screen.getByText(/^Still off\?/)).toBeInTheDocument();
    expect(screen.queryByText(/^Open Settings, then Apps/)).not.toBeInTheDocument();
    expect(
      screen.queryByText("Come back here and the camera opens by itself.")
    ).not.toBeInTheDocument();

    // Coming back to the app does not ask again unasked, but turning Allow on in settings opens it.
    await waitFor(() => expect(camera.permissionChanged).not.toBeNull());
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
    });
    expect(camera.open).toHaveBeenCalledTimes(2);
    camera.permission = "granted";
    act(() => camera.permissionChanged?.("granted"));
    fireEvent.loadedData(await screen.findByLabelText("Camera preview"));
    expect(camera.open).toHaveBeenCalledTimes(3);

    // Closing forgets the decline: the next opening's first refusal asks again.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onFiles).toHaveBeenCalledWith([]));
    camera.permission = "prompt";
    camera.open.mockRejectedValueOnce(refused);
    act(() => void pressCamera("cam"));
    expect(await screen.findByText("Camera not allowed yet")).toBeInTheDocument();

    // Allowed on Try Again, but the preview cannot take the stream: the camera goes off and says
    // so, though the preview only joined it once it mounted.
    vi.spyOn(HTMLMediaElement.prototype, "srcObject", "set").mockImplementationOnce(() => {
      throw new Error("No preview");
    });
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(await screen.findByText("The camera didn't start")).toBeInTheDocument();
    expect(camera.stop).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onFiles).toHaveBeenCalledTimes(2));
  });

  it("gives an installed iPhone app the steps to reopen it when Safari refuses unasked after a Cancel", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"
    );
    Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
    try {
      camera.permission = "prompt";
      camera.open.mockRejectedValue(new DOMException("Refused", "NotAllowedError"));
      const onFiles = vi.fn();
      renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="work" onFiles={onFiles} />);
      act(() => void pressCamera("cam"));
      expect(await screen.findByText("Camera not allowed yet")).toBeInTheDocument();

      // Safari now reads the permission as denied, though the person never changed the setting.
      camera.permission = "denied";
      fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
      expect(await screen.findByText(/^Open the app switcher/)).toBeInTheDocument();
      expect(screen.queryByText(/^Open Settings, then Apps/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(onFiles).toHaveBeenCalledWith([]));

      // Safari keeps the refusal for the whole page, so opening the camera again still says reopen.
      act(() => void pressCamera("cam"));
      expect(await screen.findByText(/^Open the app switcher/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(onFiles).toHaveBeenCalledTimes(2));

      // Once the camera opens, the dismissal is forgotten: a Deny set later in Settings gets the
      // setting's steps, which are what can bring it back.
      camera.permission = "granted";
      camera.open.mockReset().mockResolvedValue({ getTracks: () => [], getVideoTracks: () => [] });
      act(() => void pressCamera("cam"));
      fireEvent.loadedData(await screen.findByLabelText("Camera preview"));
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(onFiles).toHaveBeenCalledTimes(3));
      camera.permission = "denied";
      act(() => void pressCamera("cam"));
      expect(await screen.findByText(/^Open Settings, then Apps/)).toBeInTheDocument();
      expect(screen.queryByText(/^Open the app switcher/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(onFiles).toHaveBeenCalledTimes(4));
    } finally {
      Reflect.deleteProperty(navigator, "standalone");
    }
  });

  it("tells an iPhone to close the camera before reloading while it still holds photos", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"
    );
    const onFiles = vi.fn();
    renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="work" onFiles={onFiles} />);
    act(() => void pressCamera("cam"));
    fireEvent.loadedData(await screen.findByLabelText("Camera preview"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Take Photo" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Take Photo" }));
    await waitFor(() => expect(camera.capture).toHaveBeenCalledTimes(1));

    // The camera stops, and the prompt is dismissed twice when it tries again.
    act(() => camera.ended?.());
    camera.permission = "prompt";
    camera.open.mockRejectedValue(new DOMException("Refused", "NotAllowedError"));
    fireEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try Again" }));

    // Reloading would drop the photo the camera holds, so closing the camera (which keeps it) comes first.
    const steps = await screen.findAllByRole("listitem");
    expect(steps[0]).toHaveTextContent("To keep your photos, close the camera first.");
    expect(steps[1]).toHaveTextContent("Reload this page.");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onFiles).toHaveBeenCalledWith([camera.photo]));
  });

  it("keeps the settings steps elsewhere after a dismissal, with no promise that it reopens", async () => {
    camera.permission = "prompt";
    camera.open.mockRejectedValue(new DOMException("Refused", "NotAllowedError"));
    const onFiles = vi.fn();
    renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="work" onFiles={onFiles} />);
    act(() => void pressCamera("cam"));
    expect(await screen.findByText("Camera not allowed yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));

    // On a computer the site setting does bring it back, but coming back does not retry now.
    expect(await screen.findByText("Set Camera to Allow.")).toBeInTheDocument();
    expect(
      screen.queryByText("Come back here and the camera opens by itself.")
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onFiles).toHaveBeenCalledWith([]));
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

  it("does not retry on visibilitychange on a second opening after a tab-scoped dismissal", async () => {
    camera.permission = "prompt";
    camera.open.mockRejectedValue(new DOMException("Refused", "NotAllowedError"));
    renderIntl(<CameraInput id="cam" accept="image/jpeg" surface="work" onFiles={vi.fn()} />);

    // First opening: dismissed prompt records sessionStorage, then closing resets declinedRef.
    act(() => void pressCamera("cam"));
    expect(await screen.findByText("Camera not allowed yet")).toBeInTheDocument();
    expect(camera.open).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // Second opening: browser reports denied -> blockedAfterDismissal is true.
    camera.permission = "denied";
    act(() => void pressCamera("cam"));
    expect(await screen.findByText("Set Camera to Allow.")).toBeInTheDocument();

    // Returning to the tab when permission later flips back to prompt must not prompt unasked.
    camera.permission = "prompt";
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(camera.open).toHaveBeenCalledTimes(1);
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
