import type { CreateConnectorFn } from "@wagmi/core";
import { UserRejectedRequestError } from "viem";
import { walletConnect } from "wagmi/connectors";
import type { WalletConnectEvent } from "../modules/app/authWalletConnectAnalytics";
import { logger } from "../modules/app/logger";
import type { WalletMetadata } from "./wallet-config";
import { createRelayStorage } from "./openfort-relay-storage";

type RelayOptions = {
  walletId: string;
  analyticsName: Extract<WalletConnectEvent, { type: "selected" }>["wallet"];
  projectId: string;
  metadata: WalletMetadata;
  getPlatform: () => "mobile" | "qrcode";
  showPairing: (uri: string) => () => void;
  trackPairing: (cancel: () => void) => () => void;
  report: (event: WalletConnectEvent) => void;
  reportFailure: (error: unknown) => void;
};

/** Owns the WalletConnect provider and any pairing for one named wallet. */
export function createOpenfortRelay(
  config: Parameters<CreateConnectorFn>[0],
  {
    walletId,
    analyticsName,
    projectId,
    metadata,
    getPlatform,
    showPairing,
    trackPairing,
    report,
    reportFailure,
  }: RelayOptions
) {
  const prefixKey = `${walletId}.openfortRelayPrefix`;
  function makeRelay(prefix: string) {
    let abandoned = false;
    const emitter = Object.create(config.emitter) as typeof config.emitter;
    emitter.emit = (...args) => {
      if (!abandoned) config.emitter.emit(...args);
    };
    const connector = {
      ...walletConnect({
        projectId,
        metadata,
        showQrModal: false,
        customStoragePrefix: prefix,
        storage: createRelayStorage(prefix),
      })({ ...config, emitter }),
      id: prefix,
      // The spread reads Wagmi's getter before the relay ID is applied.
      requestedChainsStorageKey: `${prefix}.requestedChains`,
    };
    return { connector, prefix, abandon: () => (abandoned = true) };
  }
  let relayPromise: Promise<ReturnType<typeof makeRelay>> | undefined;
  const getRelay = () => {
    relayPromise ??= Promise.resolve(config.storage?.getItem(prefixKey)).then((stored) =>
      makeRelay(typeof stored === "string" && stored.startsWith(`${walletId}.`) ? stored : walletId)
    );
    return relayPromise;
  };
  let cancelRelayPairing: (() => void) | undefined;

  const pair = async <Connection>(
    connect: (connector: Awaited<ReturnType<typeof getRelay>>["connector"]) => Promise<Connection>,
    checkCurrent: () => void
  ) => {
    const relay = await getRelay();
    checkCurrent();
    const platform = getPlatform();
    let hidePairing: (() => void) | undefined;
    let cancelled = false;
    const rejected = () => new UserRejectedRequestError(new Error("Wallet pairing cancelled"));
    let rejectCancelled!: (error: Error) => void;
    const cancellation = new Promise<never>((_, reject) => {
      rejectCancelled = reject;
    });
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      relay.abandon();
      // The SDK can still approve the old proposal. Isolate its provider and persistence
      // so a late approval or its cleanup cannot change the session from another attempt.
      relayPromise = Promise.resolve(makeRelay(`${walletId}.${crypto.randomUUID()}`));
      report({ type: "failed", reason: "cancelled" });
      rejectCancelled(rejected());
    };
    cancelRelayPairing = cancel;
    const stopTracking = trackPairing(cancel);
    report({ type: "selected", wallet: analyticsName, platform });
    const showUri = ({ type, data }: { type: string; data?: unknown }) => {
      if (
        cancelled ||
        type !== "display_uri" ||
        typeof data !== "string" ||
        !data.startsWith("wc:")
      )
        return;
      hidePairing?.();
      hidePairing = showPairing(data);
    };
    config.emitter.on("message", showUri);
    try {
      const pending = connect(relay.connector).then(async (connection) => {
        if (cancelled) {
          await relay.connector.disconnect().catch(() => {
            logger.warn("[Openfort] A cancelled WalletConnect session could not disconnect");
          });
          throw rejected();
        }
        return connection;
      });
      const result = await Promise.race([pending, cancellation]);
      return {
        result,
        remember: () => {
          void Promise.resolve(config.storage?.setItem(prefixKey, relay.prefix)).catch(() => {
            logger.warn("[Openfort] The WalletConnect session could not be remembered");
          });
        },
      };
    } catch (error) {
      if (!cancelled) reportFailure(error);
      throw error;
    } finally {
      if (cancelRelayPairing === cancel) cancelRelayPairing = undefined;
      stopTracking();
      config.emitter.off("message", showUri);
      hidePairing?.();
    }
  };

  return {
    getConnector: async () => (await getRelay()).connector,
    pair,
    get pendingCancel() {
      return cancelRelayPairing;
    },
  };
}
