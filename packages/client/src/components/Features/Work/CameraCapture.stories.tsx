import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, screen, userEvent, waitFor } from "storybook/test";
import { CameraCapture } from "./CameraCapture";

/** A theme colour token (`--green-700` and the like, stored as "r g b") as a canvas colour. */
function token(name: string): string {
  return `rgb(${getComputedStyle(document.documentElement).getPropertyValue(name).trim()})`;
}

/** A stand-in camera: a canvas painted like a garden bed in the theme's colours, as the preview. */
function fakeCameraStream(): MediaStream {
  const canvas = document.createElement("canvas");
  // Small, so each saved photo encodes quickly in CI's headless browser.
  canvas.width = 480;
  canvas.height = 640;
  const context = canvas.getContext("2d");
  if (context) {
    const light = context.createLinearGradient(0, 0, 0, canvas.height);
    light.addColorStop(0, token("--green-300"));
    light.addColorStop(0.45, token("--green-500"));
    light.addColorStop(1, token("--earth-900"));
    context.fillStyle = light;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = token("--green-800");
    for (let row = 0; row < 4; row += 1) {
      for (let plant = 0; plant < 5; plant += 1) {
        context.beginPath();
        context.arc(60 + plant * 90, 350 + row * 70, 26 - row * 3, 0, Math.PI * 2);
        context.fill();
      }
    }
  }
  return canvas.captureStream(1);
}

type PermissionState = "granted" | "prompt" | "denied";

const DEVICES = {
  android:
    "Mozilla/5.0 (Linux; Android 16; SM-S901U1) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
  desktop:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
} as const;

/**
 * Replaces the browser's camera and its permission for one story: what the site may already do,
 * and what opening the camera gives. `device` pretends to be that phone, and `turnOn: false`
 * hides Chrome's Turn On element, as browsers without it are. The returned cleanup puts all back.
 */
function withCamera(
  permission: PermissionState,
  getUserMedia: () => Promise<MediaStream>,
  { device, turnOn = true }: { device?: keyof typeof DEVICES; turnOn?: boolean } = {}
) {
  return () => {
    // Each story starts in a tab where no camera prompt has been dismissed yet.
    sessionStorage.removeItem("gg:camera-prompt-dismissed");
    const turnOnElement = Object.getOwnPropertyDescriptor(window, "HTMLUserMediaElement");
    if (!turnOn && turnOnElement) Reflect.deleteProperty(window, "HTMLUserMediaElement");
    if (device) {
      Object.defineProperty(navigator, "userAgent", { configurable: true, value: DEVICES[device] });
    }
    const devices = Object.getOwnPropertyDescriptor(Navigator.prototype, "mediaDevices");
    const permissions = Object.getOwnPropertyDescriptor(Navigator.prototype, "permissions");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => ({ state: permission }) },
    });
    return () => {
      if (turnOnElement) Object.defineProperty(window, "HTMLUserMediaElement", turnOnElement);
      Reflect.deleteProperty(navigator, "userAgent");
      Reflect.deleteProperty(navigator, "mediaDevices");
      Reflect.deleteProperty(navigator, "permissions");
      if (devices) Object.defineProperty(Navigator.prototype, "mediaDevices", devices);
      if (permissions) Object.defineProperty(Navigator.prototype, "permissions", permissions);
    };
  };
}

const shutter = () => screen.findByRole("button", { name: "Take Photo" });

/** Presses the shutter `count` times, each after the last photo has been saved into the strip. */
async function takePhotos(count: number) {
  const button = await shutter();
  for (let taken = 1; taken <= count; taken += 1) {
    await waitFor(() => expect(button).toBeEnabled(), { timeout: 5000 });
    await userEvent.click(button);
    const label = taken === 1 ? "1 photo" : `${taken} photos`;
    await screen.findByText(label, undefined, { timeout: 5000 });
  }
}

/**
 * The in-app camera (PRD-1012): a full-screen viewfinder in the photo viewer's dialect, so Green
 * Goods stays in front while the camera is open and Android cannot close it and lose the photo.
 * Each story is one screen of the flow, from pressing the camera button to Done.
 */
