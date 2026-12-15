import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  createAppKit: vi.fn(),
  connect: vi.fn(),
  getConnection: vi.fn(),
  boundConnectorRestores: vi.fn(),
  activeWagmiConfig: vi.fn((c: unknown) => c),
  provider: {
    session: null as Record<string, unknown> | null,
    client: { metadata: {} as Record<string, unknown> },
    disconnect: vi.fn(async () => {}),
  },
  connectors: [{ id: "io.rabby", uid: "rabby" }],
  connectorListener: null as ((items: unknown[]) => void) | null,
}));

vi.mock("@reown/appkit/core", () => ({
  createAppKit: (...args: unknown[]) => {
    mocks.createAppKit(...args);
    return {
      ready: vi.fn(async () => {}),
      getUniversalProvider: vi.fn(async () => mocks.provider),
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
  connect: (...args: unknown[]) => mocks.connect(...args),
  getConnection: (...args: unknown[]) => mocks.getConnection(...args),
}));

vi.mock("../../modules/auth/connector-restore-deadline", () => ({
  boundConnectorRestores: (...args: unknown[]) => mocks.boundConnectorRestores(...args),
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
    mocks.getConnection.mockReturnValue({ isConnected: false });
  });

  it("configures headless Reown with Coinbase and WalletGuide disabled and bounds connectors", () => {
    createWalletRuntime("proj", {
      name: "Green Goods",
      description: "Test",
      url: "https://greengoods.app",
      icons: [],
    });

    expect(mocks.createAppKit).toHaveBeenCalledWith(
      expect.objectContaining({
        disableAppend: true,
        allowUnsupportedChain: true,
        enableReconnect: false,
        enableCoinbase: false,
        enableWalletGuide: false,
        features: expect.objectContaining({ analytics: false, email: false, socials: [] }),
      })
    );
    expect(mocks.boundConnectorRestores).toHaveBeenCalledTimes(1);
    const lateConnector = { id: "walletConnect", uid: "wc" };
    mocks.connectorListener?.([mocks.connectors[0], lateConnector]);
    expect(mocks.boundConnectorRestores).toHaveBeenCalledTimes(2);
    expect(mocks.boundConnectorRestores).toHaveBeenLastCalledWith(lateConnector);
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
    expect(runtime.connectedWallet()).toBe(WALLET_ADDRESS);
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

  it("returns undefined from connectedWallet() when a non-WalletConnect connector is active", () => {
    mocks.getConnection.mockReturnValue({
      isConnected: true,
      connector: { id: "io.rabby" },
      address: WALLET_ADDRESS,
    });
    const runtime = createWalletRuntime("proj", {
      name: "Green Goods",
      description: "Test",
      url: "https://greengoods.app",
      icons: [],
    });

    expect(runtime.connectedWallet()).toBeUndefined();
  });
});
