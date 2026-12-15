/** @vitest-environment happy-dom */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IntlProvider } from "react-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WalletRuntime } from "../../config/reown";
import messages from "../../i18n/en.json";
import { WalletChooser } from "../../providers/WalletChooser";

const mocks = vi.hoisted(() => ({
  login: vi.fn(() => true),
  signOut: vi.fn(async () => {}),
  connectors: [] as { id: string; uid: string; type: string; name: string }[],
}));
vi.mock("../../providers/Auth", () => ({
  useAuthActions: () => ({ loginWithConnectedWallet: mocks.login, signOut: mocks.signOut }),
}));
vi.mock("wagmi", () => ({ useConnectors: () => mocks.connectors }));
vi.mock("@reown/appkit/core", () => ({ createAppKit: vi.fn() }));
vi.mock("@reown/appkit-adapter-wagmi", () => ({ WagmiAdapter: vi.fn() }));
vi.mock("../../config/wallet-config", () => ({}));

const address = "0x0000000000000000000000000000000000000042";

interface PickerOptions {
  userAgent?: string;
  profile?: boolean;
  uriState?: { wcUri?: string; wcError?: boolean; wcPairingExpiry?: number };
}

function picker({ userAgent = "Android", profile = false, uriState }: PickerOptions = {}) {
  vi.stubGlobal("navigator", { userAgent, maxTouchPoints: userAgent === "Android" ? 5 : 0 });
  const approvals: Array<ReturnType<typeof Promise.withResolvers<void>>> = [];
  let state = { wcUri: "wc:fixture", wcError: false, ...uriState };
  let notify = () => {};
  const kit = {
    subscribeWalletConnectUri: vi.fn((fn: () => void) => {
      notify = fn;
      return vi.fn();
    }),
    getWalletConnectUri: () => state,
    prefetchWalletConnectUri: vi.fn(() => {
      const deferred = Promise.withResolvers<void>();
      approvals.push(deferred);
      return deferred.promise;
    }),
    resetWalletConnectUri: vi.fn(),
    resetConnectingWallet: vi.fn(),
    connectWallet: vi.fn(async () => {}),
  };
  const runtime = {
    kit,
    ready: vi.fn(async () => {}),
    connectedWallet: () => address,
    connectBrowser: vi.fn(async () => address),
  };
  const close = vi.fn();
  const report = vi.fn();
  const view = render(
    <IntlProvider locale="en" messages={messages}>
      <WalletChooser
        runtime={runtime as unknown as WalletRuntime}
        current={() => !close.mock.calls.length}
        close={close}
        report={report}
        profile={profile}
      />
    </IntlProvider>
  );
  return {
    kit,
    runtime,
    close,
    report,
    view,
    approvals,
    setUriState: (next: Partial<typeof state>) => {
      state = { ...state, ...next };
    },
    notify: () => act(() => notify()),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mocks.connectors.length = 0;
});