const meta: Meta<typeof CameraCapture> = {
  title: "Client/Work/CameraCapture",
  component: CameraCapture,
  tags: ["autodocs", "storybook-ci"],
  globals: { viewport: { value: "mobile" } },
  args: {
    open: true,
    surface: "work",
    onClose: fn(),
    onDone: fn(),
    onUsePhoneCamera: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof CameraCapture>;

/** Camera already allowed: the button opens straight into the live preview, ready to shoot. */
export const OpensStraightIn: Story = {
  beforeEach: withCamera("granted", async () => fakeCameraStream()),
  play: async () => {
    await waitFor(async () => expect(await shutter()).toBeEnabled(), { timeout: 5000 });
    await expect(screen.queryByRole("button", { name: "Done" })).not.toBeInTheDocument();
  },
};

/** First time: pressing the button asks right away. The browser's prompt shows over this. */
export const AskingForAccess: Story = {
  beforeEach: withCamera("prompt", () => new Promise<MediaStream>(() => undefined)),
  play: async () => {
    await expect(await screen.findByText("Allow camera access")).toBeVisible();
    await expect(await shutter()).toBeDisabled();
  },
};

/** Each press of the shutter adds a photo to the strip; Done takes them all to the step. */
export const TakingPhotos: Story = {
  beforeEach: withCamera("granted", async () => fakeCameraStream()),
  play: async ({ args }) => {
    await takePhotos(3);
    await expect(await screen.findByText("3 photos")).toBeVisible();
    await expect(screen.getAllByRole("button", { name: /Remove photo/ })).toHaveLength(3);
    await expect(screen.getByRole("button", { name: "Done" })).toBeVisible();
    await expect(args.onDone).not.toHaveBeenCalled();
  },
};

/** The step's photo limit: the shutter stops and says why. */
export const AtTheLimit: Story = {
  args: { maxPhotos: 2 },
  beforeEach: withCamera("granted", async () => fakeCameraStream()),
  play: async () => {
    await takePhotos(2);
    await expect(
      await screen.findByText("That's all the photos this work can hold.")
    ).toBeVisible();
    await expect(await shutter()).toBeDisabled();
  },
};

/** Blocked earlier, so the browser won't ask again: how to fix it, and the phone's camera. */
const refused = () => Promise.reject(new DOMException("", "NotAllowedError"));

/**
 * Blocked, in a Chrome with the Turn On element: pressing Chrome's own button lets the person
 * allow the camera again right here. Chrome draws its label.
 */
export const CameraBlocked: Story = {
  beforeEach: withCamera("denied", refused),
  play: async () => {
    await expect(await screen.findByText("Camera access is off")).toBeVisible();
    await expect(screen.getByRole("button", { name: "Use Phone Camera" })).toBeVisible();
    // A browser without the element shows the device's steps instead (the stories below).
    if ("HTMLUserMediaElement" in window) {
      await expect(screen.getByTestId("camera-turn-on")).toBeVisible();
    }
  },
};

/** Blocked on an Android phone with no Turn On element: the steps to Chrome's setting. */
export const CameraBlockedAndroidSteps: Story = {
  beforeEach: withCamera("denied", refused, { device: "android", turnOn: false }),
  play: async () => {
    await expect(await screen.findByText(/Site settings › Camera/)).toBeVisible();
    await expect(screen.getByText("Come back here and the camera opens by itself.")).toBeVisible();
    await expect(screen.getByRole("button", { name: "Try Again" })).toBeVisible();
  },
};

/** Blocked on an iPhone: the steps to Safari's camera setting. */
export const CameraBlockedIphoneSteps: Story = {
  beforeEach: withCamera("denied", refused, { device: "iphone", turnOn: false }),
  play: async () => {
    await expect(await screen.findByText(/Apps › Safari › Camera/)).toBeVisible();
  },
};

/** Blocked on a computer: the steps to the site's settings beside the address. */
export const CameraBlockedDesktopSteps: Story = {
  beforeEach: withCamera("denied", refused, { device: "desktop", turnOn: false }),
  play: async () => {
    await expect(await screen.findByText("Set Camera to Allow.")).toBeVisible();
  },
};

/** The browser's prompt closed without an answer: it can ask again, so Try Again comes first. */
export const PromptDismissed: Story = {
  beforeEach: withCamera("prompt", refused),
  play: async () => {
    await expect(await screen.findByText("Camera not allowed yet")).toBeVisible();
    await expect(screen.queryByText(/Site settings/)).not.toBeInTheDocument();
    await expect(screen.getByRole("button", { name: "Try Again" })).toBeVisible();
  },
};

/**
 * Refused again on an iPhone after a dismissed prompt, in a Safari tab, while the setting still
 * says Ask: Safari keeps the refusal until the page loads again, so the steps say to reload it,
 * with the setting only as a fallback.
 */
export const RefusedAgainIphone: Story = {
  beforeEach: withCamera("prompt", refused, { device: "iphone", turnOn: false }),
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    await expect(await screen.findByText("Reload this page.")).toBeVisible();
    await expect(screen.getByText(/^Still off\?/)).toBeVisible();
    await expect(screen.queryByText(/^Open Settings, then Apps/)).not.toBeInTheDocument();
    await expect(screen.queryByText(/opens by itself/)).not.toBeInTheDocument();
  },
};

/** The camera stopped mid-session (another app took it): it says so, and keeps the photos. */
export const CameraStopped: Story = {
  beforeEach: withCamera("granted", async () => fakeCameraStream()),
  play: async () => {
    await takePhotos(1);
    const preview = screen.getByLabelText("Camera preview") as HTMLVideoElement;
    const [track] = (preview.srcObject as MediaStream).getVideoTracks();
    track.dispatchEvent(new Event("ended"));
    await expect(await screen.findByText("The camera stopped")).toBeVisible();
    await expect(screen.getByText("1 photo")).toBeVisible();
  },
};

/** No camera could start, as when another app holds it: try again, or the phone's camera. */
export const CameraUnavailable: Story = {
  beforeEach: withCamera("granted", () =>
    Promise.reject(new DOMException("Could not start video source", "NotReadableError"))
  ),
  play: async () => {
    await expect(await screen.findByText("The camera didn't start")).toBeVisible();
    await expect(screen.getByRole("button", { name: "Try Again" })).toBeVisible();
  },
};
