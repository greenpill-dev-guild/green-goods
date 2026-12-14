import type { Address } from "../types/domain";
import { createConnector, injected } from "@wagmi/core";
import { type EIP1193Provider, UserRejectedRequestError } from "viem";
import { createConfig, createStorage } from "wagmi";
import { hardhat } from "viem/chains";
import { walletConnect } from "wagmi/connectors";
import type { WalletConnectEvent } from "../modules/app/authWalletConnectAnalytics";
import {
  boundConnectorRestores,
  withinConnectorRestoreDeadline,
} from "../modules/auth/connector-restore-deadline";
import { type WalletMetadata, createWalletTransports } from "./wallet-config";
import { getChain, SUPPORTED_CHAINS } from "./chains";
import { DEFAULT_CHAIN_ID } from "./default-chain";
import { androidWalletUrl, openAndroidWallet, watchAndroidSignature } from "./openfort-mobile";
import { createOpenfortRelay } from "./openfort-relay";

const wallets = [
  {
    id: "io.rabby",
    name: "Rabby",
    analyticsName: "rabby",
    flag: "isRabby",
    mobileUrl: "rabby://wc",
  },
  {
    id: "me.rainbow",
    name: "Rainbow",
    analyticsName: "rainbow",
    flag: "isRainbow",
    mobileUrl: "https://rnbwapp.com/wc",
  },
  {
    id: "io.metamask",
    name: "MetaMask",
    analyticsName: "metamask",
    flag: "isMetaMask",
    mobileUrl: "https://metamask.app.link/wc",
  },
  {
    id: "com.coinbase.wallet",
    name: "Coinbase Wallet",
    analyticsName: "coinbase",
    flag: "isCoinbaseWallet",
    mobileUrl: "https://go.cb-w.com/wc",
  },
] as const;

type NamedWallet = (typeof wallets)[number];
type AnnouncedProvider = CustomEvent<{
  info: { rdns: string; name?: unknown; icon?: unknown; uuid?: unknown };
  provider: EIP1193Provider;
}>;

/** Openfort announces its own embedded wallet over EIP-6963; email sign-in owns that wallet. */
const OPENFORT_EMBEDDED_RDNS = "xyz.openfort";

/** A reverse-DNS wallet id (`com.brave.wallet`), never one of Openfort's own connector ids. */
const ANNOUNCED_RDNS = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const LONGEST_WALLET_NAME = 64;
type Pairing = { wallet: NamedWallet; mobileLink: string } & (
  | { stage: "connect"; uri: string }
  | { stage: "sign"; uri?: never }
);

export function isMobileWalletBrowser() {
  const { userAgent, maxTouchPoints } = window.navigator;
  return (
    /Android|iPhone|iPad|iPod/i.test(userAgent) ||
    (maxTouchPoints > 1 && /Macintosh/i.test(userAgent))
  );
}

