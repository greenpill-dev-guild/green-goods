/**
 * @vitest-environment happy-dom
 */

import { renderHook, waitFor } from "@testing-library/react";
import { act, type ReactNode } from "react";
import type { Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActor, fromPromise } from "xstate";

import { WalletModalContext } from "../../hooks/auth/useWalletModalOpen";
import type { WalletConnectEvent } from "../../modules/app/authWalletConnectAnalytics";
import { forgetSignInAttempts } from "../../modules/app/signInAttempts";
import { registerTelemetrySink } from "../../modules/app/telemetry-sink";
import { createSmartAccountClientResolver } from "../../modules/auth/smartAccountClientResolver";
import {
  createMockP256Credential,
  createMockSmartAccountClient,
} from "../test-utils/mock-factories";
import {
  getActorSignOutRevision,
  publishSignOut,
  SIGN_OUT_REVISION_KEY,
} from "../../modules/auth/sessionSignOut";
import {
  AUTH_MODE_STORAGE_KEY,
  getStoredWalletAddress,
  setAuthMode,
  setStoredWalletAddress,
} from "../../modules/auth/session";
import { connectivityStore } from "../../stores/connectivity";
import { useJoinRequestCountGrantStore } from "../../stores/useJoinRequestCountGrantStore";
import { queryClient } from "../../config/react-query";
import { AuthProvider, useAuthContext } from "../../providers/Auth";
import OpenfortSignIn from "../../providers/OpenfortSignIn";
import { defaultPasskeyAdapters } from "../../workflows/auth-passkey-adapters";
import {
  type OpenfortSessionServices,
  openfortSessionServices,
} from "../../workflows/auth-openfort-session";
import {
  authMachine,
  type PasskeyOperationInput,
  type PasskeySessionResult,
  type RestoreSessionInput,
  type RestoreSessionResult,
} from "../../workflows/authMachine";

const mocks = vi.hoisted(() => ({
  mockClearQueryClient: vi.fn(),
  mockClearServiceWorkerCaches: vi.fn(async () => undefined),
  mockCreateAuthActor: vi.fn(),
  mockCreateAuthServices: vi.fn(),
  mockDisconnect: vi.fn(async () => undefined),
  mockGetAppKit: vi.fn(),
  mockGetAuthActor: vi.fn(),
  mockLoggerDebug: vi.fn(),
  mockLoggerWarn: vi.fn(),
  mockOpenAppKit: vi.fn(),
  mockCloseAppKit: vi.fn(),
  mockReconnect: vi.fn(async () => []),
  mockTrackWalletRestore: vi.fn(),
  mockUseAccount: vi.fn(),
  mockUseConfig: vi.fn(() => ({ id: "wagmi-config" })),
  openfortClient: {
    auth: { loginWithSiwe: vi.fn() },
    eventEmitter: { on: vi.fn(), off: vi.fn() },
  },
}));

vi.mock("@openfort/react", () => ({
  AuthProvider: { EMAIL_OTP: "email", WALLET: "wallet" },
  OpenfortEvents: { ON_AUTH_INIT: "init", ON_AUTH_SUCCESS: "success" },
  OpenfortProvider: ({ children }: { children: ReactNode }) => children,
  useOpenfort: () => mocks.openfortClient,
  useUI: () => ({
    openProviders: vi.fn(),
    openWallets: vi.fn(),
    openProfile: vi.fn(),
    isOpen: true,
  }),
}));

vi.mock("@openfort/react/wagmi", () => ({
  OpenfortWagmiBridge: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("wagmi", () => ({
  useAccount: () => mocks.mockUseAccount(),
  useConfig: () => mocks.mockUseConfig(),
}));

vi.mock("@wagmi/core", () => ({
  getConnection: () => accountState,
  disconnect: () => mocks.mockDisconnect(),
  reconnect: () => mocks.mockReconnect(),
}));

vi.mock("../../modules/app/authWalletRestoreAnalytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/app/authWalletRestoreAnalytics")>()),
  trackAuthWalletRestore: (...args: unknown[]) => mocks.mockTrackWalletRestore(...args),
}));

vi.mock("../../config/appkit", () => ({
  getAppKit: () => mocks.mockGetAppKit(),
}));

vi.mock("../../config/react-query", async () => {
  const { QueryClient } = await import("@tanstack/react-query");
  return { queryClient: new QueryClient() };
});

vi.mock("../../modules/app/logger", () => ({
  logger: {
    debug: (...args: unknown[]) => mocks.mockLoggerDebug(...args),
    warn: (...args: unknown[]) => mocks.mockLoggerWarn(...args),
  },
}));

vi.mock("../../modules/app/service-worker", () => ({
  serviceWorkerManager: {
    clearAllCaches: () => mocks.mockClearServiceWorkerCaches(),
  },
}));

vi.mock("../../workflows/authActor", () => ({
  createAuthActor: (...args: unknown[]) => mocks.mockCreateAuthActor(...args),
  getAuthActor: () => mocks.mockGetAuthActor(),
}));

vi.mock("../../workflows/authServices", () => ({
  createAuthServices: (...args: unknown[]) => mocks.mockCreateAuthServices(...args),
}));

const TEST_WALLET = "0x0000000000000000000000000000000000000001" as Hex;
const EMBEDDED_WALLET = "0x0000000000000000000000000000000000000002" as Hex;
const OTHER_WALLET = "0x0000000000000000000000000000000000000003" as Hex;

type AccountState = {
  address?: Hex;
  isConnected: boolean;
  isConnecting: boolean;
  isReconnecting: boolean;
  connector?: { id: string; name: string; uid: string };
};

const disconnectedAccount: AccountState = {
  address: undefined,
  isConnected: false,
  isConnecting: false,
  isReconnecting: false,
  connector: undefined,
};

const rabbyConnector = { id: "io.rabby", name: "Rabby", uid: "rabby" };
const embeddedConnector = { id: "ID_AUTH", name: "Google", uid: "auth" };
const walletConnectConnector = { id: "walletConnect", name: "WalletConnect", uid: "wc" };
// The connectors this page set up. A connection wagmi restores from the last page sits on a
// stored stand-in, none of these, until its wallet answers.
const pageConnectors = [rabbyConnector, embeddedConnector, walletConnectConnector];

let accountState: AccountState;
let actor: ReturnType<typeof createAuthTestActor>;

function createAuthTestActor(
  restoreAuthMode: "wallet" | "embedded" | null = null,
  restoreAddress: Hex | null = null,
  restore: () => Promise<RestoreSessionResult | null> = async () => null
) {
  return createActor(
    authMachine.provide({
      actors: {
        restoreSession: fromPromise<RestoreSessionResult | null, RestoreSessionInput>(restore),
        registerPasskey: fromPromise<PasskeySessionResult, PasskeyOperationInput>(async () => {
          throw new Error("registerPasskey should not run in wallet tests");
        }),
        authenticatePasskey: fromPromise<PasskeySessionResult, PasskeyOperationInput>(async () => {
          throw new Error("authenticatePasskey should not run in wallet tests");
        }),
      },
    }),
    {
      input: {
        chainId: 11155111,
        restoreAuthMode,
        restoreAddress,
      },
    }
  );
}

function setAccount(next: Partial<AccountState>) {
  accountState = { ...disconnectedAccount, ...next };
}

function renderAuth(adapters?: typeof defaultPasskeyAdapters, openfort?: OpenfortSessionServices) {
  function wrapper({ children }: { children: ReactNode }) {
    return (
      <AuthProvider adapters={adapters} openfort={openfort}>
        {children}
      </AuthProvider>
    );
  }

  return renderHook(() => useAuthContext(), { wrapper });
}

async function waitForReady() {
  await waitFor(() => {
    expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);
  });
}

