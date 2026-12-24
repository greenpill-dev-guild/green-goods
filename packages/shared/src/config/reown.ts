// The full client: "@reown/appkit/core" loads only the basic scaffold (no Connect view) and opens nothing
// while a wallet is connected, so neither sign-in nor the account view would show.
import { createAppKit } from "@reown/appkit";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { TelemetryController } from "@reown/appkit-controllers";
import { getConnection, type Config, type Connector } from "@wagmi/core";
import { hardhat } from "viem/chains";
import { boundConnectorRestores } from "../modules/auth/connector-restore-deadline";
import { getAuthMode } from "../modules/auth/session";
import { createWalletTransports, type WalletMetadata, activeWagmiConfig } from "./wallet-config";
import { getChain, SUPPORTED_CHAINS } from "./chains";
import { DEFAULT_CHAIN_ID } from "./default-chain";
import { getResolvedTheme } from "../utils/styles/theme";

/** WalletConnect Explorer ids of the wallets Reown's modal offers: Rabby, MetaMask, Rainbow, Coinbase. */
const SUPPORTED_WALLET_IDS = [
  "18388be9ac2d02726dbac9777c96efaac06d744b2f6d580fccdd4127a6d01fd1",
  "c57ca95b47569778a828d19178114f4db188b89b763c899ba0be274e97267d96",
  "1ae92b26df02f0abca6304df07debccd18262fdf5fe82daa81593582dac9a369",
  "fd20dc426fb37566d803205b19bbc1d4096b248ac04548e3cfb6b3a38bd033aa",
];

export function createWalletRuntime(
  projectId: string,
  metadata: WalletMetadata,
  defaultChainId: number = DEFAULT_CHAIN_ID
) {
  const defaultChain = defaultChainId === hardhat.id ? hardhat : getChain(defaultChainId);
  const chains = [
    defaultChain,
    ...Object.values(SUPPORTED_CHAINS).filter((chain) => chain.id !== defaultChain.id),
  ];
  const networks = chains as unknown as Parameters<typeof createAppKit>[0]["networks"];
  const adapter = new WagmiAdapter({
    networks,
    projectId,
    transports: createWalletTransports(chains),
  });
  const config = adapter.wagmiConfig as unknown as Config;
  const bounded = new WeakSet<Connector>();
  const bind = (items: readonly Connector[]) => {
    for (const item of items)
      if (!bounded.has(item)) {
        bounded.add(item);
        boundConnectorRestores(item);
      }
  };
  bind(config.connectors);
  config._internal.connectors.subscribe(bind);
  // AppKit posts every controller error (message, stack, page URL, project id) to WalletConnect
  // Pulse while telemetry is enabled, and no AppKit option turns that off. `disable()` is
  // exported but undocumented; call it before createAppKit so no error is reported first.
  TelemetryController.disable();
  const kit = createAppKit({
    adapters: [adapter],
    networks,
    projectId,
    metadata,
    defaultNetwork: defaultChain as (typeof networks)[number],
    allowUnsupportedChain: true,
    // Reconnect only when restoring a live wallet session (and never under mock auth):
    // Reown's `enableReconnect: false` actively disconnects both WalletConnect and Wagmi on boot.
    enableReconnect: activeWagmiConfig(config) === config && getAuthMode() === "wallet",
    enableCoinbase: false,
    enableWalletGuide: false,
    // Email sign-in is Green Goods' own (Openfort, headless); Reown's modal is for wallets only.
    features: {
      analytics: false,
      email: false,
      socials: [],
      connectMethodsOrder: ["wallet"],
      // The account view only shows the wallet and Disconnect; Green Goods owns sends and funding.
      swaps: false,
      onramp: false,
      send: false,
      receive: false,
      history: false,
    },
    featuredWalletIds: SUPPORTED_WALLET_IDS,
    includeWalletIds: SUPPORTED_WALLET_IDS,
    allWallets: "HIDE",
    themeMode: getResolvedTheme(),
    // Reown uses the accent as a plain color value, so the Warm Earth token resolves in its modal.
    themeVariables: { "--w3m-accent": "var(--color-primary)" },
  });
  const syncRedirect = async () => {
    if (!metadata.redirect) return;
    const provider = await kit.getUniversalProvider();
    if (provider) provider.client.metadata.redirect = metadata.redirect;
  };
  if (metadata.redirect && activeWagmiConfig(config) === config) {
    void kit
      .ready()
      .then(syncRedirect)
      .catch(() => {});
  }
  const ready = async () => {
    if (activeWagmiConfig(config) !== config) throw new Error("Wallet disabled");
    await kit.ready();
    const provider = await kit.getUniversalProvider();
    if (provider) {
      if (metadata.redirect) provider.client.metadata.redirect = metadata.redirect;
      // An orphaned WalletConnect session (e.g. after offline sign-out or a cancelled late
      // approval) makes Wagmi's WalletConnect connector skip display_uri. Clear it first.
      if (!getConnection(config).isConnected && provider.session) {
        await provider.disconnect().catch(() => {});
      }
    }
  };
  return {
    config,
    kit,
    ready,
    /** Opens Reown's modal (a sheet on phones) on its wallet list or the connected account. */
    async open(view: "Connect" | "Account") {
      await ready();
      kit.setThemeMode(getResolvedTheme());
      await kit.open({ view });
    },
  };
}
export type WalletRuntime = ReturnType<typeof createWalletRuntime>;