function createNamedConnector(
  wallet: NamedWallet,
  providers: ReadonlyMap<string, EIP1193Provider>,
  projectId: string,
  metadata: WalletMetadata,
  showPairing: (pairing: Pairing) => () => void,
  trackPairing: (cancel: () => void) => () => void,
  report: (event: WalletConnectEvent) => void
) {
  return createConnector((config) => {
    const browser = injected({
      target: () => {
        type BrowserWallet = EIP1193Provider & {
          [flag in NamedWallet["flag"] | "isBraveWallet"]?: boolean;
        };
        const { ethereum, coinbaseWalletExtension } = window as Window & {
          ethereum?: BrowserWallet & { providers?: BrowserWallet[] };
          coinbaseWalletExtension?: BrowserWallet;
        };
        return {
          id: wallet.id,
          name: wallet.name,
          provider: () =>
            providers.get(wallet.id) ??
            (wallet.flag === "isCoinbaseWallet" ? coinbaseWalletExtension : undefined) ??
            (ethereum?.providers ?? (ethereum ? [ethereum] : [])).find(
              (p) =>
                p[wallet.flag] &&
                (wallet.flag !== "isMetaMask" ||
                  (!p.isRabby && !p.isRainbow && !p.isBraveWallet && !p.isCoinbaseWallet))
            ),
        };
      },
    })(config);
    type Transport = "browser" | "relay";
    let active: Transport | undefined;
    let restoreTransport: Transport | undefined;
    let operation: { kind: "authorize" | "restore" | "user" } | undefined;

    const select = async (preferred = active) =>
      preferred === "browser"
        ? browser
        : preferred === "relay"
          ? relay.getConnector()
          : (await browser.getProvider()) || !projectId
            ? browser
            : relay.getConnector();

    const reportFailure = (error: unknown) =>
      report({
        type: "failed",
        reason: error instanceof UserRejectedRequestError ? "rejected" : "connect_error",
      });

    const relay = createOpenfortRelay(config, {
      walletId: wallet.id,
      analyticsName: wallet.analyticsName,
      projectId,
      metadata,
      getPlatform: () => (isMobileWalletBrowser() ? "mobile" : "qrcode"),
      showPairing: (uri) => {
        const native = androidWalletUrl(wallet.id);
        const url = new URL(native ?? wallet.mobileUrl);
        url.searchParams.set("uri", uri);
        return showPairing({ stage: "connect", wallet, uri, mobileLink: url.href });
      },
      trackPairing,
      report,
      reportFailure,
    });

    return {
      ...browser,
      // The Openfort bridge uses this connector's getProvider and connect for both transports.
      id: wallet.id,
      name: wallet.name,
      async setup() {
        // Wagmi copies connector properties during setup. Track the transport on that copy.
        Object.defineProperty(this, "type", {
          enumerable: true,
          get: () => (active === "relay" ? walletConnect.type : injected.type),
        });
        if (await browser.getProvider()) await browser.setup?.();
      },
      async getProvider() {
        return (await select()).getProvider();
      },
      async isAuthorized() {
        if (operation && operation.kind !== "authorize") return false;
        const attempt = { kind: "authorize" } as const;
        operation = attempt;
        restoreTransport = undefined;
        const authorize = async (): Promise<Transport | undefined> => {
          if (
            (await browser.getProvider()) &&
            operation === attempt &&
            (await browser.isAuthorized())
          ) {
            return "browser";
          }
          if (!projectId || operation !== attempt) return;
          const connector = await relay.getConnector();
          if (operation === attempt && (await connector.isAuthorized())) return "relay";
        };
        try {
          const transport = await withinConnectorRestoreDeadline(
            authorize(),
            wallet.id,
            "isAuthorized"
          );
          if (operation !== attempt || !transport) return false;
          // The authorization result chooses how to restore. A completed connect owns the transport.
          restoreTransport = transport;
          return true;
        } finally {
          if (operation === attempt) operation = undefined;
        }
      },
      async connect(params) {
        const restoring = params?.isReconnecting;
        if (operation && (operation.kind === "user" || restoring)) {
          throw new Error("A wallet connection is already in progress");
        }
        const preferred = restoring ? (restoreTransport ?? active) : active;
        if (!restoring) restoreTransport = undefined;
        const attempt = { kind: restoring ? "restore" : "user" } as const;
        operation = attempt;
        const checkCurrent = () => {
          if (operation !== attempt) {
            throw new UserRejectedRequestError(new Error("Wallet connection superseded"));
          }
        };

        const connect = async () => {
          const connector = await select(preferred);
          checkCurrent();
          const transport = connector === browser ? "browser" : "relay";
          if (transport === "browser" || restoring) {
            if (!restoring) {
              report({ type: "selected", wallet: wallet.analyticsName, platform: "browser" });
            }
            try {
              return {
                transport,
                result: await connector.connect(params),
                remember: undefined,
              } as const;
            } catch (error) {
              if (!restoring) reportFailure(error);
              throw error;
            }
          }

          const pairing = await relay.pair((connector) => connector.connect(params), checkCurrent);
          return { transport, ...pairing } as const;
        };

        try {
          const { transport, result, remember } = restoring
            ? await withinConnectorRestoreDeadline(connect(), wallet.id, "reconnect")
            : await connect();
          checkCurrent();
          active = transport;
          remember?.();
          return result;
        } finally {
          if (operation === attempt) {
            restoreTransport = undefined;
            operation = undefined;
          }
        }
      },
      async disconnect() {
        const attempt = { kind: "user" } as const;
        const preferred = active ?? restoreTransport;
        const cancel = relay.pendingCancel;
        operation = attempt;
        restoreTransport = undefined;
        try {
          if (cancel && !preferred) {
            cancel();
            return;
          }
          const connector = await select(preferred);
          if (operation !== attempt) return;
          cancel?.();
          await connector.disconnect();
          if (operation === attempt) active = undefined;
        } finally {
          if (operation === attempt) operation = undefined;
        }
      },
      async getAccounts() {
        return (await select()).getAccounts();
      },
      async getChainId() {
        return (await select()).getChainId();
      },
      async switchChain(params) {
        return (await select()).switchChain!(params);
      },
    };
  });
}

