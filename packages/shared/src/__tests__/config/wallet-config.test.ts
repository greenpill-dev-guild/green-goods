/**
 * Wallet configuration tests.
 * @vitest-environment happy-dom
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockEnv, mockHttp } = vi.hoisted(() => ({
  mockEnv: {
    VITE_ALCHEMY_API_KEY: "",
    VITE_DEV_CHAIN_MODE: undefined as string | undefined,
    VITE_LOCAL_FORK_RPC_URL: undefined as string | undefined,
  },
  mockHttp: vi.fn((url: string) => ({ kind: "http", url })),
}));
vi.mock("viem", () => ({
  http: (url: string) => mockHttp(url),
}));

vi.mock("../../lib/env", () => ({
  ENV: mockEnv,
}));

import { createWalletTransports, getWagmiConfig } from "../../config/wallet-config";
describe("Wallet RPCs", () => {
  beforeEach(() => {
    mockEnv.VITE_ALCHEMY_API_KEY = "";
    mockEnv.VITE_DEV_CHAIN_MODE = undefined;
    mockEnv.VITE_LOCAL_FORK_RPC_URL = undefined;
    mockHttp.mockClear();
  });
  it("refuses wallet actions before the provider mounts instead of creating another connector", () => {
    expect(() => getWagmiConfig()).toThrow(/before wallet provider initialization/);
  });

  it("uses only the requested chain and its configured RPC when a key is supplied", () => {
    mockEnv.VITE_ALCHEMY_API_KEY = "fixture";
    expect(createWalletTransports([{ id: 42161 }])).toEqual({
      42161: { kind: "http", url: "https://arb-mainnet.g.alchemy.com/v2/fixture" },
    });
  });

  it("builds explicit HTTP transports for every supported chain", () => {
    const transports = createWalletTransports();

    expect(transports).toMatchObject({
      42161: { kind: "http", url: "https://arb1.arbitrum.io/rpc" },
      11155111: { kind: "http", url: "https://ethereum-sepolia.publicnode.com" },
      42220: { kind: "http", url: "https://forno.celo.org" },
    });

    const urls = mockHttp.mock.calls.map(([url]) => url);
    expect(urls.join(" ")).not.toContain("rpc.walletconnect.org");
  });

  it("points the Arbitrum transport at the local fork RPC in fork mode", () => {
    mockEnv.VITE_DEV_CHAIN_MODE = "arbitrum_fork";
    mockEnv.VITE_LOCAL_FORK_RPC_URL = "http://127.0.0.1:3009";

    const transports = createWalletTransports();

    expect(transports).toMatchObject({
      42161: { kind: "http", url: "http://127.0.0.1:3009" },
      11155111: { kind: "http", url: "https://ethereum-sepolia.publicnode.com" },
      42220: { kind: "http", url: "https://forno.celo.org" },
    });
  });
});
