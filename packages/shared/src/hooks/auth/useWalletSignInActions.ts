import { getConnection } from "@wagmi/core";
import { useCallback, type RefObject } from "react";
import { isAddressEqual, type Hex } from "viem";
import type { Config } from "wagmi";
import { useWalletModal } from "./useWalletModalOpen";
import { beginSignIn } from "../../modules/app/signInAttempts";
import { setAuthMode, setStoredWalletAddress } from "../../modules/auth/session";
import type { AuthActor } from "../../workflows/authActor";

interface WalletSignInOptions {
  actor: AuthActor | null;
  wagmiConfig: Config;
  walletRestoreAttemptedRef: RefObject<boolean>;
  syncSignOut: () => boolean;
  afterWalletRelease: (next: () => void) => boolean;
  isConnectionQuarantined: () => boolean;
}

/** Start a wallet picker or adopt an external connection completed by another sign-in UI. */
export function useWalletSignInActions({
  actor,
  wagmiConfig,
  walletRestoreAttemptedRef,
  syncSignOut,
  afterWalletRelease,
  isConnectionQuarantined,
}: WalletSignInOptions) {
  const walletModal = useWalletModal();
  const loginWithConnectedWallet = useCallback(
    (expectedAddress: Hex) => {
      if (!actor || syncSignOut() || isConnectionQuarantined()) return false;
      const { address, connector, isConnected } = getConnection(wagmiConfig);
      const state = actor.getSnapshot();
      if (
        !isConnected ||
        !address ||
        !isAddressEqual(address, expectedAddress) ||
        !wagmiConfig.connectors.some((candidate) => candidate.uid === connector?.uid)
      )
        return false;

      const reconnecting =
        state.matches({ restoring: "wallet" }) || state.matches({ authenticated: "wallet" });
      if (reconnecting) {
        if (
          !state.context.walletAddress ||
          !isAddressEqual(expectedAddress, state.context.walletAddress)
        )
          return false;
      } else if (!(state.matches("unauthenticated") || state.matches("error"))) {
        return false;
      }

      setStoredWalletAddress(expectedAddress);
      setAuthMode("wallet");
      walletRestoreAttemptedRef.current = true;
      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: expectedAddress,
        connectionType: "wallet",
      });
      if (!reconnecting) actor.send({ type: "LOGIN_WALLET" });
      return true;
    },
    [actor, syncSignOut, isConnectionQuarantined, wagmiConfig, walletRestoreAttemptedRef]
  );

  const loginWithWallet = useCallback(() => {
    if (!actor) return;
    syncSignOut();
    walletRestoreAttemptedRef.current = false;
    const open = () => {
      if (syncSignOut()) return;
      beginSignIn("wallet");
      walletModal.openWallets();
    };
    if (!afterWalletRelease(open)) open();
  }, [actor, syncSignOut, walletRestoreAttemptedRef, walletModal, afterWalletRelease]);

  return { loginWithWallet, loginWithConnectedWallet };
}
