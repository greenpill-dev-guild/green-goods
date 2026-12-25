import { getConnection, watchConnection } from "@wagmi/core";
import { type ReactNode, useContext, useEffect } from "react";
import type { Hex } from "viem";
import { WagmiProvider } from "wagmi";
import {
  activeWagmiConfig,
  setMountedWagmiConfig,
  type WalletMetadata,
} from "../config/wallet-config";
import { createWalletRuntime, type WalletRuntime } from "../config/reown";
import { WalletModalContext } from "../hooks/auth/useWalletModalOpen";
import { logger } from "../modules/app/logger";
import { endSignInWithout } from "../modules/app/signInAttempts";
import { asHexAddress } from "../modules/auth/passkey-profile-storage";
import { getAuthMode } from "../modules/auth/session";
import type {
  AuthWalletConnectWallet,
  WalletConnectEvent,
} from "../modules/app/authWalletConnectAnalytics";
import { AuthGate } from "./AuthGate";
import { useOptionalAuthContext } from "../hooks/auth/useAuthContext";

const NAMED_WALLETS = ["metamask", "rabby", "rainbow", "coinbase"] as const;

function toWallet(name: string): AuthWalletConnectWallet {
  const lower = name.toLowerCase();
  return NAMED_WALLETS.find((wallet) => lower.includes(wallet)) ?? "other";
}

interface SessionActions {
  /** Signs in with the wallet Reown just connected; false when the session refuses it. */
  adopt: (address: Hex) => boolean;
  signOut: () => void;
}

/**
 * The wallet modal is Reown's own: its wallet list and QR code on desktop, its sheet on phones.
 * A wallet it connects becomes the session's only when a sign-in press opened it, so a wallet
 * that connects or switches accounts on its own is never adopted (the Auth provider releases it).
 */
function createReownModal(runtime: WalletRuntime) {
  const { kit, config } = runtime;
  let session: SessionActions | null = null;
  let signingIn = false;
  let wasOpen = false;
  let kitReady = false;
  let lastEvent: unknown;
  const openFailures = new Set<() => void>();

  // Ignore startup DISCONNECT_SUCCESS emitted by Reown's own unSyncExistingConnection() during
  // initialize(); only disconnects after kit.ready() settles can end an active wallet session.
  void Promise.resolve(kit.ready?.()).then(
    () => {
      kitReady = true;
    },
    () => {}
  );

  const adoptConnection = () => {
    if (!signingIn) return;
    const { address: connected, isConnected } = getConnection(config);
    const address = asHexAddress(connected);
    if (!isConnected || !address) return;
    signingIn = false;
    if (!session?.adopt(address)) logger.warn("[WalletProvider] Connected wallet was not adopted");
    void kit.close();
  };
  // Runs as wagmi records the connection, before the modal's own close reaches React.
  watchConnection(config, { onChange: adoptConnection });
  kit.subscribeState(({ open }) => {
    // Only a real close ends the press: Reown also publishes closed state while it initializes.
    const closed = wasOpen && !open;
    wasOpen = open;
    if (!closed) return;
    adoptConnection();
    signingIn = false;
  });
  kit.subscribeEvents(({ data }) => {
    if (data === lastEvent) return;
    lastEvent = data;
    // The account view's Disconnect ends the session, as the Hub's and App's sign-out does.
    if (kitReady && data.event === "DISCONNECT_SUCCESS" && getAuthMode() === "wallet") {
      session?.signOut();
    }
  });

  const open = (view: "Connect" | "Account") =>
    runtime.open(view).catch((error: unknown) => {
      signingIn = false;
      logger.warn("[WalletProvider] Wallet modal could not open", { error });
      if (view === "Connect") endSignInWithout("wallet", "failed", { reason: "connect_error" });
      // The sign-in screens show this as their wallet connection failure.
      for (const listener of openFailures) listener();
    });

  return {
    bind(actions: SessionActions) {
      session = actions;
      return () => {
        if (session === actions) session = null;
      };
    },
    openWallets: () => {
      if (kit.getState().open) return;
      signingIn = true;
      void open("Connect");
    },
    openProfile: () => {
      if (kit.getState().open) return;
      if (getConnection(config).isConnected) void open("Account");
      // A session with no wallet connection (email) has nothing for Reown to show.
      else session?.signOut();
    },
    close: () => void kit.close(),
    isOpen: () => kit.getState().open,
    subscribe: (listener: () => void) => kit.subscribeState(() => listener()),
    subscribeOpenFailure: (listener: () => void) => {
      openFailures.add(listener);
      return () => {
        openFailures.delete(listener);
      };
    },
    subscribeConnection: (listener: (event: WalletConnectEvent, timestamp: number) => void) => {
      // Reown notifies on every change to its event store (its analytics flush included) with the
      // last event, so each event is passed on once, with the time Reown recorded it.
      let last: unknown;
      return kit.subscribeEvents(({ data, timestamp }) => {
        if (data === last) return;
        last = data;
        if (data.event === "SELECT_WALLET") {
          listener(
            {
              type: "selected",
              wallet: toWallet(data.properties.name),
              platform: data.properties.platform,
            },
            timestamp
          );
        } else if (data.event === "CONNECT_ERROR" || data.event === "USER_REJECTED") {
          listener(
            {
              type: "failed",
              reason: data.event === "CONNECT_ERROR" ? "connect_error" : "rejected",
            },
            timestamp
          );
        }
      });
    },
  };
}
type ReownModal = ReturnType<typeof createReownModal>;

let runtime: WalletRuntime | undefined;
let modal: ReownModal | undefined;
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
  modal ??= createReownModal(runtime);
  const config = activeWagmiConfig(runtime.config);
  setMountedWagmiConfig(runtime.config);
  return (
    <WagmiProvider config={config} reconnectOnMount={getAuthMode() === "wallet"}>
      <WalletModalContext value={modal}>
        <AuthGate>
          <ReownSession modal={modal} />
          {children}
        </AuthGate>
      </WalletModalContext>
    </WagmiProvider>
  );
}

/** Hands the modal the session's sign-in and sign-out, which live under AuthGate. */
function ReownSession({ modal }: { modal: ReownModal }) {
  const auth = useOptionalAuthContext();
  const loginWithConnectedWallet = auth?.loginWithConnectedWallet;
  const signOut = auth?.signOut;
  useEffect(
    () =>
      modal.bind({
        adopt: (address) => loginWithConnectedWallet?.(address) ?? false,
        signOut: () => void signOut?.(),
      }),
    [modal, loginWithConnectedWallet, signOut]
  );
  return null;
}
