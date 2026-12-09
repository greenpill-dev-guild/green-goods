/**
 * PublicInstallAction — Brave-on-Android install interception (PRD-499).
 *
 * Brave on Android omits the "Brave" UA token, so `detectMobileBrowser` sees
 * Chrome and offers a native install that silently creates a home-screen
 * shortcut. The component uses the async `useIsBraveBrowser` signal to warn and
 * steer to Chrome before the install proceeds.
 *
 * @vitest-environment happy-dom
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactElement } from "react";
import { IntlProvider } from "react-intl";
import { MemoryRouter, type NavigateFunction, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockUseApp,
  mockUseInstallGuidance,
  mockUsePublicInstallHandler,
  mockInstallHandler,
  mockUseIsBraveBrowser,
  mockGetOpenInBrowserUrl,
} = vi.hoisted(() => ({
  mockUseApp: vi.fn(),
  mockUseInstallGuidance: vi.fn(),
  mockUsePublicInstallHandler: vi.fn(),
  mockInstallHandler: vi.fn(),
  mockUseIsBraveBrowser: vi.fn(),
  mockGetOpenInBrowserUrl: vi.fn(),
}));

vi.mock("@green-goods/shared/utils/styles/cn", () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
}));

vi.mock("@green-goods/shared/providers/App", () => ({
  useApp: mockUseApp,
}));

vi.mock("@green-goods/shared/hooks/app/useInstallGuidance", () => ({
  useInstallGuidance: mockUseInstallGuidance,
}));

vi.mock("@green-goods/shared/hooks/app/usePublicInstallHandler", () => ({
  usePublicInstallHandler: mockUsePublicInstallHandler,
}));

vi.mock("@green-goods/shared/hooks/app/useIsBraveBrowser", () => ({
  useIsBraveBrowser: mockUseIsBraveBrowser,
}));

vi.mock("@green-goods/shared/hooks/app/useTunnelUrl", () => ({
  useTunnelUrl: () => null,
}));

vi.mock("@green-goods/shared/utils/app/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/utils/app/browser")>()),
  getOpenInBrowserUrl: mockGetOpenInBrowserUrl,
}));

import {
  PublicInstallAction,
  type PublicInstallActionRenderProps,
} from "../../components/Public/PublicInstallAction";

import { PublicInstallCta } from "../../components/Public/PublicInstallCta";
import { PublicInstallDialog } from "../../components/Public/PublicInstallDialog";

const CHROME_INTENT =
  "intent://www.greengoods.app/#Intent;scheme=https;package=com.android.chrome;end";

function setLocation(path: string) {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: new URL(path, "http://localhost:3000"),
  });
}

/** The route the public router is on for this document: the fragment under the hash router. */
function documentRoute(): string {
  const { hash, pathname } = window.location;
  return hash.startsWith("#/") ? hash.slice(1) : pathname;
}

let navigate: NavigateFunction;
function Navigator() {
  navigate = useNavigate();
  return null;
}

/** Inside a router that starts on the document's route, as the public site's does. */
function routed(element: ReactElement) {
  return createElement(
    MemoryRouter,
    { initialEntries: [documentRoute()] },
    createElement(Navigator),
    element
  );
}

/** An in-site move: the router changes route and the document's address follows. */
function moveTo(path: string) {
  setLocation(path);
  act(() => navigate(path));
}

function actionElement(destination?: string) {
  return createElement(
    IntlProvider,
    { locale: "en", messages: {}, onError: () => {} },
    createElement(PublicInstallAction, {
      destination,
      children: ({
        label,
        href,
        onClick,
        disabled,
        dataInstallAction,
        hasInstallFallback,
        fallbackLabel,
        onInstallFallbackClick,
      }: PublicInstallActionRenderProps) =>
        createElement(
          "div",
          null,
          createElement(
            "a",
            {
              href,
              "aria-disabled": disabled || undefined,
              onClick,
              "data-install-action": dataInstallAction,
              "data-testid": "cta",
            },
            label
          ),
          hasInstallFallback
            ? createElement(
                "button",
                {
                  type: "button",
                  onClick: onInstallFallbackClick,
                  "data-testid": "fallback",
                },
                fallbackLabel
              )
            : null
        ),
    })
  );
}

function renderAction(destination?: string) {
  return render(routed(actionElement(destination)));
}