export function createOpenfortWalletRuntime(projectId: string, metadata: WalletMetadata) {
  const listeners = new Set<() => void>();
  const connectionListeners = new Set<(event: WalletConnectEvent) => void>();
  let pairing: Pairing | null = null;
  let cancelPending: (() => void) | undefined;
  const setPairing = (next: Pairing | null) => {
    pairing = next;
    for (const listener of listeners) listener();
  };
  const showRecovery = (next: Pairing) => {
    setPairing(next);
    return () => {
      if (pairing === next) setPairing(null);
    };
  };
  let handoff: ReturnType<typeof openAndroidWallet> | undefined;
  const showPairing = (next: Pairing) => {
    handoff?.clear();
    handoff = undefined;
    if (!androidWalletUrl(next.wallet.id)) return showRecovery(next);
    const active = openAndroidWallet(next.mobileLink, () => showRecovery(next));
    handoff = active;
    return () => {
      if (handoff !== active) return;
      handoff = undefined;
      active.clear();
    };
  };
  const providers = new Map<string, EIP1193Provider>();
  const defaultChain = DEFAULT_CHAIN_ID === hardhat.id ? hardhat : getChain(DEFAULT_CHAIN_ID);
  const chains = [
    defaultChain,
    ...Object.values(SUPPORTED_CHAINS).filter((chain) => chain.id !== DEFAULT_CHAIN_ID),
  ] as const;
  let storage: Storage | undefined;
  try {
    storage = window.localStorage;
  } catch {
    // A restricted browser can still sign in in this tab.
  }
  const config = createConfig({
    chains,
    transports: createWalletTransports([...chains]),
    storage: createStorage({ storage, key: "gg.openfort.wagmi" }),
    multiInjectedProviderDiscovery: false,
    connectors: wallets.map((wallet) =>
      createNamedConnector(
        wallet,
        providers,
        projectId,
        metadata,
        showPairing,
        (cancel) => {
          cancelPending?.();
          cancelPending = cancel;
          return () => {
            if (cancelPending === cancel) cancelPending = undefined;
          };
        },
        (event) => {
          for (const listener of connectionListeners) listener(event);
        }
      )
    ),
  });
  return {
    config,
    announceProvider(event: Event) {
      const detail = (event as AnnouncedProvider).detail;
      if (
        typeof detail?.info?.rdns !== "string" ||
        typeof detail.provider?.request !== "function"
      ) {
        return;
      }
      const { rdns, name, icon, uuid } = detail.info;
      providers.set(rdns, detail.provider);
      // A named wallet keeps its own connector with the WalletConnect fallback. Any other browser
      // wallet (Brave Wallet, Phantom, a wallet the list does not name) gets a plain injected
      // connector, so a steward signs in to the Hub with the wallet they use in the App.
      const connectors = config._internal.connectors;
      if (
        rdns === OPENFORT_EMBEDDED_RDNS ||
        !ANNOUNCED_RDNS.test(rdns) ||
        typeof name !== "string" ||
        !name.trim() ||
        name.length > LONGEST_WALLET_NAME ||
        config.connectors.some((connector) => connector.id === rdns)
      ) {
        return;
      }
      const connector = connectors.setup(
        connectors.providerDetailToConnector({
          info: {
            rdns,
            name,
            uuid: typeof uuid === "string" ? uuid : rdns,
            icon: typeof icon === "string" && icon.startsWith("data:image/") ? icon : "",
          },
          provider: detail.provider,
        } as Parameters<typeof connectors.providerDetailToConnector>[0])
      );
      boundConnectorRestores(connector);
      connectors.setState((current) => [...current, connector]);
    },
    watchSignature: (address: Address, nonce: string, signal: AbortSignal) =>
      watchAndroidSignature(config, address, nonce, signal, (id, mobileLink) => {
        const wallet = wallets.find((candidate) => candidate.id === id);
        if (!wallet) return () => {};
        return showPairing({ stage: "sign", wallet, mobileLink });
      }),
    onVisibilityChange: () => handoff?.onVisibility(),
    getPairing: () => pairing,
    subscribeConnection: (listener: (event: WalletConnectEvent) => void) => {
      connectionListeners.add(listener);
      return () => connectionListeners.delete(listener);
    },
    subscribePairing: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    cancelPairing: () => {
      cancelPending?.();
      handoff?.clear();
      handoff = undefined;
      setPairing(null);
    },
  };
}
