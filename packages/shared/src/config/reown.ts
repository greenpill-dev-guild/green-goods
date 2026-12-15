import { createAppKit } from "@reown/appkit/core";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { TelemetryController } from "@reown/appkit-controllers";
import { connect, getConnection, type Config, type Connector } from "@wagmi/core";
import { hardhat } from "viem/chains";
import { boundConnectorRestores } from "../modules/auth/connector-restore-deadline";
import { createWalletTransports, type WalletMetadata, activeWagmiConfig } from "./wallet-config";
import { getChain, SUPPORTED_CHAINS } from "./chains";
import { DEFAULT_CHAIN_ID } from "./default-chain";

export const wallets = [
  { id: "io.rabby", name: "Rabby", analytics: "rabby", link: "rabby://" },
  { id: "me.rainbow", name: "Rainbow", analytics: "rainbow", link: "rainbow://" },
  { id: "io.metamask", name: "MetaMask", analytics: "metamask", link: "metamask://" },
  {
    id: "com.coinbase.wallet",
    name: "Coinbase Wallet",
    analytics: "coinbase",
    link: "cbwallet://",
  },
] as const;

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
    disableAppend: true,
    allowUnsupportedChain: true,
    enableReconnect: false,
    enableCoinbase: false,
    enableWalletGuide: false,
    features: { analytics: false, email: false, socials: [], connectMethodsOrder: ["wallet"] },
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
    async connectBrowser(connector: Connector) {
      const result = await connect(config, { connector });
      return result.accounts[0];
    },
    connectedWallet() {
      const current = getConnection(config);
      return current.isConnected && current.connector?.id === "walletConnect"
        ? current.address
        : undefined;
    },
  };
}
export type WalletRuntime = ReturnType<typeof createWalletRuntime>;