describe("PublicInstallAction", () => {
  beforeEach(() => {
    localStorage.clear();
    setLocation("/");
    vi.clearAllMocks();
    mockUsePublicInstallHandler.mockReturnValue(mockInstallHandler);
    mockGetOpenInBrowserUrl.mockReturnValue(CHROME_INTENT);
    // Brave on Android is detected as Chrome, so guidance offers a native install.
    mockUseInstallGuidance.mockReturnValue({
      scenario: "native-prompt-available",
      primaryAction: { type: "native-install", label: "Install App" },
      secondaryAction: null,
      browserInfo: { browser: "chrome" },
      showBrowserOption: true,
      manualInstructions: null,
      browserSwitchReason: null,
      openInBrowserUrl: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it.each([
    "desktopQr",
    "mobileSteps",
    "braveInstall",
  ] as const)("keeps the %s install sheet full width on mobile with a desktop width cap", (mode) => {
    render(
      createElement(
        IntlProvider,
        { locale: "en", messages: {}, onError: () => {} },
        createElement(PublicInstallDialog, {
          open: true,
          mode,
          launchUrl: "https://www.greengoods.app/",
          guidance: mockUseInstallGuidance(),
          onOpenChange: vi.fn(),
        })
      )
    );
    expect(screen.getByRole("dialog")).toHaveClass("w-full", "max-w-none", "bottom-0");
    expect(screen.getByRole("dialog")).toHaveClass(
      mode === "desktopQr" ? "sm:max-w-[44rem]" : "sm:max-w-lg"
    );
  });

  // PUB-049: a desktop visitor can also take the link to their phone by copying it.
  it("copies the app link from the desktop QR sheet and says it did", async () => {
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    render(
      createElement(
        IntlProvider,
        { locale: "en", messages: {}, onError: () => {} },
        createElement(PublicInstallDialog, {
          open: true,
          mode: "desktopQr",
          launchUrl: "https://www.greengoods.app/?install=1",
          guidance: mockUseInstallGuidance(),
          onOpenChange: vi.fn(),
        })
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy Link" }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith("https://www.greengoods.app/?install=1")
    );
    // The field keeps its Copy action; the line under it says the link was copied.
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Link copied"));
    expect(screen.getByRole("button", { name: "Copy Link" })).toBeInTheDocument();

    // A failed attempt right after a success says it failed, not that the link was copied.
    write.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(screen.getByRole("button", { name: "Copy Link" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Couldn’t copy"));
    write.mockRestore();
  });

  it("intercepts the install tap on Brave/Android and surfaces the Chrome dialog", () => {
    mockUseIsBraveBrowser.mockReturnValue(true);
    mockUseApp.mockReturnValue({
      isMobile: true,
      platform: "android",
      isInstalled: false,
      wasInstalled: false,
      deferredPrompt: null,
      promptInstall: vi.fn(),
    });

    renderAction();
    fireEvent.click(screen.getByTestId("cta"));

    // The warning dialog opens instead of firing the native install.
    expect(screen.getByText("Install Green Goods in Chrome")).toBeInTheDocument();
    const openInChrome = screen.getByText("Open in Chrome").closest("a");
    expect(openInChrome).toHaveAttribute("href", CHROME_INTENT);
    expect(mockInstallHandler).not.toHaveBeenCalled();
  });

  it("does not intercept non-Brave Android — the native install proceeds", () => {
    mockUseIsBraveBrowser.mockReturnValue(false);
    mockUseApp.mockReturnValue({
      isMobile: true,
      platform: "android",
      isInstalled: false,
      wasInstalled: false,
      deferredPrompt: null,
      promptInstall: vi.fn(),
    });

    renderAction();
    fireEvent.click(screen.getByTestId("cta"));

    expect(mockInstallHandler).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Install Green Goods in Chrome")).not.toBeInTheDocument();
  });

  it("renders a disabled installing state while Chrome finishes installation", () => {
    mockUseIsBraveBrowser.mockReturnValue(false);
    mockUseApp.mockReturnValue({
      isMobile: true,
      platform: "android",
      isInstalled: false,
      isInstalling: true,
      wasInstalled: false,
      deferredPrompt: null,
      promptInstall: vi.fn(),
    });
    mockUseInstallGuidance.mockReturnValue({
      scenario: "installing",
      primaryAction: { type: "installing", label: "Installing..." },
      secondaryAction: null,
      browserInfo: { browser: "chrome" },
      showBrowserOption: false,
      manualInstructions: null,
      browserSwitchReason: null,
      openInBrowserUrl: null,
    });

    renderAction();

    const cta = screen.getByTestId("cta");
    expect(cta).toHaveAttribute("aria-disabled", "true");
    expect(cta).toHaveTextContent("Installing...");
    expect(cta).toHaveAttribute("data-install-action", "installing");
  });

  it("offers a direct Android app intent without cancelling the user tap", () => {
    mockUseIsBraveBrowser.mockReturnValue(false);
    mockUseApp.mockReturnValue({
      isMobile: true,
      platform: "android",
      isInstalled: true,
      isInstalling: false,
      isStandalone: false,
      wasInstalled: true,
      deferredPrompt: null,
      promptInstall: vi.fn(),
    });
    mockUseInstallGuidance.mockReturnValue({
      scenario: "already-installed",
      primaryAction: { type: "open-app", label: "Open App" },
      secondaryAction: null,
      browserInfo: { browser: "chrome" },
      showBrowserOption: false,
      manualInstructions: null,
      browserSwitchReason: null,
      openInBrowserUrl: null,
    });

    renderAction();

    const cta = screen.getByTestId("cta");
    expect(cta).toHaveTextContent("Open App");
    expect(cta.getAttribute("href")).toMatch(/^intent:\/\/localhost:3000\/home\/#Intent;/);
    expect(cta).toHaveAttribute("data-install-action", "open-app");
    expect(fireEvent.click(cta)).toBe(true);
    expect(cta.getAttribute("href")).not.toContain("package=");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockInstallHandler).not.toHaveBeenCalled();
  });

  it("keeps Open App as a plain in-app navigation inside the installed app", () => {
    mockUseIsBraveBrowser.mockReturnValue(false);
    mockUseApp.mockReturnValue({
      isMobile: true,
      platform: "android",
      isInstalled: true,
      isInstalling: false,
      isStandalone: true,
      wasInstalled: true,
      deferredPrompt: null,
      promptInstall: vi.fn(),
    });
    mockUseInstallGuidance.mockReturnValue({
      scenario: "already-installed",
      primaryAction: { type: "open-app", label: "Open App" },
      secondaryAction: null,
      browserInfo: { browser: "chrome" },
      showBrowserOption: false,
      manualInstructions: null,
      browserSwitchReason: null,
      openInBrowserUrl: null,
    });

    renderAction();

    expect(screen.getByTestId("cta")).toHaveTextContent("Open App");
    expect(screen.getByTestId("cta")).toHaveAttribute("href", "/home/");
    expect(fireEvent.click(screen.getByTestId("cta"))).toBe(true);
    expect(screen.queryByText("Open Green Goods from your home screen")).not.toBeInTheDocument();
  });

  it("returns keyboard focus to the control that opened the install sheet", async () => {
    mockUseIsBraveBrowser.mockReturnValue(false);
    mockUseApp.mockReturnValue({
      isMobile: false,
      platform: "unknown",
      isInstalled: false,
      wasInstalled: false,
      deferredPrompt: null,
      promptInstall: vi.fn(),
    });

    renderAction();
    const cta = screen.getByTestId("cta");
    cta.focus();
    fireEvent.click(cta);
    const sheet = screen.getByRole("dialog", { name: "Bring Green Goods into the field" });
    await waitFor(() => expect(sheet.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(document, { key: "Escape" });

    // Without a Radix trigger the sheet would leave focus on the page body.
    await waitFor(() => expect(cta).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps Open App primary for remembered Android installs and exposes reinstall help", async () => {
    mockUseIsBraveBrowser.mockReturnValue(false);
    mockUseApp.mockReturnValue({
      isMobile: true,
      platform: "android",
      isInstalled: false,
      isInstalling: false,
      wasInstalled: true,
      deferredPrompt: null,
      promptInstall: vi.fn(),
    });
    mockUseInstallGuidance.mockReturnValue({
      scenario: "already-installed",
      primaryAction: { type: "open-app", label: "Open App" },
      secondaryAction: { type: "show-manual-steps", label: "Install Again" },
      browserInfo: { browser: "chrome" },
      showBrowserOption: true,
      manualInstructions: [
        {
          stepNumber: 1,
          icon: "menu",
          title: "Step 1",
          description: "Tap **Menu**.",
        },
      ],
      browserSwitchReason: null,
      openInBrowserUrl: null,
    });

    renderAction();

    expect(screen.getByTestId("cta")).toHaveTextContent("Open App");
    expect(screen.getByTestId("fallback")).toHaveTextContent("Install Again");

    fireEvent.click(screen.getByTestId("fallback"));

    expect(screen.getByText("Install Green Goods on this phone")).toBeInTheDocument();
    expect(mockInstallHandler).not.toHaveBeenCalled();

    // The reinstall control opened this sheet, so closing it hands focus back to that control.
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.getByTestId("fallback")).toHaveFocus());
  });
  it("keeps the shared work destination on the app-opening anchor", () => {
    mockUseIsBraveBrowser.mockReturnValue(false);
    mockUseApp.mockReturnValue({ isMobile: true, platform: "android", isInstalled: true });
    const destination = `/home/0x${"1".repeat(40)}/work/0x${"2".repeat(64)}`;
    renderAction(destination);
    expect(screen.getByTestId("cta")).toHaveAttribute(
      "href",
      expect.stringContaining(`${destination}#Intent;`)
    );
  });

  it("remembers the record when installation is requested", () => {
    mockUseIsBraveBrowser.mockReturnValue(false);
    mockUseApp.mockReturnValue({ isMobile: true, platform: "android", isInstalled: false });
    const destination = `/home/0x${"1".repeat(40)}`;
    renderAction(destination);
    fireEvent.click(screen.getByTestId("cta"));
    expect(JSON.parse(localStorage.getItem("gg-pending-shared-link")!).path).toBe(destination);
    expect(mockInstallHandler).toHaveBeenCalled();
  });
  it("keeps an explicit continuation when installation evidence is inconclusive", () => {
    mockUseIsBraveBrowser.mockReturnValue(false);
    mockUseApp.mockReturnValue({
      isMobile: true,
      platform: "android",
      isInstalled: false,
      installedAppEvidence: "unknown",
      deferredPrompt: null,
    });
    mockUseInstallGuidance.mockReturnValue({
      primaryAction: { type: "show-manual-steps", label: "Install App" },
      manualInstructions: [],
    });
    const destination = `/home/0x${"1".repeat(40)}/work/0x${"2".repeat(64)}`;
    render(
      routed(
        createElement(
          IntlProvider,
          { locale: "en", messages: {}, onError: () => {} },
          createElement(PublicInstallCta, { variant: "compact", destination })
        )
      )
    );
    expect(screen.getByRole("link", { name: "Open This Work in the App" })).toHaveAttribute(
      "href",
      expect.stringContaining(`${destination}#Intent;`)
    );
    expect(screen.getByText(/keep reading here without installing/)).toBeInTheDocument();
  });
  it("remembers a QR arrival before any in-page install interaction", () => {
    mockUseIsBraveBrowser.mockReturnValue(false);
    mockUseApp.mockReturnValue({ isMobile: true, platform: "android", isInstalled: false });
    const garden = `0x${"1".repeat(40)}`;
    const work = `0x${"2".repeat(64)}`;
    setLocation(`/gardens/${garden}/work/${work}`);
    renderAction();
    expect(JSON.parse(localStorage.getItem("gg-pending-shared-link")!).path).toBe(
      `/home/${garden}/work/${work}`
    );
    expect(mockInstallHandler).not.toHaveBeenCalled();
  });

  it("refreshes both Android browser-switch paths after SPA navigation", () => {
    mockUseIsBraveBrowser.mockReturnValue(true);
    mockUseApp.mockReturnValue({ isMobile: true, platform: "android", isInstalled: false });
    mockGetOpenInBrowserUrl.mockImplementation((_platform, _browser, url) => `intent:${url}`);
    mockUseInstallGuidance.mockReturnValue({
      primaryAction: { type: "open-in-browser", label: "Open in Chrome" },
      openInBrowserUrl: "intent:stale-homepage",
    });
    renderAction();
    const destination = `/home/0x${"1".repeat(40)}/work/0x${"2".repeat(64)}`;
    // Nothing renders the action again from outside: it hears the route change itself, as it
    // must in the site header, which outlives every page.
    moveTo(destination.replace("/home/", "/gardens/"));
    expect(JSON.parse(localStorage.getItem("gg-pending-shared-link")!).path).toBe(destination);
    fireEvent.click(screen.getByTestId("cta"));
    expect(screen.getByRole("link", { name: "Open in Chrome" })).toHaveAttribute(
      "href",
      `intent:${window.location.origin}${destination}`
    );
    expect(mockUsePublicInstallHandler).toHaveBeenLastCalledWith(
      expect.objectContaining({
        openInBrowserUrl: `intent:${window.location.origin}${destination}`,
      }),
      undefined
    );
  });

  it("uses document navigation for both hash-router app-opening controls", () => {
    vi.stubEnv("VITE_USE_HASH_ROUTER", "true");
    mockUseIsBraveBrowser.mockReturnValue(false);
    mockUseApp.mockReturnValue({ isMobile: true, platform: "android", isInstalled: true });
    const destination = `/home/0x${"1".repeat(40)}/work/0x${"2".repeat(64)}`;
    setLocation(`/ipfs/cid/?pwaLaunch=1#${destination.replace("/home/", "/gardens/")}`);
    const source = new URL(window.location.href);
    render(
      routed(
        createElement(
          IntlProvider,
          { locale: "en", messages: {}, onError: () => {} },
          createElement(PublicInstallCta, { variant: "compact", destination })
        )
      )
    );
    for (const name of ["Open App", "Open This Work in the App"]) {
      const link = screen.getByRole("link", { name });
      const target = new URL(link.getAttribute("href")!, source);
      expect(target.pathname).toBe(source.pathname);
      expect(target.search).not.toBe(source.search);
      expect(target.hash).toBe(`#${destination}`);
    }
  });
});
