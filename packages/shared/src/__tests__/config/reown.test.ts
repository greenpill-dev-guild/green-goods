import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  createAppKit: vi.fn(),
  open: vi.fn(async () => {}),
  getConnection: vi.fn(),
  boundConnectorRestores: vi.fn(),
  activeWagmiConfig: vi.fn((c: unknown) => c),
  authMode: null as string | null,
  provider: {
    session: null as Record<string, unknown> | null,
    client: { metadata: {} as Record<string, unknown> },
    disconnect: vi.fn(async () => {}),
  },
  connectors: [{ id: "io.rabby", uid: "rabby" }],
  connectorListener: null as ((items: unknown[]) => void) | null,
}));

vi.mock("@reown/appkit", () => ({
  createAppKit: (...args: unknown[]) => {
    mocks.createAppKit(...args);
    return {
      ready: vi.fn(async () => {}),
      getUniversalProvider: vi.fn(async () => mocks.provider),
      setThemeMode: vi.fn(),
      open: mocks.open,
    };
  },
}));

vi.mock("@reown/appkit-adapter-wagmi", () => ({
  WagmiAdapter: class {
    wagmiConfig = {
      connectors: mocks.connectors,
      _internal: {
        connectors: {
          subscribe: (fn: (items: unknown[]) => void) => {
            mocks.connectorListener = fn;
            return () => {};
          },
        },
      },
    };
  },
}));

vi.mock("@wagmi/core", () => ({
  getConnection: (...args: unknown[]) => mocks.getConnection(...args),
}));

vi.mock("../../modules/auth/connector-restore-deadline", () => ({
  boundConnectorRestores: (...args: unknown[]) => mocks.boundConnectorRestores(...args),
}));

vi.mock("../../modules/auth/session", () => ({
  getAuthMode: () => mocks.authMode,
}));

vi.mock("../../config/wallet-config", () => ({
  createWalletTransports: () => ({}),
  activeWagmiConfig: (c: unknown) => mocks.activeWagmiConfig(c),
}));

import { createWalletRuntime } from "../../config/reown";

const WALLET_ADDRESS = "0x0000000000000000000000000000000000000042";

describe("createWalletRuntime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.provider.session = null;
    mocks.provider.client.metadata = {};
    mocks.connectorListener = null;
    mocks.activeWagmiConfig.mockImplementation((c: unknown) => c);
    mocks.authMode = null;
    mocks.getConnection.mockReturnValue({ isConnected: false });
  });

  it("configures Reown's wallet-only modal with Coinbase and WalletGuide disabled and bounds connectors", () => {
    createWalletRuntime("proj", {
      name: "Green Goods",
      description: "Test",
      url: "https://greengoods.app",
      icons: [],
    });

    expect(mocks.createAppKit).toHaveBeenCalledWith(
      expect.objectContaining({
        allowUnsupportedChain: true,
        enableReconnect: false,
        enableCoinbase: false,
        enableWalletGuide: false,
        features: expect.objectContaining({ analytics: false, email: false, socials: [] }),
        allWallets: "HIDE",
      })
    );
    expect(mocks.createAppKit.mock.calls[0][0]).not.toHaveProperty("disableAppend");
    expect(mocks.boundConnectorRestores).toHaveBeenCalledTimes(1);
    const lateConnector = { id: "walletConnect", uid: "wc" };
    mocks.connectorListener?.([mocks.connectors[0], lateConnector]);
    expect(mocks.boundConnectorRestores).toHaveBeenCalledTimes(2);
    expect(mocks.boundConnectorRestores).toHaveBeenLastCalledWith(lateConnector);
  });

  it("enables Reown reconnect only for a live wallet session, never under mock auth", () => {
    mocks.authMode = "wallet";
    createWalletRuntime("proj", {
      name: "Green Goods",
      description: "Test",
      url: "https://greengoods.app",
      icons: [],
    });
    expect(mocks.createAppKit).toHaveBeenLastCalledWith(
      expect.objectContaining({ enableReconnect: true })
    );

    mocks.activeWagmiConfig.mockReturnValue({ connectors: [] });
    createWalletRuntime("proj", {
      name: "Green Goods",
      description: "Test",
      url: "https://greengoods.app",
      icons: [],
    });
    expect(mocks.createAppKit).toHaveBeenLastCalledWith(
      expect.objectContaining({ enableReconnect: false })
    );
  });

  it("clears an orphaned WalletConnect session on ready() when wagmi is disconnected", async () => {
    mocks.provider.session = { topic: "stale-topic" };
    const redirect = {
      native: "https://greengoods.app/home",
      universal: "https://greengoods.app/home",
    };
    const runtime = createWalletRuntime("proj", {
      name: "Green Goods",
      description: "Test",
      url: "https://greengoods.app",
      icons: [],
      redirect,
    });

    await runtime.ready();
    expect(mocks.provider.client.metadata.redirect).toEqual(redirect);
    expect(mocks.provider.disconnect).toHaveBeenCalledOnce();
  });

  it("keeps an active WalletConnect session intact on ready() when wagmi is connected", async () => {
    mocks.provider.session = { topic: "live-topic" };
    mocks.getConnection.mockReturnValue({
      isConnected: true,
      connector: { id: "walletConnect" },
      address: WALLET_ADDRESS,
    });
    const runtime = createWalletRuntime("proj", {
      name: "Green Goods",
      description: "Test",
      url: "https://greengoods.app",
      icons: [],
    });

    await runtime.ready();
    expect(mocks.provider.disconnect).not.toHaveBeenCalled();
  });

  it("preserves the local Hardhat chain when VITE_CHAIN_ID=31337 is selected", () => {
    createWalletRuntime(
      "proj",
      {
        name: "Green Goods",
        description: "Test",
        url: "http://localhost:3001",
        icons: [],
      },
      31337
    );

    expect(mocks.createAppKit).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultNetwork: expect.objectContaining({ id: 31337 }),
        networks: expect.arrayContaining([expect.objectContaining({ id: 31337 })]),
      })
    );
  });

  it("opens Reown's modal on the requested view once the runtime is ready", async () => {
    const runtime = createWalletRuntime("proj", {
      name: "Green Goods",
      description: "Test",
      url: "https://greengoods.app",
      icons: [],
    });

    await runtime.open("Connect");
    expect(mocks.open).toHaveBeenCalledWith({ view: "Connect" });
  });
});
