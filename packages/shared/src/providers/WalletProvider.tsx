import { type ReactNode, useContext, useState, useSyncExternalStore } from "react";
import { WagmiProvider } from "wagmi";
import {
  activeWagmiConfig,
  setMountedWagmiConfig,
  type WalletMetadata,
} from "../config/wallet-config";
import { createWalletRuntime, type WalletRuntime } from "../config/reown";
import { WalletModalContext } from "../hooks/auth/useWalletModalOpen";
import { getAuthMode } from "../modules/auth/session";
import type { WalletConnectEvent } from "../modules/app/authWalletConnectAnalytics";
import { AuthGate } from "./AuthGate";
import { WalletChooser } from "./WalletChooser";

function createChooser() {
  const listeners = new Set<() => void>();
  const events = new Set<(event: WalletConnectEvent) => void>();
  let request: { screen: "wallets" | "profile" } | null = null;
  const update = (next: typeof request) => {
    request = next;
    for (const listener of listeners) listener();
  };
  return {
    openWallets: () => {
      if (!request) update({ screen: "wallets" });
    },
    openProfile: () => {
      if (!request) update({ screen: "profile" });
    },
    close: () => update(null),
    getRequest: () => request,
    isOpen: () => request !== null,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeConnection: (listener: (event: WalletConnectEvent) => void) => {
      events.add(listener);
      return () => events.delete(listener);
    },
    report: (event: WalletConnectEvent) => {
      for (const listener of events) listener(event);
    },
  };
}
let runtime: WalletRuntime | undefined;
export function WalletProvider({
  children,
  projectId,
  metadata,
}: {
  children: ReactNode;
  projectId: string;
  metadata: WalletMetadata;
}) {
  const inherited = useContext(WalletModalContext);
  if (inherited) return children;
  runtime ??= createWalletRuntime(projectId?.trim() || "", metadata);
  const config = activeWagmiConfig(runtime.config);
  setMountedWagmiConfig(runtime.config);
  return (
    <WagmiProvider config={config} reconnectOnMount={getAuthMode() === "wallet"}>
      <WalletSession runtime={runtime}>{children}</WalletSession>
    </WagmiProvider>
  );
}
function WalletSession({ children, runtime }: { children: ReactNode; runtime: WalletRuntime }) {
  const [chooser] = useState(createChooser);
  const request = useSyncExternalStore(chooser.subscribe, chooser.getRequest);
  return (
    <WalletModalContext value={chooser}>
      <AuthGate>
        {children}
        {request && (
          <WalletChooser
            runtime={runtime}
            profile={request.screen === "profile"}
            current={() => chooser.getRequest() === request}
            close={chooser.close}
            report={chooser.report}
          />
        )}
      </AuthGate>
    </WalletModalContext>
  );
}