describe("Green Goods wallet selection", () => {
  it.each([
    ["Rabby", "rabby://"],
    ["Rainbow", "rainbow://"],
    ["MetaMask", "metamask://"],
    ["Coinbase Wallet", "cbwallet://"],
  ])("opens %s once on mobile and enters only after approval", async (name, link) => {
    const { kit, approvals, close, notify } = picker();
    await waitFor(() => expect(kit.prefetchWalletConnectUri).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name }));
    notify();
    notify();
    expect(kit.connectWallet).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name, walletInfo: { deepLink: link } }),
      "eip155"
    );
    expect(mocks.login).not.toHaveBeenCalled();
    await act(async () => approvals[0]!.resolve());
    expect(mocks.login).toHaveBeenCalledExactlyOnceWith(address);
    expect(close).toHaveBeenCalledOnce();
  });

  it("shows a QR code on desktop without launching a mobile deep link", async () => {
    const { kit, approvals, close, notify } = picker({
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    });
    await waitFor(() => expect(kit.prefetchWalletConnectUri).toHaveBeenCalledOnce());
    notify();
    fireEvent.click(screen.getByRole("button", { name: "Rabby" }));
    expect(screen.getByText("Scan the code with Rabby on your phone.")).toBeInTheDocument();
    expect(kit.connectWallet).not.toHaveBeenCalled();
    await act(async () => approvals[0]!.resolve());
    expect(mocks.login).toHaveBeenCalledExactlyOnceWith(address);
    expect(close).toHaveBeenCalledOnce();
  });

  it("refreshes an expired QR code on desktop and signs in after approval on the new pairing", async () => {
    vi.useFakeTimers();
    const { kit, approvals, close, notify, setUriState } = picker({
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      uriState: { wcUri: "wc:first", wcPairingExpiry: Date.now() + 20_000 },
    });
    await act(async () => {});
    expect(kit.prefetchWalletConnectUri).toHaveBeenCalledTimes(1);
    notify();
    fireEvent.click(screen.getByRole("button", { name: "Rainbow" }));
    expect(screen.getByText("Scan the code with Rainbow on your phone.")).toBeInTheDocument();

    // Advance into the 10s expiry buffer: the chooser drops the stale QR and prefetches a new one.
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(kit.prefetchWalletConnectUri).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("status")).toHaveTextContent("Connect to Rainbow");

    setUriState({ wcUri: "wc:fresh", wcPairingExpiry: Date.now() + 60_000 });
    notify();
    expect(screen.getByText("Scan the code with Rainbow on your phone.")).toBeInTheDocument();

    // An approval on the old aborted pairing is ignored; the fresh pairing signs in.
    await act(async () => approvals[0]!.resolve());
    expect(mocks.login).not.toHaveBeenCalled();
    await act(async () => approvals[1]!.resolve());
    expect(mocks.login).toHaveBeenCalledExactlyOnceWith(address);
    expect(close).toHaveBeenCalledOnce();
  });

  it("refreshes an expired mobile pairing on return from background without auto-relaunching", async () => {
    vi.useFakeTimers();
    const { kit, notify, setUriState } = picker({
      userAgent: "Android",
      uriState: { wcUri: "wc:first", wcPairingExpiry: Date.now() + 20_000 },
    });
    await act(async () => {});
    notify();
    fireEvent.click(screen.getByRole("button", { name: "Rabby" }));
    expect(kit.connectWallet).toHaveBeenCalledTimes(1);

    // Background past expiry, then return to visible.
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    vi.setSystemTime(Date.now() + 25_000);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(kit.prefetchWalletConnectUri).toHaveBeenCalledTimes(2);

    setUriState({ wcUri: "wc:fresh", wcPairingExpiry: Date.now() + 60_000 });
    notify();
    // Returning to the app must not bounce the user back into the wallet unprompted.
    expect(kit.connectWallet).toHaveBeenCalledTimes(1);
    // An explicit tap on Open Rabby uses the refreshed URI.
    fireEvent.click(screen.getByRole("button", { name: "Open Rabby" }));
    expect(kit.connectWallet).toHaveBeenCalledTimes(2);
  });

  it("lets the user retry after a failed pairing and succeed on the next attempt", async () => {
    const { kit, approvals, close, notify, setUriState } = picker();
    await waitFor(() => expect(kit.prefetchWalletConnectUri).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "MetaMask" }));
    setUriState({ wcError: true });
    notify();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    setUriState({ wcUri: "wc:retry", wcError: false });
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    await waitFor(() => expect(kit.prefetchWalletConnectUri).toHaveBeenCalledTimes(2));
    notify();
    fireEvent.click(screen.getByRole("button", { name: "MetaMask" }));
    expect(kit.connectWallet).toHaveBeenCalledOnce();
    await act(async () => approvals[1]!.resolve());
    expect(mocks.login).toHaveBeenCalledExactlyOnceWith(address);
    expect(close).toHaveBeenCalledOnce();
  });

  it("ignores approvals after a cancelled pairing", async () => {
    const { kit, approvals, notify } = picker();
    await waitFor(() => expect(kit.prefetchWalletConnectUri).toHaveBeenCalledOnce());
    notify();
    fireEvent.click(screen.getByRole("button", { name: "Rainbow" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => approvals[0]!.resolve());
    expect(mocks.login).not.toHaveBeenCalled();
  });

  it("uses an installed browser wallet without opening a mobile link", async () => {
    mocks.connectors.push(
      { id: "io.rabby", uid: "rabby-1", type: "injected", name: "Rabby" },
      { id: "xyz.frame", uid: "frame-1", type: "injected", name: "Frame" }
    );
    const { kit, runtime } = picker();
    fireEvent.click(screen.getByRole("button", { name: "Frame" }));
    await waitFor(() => expect(mocks.login).toHaveBeenCalledWith(address));
    expect(runtime.connectBrowser).toHaveBeenCalledWith(
      expect.objectContaining({ id: "xyz.frame", name: "Frame" })
    );
    expect(kit.connectWallet).not.toHaveBeenCalled();
  });

  it("renders and signs in without an ancestor IntlProvider (Hub boot path)", async () => {
    vi.stubGlobal("navigator", {
      userAgent: "Android",
      maxTouchPoints: 5,
      languages: ["en-US"],
    });
    const approval = Promise.withResolvers<void>();
    let notify = () => {};
    const kit = {
      subscribeWalletConnectUri: vi.fn((fn: () => void) => {
        notify = fn;
        return vi.fn();
      }),
      getWalletConnectUri: () => ({ wcUri: "wc:hub-boot", wcError: false }),
      prefetchWalletConnectUri: vi.fn(() => approval.promise),
      resetWalletConnectUri: vi.fn(),
      resetConnectingWallet: vi.fn(),
      connectWallet: vi.fn(async () => {}),
    };
    const runtime = {
      kit,
      ready: vi.fn(async () => {}),
      connectedWallet: () => address,
      connectBrowser: vi.fn(async () => address),
    };
    const close = vi.fn();
    render(
      <WalletChooser
        runtime={runtime as unknown as WalletRuntime}
        current={() => !close.mock.calls.length}
        close={close}
        report={vi.fn()}
        profile={false}
      />
    );
    expect(screen.getByRole("heading", { name: "Connect Wallet" })).toBeInTheDocument();
    await waitFor(() => expect(kit.prefetchWalletConnectUri).toHaveBeenCalledOnce());
    act(() => notify());
    fireEvent.click(screen.getByRole("button", { name: "Rabby" }));
    expect(screen.getByRole("button", { name: "Open Rabby" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    await act(async () => approval.resolve());
    expect(mocks.login).toHaveBeenCalledExactlyOnceWith(address);
    expect(close).toHaveBeenCalledOnce();
  });

  it("signs out and closes in profile mode without prefetching WalletConnect", () => {
    const { kit, close } = picker({ profile: true });
    expect(kit.prefetchWalletConnectUri).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    expect(close).toHaveBeenCalledOnce();
    expect(mocks.signOut).toHaveBeenCalledOnce();
  });
});
