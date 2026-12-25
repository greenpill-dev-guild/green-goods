/**
 * Wallet sign-in uses Reown's own modal. A wallet it connects signs the person in only when a
 * sign-in press opened the modal; Reown's Disconnect in a wallet session signs out.
 */
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ADDRESS = "0x0000000000000000000000000000000000000042";

const mocks = vi.hoisted(() => ({
  connection: { isConnected: false, address: undefined as string | undefined },
  onConnection: null as (() => void) | null,
  stateListeners: [] as Array<(state: { open: boolean }) => void>,
  eventListeners: [] as Array<(event: { data: { event: string } }) => void>,
  open: false,
  readyPromise: Promise.resolve() as Promise<void>,
  resolveReady: null as (() => void) | null,
  runtimeOpen: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
  login: vi.fn(() => true),
  signOut: vi.fn(async () => {}),
  authMode: "wallet" as string | null,
}));

vi.mock("@wagmi/core", () => ({
  getConnection: () => mocks.connection,
  watchConnection: (_config: unknown, { onChange }: { onChange: () => void }) => {
    mocks.onConnection = onChange;
    return () => {};
  },
}));
vi.mock("wagmi", () => ({
  WagmiProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../config/wallet-config", () => ({
  activeWagmiConfig: (config: unknown) => config,
  setMountedWagmiConfig: () => {},
}));
vi.mock("../../config/reown", () => ({
  createWalletRuntime: () => ({
    config: {},
    open: mocks.runtimeOpen,
    kit: {
      ready: () => mocks.readyPromise,
      getState: () => ({ open: mocks.open }),
      close: mocks.close,
      subscribeState: (fn: (state: { open: boolean }) => void) => {
        mocks.stateListeners.push(fn);
        return () => {};
      },
      subscribeEvents: (fn: (event: { data: { event: string } }) => void) => {
        mocks.eventListeners.push(fn);
        return () => {};
      },
    },
  }),
}));
vi.mock("../../providers/AuthGate", () => ({
  AuthGate: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../hooks/auth/useAuthContext", () => ({
  useOptionalAuthContext: () => ({ loginWithConnectedWallet: mocks.login, signOut: mocks.signOut }),
}));
vi.mock("../../modules/auth/session", () => ({ getAuthMode: () => mocks.authMode }));

async function mountProvider() {
  vi.resetModules();
  const { WalletProvider } = await import("../../providers/WalletProvider");
  const { useWalletModal } = await import("../../hooks/auth/useWalletModalOpen");
  let modal: ReturnType<typeof useWalletModal> | undefined;
  function Capture() {
    modal = useWalletModal();
    return null;
  }
  render(
    <WalletProvider projectId="test" metadata={{ name: "t", description: "t", url: "", icons: [] }}>
      <Capture />
    </WalletProvider>
  );
  if (!modal) throw new Error("no wallet modal");
  return modal;
}

function connect() {
  mocks.connection = { isConnected: true, address: ADDRESS };
  mocks.onConnection?.();
}

describe("WalletProvider with Reown's modal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection = { isConnected: false, address: undefined };
    mocks.stateListeners = [];
    mocks.eventListeners = [];
    mocks.open = false;
    mocks.readyPromise = Promise.resolve();
    mocks.resolveReady = null;
    mocks.authMode = "wallet";
  });

  it("opens Reown's wallet list and signs in with the wallet it connects", async () => {
    const modal = await mountProvider();
    act(() => modal.openWallets());
    expect(mocks.runtimeOpen).toHaveBeenCalledWith("Connect");

    connect();
    expect(mocks.login).toHaveBeenCalledWith(ADDRESS);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("never adopts a wallet that connects without a sign-in press", async () => {
    const modal = await mountProvider();
    connect();
    act(() => modal.openProfile());
    expect(mocks.login).not.toHaveBeenCalled();
    expect(mocks.runtimeOpen).toHaveBeenCalledWith("Account");
  });

  it("stops adopting once the modal closes without a connection", async () => {
    const modal = await mountProvider();
    act(() => modal.openWallets());
    for (const listener of mocks.stateListeners) listener({ open: true });
    for (const listener of mocks.stateListeners) listener({ open: false });
    connect();
    expect(mocks.login).not.toHaveBeenCalled();
  });

  it("keeps a press made while Reown starts up, which publishes closed state first", async () => {
    const modal = await mountProvider();
    act(() => modal.openWallets());
    for (const listener of mocks.stateListeners) listener({ open: false });
    connect();
    expect(mocks.login).toHaveBeenCalledWith(ADDRESS);
  });

  it("reports a wallet modal that cannot open to the sign-in screens", async () => {
    mocks.runtimeOpen.mockRejectedValueOnce(new Error("Wallet disabled"));
    const modal = await mountProvider();
    const failed = vi.fn();
    modal.subscribeOpenFailure?.(failed);
    await act(async () => modal.openWallets());
    expect(failed).toHaveBeenCalledOnce();
  });

  it("passes each wallet choice on once, though Reown re-notifies its last event", async () => {
    const modal = await mountProvider();
    const seen = vi.fn();
    modal.subscribeConnection?.(seen);
    const choice = {
      data: { event: "SELECT_WALLET", properties: { name: "MetaMask", platform: "mobile" } },
      timestamp: 42,
    };
    // Reown's analytics flush notifies subscribers again with the same last event.
    for (const notify of [choice, choice]) {
      for (const listener of mocks.eventListeners) listener(notify as never);
    }
    expect(seen).toHaveBeenCalledOnce();
    expect(seen).toHaveBeenCalledWith(
      { type: "selected", wallet: "metamask", platform: "mobile" },
      42
    );
  });

  it("ignores startup DISCONNECT_SUCCESS before Reown finishes initializing, then signs out after", async () => {
    mocks.readyPromise = new Promise<void>((resolve) => {
      mocks.resolveReady = resolve;
    });
    await mountProvider();
    const startupDisconnect = { data: { event: "DISCONNECT_SUCCESS" } };
    for (const listener of mocks.eventListeners) listener(startupDisconnect);
    expect(mocks.signOut).not.toHaveBeenCalled();

    await act(async () => {
      mocks.resolveReady?.();
      await mocks.readyPromise;
    });
    // A replayed startup event after ready stays deduplicated.
    for (const listener of mocks.eventListeners) listener(startupDisconnect);
    expect(mocks.signOut).not.toHaveBeenCalled();

    for (const listener of mocks.eventListeners)
      listener({ data: { event: "DISCONNECT_SUCCESS" } });
    expect(mocks.signOut).toHaveBeenCalledOnce();
  });
});
