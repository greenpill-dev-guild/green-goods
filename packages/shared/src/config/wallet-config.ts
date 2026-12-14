import { http } from "viem";
import { type Config, createConfig } from "wagmi";
import { ENV } from "../lib/env";
import { hasMockAuthOverride } from "../modules/auth/mock-auth-seam";
import { getRpcUrl } from "../utils/blockchain/chain-registry";
import { SUPPORTED_CHAINS } from "./chains";

export type WalletMetadata = {
  name: string;
  description: string;
  url: string;
  icons: string[];
  redirect?: {
    native?: string;
    universal?: string;
  };
};

export function createWalletTransports(
  chains: Array<{ id: number }> = Object.values(SUPPORTED_CHAINS)
): Record<number, ReturnType<typeof http>> {
  return Object.fromEntries(
    chains.map((chain) => [chain.id, http(getRpcUrl(chain.id, ENV.VITE_ALCHEMY_API_KEY))])
  );
}

let mountedWagmiConfig: Config | undefined;

/** Keep Wagmi actions called outside React on the same config as the wallet provider. */
export function setMountedWagmiConfig(config: Config) {
  mountedWagmiConfig = config;
}

export function getWagmiConfig(): Config {
  const config = mountedWagmiConfig;
  if (!config) {
    throw new Error(
      "getWagmiConfig() called before wallet provider initialization or in SSR context"
    );
  }
  return activeWagmiConfig(config);
}

// The window check comes first, so a non-browser consumer (the Agent) never reads import.meta.env.
function mockAuthSeamActive(): boolean {
  return typeof window !== "undefined" && Boolean(import.meta.env.DEV) && hasMockAuthOverride();
}

let mockAuthConfig: Config | null = null;

/** Mock sessions must have no wallet connectors, including for writes outside React. */
export function activeWagmiConfig(real: Config): Config {
  if (!mockAuthSeamActive()) return real;
  mockAuthConfig ??= createConfig({
    chains: real.chains,
    transports: createWalletTransports([...real.chains]),
    connectors: [],
    multiInjectedProviderDiscovery: false,
    storage: null,
  });
  return mockAuthConfig;
}