function renderOpenfortAuth() {
  let open = false;
  const subscribers = new Set<() => void>();
  const connections = new Set<(event: WalletConnectEvent) => void>();
  const setOpen = (next: boolean) => {
    open = next;
    for (const subscriber of subscribers) subscriber();
  };
  const modal = {
    openProviders: () => setOpen(true),
    openWallets: () => setOpen(true),
    openProfile: () => setOpen(true),
    close: () => setOpen(false),
    isOpen: () => open,
    subscribe: (subscriber: () => void) => {
      subscribers.add(subscriber);
      return () => subscribers.delete(subscriber);
    },
    subscribeConnection: (subscriber: (event: WalletConnectEvent) => void) => {
      connections.add(subscriber);
      return () => connections.delete(subscriber);
    },
    emit: (event: WalletConnectEvent) =>
      act(() => {
        for (const subscriber of connections) subscriber(event);
      }),
  };
  function wrapper({ children }: { children: ReactNode }) {
    return (
      <WalletModalContext value={modal}>
        <AuthProvider>{children}</AuthProvider>
      </WalletModalContext>
    );
  }
  return { ...renderHook(useAuthContext, { wrapper }), modal };
}

describe("AuthProvider wallet login bridge", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });

    setAccount(disconnectedAccount);
    mocks.mockUseAccount.mockImplementation(() => accountState);
    mocks.mockUseConfig.mockImplementation(() => ({
      id: "wagmi-config",
      connectors: pageConnectors,
      // wagmi derives the account's flags from this status, read live as the real config is.
      get state() {
        const { isConnecting, isReconnecting, isConnected } = accountState;
        if (isConnecting) return { status: "connecting" };
        if (isReconnecting) return { status: "reconnecting" };
        return { status: isConnected ? "connected" : "disconnected" };
      },
    }));
    mocks.mockGetAppKit.mockReturnValue({
      open: mocks.mockOpenAppKit,
      close: mocks.mockCloseAppKit,
      // useWalletModalOpen() reads getState().open and subscribes for changes.
      getState: () => ({ open: false }),
      subscribeState: () => () => {},
    });

    actor = createAuthTestActor();
    actor.start();
    mocks.mockGetAuthActor.mockReturnValue(actor);
    mocks.mockCreateAuthActor.mockReturnValue(actor);
    mocks.mockCreateAuthServices.mockReturnValue({ source: "test-auth-services" });
  });

  it("uses the existing wallet address when Openfort completes its connection", async () => {
    const view = renderAuth();
    await waitForReady();
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });

    act(() => {
      expect(view.result.current.loginWithConnectedWallet?.(TEST_WALLET)).toBe(true);
    });
    await waitFor(() => expect(view.result.current.eoaAddress).toBe(TEST_WALLET));
    expect(view.result.current.authMode).toBe("wallet");
    expect(mocks.mockOpenAppKit).not.toHaveBeenCalled();
  });

  it("waits for Openfort verification after the website wallet connects", async () => {
    const view = renderOpenfortAuth();
    const { modal } = view;
    await waitForReady();

    act(() => view.result.current.loginWithWallet());
    expect(modal.isOpen()).toBe(true);
    expect(localStorage.getItem(AUTH_MODE_STORAGE_KEY)).toBeNull();
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    expect(view.result.current.isAuthenticated).toBe(false);

    act(() => {
      expect(view.result.current.loginWithConnectedWallet?.(TEST_WALLET)).toBe(true);
      expect(getStoredWalletAddress()).toBe(TEST_WALLET);
      modal.close();
    });
    expect(view.result.current.eoaAddress).toBe(TEST_WALLET);
    expect(view.result.current.authMode).toBe("wallet");
    expect(mocks.mockGetAppKit).not.toHaveBeenCalled();
  });

  it("releases a different wallet and keeps the remembered identity during Openfort restore", async () => {
    actor.stop();
    actor = createAuthTestActor("wallet", TEST_WALLET);
    actor.start();
    mocks.mockGetAuthActor.mockReturnValue(actor);
    mocks.mockCreateAuthActor.mockReturnValue(actor);
    setAuthMode("wallet");
    setStoredWalletAddress(TEST_WALLET);
    setAccount({ address: OTHER_WALLET, isConnected: true, connector: rabbyConnector });

    const view = renderOpenfortAuth();
    await waitFor(() => expect(actor.getSnapshot().matches({ restoring: "wallet" })).toBe(true));
    expect(mocks.mockDisconnect).toHaveBeenCalled();
    expect(getStoredWalletAddress()).toBe(TEST_WALLET);

    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    await waitFor(() => expect(view.result.current.eoaAddress).toBe(TEST_WALLET));
  });

  it("drops an unverified account change after the Openfort chooser closes", async () => {
    const view = renderOpenfortAuth();
    await waitForReady();
    act(() => view.modal.openWallets());
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    act(() => {
      expect(view.result.current.loginWithConnectedWallet?.(TEST_WALLET)).toBe(true);
      view.modal.close();
    });
    expect(view.result.current.eoaAddress).toBe(TEST_WALLET);

    act(() => view.modal.openWallets());
    setAccount({ address: OTHER_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    act(() => view.modal.close());

    expect(mocks.mockDisconnect).toHaveBeenCalled();
    expect(actor.getSnapshot().context.walletAddress).toBe(TEST_WALLET);
    expect(getStoredWalletAddress()).toBe(TEST_WALLET);
  });

  it("rejects a wallet that changed before the Openfort sign-in arrived", async () => {
    const view = renderAuth();
    await waitForReady();
    setAccount({ address: OTHER_WALLET, isConnected: true, connector: rabbyConnector });

    act(() => {
      expect(view.result.current.loginWithConnectedWallet?.(TEST_WALLET)).toBe(false);
    });
    expect(view.result.current.isAuthenticated).toBe(false);
    expect(localStorage.getItem(AUTH_MODE_STORAGE_KEY)).toBeNull();
    expect(mocks.mockOpenAppKit).not.toHaveBeenCalled();
  });

  it("checks the verified SIWE address when the connected account changes during verification", async () => {
    let completeVerification = () => {};
    const sdkLogin = mocks.openfortClient.auth.loginWithSiwe;
    sdkLogin.mockImplementationOnce(
      () => new Promise<void>((resolve) => (completeVerification = resolve))
    );
    const onFinish = vi.fn();
    function wrapper({ children }: { children: ReactNode }) {
      return (
        <AuthProvider>
          {children}
          <OpenfortSignIn
            keys={{ publishableKey: "pk_test_fixture" }}
            appName="Green Goods"
            screen="wallets"
            onFinish={onFinish}
          />
        </AuthProvider>
      );
    }
    const view = renderHook(useAuthContext, { wrapper });
    await waitForReady();
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    const verification = mocks.openfortClient.auth.loginWithSiwe({ address: TEST_WALLET });
    setAccount({ address: OTHER_WALLET, isConnected: true, connector: rabbyConnector });
    await act(async () => {
      completeVerification();
      await verification;
    });
    expect(sdkLogin).toHaveBeenCalledWith({ address: TEST_WALLET });
    expect(onFinish).toHaveBeenCalledWith("wallet-error");
    expect(view.result.current.isAuthenticated).toBe(false);
  });

  it("signs out offline without waiting on wallet transport or erasing durable reads", async () => {
    const view = renderAuth();
    await waitForReady();
    act(() => {
      view.result.current.loginWithWallet();
    });
    setAccount({
      address: TEST_WALLET,
      isConnected: true,
      isConnecting: false,
      connector: rabbyConnector,
    });
    view.rerender();
    await waitFor(() => expect(view.result.current.isAuthenticated).toBe(true));
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const gardens = ["greengoods", "gardens", 11155111];
    queryClient.setQueryData(gardens, [{ id: "garden" }]);
    queryClient.setQueryData(["wallet", "session"], "session-data");
    queryClient.setQueryData(["greengoods", "works", "online", "garden"], ["submitted"]);
    queryClient.setQueryData(["greengoods", "works", "merged", "garden"], ["private-draft"]);
    localStorage.setItem("__rq_pc__", "persisted-reads");
    useJoinRequestCountGrantStore
      .getState()
      .keepGrant("11155111:account", "0xgarden", { token: "grant", expiresAt: 4_000_000_000 });
    const deleteDatabase = vi.spyOn(indexedDB, "deleteDatabase");
    // Offline, letting go of a WalletConnect session never finishes.
    mocks.mockDisconnect.mockReturnValueOnce(new Promise<undefined>(() => {}));
    await act(async () => {
      await view.result.current.signOut();
    });
    expect(view.result.current.isAuthenticated).toBe(false);
    expect(useJoinRequestCountGrantStore.getState().grantsByScope).toEqual({});
    expect(queryClient.getQueryData(gardens)).toEqual([{ id: "garden" }]);
    expect(queryClient.getQueryData(["wallet", "session"])).toBeUndefined();
    expect(queryClient.getQueryData(["greengoods", "works", "online", "garden"])).toEqual([
      "submitted",
    ]);
    expect(queryClient.getQueryData(["greengoods", "works", "merged", "garden"])).toBeUndefined();
    expect(localStorage.getItem("__rq_pc__")).toBe("persisted-reads");
    expect(deleteDatabase).not.toHaveBeenCalled();
    expect(mocks.mockClearServiceWorkerCaches).not.toHaveBeenCalled();
    // Sign-out started letting go of the wallet but did not wait for it.
    expect(mocks.mockDisconnect).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(view.result.current.walletAddress).toBeNull();
    expect(view.result.current.authMode).toBeNull();
    view.rerender();
    expect(view.result.current.isAuthenticated).toBe(false);
    // The wallet signed out of is never silently reused by the next wallet login.
    act(() => view.result.current.loginWithWallet());
    expect(view.result.current.isAuthenticated).toBe(false);
    fetchSpy.mockRestore();
    deleteDatabase.mockRestore();
    queryClient.clear();
  });

  it("composes injected passkey adapters into a provider-owned auth actor", () => {
    const view = renderAuth(defaultPasskeyAdapters);

    // No Openfort services injected: the provider uses the default email sessions.
    expect(mocks.mockCreateAuthServices).toHaveBeenCalledWith(defaultPasskeyAdapters, undefined);
    expect(mocks.mockCreateAuthActor).toHaveBeenCalledWith({ source: "test-auth-services" });
    expect(mocks.mockGetAuthActor).not.toHaveBeenCalled();

    view.unmount();
  });

  it("lets go of the wallet on sign-out so the next wallet login asks for a wallet", async () => {
    const view = renderAuth();
    await waitForReady();
    act(() => view.result.current.loginWithWallet());
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    await waitFor(() => expect(view.result.current.walletAddress).toBe(TEST_WALLET));
    expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(1);

    let finishDisconnect = () => {};
    mocks.mockDisconnect.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        finishDisconnect = () => resolve(undefined);
      })
    );
    await act(async () => view.result.current.signOut());
    expect(view.result.current.isAuthenticated).toBe(false);
    expect(mocks.mockDisconnect).toHaveBeenCalledTimes(1);

    // Still letting go: the login waits rather than reusing the signed-out wallet.
    act(() => view.result.current.loginWithWallet());
    expect(view.result.current.isAuthenticated).toBe(false);
    expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(1);

    await act(async () => finishDisconnect());
    setAccount(disconnectedAccount);
    view.rerender();
    await waitFor(() => expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(2));
    expect(view.result.current.isAuthenticated).toBe(false);

    // The member can pick a different wallet, or the same one again.
    setAccount({ address: OTHER_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    await waitFor(() => expect(view.result.current.walletAddress).toBe(OTHER_WALLET));
    expect(view.result.current.authMode).toBe("wallet");
  });

  it.each([
    ["local", "isConnecting"],
    ["other-tab", "isConnecting"],
    ["local", "isReconnecting"],
    ["other-tab", "isReconnecting"],
  ] as const)("quarantines an unfinished connection after %s sign-out (%s) before accepting a fresh wallet", async (source, pendingFlag) => {
    const view = renderAuth();
    await waitForReady();
    act(() => view.result.current.loginWithWallet());
    setAccount({ [pendingFlag]: true, connector: rabbyConnector });
    view.rerender();
    await act(async () => {
      if (source === "local") await view.result.current.signOut();
      else {
        localStorage.removeItem(AUTH_MODE_STORAGE_KEY);
        localStorage.setItem("greengoods_signed_out", "true");
        publishSignOut();
        window.dispatchEvent(
          new StorageEvent("storage", { key: SIGN_OUT_REVISION_KEY, storageArea: localStorage })
        );
      }
    });
    expect(mocks.mockCloseAppKit).toHaveBeenCalledTimes(1);
    // No connection exists yet; disconnecting now cannot cancel the request.
    expect(mocks.mockDisconnect).not.toHaveBeenCalled();
    vi.useFakeTimers();
    try {
      act(() => view.result.current.loginWithWallet());
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    await waitFor(() => expect(mocks.mockDisconnect).toHaveBeenCalledTimes(1));
    expect(view.result.current.isAuthenticated).toBe(false);
    expect(view.result.current.externalWalletAddress).toBeNull();
    expect(localStorage.getItem(AUTH_MODE_STORAGE_KEY)).toBeNull();
    // The old result is discarded even if its account would match the next choice.
    setAccount(disconnectedAccount);
    view.rerender();
    await waitFor(() => expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(2));
    expect(view.result.current.isAuthenticated).toBe(false);
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    await waitFor(() => expect(view.result.current.walletAddress).toBe(TEST_WALLET));
    view.unmount();
  });

  it("allows a fresh wallet choice after the ended request is rejected", async () => {
    const view = renderAuth();
    await waitForReady();
    act(() => view.result.current.loginWithWallet());
    setAccount({ isConnecting: true, connector: rabbyConnector });
    view.rerender();
    await act(async () => view.result.current.signOut());
    act(() => view.result.current.loginWithWallet());
    setAccount(disconnectedAccount);
    view.rerender();
    await waitFor(() => expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(2));
    expect(mocks.mockDisconnect).not.toHaveBeenCalled();
    setAccount({ address: OTHER_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    await waitFor(() => expect(view.result.current.walletAddress).toBe(OTHER_WALLET));
    view.unmount();
  });

  it.each([
    "wallet",
    "embedded",
  ] as const)("offers a bounded fresh-page retry for a stalled %s request without accepting a late result", async (mode) => {
    const view = renderAuth();
    await waitForReady();
    act(() => view.result.current.loginWithWallet());
    setAccount({ isConnecting: true, connector: rabbyConnector });
    view.rerender();
    await act(async () => view.result.current.signOut());
    vi.useFakeTimers();
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
    try {
      act(() =>
        mode === "wallet"
          ? view.result.current.loginWithWallet()
          : view.result.current.loginWithEmbedded()
      );
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(view.result.current.walletReleaseStalled).toBe(true);
      expect(view.result.current.isAuthenticated).toBe(false);
      expect(localStorage.getItem(AUTH_MODE_STORAGE_KEY)).toBeNull();
      expect(reload).not.toHaveBeenCalled();
      act(() => view.result.current.loginWithWallet());
      expect(reload).toHaveBeenCalledOnce();
      setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
      view.rerender();
      await act(async () => {});
      expect(view.result.current.isAuthenticated).toBe(false);
      setAccount(disconnectedAccount);
      view.rerender();
      await act(async () => {});
      expect(view.result.current.walletReleaseStalled).toBe(false);
      expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(1);
      act(() => view.result.current.loginWithWallet());
      expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(2);
    } finally {
      reload.mockRestore();
      vi.useRealTimers();
      view.unmount();
    }
  });

  it("reconciles a logout published after actor startup but before provider mount", async () => {
    actor.stop();
    localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
    actor = createAuthTestActor("wallet", TEST_WALLET);
    getActorSignOutRevision(actor);
    actor.start();
    mocks.mockGetAuthActor.mockReturnValue(actor);
    await waitFor(() => expect(actor.getSnapshot().matches({ restoring: "wallet" })).toBe(true));
    localStorage.removeItem(AUTH_MODE_STORAGE_KEY);
    publishSignOut();
    const view = renderAuth();
    await waitFor(() => expect(actor.getSnapshot().matches("unauthenticated")).toBe(true));
    act(() => actor.send({ type: "RESTORE_TIMEOUT" }));
    expect(view.result.current.isAuthenticated).toBe(false);
    expect(view.result.current.walletAddress).toBeNull();
    expect(localStorage.getItem(AUTH_MODE_STORAGE_KEY)).toBeNull();
    view.unmount();
    actor.stop();
  });

  it.each([
    "passkey",
    "unmount",
  ] as const)("cancels stalled-wallet recovery on %s without admitting the old request", async (cancel) => {
    const view = renderAuth();
    await waitForReady();
    act(() => view.result.current.loginWithWallet());
    setAccount({ isConnecting: true, connector: rabbyConnector });
    view.rerender();
    await act(async () => view.result.current.signOut());
    vi.useFakeTimers();
    try {
      act(() => view.result.current.loginWithWallet());
      if (cancel === "passkey") await act(async () => view.result.current.loginWithPasskey());
      else view.unmount();
      await act(async () => vi.advanceTimersByTimeAsync(11_000));
      expect(view.result.current.walletReleaseStalled).toBe(false);
      expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(1);
      if (cancel === "passkey") {
        setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
        view.rerender();
        await act(async () => {});
        expect(view.result.current.isAuthenticated).toBe(false);
        expect(view.result.current.externalWalletAddress).toBeNull();
      }
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it("keeps a late wallet quarantined when release fails and lets an explicit retry release it", async () => {
    const view = renderAuth();
    await waitForReady();
    act(() => view.result.current.loginWithWallet());
    setAccount({ isConnecting: true, connector: rabbyConnector });
    view.rerender();
    await act(async () => view.result.current.signOut());
    mocks.mockDisconnect.mockRejectedValueOnce(new Error("Transport unavailable"));
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    await act(async () => {});
    expect(mocks.mockDisconnect).toHaveBeenCalledTimes(1);
    expect(view.result.current.isAuthenticated).toBe(false);
    act(() => view.result.current.loginWithWallet());
    await waitFor(() => expect(mocks.mockDisconnect).toHaveBeenCalledTimes(2));
    expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(1);
    setAccount(disconnectedAccount);
    view.rerender();
    await waitFor(() => expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(2));
    expect(view.result.current.isAuthenticated).toBe(false);
    view.unmount();
  });

  it.each([
    ["wallet", rabbyConnector, TEST_WALLET],
    ["embedded", embeddedConnector, EMBEDDED_WALLET],
  ] as const)("clears a %s session when another tab signs out without echoing it", async (mode, connector, address) => {
    localStorage.setItem(AUTH_MODE_STORAGE_KEY, mode);
    setAccount({ address, isConnected: true, connector });
    const view = renderAuth();
    await waitFor(() => expect(view.result.current.isAuthenticated).toBe(true));
    localStorage.setItem("greengoods_credential", "recovery-credential");
    localStorage.removeItem(AUTH_MODE_STORAGE_KEY);
    localStorage.setItem("greengoods_signed_out", "true");
    localStorage.setItem("greengoods_sign_out_revision", "other-tab-logout");
    act(() =>
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "greengoods_sign_out_revision",
          newValue: "other-tab-logout",
          storageArea: localStorage,
        })
      )
    );
    expect(view.result.current.isAuthenticated).toBe(false);
    expect(view.result.current.walletAddress).toBeNull();
    expect(view.result.current.embeddedAddress).toBeNull();
    expect(localStorage.getItem("greengoods_credential")).toBe("recovery-credential");
    expect(localStorage.getItem("greengoods_sign_out_revision")).toBe("other-tab-logout");
    view.rerender();
    expect(view.result.current.isAuthenticated).toBe(false);
    view.unmount();
  });

  it("revokes a restored passkey capability on another-tab logout while keeping its recovery metadata", async () => {
    const credential = createMockP256Credential() as unknown as PasskeySessionResult["credential"];
    const client =
      createMockSmartAccountClient() as unknown as PasskeySessionResult["smartAccountClient"];
    const resolver = createSmartAccountClientResolver({
      credential,
      primaryClient: client,
      primaryChainId: 11155111,
      expectedAddress: TEST_WALLET,
      buildSmartAccount: vi.fn(),
    });
    const session: PasskeySessionResult = {
      credential,
      smartAccountClient: client,
      smartAccountAddress: TEST_WALLET,
      resolveSmartAccountClient: resolver,
      userName: "gardener",
    };
    actor.stop();
    actor = createAuthTestActor(null, null, async () => session);
    mocks.mockGetAuthActor.mockReturnValue(actor);
    actor.start();
    localStorage.setItem("greengoods_credential", JSON.stringify(credential));
    const view = renderAuth();
    await waitFor(() => expect(view.result.current.authMode).toBe("passkey"));
    localStorage.setItem("greengoods_signed_out", "true");
    publishSignOut();
    act(() =>
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SIGN_OUT_REVISION_KEY,
          storageArea: localStorage,
        })
      )
    );
    expect(view.result.current.isAuthenticated).toBe(false);
    expect(view.result.current.credential).toBeNull();
    expect(view.result.current.smartAccountAddress).toBeNull();
    expect(view.result.current.resolveSmartAccountClient).toBeNull();
    await expect(resolver(11155111)).rejects.toMatchObject({ code: "session_expired" });
    expect(localStorage.getItem("greengoods_credential")).toBe(JSON.stringify(credential));
    view.unmount();
    actor.stop();
  });

  it("cancels a wallet login waiting on disconnect when another tab signs out", async () => {
    const view = renderAuth();
    await waitForReady();
    act(() => view.result.current.loginWithWallet());
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    await waitFor(() => expect(view.result.current.isAuthenticated).toBe(true));
    let finishDisconnect = () => {};
    mocks.mockDisconnect.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        finishDisconnect = () => resolve(undefined);
      })
    );
    await act(async () => view.result.current.signOut());
    act(() => view.result.current.loginWithWallet());
    const opens = mocks.mockOpenAppKit.mock.calls.length;
    publishSignOut();
    // The release may settle before the background tab receives its storage event.
    await act(async () => finishDisconnect());
    expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(opens);
    expect(view.result.current.isAuthenticated).toBe(false);
    view.unmount();
  });

  it.each([
    "loginWithPasskey",
    "createAccount",
  ] as const)("cancels %s before its disconnect finishes after another-tab logout", async (method) => {
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    const view = renderAuth();
    await waitForReady();
    let finishDisconnect = () => {};
    mocks.mockDisconnect.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        finishDisconnect = () => resolve(undefined);
      })
    );
    let login: Promise<void>;
    act(() => {
      login = view.result.current[method]("gardener");
    });
    localStorage.removeItem(AUTH_MODE_STORAGE_KEY);
    localStorage.setItem("greengoods_signed_out", "true");
    // Delivery can be delayed; the pending action must check storage itself.
    publishSignOut();
    await act(async () => {
      finishDisconnect();
      await login;
    });
    expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);
    expect(localStorage.getItem(AUTH_MODE_STORAGE_KEY)).toBeNull();
    expect(view.result.current.isAuthenticated).toBe(false);
    view.unmount();
  });

  it("goes ahead with only the latest login chosen while the wallet lets go", async () => {
    const view = renderAuth();
    await waitForReady();
    act(() => view.result.current.loginWithWallet());
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    await waitFor(() => expect(view.result.current.walletAddress).toBe(TEST_WALLET));

    let finishDisconnect = () => {};
    mocks.mockDisconnect.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        finishDisconnect = () => resolve(undefined);
      })
    );
    await act(async () => view.result.current.signOut());
    act(() => view.result.current.loginWithWallet());
    act(() => view.result.current.loginWithEmbedded());
    const opensBefore = mocks.mockOpenAppKit.mock.calls.length;

    await act(async () => finishDisconnect());
    setAccount(disconnectedAccount);
    view.rerender();
    await waitFor(() => expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(opensBefore + 1));

    // The member's last choice, an embedded login, is the one that proceeds.
    setAccount({ address: EMBEDDED_WALLET, isConnected: true, connector: embeddedConnector });
    view.rerender();
    await waitFor(() => expect(view.result.current.authMode).toBe("embedded"));
    expect(localStorage.getItem(AUTH_MODE_STORAGE_KEY)).toBe("embedded");
    expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(opensBefore + 1);
  });

  it("drops a deferred wallet login when the member chooses a passkey instead", async () => {
    const view = renderAuth();
    await waitForReady();
    act(() => view.result.current.loginWithWallet());
    setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
    view.rerender();
    await waitFor(() => expect(view.result.current.walletAddress).toBe(TEST_WALLET));

    let finishDisconnect = () => {};
    mocks.mockDisconnect.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        finishDisconnect = () => resolve(undefined);
      })
    );
    await act(async () => view.result.current.signOut());
    act(() => view.result.current.loginWithWallet());
    await act(async () => view.result.current.loginWithPasskey("gardener"));
    const opensBefore = mocks.mockOpenAppKit.mock.calls.length;

    await act(async () => finishDisconnect());
    setAccount(disconnectedAccount);
    view.rerender();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(opensBefore);
    expect(localStorage.getItem(AUTH_MODE_STORAGE_KEY)).toBe("passkey");
  });

  it("keeps embedded logout local and requires explicit intent to use the connection again", async () => {
    const view = renderAuth();
    await waitForReady();
    setAccount({ address: EMBEDDED_WALLET, isConnected: true, connector: embeddedConnector });
    view.rerender();
    act(() => view.result.current.loginWithEmbedded());
    await waitFor(() => expect(view.result.current.authMode).toBe("embedded"));
    await act(async () => view.result.current.signOut());
    expect(view.result.current.isAuthenticated).toBe(false);
    view.rerender();
    expect(view.result.current.isAuthenticated).toBe(false);
    expect(mocks.mockDisconnect).not.toHaveBeenCalled();
    act(() => view.result.current.loginWithEmbedded());
    await waitFor(() => expect(view.result.current.authMode).toBe("embedded"));
    expect(view.result.current.embeddedAddress).toBe(EMBEDDED_WALLET);
  });

  it("authenticates a manual wallet login after the passive restore guard has already been spent", async () => {
    localStorage.setItem(AUTH_MODE_STORAGE_KEY, "embedded");
    const view = renderAuth();
    await waitForReady();

    setAccount({
      address: EMBEDDED_WALLET,
      isConnected: true,
      isConnecting: false,
      connector: embeddedConnector,
    });
    view.rerender();

    await waitFor(() => {
      expect(view.result.current.authMode).toBe("embedded");
    });

    act(() => {
      actor.send({ type: "SIGN_OUT" });
    });
    localStorage.removeItem(AUTH_MODE_STORAGE_KEY);
    setAccount(disconnectedAccount);
    view.rerender();

    await waitFor(() => {
      expect(view.result.current.isAuthenticated).toBe(false);
    });

    act(() => {
      view.result.current.loginWithWallet();
    });

    expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(1);

    setAccount({
      address: TEST_WALLET,
      isConnected: true,
      isConnecting: false,
      connector: rabbyConnector,
    });
    view.rerender();

    await waitFor(() => {
      expect(view.result.current.authMode).toBe("wallet");
    });
    expect(view.result.current.walletAddress).toBe(TEST_WALLET);
  });

  it("authenticates immediately when a non-embedded wallet is already connected", async () => {
    setAccount({
      address: TEST_WALLET,
      isConnected: true,
      isConnecting: false,
      connector: rabbyConnector,
    });
    const openfort = { ...openfortSessionServices, endUnfinishedSignIn: vi.fn() };
    const view = renderAuth(undefined, openfort);
    await waitForReady();
    expect(openfort.endUnfinishedSignIn).not.toHaveBeenCalled();

    act(() => {
      view.result.current.loginWithWallet();
    });

    await waitFor(() => {
      expect(view.result.current.authMode).toBe("wallet");
    });
    expect(view.result.current.walletAddress).toBe(TEST_WALLET);
    expect(mocks.mockOpenAppKit).not.toHaveBeenCalled();
    // A wallet session ends an email sign-in that a closed page left on this phone.
    expect(openfort.endUnfinishedSignIn).toHaveBeenCalledTimes(1);
  });

  it("does not authenticate an AppKit embedded connector through wallet intent", async () => {
    const view = renderAuth();
    await waitForReady();

    act(() => {
      view.result.current.loginWithWallet();
    });

    setAccount({
      address: EMBEDDED_WALLET,
      isConnected: true,
      isConnecting: false,
      connector: embeddedConnector,
    });
    view.rerender();

    await waitFor(() => {
      expect(view.result.current.externalWalletConnected).toBe(true);
    });
    expect(view.result.current.isAuthenticated).toBe(false);
    expect(view.result.current.authMode).toBeNull();
  });

  it("keeps passive wallet restore working for page-load reconnects", async () => {
    localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
    setAccount({
      address: TEST_WALLET,
      isConnected: true,
      isConnecting: false,
      connector: rabbyConnector,
    });

    const view = renderAuth();

    await waitFor(() => {
      expect(view.result.current.authMode).toBe("wallet");
    });
    expect(view.result.current.walletAddress).toBe(TEST_WALLET);
    expect(mocks.mockTrackWalletRestore).toHaveBeenCalledWith({
      authMode: "wallet",
      outcome: "started",
    });
    expect(mocks.mockTrackWalletRestore).toHaveBeenCalledWith(
      expect.objectContaining({ authMode: "wallet", outcome: "success" })
    );
  });

  it("keeps a delayed wallet restore protected beyond two seconds", async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
      actor.stop();
      actor = createAuthTestActor("wallet");
      actor.start();
      mocks.mockGetAuthActor.mockReturnValue(actor);

      const view = renderAuth();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(actor.getSnapshot().matches({ restoring: "wallet" })).toBe(true);
      expect(view.result.current.isReady).toBe(false);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_500);
      });

      expect(view.result.current.isReady).toBe(false);
      expect(mocks.mockTrackWalletRestore).toHaveBeenCalledWith(
        expect.objectContaining({ authMode: "wallet", outcome: "delayed" })
      );

      setAccount({
        address: TEST_WALLET,
        isConnected: true,
        isConnecting: false,
        connector: rabbyConnector,
      });
      view.rerender();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(view.result.current.isReady).toBe(true);
      expect(view.result.current.authMode).toBe("wallet");
      expect(mocks.mockTrackWalletRestore).toHaveBeenCalledWith(
        expect.objectContaining({ authMode: "wallet", outcome: "success" })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  // PRD-1499: a remembered wallet that never answered held the App behind its
  // launch screen for the whole restore window, 15 s at every launch.
  it("opens a remembered wallet account at once when its wallet never answers", async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
      actor.stop();
      actor = createAuthTestActor("wallet", TEST_WALLET);
      actor.start();
      mocks.mockGetAuthActor.mockReturnValue(actor);

      // No connector ever reports, and asking it again changes nothing.
      const view = renderAuth();
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));

      // The App is usable on the remembered account while the wallet is still asked.
      expect(actor.getSnapshot().matches({ restoring: "wallet" })).toBe(true);
      expect(view.result.current.isReady).toBe(true);
      expect(view.result.current.isAuthenticated).toBe(true);
      expect(view.result.current.authMode).toBe("wallet");
      expect(view.result.current.walletAddress).toBe(TEST_WALLET);
      expect(view.result.current.walletRestore).toBe("restoring");

      await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));

      // The window ends without an answer: the session stays and says so.
      expect(view.result.current.isReady).toBe(true);
      expect(view.result.current.walletAddress).toBe(TEST_WALLET);
      expect(view.result.current.walletRestore).toBe("failed");
      expect(mocks.mockTrackWalletRestore).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: "failed", reason: "timeout", sessionKept: true })
      );

      // The wallet answering later clears it.
      setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
      view.rerender();
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      expect(view.result.current.walletRestore).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // PRD-1499, PRD-1504: wagmi restores the last page's connection as `reconnecting`, on a
  // stored stand-in for its connector, and reports the stored address as connected. A wallet
  // that never answers leaves it there, and sends went ahead without the wallet.
  it("keeps a remembered wallet unanswered while wagmi only restores its connection", async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
      actor.stop();
      actor = createAuthTestActor("wallet", TEST_WALLET);
      actor.start();
      mocks.mockGetAuthActor.mockReturnValue(actor);
      const restored = { ...rabbyConnector, uid: "last-page" };
      setAccount({
        address: TEST_WALLET,
        isConnected: true,
        isReconnecting: true,
        connector: restored,
      });

      const view = renderAuth();
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      expect(view.result.current.isReady).toBe(true);
      expect(view.result.current.externalWalletConnected).toBe(false);
      expect(view.result.current.walletRestore).toBe("restoring");

      await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
      expect(view.result.current.walletAddress).toBe(TEST_WALLET);
      expect(view.result.current.walletRestore).toBe("failed");
      expect(mocks.mockTrackWalletRestore).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: "failed", reason: "timeout", sessionKept: true })
      );

      // Reconnect asks for a wallet. A connect that fails leaves wagmi reporting the stand-in
      // as connected, which is still no answer.
      act(() => view.result.current.loginWithWallet());
      expect(mocks.mockOpenAppKit).toHaveBeenCalledTimes(1);
      setAccount({ address: TEST_WALLET, isConnected: true, connector: restored });
      view.rerender();
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      expect(view.result.current.walletRestore).toBe("failed");

      // The wallet answers through this page's connector while wagmi still asks the others.
      setAccount({
        address: TEST_WALLET,
        isConnected: true,
        isReconnecting: true,
        connector: rabbyConnector,
      });
      view.rerender();
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      expect(view.result.current.externalWalletConnected).toBe(true);
      expect(view.result.current.walletRestore).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // PRD-1575: wagmi skips a restore asked for while another runs, such as AppKit's restore of a
  // WalletConnect session that registers just after launch. When the launch restore settles
  // with no wallet, the App asks once more instead of waiting for the next return.
  it("asks again when a restore settles with no wallet while the App still waits", async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
      actor.stop();
      actor = createAuthTestActor("wallet", TEST_WALLET);
      actor.start();
      mocks.mockGetAuthActor.mockReturnValue(actor);
      // One config for the page, as wagmi's provider gives; its status reads the account live.
      const pageConfig = mocks.mockUseConfig() as { id: string; connectors?: unknown[] };
      const connectors: unknown[] = [rabbyConnector, embeddedConnector];
      pageConfig.connectors = connectors;
      mocks.mockUseConfig.mockImplementation(() => pageConfig);
      // A returning wallet: wagmi restores the last connection as `reconnecting`.
      setAccount({ isReconnecting: true });

      const view = renderAuth();
      await act(async () => void (await vi.advanceTimersByTimeAsync(3_000)));
      // The connection check lands mid-restore. wagmi would skip an ask now, so none is spent.
      await act(async () => void (await connectivityStore.check()));
      expect(view.result.current.walletRestore).toBe("restoring");
      expect(mocks.mockReconnect).not.toHaveBeenCalled();

      // The launch restore settles past a silent wallet: the App asks again.
      setAccount(disconnectedAccount);
      view.rerender();
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(1);

      // That ask settles too, with the same wallets: nothing new to ask.
      setAccount({ isConnecting: true });
      view.rerender();
      setAccount(disconnectedAccount);
      view.rerender();
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(1);

      // WalletConnect registered meanwhile, and its own restore was skipped: ask once more.
      connectors.push(walletConnectConnector);
      setAccount({ isConnecting: true });
      view.rerender();
      setAccount(disconnectedAccount);
      view.rerender();
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(2);

      // A wallet that never answers still ends in one notice.
      await act(async () => void (await vi.advanceTimersByTimeAsync(12_000)));
      expect(view.result.current.walletRestore).toBe("failed");
      expect(
        mocks.mockTrackWalletRestore.mock.calls.filter(
          ([event]) => (event as { reason?: string }).reason === "timeout"
        )
      ).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends a bounded restore with privacy-safe timeout telemetry", async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
      actor.stop();
      actor = createAuthTestActor("wallet");
      actor.start();
      mocks.mockGetAuthActor.mockReturnValue(actor);

      const view = renderAuth();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });

      // With no remembered address there is no identity to keep.
      expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);
      expect(view.result.current.isReady).toBe(true);
      expect(mocks.mockTrackWalletRestore).toHaveBeenCalledWith(
        expect.objectContaining({
          authMode: "wallet",
          outcome: "failed",
          reason: "timeout",
          sessionKept: false,
        })
      );
      expect(JSON.stringify(mocks.mockTrackWalletRestore.mock.calls)).not.toContain(TEST_WALLET);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an offline restore readable and only spends the deadline once reconnected", async () => {
    vi.useFakeTimers();
    try {
      // The setup shim rebuilds the window listener map per test, so the
      // store's own listeners never see a dispatched event; drive it directly.
      Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      await connectivityStore.check();
      localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
      actor.stop();
      actor = createAuthTestActor("wallet", TEST_WALLET);
      actor.start();
      mocks.mockGetAuthActor.mockReturnValue(actor);

      const view = renderAuth();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });

      // Offline, the remembered wallet keeps the session usable read-only and
      // the connector is never asked to reconnect.
      expect(actor.getSnapshot().matches({ restoring: "wallet" })).toBe(true);
      expect(view.result.current.isAuthenticated).toBe(true);
      expect(view.result.current.isReady).toBe(true);
      expect(view.result.current.walletRestore).toBe("restoring");
      expect(mocks.mockTrackWalletRestore).not.toHaveBeenCalledWith(
        expect.objectContaining({ outcome: "failed", reason: "timeout" })
      );
      expect(mocks.mockReconnect).not.toHaveBeenCalled();

      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        expect(mocks.mockReconnect).not.toHaveBeenCalled();
        await connectivityStore.check();
      });
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      // The remembered wallet stays signed in once the window ends.
      expect(actor.getSnapshot().matches({ authenticated: "wallet" })).toBe(true);
      expect(view.result.current.isReady).toBe(true);
      expect(view.result.current.walletAddress).toBe(TEST_WALLET);
      expect(mocks.mockTrackWalletRestore).toHaveBeenCalledWith(
        expect.objectContaining({
          authMode: "wallet",
          outcome: "failed",
          reason: "timeout",
          sessionKept: true,
        })
      );

      // Kept, it asks the wallet again when the connection comes back, not on every check.
      const reconnects = mocks.mockReconnect.mock.calls.length;
      await act(async () => void (await connectivityStore.check()));
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(reconnects);
      Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      await act(async () => void (await connectivityStore.check()));
      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      await act(async () => void (await connectivityStore.check()));
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(reconnects + 1);
    } finally {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      await connectivityStore.check();
      vi.useRealTimers();
    }
  });

  it("does not spend the restore deadline while the app is in the background", async () => {
    vi.useFakeTimers();
    try {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "hidden",
      });
      localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
      actor.stop();
      actor = createAuthTestActor("wallet");
      actor.start();
      mocks.mockGetAuthActor.mockReturnValue(actor);

      const view = renderAuth();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });

      expect(actor.getSnapshot().matches({ restoring: "wallet" })).toBe(true);
      expect(view.result.current.isReady).toBe(false);
      expect(mocks.mockTrackWalletRestore).not.toHaveBeenCalledWith(
        expect.objectContaining({ outcome: "failed", reason: "timeout" })
      );

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
      act(() => document.dispatchEvent(new Event("visibilitychange")));

      expect(mocks.mockReconnect).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  // PRD-1001: Take This Up on a phone sends the member to the wallet app, the
  // WalletConnect session drops there, and the wallet does not answer in time.
  it("keeps a wallet member signed in when the wallet drops while they sign in it", async () => {
    vi.useFakeTimers();
    const setVisibility = (value: "hidden" | "visible") => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value });
      act(() => document.dispatchEvent(new Event("visibilitychange")));
    };
    const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    try {
      const view = renderAuth();
      await settle();
      act(() => view.result.current.loginWithWallet());
      setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
      view.rerender();
      await settle();
      expect(view.result.current.authMode).toBe("wallet");

      setVisibility("hidden");
      setAccount(disconnectedAccount);
      view.rerender();
      await settle(4 * 60_000);
      setVisibility("visible");
      await settle(15_000);

      expect(view.result.current.isAuthenticated).toBe(true);
      expect(view.result.current.isReady).toBe(true);
      expect(view.result.current.authMode).toBe("wallet");
      expect(view.result.current.walletAddress).toBe(TEST_WALLET);
      expect(view.result.current.externalWalletConnected).toBe(false);
      expect(mocks.mockTrackWalletRestore).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: "failed", reason: "timeout", sessionKept: true })
      );

      // Every return to the app asks the wallet again until it answers, even
      // when an earlier attempt never settles.
      const reconnects = mocks.mockReconnect.mock.calls.length;
      mocks.mockReconnect.mockReturnValueOnce(new Promise<never>(() => {}));
      setVisibility("hidden");
      setVisibility("visible");
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(reconnects + 1);
      setVisibility("hidden");
      setVisibility("visible");
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(reconnects + 2);

      setAccount({ address: TEST_WALLET, isConnected: true, connector: rabbyConnector });
      view.rerender();
      await settle();
      expect(view.result.current.externalWalletConnected).toBe(true);
      expect(view.result.current.walletAddress).toBe(TEST_WALLET);
      expect(mocks.mockTrackWalletRestore).toHaveBeenCalledWith({
        authMode: "wallet",
        outcome: "reconnected",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  // PRD-1540: Reconnect sends a phone to the wallet app to approve a new pairing. Coming back
  // ran the kept session's own reconnect while that pairing was still landing; it reported the
  // wallet gone mid-connect and could delete the new session, so the notice kept returning.
  it("leaves a Reconnect in progress alone, and stays quiet once the wallet answers", async () => {
    vi.useFakeTimers();
    let modalOpen = false;
    mocks.mockGetAppKit.mockReturnValue({
      open: () => {
        modalOpen = true;
      },
      close: mocks.mockCloseAppKit,
      getState: () => ({ open: modalOpen }),
      subscribeState: () => () => {},
    });
    const setVisibility = (value: "hidden" | "visible") => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value });
      act(() => document.dispatchEvent(new Event("visibilitychange")));
    };
    const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const goOnline = async (online: boolean) => {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
      await act(async () => void (await connectivityStore.check()));
    };
    try {
      localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
      actor.stop();
      actor = createAuthTestActor("wallet", TEST_WALLET);
      actor.start();
      mocks.mockGetAuthActor.mockReturnValue(actor);
      const view = renderAuth();
      await settle(15_000);
      expect(view.result.current.walletRestore).toBe("failed");

      // Reconnect: the modal opens a new pairing and the phone switches to the wallet app,
      // which can happen before the App draws again.
      act(() => view.result.current.loginWithWallet());
      setAccount({ isConnecting: true });
      setVisibility("hidden");
      await settle(30_000);
      const reconnects = mocks.mockReconnect.mock.calls.length;

      // Back from the wallet app while the approval is still landing: the App waits for it.
      setVisibility("visible");
      await goOnline(false);
      await goOnline(true);
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(reconnects);

      // The person closes the modal before approving. The wallet can still approve the request
      // while wagmi is connecting, so a return then leaves it alone too.
      modalOpen = false;
      view.rerender();
      setVisibility("hidden");
      setVisibility("visible");
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(reconnects);

      // The request ends unapproved: the kept session asks again on the next return.
      setAccount(disconnectedAccount);
      view.rerender();
      setVisibility("hidden");
      setVisibility("visible");
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(reconnects + 1);
      expect(view.result.current.walletRestore).toBe("failed");

      // Reconnect again, and this time the wallet answers.
      act(() => view.result.current.loginWithWallet());
      view.rerender();
      setAccount({ address: TEST_WALLET, isConnected: true, connector: walletConnectConnector });
      modalOpen = false;
      view.rerender();
      await settle();
      expect(view.result.current.walletRestore).toBeNull();

      // Returning, and going offline and back, leave the answered wallet alone.
      setVisibility("hidden");
      setVisibility("visible");
      await goOnline(false);
      await goOnline(true);
      await settle(20_000);
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(reconnects + 1);
      expect(view.result.current.walletRestore).toBeNull();
      // One failure, told once: the notice is raised only when a restore window ends unanswered.
      const failures = mocks.mockTrackWalletRestore.mock.calls.filter(
        ([event]) => event.outcome === "failed"
      );
      expect(failures).toHaveLength(1);
    } finally {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      await connectivityStore.check();
      vi.useRealTimers();
    }
  });

  it("keeps asking the remembered wallet when only an embedded connector answers", async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
      actor.stop();
      actor = createAuthTestActor("wallet", TEST_WALLET);
      actor.start();
      mocks.mockGetAuthActor.mockReturnValue(actor);
      setAccount({ address: EMBEDDED_WALLET, isConnected: true, connector: embeddedConnector });

      const view = renderAuth();
      await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
      expect(view.result.current.walletAddress).toBe(TEST_WALLET);
      expect(view.result.current.externalWalletConnected).toBe(true);

      const reconnects = mocks.mockReconnect.mock.calls.length;
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      expect(mocks.mockReconnect).toHaveBeenCalledTimes(reconnects + 1);

      // Signing out leaves the unrelated embedded connection alone.
      await act(async () => view.result.current.signOut());
      expect(view.result.current.isAuthenticated).toBe(false);
      expect(mocks.mockDisconnect).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries a restoring connector when the app comes back online", async () => {
    localStorage.setItem(AUTH_MODE_STORAGE_KEY, "wallet");
    actor.stop();
    actor = createAuthTestActor("wallet");
    actor.start();
    mocks.mockGetAuthActor.mockReturnValue(actor);

    const view = renderAuth();
    await waitFor(() => {
      expect(actor.getSnapshot().matches({ restoring: "wallet" })).toBe(true);
    });

    window.dispatchEvent(new Event("online"));

    expect(mocks.mockReconnect).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  // PRD-1049: on some older Android phones, choosing MetaMask never opens the
  // wallet app, and the sign-in screen waited with no end and no record of it.
  describe("wallet sign-in attempts", () => {
    type AppKitEventsState = { timestamp: number; data: Record<string, unknown> };
    let captured: Array<{ event: string; properties: Record<string, unknown> }>;
    let unregisterSink: () => void;
    let appKit: ReturnType<typeof createFakeAppKit>;

    /** The wallet modal as AuthProvider sees it: its open state and its event stream. */
    function createFakeAppKit() {
      let open = false;
      const stateListeners = new Set<() => void>();
      let eventsListener: ((state: AppKitEventsState) => void) | null = null;
      let lastState: AppKitEventsState | null = null;
      const setOpen = (next: boolean) => {
        open = next;
        for (const listener of stateListeners) listener();
      };
      return {
        open: vi.fn(async () => setOpen(true)),
        close: vi.fn(async () => setOpen(false)),
        getState: () => ({ open }),
        subscribeState: (listener: () => void) => {
          stateListeners.add(listener);
          return () => void stateListeners.delete(listener);
        },
        subscribeEvents: (listener: (state: AppKitEventsState) => void) => {
          eventsListener = listener;
          return () => {
            if (eventsListener === listener) eventsListener = null;
          };
        },
        emit: (event: string, properties: Record<string, unknown> = {}) => {
          lastState = { timestamp: Date.now(), data: { type: "track", event, properties } };
          const state = lastState;
          act(() => eventsListener?.(state));
        },
        /** The events store notifies for its own bookkeeping too, still holding its last event. */
        renotify: () => act(() => lastState && eventsListener?.(lastState)),
        dismiss: () => act(() => setOpen(false)),
      };
    }

    const recorded = (event: string) =>
      captured.filter((entry) => entry.event === event).map((entry) => entry.properties);
    const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const setVisibility = (value: "hidden" | "visible") => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value });
      act(() => document.dispatchEvent(new Event("visibilitychange")));
    };
    const tap = () => act(() => document.dispatchEvent(new Event("pointerdown")));

    beforeEach(() => {
      appKit = createFakeAppKit();
      mocks.mockGetAppKit.mockReturnValue(appKit);
      captured = [];
      // Each test is a fresh page for the sign-in family: no press from an earlier test waits.
      forgetSignInAttempts();
      unregisterSink = registerTelemetrySink({
        capture: (event, properties) => captured.push({ event, properties }),
        isReady: () => true,
      });
    });

    afterEach(() => unregisterSink());

    it("reports an Openfort mobile timeout once and allows a new wallet selection", async () => {
      vi.useFakeTimers();
      try {
        const view = renderOpenfortAuth();
        await settle();
        act(() => view.result.current.loginWithWallet());
        view.modal.emit({ type: "selected", wallet: "rainbow", platform: "mobile" });
        await settle(19_999);
        expect(view.result.current.walletConnectFailure).toBeNull();
        await settle(1);
        expect(view.result.current.walletConnectFailure).toBe("timeout");
        view.modal.emit({ type: "failed", reason: "cancelled" });
        expect(view.modal.isOpen()).toBe(true);

        view.modal.emit({ type: "selected", wallet: "rabby", platform: "qrcode" });
        await settle(30_000);
        expect(view.result.current.walletConnectFailure).toBeNull();
        view.modal.emit({ type: "failed", reason: "connect_error" });
        expect(view.result.current.walletConnectFailure).toBe("connect_error");
        expect(recorded("auth_wallet_connect_failed")).toEqual([
          expect.objectContaining({ reason: "timeout", wallet: "rainbow", platform: "mobile" }),
          expect.objectContaining({ reason: "connect_error", wallet: "rabby", platform: "qrcode" }),
        ]);
        expect(mocks.mockGetAppKit).not.toHaveBeenCalled();
        // One sign-in press, still open: failures inside the chooser are not its ending (PRD-1601).
        expect(recorded("sign_in_started")).toEqual([
          expect.objectContaining({ method: "wallet", attempt_id: expect.any(String) }),
        ]);
        expect(recorded("sign_in_failed")).toEqual([]);
        expect(recorded("sign_in_cancelled")).toEqual([]);

        // Closing the chooser ends the press with its last failure, not as a cancel.
        act(() => view.modal.close());
        expect(recorded("sign_in_failed")).toEqual([
          expect.objectContaining({
            method: "wallet",
            reason: "connect_error",
            attempt_id: recorded("sign_in_started")[0]!.attempt_id,
          }),
        ]);
        expect(recorded("sign_in_cancelled")).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("starts a wallet press in the providers chooser only when a wallet is picked", async () => {
      vi.useFakeTimers();
      try {
        const view = renderOpenfortAuth();
        await settle();
        // Opened for other ways in, such as an email code, and closed: no wallet sign-in.
        act(() => view.modal.openProviders());
        act(() => view.modal.close());
        expect(recorded("sign_in_started")).toEqual([]);
        expect(recorded("sign_in_cancelled")).toEqual([]);

        act(() => view.modal.openProviders());
        view.modal.emit({ type: "selected", wallet: "rabby", platform: "desktop" });
        act(() => view.modal.close());
        expect(recorded("sign_in_started")).toEqual([
          expect.objectContaining({ method: "wallet" }),
        ]);
        expect(recorded("sign_in_cancelled")).toEqual([
          expect.objectContaining({ method: "wallet", reason: "cancelled" }),
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("times out a phone wallet whose app never opens, and records a later answer", async () => {
      vi.useFakeTimers();
      try {
        const view = renderAuth();
        await settle();
        act(() => view.result.current.loginWithWallet());
        expect(appKit.open).toHaveBeenCalledTimes(1);

        // The modal hands MetaMask a WalletConnect request, but MetaMask never comes up.
        setAccount({ isConnecting: true });
        view.rerender();
        appKit.emit("SELECT_WALLET", { name: "MetaMask", platform: "mobile" });
        await settle(15_000);
        // The screen turns off and on again: that is not the wallet app opening.
        setVisibility("hidden");
        await settle(60_000);
        setVisibility("visible");
        await settle(15_000);
        appKit.renotify();
        await settle(4_999);
        expect(recorded("auth_wallet_connect_failed")).toEqual([]);

        await settle(1);
        expect(recorded("auth_wallet_connect_failed")).toEqual([
          expect.objectContaining({
            reason: "timeout",
            wallet: "metamask",
            platform: "mobile",
            app_opened: false,
          }),
        ]);
        expect(view.result.current.walletConnectFailure).toBe("timeout");
        // The modal stays open: its own Open button can still reach the wallet.
        expect(appKit.close).not.toHaveBeenCalled();

        // Open brings MetaMask up; the member declines once, then approves.
        tap();
        setVisibility("hidden");
        appKit.emit("USER_REJECTED", { message: "User rejected the request." });
        await settle(10_000);
        setVisibility("visible");
        setAccount({ address: TEST_WALLET, isConnected: true, connector: walletConnectConnector });
        view.rerender();
        await settle();

        expect(view.result.current.authMode).toBe("wallet");
        expect(view.result.current.walletConnectFailure).toBeNull();
        expect(recorded("auth_wallet_connect_failed")).toHaveLength(1);
        expect(recorded("auth_wallet_connect_success")).toEqual([
          expect.objectContaining({ wallet: "metamask", platform: "mobile", timed_out: true }),
        ]);
        expect(JSON.stringify(captured).toLowerCase()).not.toContain(TEST_WALLET.toLowerCase());
      } finally {
        vi.useRealTimers();
      }
    });

    it("never times out a wallet app that opened, and records the modal closed after it", async () => {
      vi.useFakeTimers();
      try {
        const view = renderAuth();
        await settle();
        act(() => view.result.current.loginWithWallet());

        // MetaMask comes up as soon as it is chosen, and the member returns unanswered.
        appKit.emit("SELECT_WALLET", { name: "MetaMask", platform: "mobile" });
        await settle(1_000);
        setVisibility("hidden");
        await settle(60_000);
        setVisibility("visible");
        await settle(30_000);

        // Rainbow comes up only from the modal's Open button.
        appKit.emit("SELECT_WALLET", { name: "Rainbow", platform: "mobile" });
        await settle(12_000);
        tap();
        await settle(500);
        setVisibility("hidden");
        await settle(60_000);
        setVisibility("visible");
        await settle(30_000);
        expect(recorded("auth_wallet_connect_failed")).toEqual([]);

        appKit.dismiss();
        expect(recorded("auth_wallet_connect_failed")).toEqual([
          expect.objectContaining({
            reason: "cancelled",
            wallet: "rainbow",
            platform: "mobile",
            app_opened: true,
          }),
        ]);
        expect(view.result.current.walletConnectFailure).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("records a connection error without its message and times only phone wallets", async () => {
      vi.useFakeTimers();
      try {
        const view = renderAuth();
        await settle();
        act(() => view.result.current.loginWithWallet());
        appKit.emit("SELECT_WALLET", { name: "MetaMask", platform: "mobile" });
        appKit.emit("CONNECT_ERROR", { message: `Pairing failed for ${TEST_WALLET}` });
        expect(recorded("auth_wallet_connect_failed")).toEqual([
          expect.objectContaining({
            reason: "connect_error",
            wallet: "metamask",
            platform: "mobile",
          }),
        ]);
        expect(JSON.stringify(captured)).not.toContain("Pairing failed");
        expect(view.result.current.walletConnectFailure).toBe("connect_error");

        // Closing the modal after its error adds no second record.
        appKit.dismiss();
        await settle(1_000);
        expect(recorded("auth_wallet_connect_failed")).toHaveLength(1);

        // A new attempt clears the error and ignores the event the store still holds.
        act(() => view.result.current.loginWithWallet());
        expect(view.result.current.walletConnectFailure).toBeNull();
        appKit.renotify();
        appKit.emit("SELECT_WALLET", { name: "MetaMask", platform: "mobile" });
        appKit.emit("CONNECT_ERROR", { message: "Connection failed" });
        expect(view.result.current.walletConnectFailure).toBe("connect_error");

        // Choosing another wallet sets the error aside; a browser wallet is never timed.
        appKit.emit("SELECT_WALLET", { name: "Rabby Wallet", platform: "browser" });
        expect(view.result.current.walletConnectFailure).toBeNull();
        await settle(30_000);
        appKit.dismiss();

        expect(recorded("auth_wallet_connect_failed")).toEqual([
          expect.objectContaining({ reason: "connect_error", wallet: "metamask" }),
          expect.objectContaining({ reason: "connect_error", wallet: "metamask" }),
          expect.objectContaining({ reason: "cancelled", wallet: "rabby", platform: "browser" }),
        ]);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
