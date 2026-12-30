/**
 * Email sessions for the auth machine.
 *
 * Sign-in verifies the person's code with Openfort, sets up or recovers their wallet through
 * the agent's single-use recovery session, and opens the Kernel account that wallet owns.
 * A reload reopens the same account from the local record without asking Openfort, so an
 * offline app still knows whose account it is; signing reconnects the wallet when needed.
 */

import type { SmartAccountClient } from "permissionless";
import type { Hex } from "viem";
import { fromPromise } from "xstate";
import { createPublicClientForChain } from "../config/pimlico";
import { trackAuthSessionRestored } from "../modules/app/analytics-events";
import { logger } from "../modules/app/logger";
import {
  clearStoredOpenfortAccount,
  createOpenfortKernelAccount,
  createOpenfortOwner,
  getStoredOpenfortAccount,
  setStoredOpenfortAccount,
} from "../modules/auth/openfort-account";
import {
  defaultOpenfortWallet,
  type OpenfortEmailSession,
  type OpenfortWallet,
} from "../modules/auth/openfort-wallet";
import {
  clearAuthMode,
  getAuthMode,
  type SessionStorage,
  setSignedOutSentinel,
} from "../modules/auth/session";
import { guardSessionCommit } from "../modules/auth/sessionSignOut";
import { createSmartAccountClientResolver } from "../modules/auth/smartAccountClientResolver";
import { createSponsoredSmartAccountClient } from "../modules/auth/sponsored-smart-account-client";
import type { OpenfortSignInMethod, SmartAccountClientResolver } from "../types/auth";
import { classifyAuthErrorReason } from "./auth-passkey-errors";

export interface OpenfortSessionResult {
  smartAccountClient: SmartAccountClient;
  resolveSmartAccountClient: SmartAccountClientResolver;
  smartAccountAddress: Hex;
  /** The email, shown as whose account is open. */
  userName: string;
  method: OpenfortSignInMethod;
}

export type OpenfortSignIn = { email: string; code: string } | { session: OpenfortEmailSession };

export type OpenfortOperationInput = OpenfortSignIn & {
  chainId: number;
};

export interface OpenfortSessionDeps {
  wallet?: OpenfortWallet;
  storage?: SessionStorage;
  /** Builds the sponsored client for one chain; the default uses Pimlico like passkeys. */
  buildSmartAccount?: (
    owner: Hex,
    chainId: number,
    knownAddress?: Hex
  ) => Promise<{ client: SmartAccountClient; address: Hex }>;
  /** Records a reload that could not reopen the account; the default sends it to analytics. */
  trackRestore?: typeof trackAuthSessionRestored;
}

/** When this device's email sign-in started; removed once that sign-in ends either way. */
const SIGN_IN_STARTED_KEY = "greengoods_openfort_sign_in_started";
/** A sign-in started longer ago than this is one whose page closed, not one still running. */
const UNFINISHED_SIGN_IN_MS = 2 * 60_000;

/** Emails compare trimmed and in lower case, so the same person reaches the same account. */
export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function createOpenfortSessionServices(deps: OpenfortSessionDeps = {}) {
  const wallet = deps.wallet ?? defaultOpenfortWallet;
  const storage = deps.storage;
  const store = (): SessionStorage => storage ?? localStorage;
  const trackRestore = deps.trackRestore ?? trackAuthSessionRestored;

  const buildSmartAccount: NonNullable<OpenfortSessionDeps["buildSmartAccount"]> =
    deps.buildSmartAccount ??
    (async (owner, chainId, knownAddress) => {
      const account = await createOpenfortKernelAccount({
        client: createPublicClientForChain(chainId),
        owner: createOpenfortOwner(wallet, owner),
        knownAddress,
      });
      return {
        client: createSponsoredSmartAccountClient(account, chainId),
        address: account.address as Hex,
      };
    });

  const openSession = async (
    owner: Hex,
    chainId: number,
    email: string,
    knownAddress?: Hex
  ): Promise<OpenfortSessionResult> => {
    const { client, address } = await buildSmartAccount(owner, chainId, knownAddress);
    return {
      smartAccountClient: client,
      resolveSmartAccountClient: createSmartAccountClientResolver<Hex>({
        credential: owner,
        primaryClient: client,
        primaryChainId: chainId,
        expectedAddress: address,
        buildSmartAccount: (ownerAddress, targetChainId) =>
          buildSmartAccount(ownerAddress, targetChainId, address),
      }),
      smartAccountAddress: address,
      userName: email,
      method: "email",
    };
  };

  /** The sign-out ending a session an unfinished sign-in left, while it is still running. */
  let leftoverSignOut: Promise<void> | null = null;
  const endLeftoverSession = () => {
    store().removeItem(SIGN_IN_STARTED_KEY);
    leftoverSignOut = wallet
      .signOut()
      .catch((error: unknown) =>
        logger.warn("[Auth] Openfort sign-out after an unfinished sign-in failed", { error })
      )
      .finally(() => {
        leftoverSignOut = null;
      });
  };

  /**
   * A code request never leaves the previous person's Openfort session behind (see wallet), and
   * waits for a leftover session's sign-out so that one cannot clear the new person's login.
   */
  const requestCode = async (email: string) => {
    await leftoverSignOut;
    return wallet.requestCode(normalizeEmail(email));
  };

  /** Another kind of session opened here: end an email sign-in that a closed page left. */
  const endUnfinishedSignIn = () => {
    if (store().getItem(SIGN_IN_STARTED_KEY) === null) return;
    if (getStoredOpenfortAccount(storage)) return;
    endLeftoverSession();
  };

  const authenticateOpenfort = fromPromise<OpenfortSessionResult, OpenfortOperationInput>(
    async ({ input, signal }) => {
      const assertActive = guardSessionCommit(signal);
      const email = normalizeEmail("session" in input ? input.session.email : input.email);
      // Renewed after each step, so a slow but live sign-in never looks abandoned.
      let started = "";
      const markProgress = () => {
        started = String(Date.now());
        store().setItem(SIGN_IN_STARTED_KEY, started);
      };
      markProgress();
      try {
        if ("code" in input) await wallet.verifyCode(email, input.code.trim());
        else {
          await leftoverSignOut;
          assertActive();
        }
        markProgress();
        try {
          assertActive();
          if ("session" in input) {
            if (!wallet.acceptEmailSession)
              throw new Error("Openfort session handoff is unavailable");
            await wallet.acceptEmailSession({ ...input.session, email });
            assertActive();
          }
          const owner = await wallet.configureWallet();
          markProgress();
          assertActive();
          const session = await openSession(owner, input.chainId, email);
          assertActive();
          setStoredOpenfortAccount(
            {
              ownerAddress: owner,
              smartAccountAddress: session.smartAccountAddress,
              method: "email",
              email,
            },
            storage
          );
          return session;
        } catch (error) {
          // A verified code must not leave a half-open Openfort session on a shared phone.
          await wallet.signOut().catch((signOutError: unknown) =>
            logger.warn("[Auth] Openfort sign-out after a failed sign-in failed", {
              signOutError,
            })
          );
          throw error;
        }
      } finally {
        if (store().getItem(SIGN_IN_STARTED_KEY) === started) {
          store().removeItem(SIGN_IN_STARTED_KEY);
        }
      }
    }
  );

  const restoreOpenfort = fromPromise<OpenfortSessionResult | null, { chainId: number }>(
    async ({ input, signal }) => {
      const assertActive = guardSessionCommit(signal);
      if (getAuthMode(storage) !== "openfort") return null;
      const record = getStoredOpenfortAccount(storage);
      if (!record) {
        // A sign-in that saved the mode but not yet the record may still be running in another
        // tab: leave it alone. One older than that had its page closed after the code was
        // accepted: end the Openfort session it left, so the next person on this phone starts
        // clean. The device stays signed out, and startup does not wait on Openfort's network.
        const age = Date.now() - Number(store().getItem(SIGN_IN_STARTED_KEY));
        if (age >= 0 && age < UNFINISHED_SIGN_IN_MS) return null;
        clearAuthMode(storage);
        setSignedOutSentinel(storage);
        endLeftoverSession();
        return null;
      }
      // Openfort signed out elsewhere (another tab, an expired session): this device is too.
      // If the wallet cannot even load, offline, the record still opens the account to read and
      // queue work; the first signature reconnects or asks to sign in again.
      const stored = await wallet.hasStoredSession().catch((error: unknown) => {
        logger.warn("[Auth] Openfort wallet unavailable while restoring", { error });
        return true;
      });
      if (!stored) {
        clearStoredOpenfortAccount(storage);
        return null;
      }
      try {
        const session = await openSession(
          record.ownerAddress,
          input.chainId,
          record.email,
          record.smartAccountAddress
        );
        assertActive();
        return session;
      } catch (error) {
        logger.error("[Auth] Failed to restore email session", { error });
        // The logger reaches only this browser's console. The event carries no email, address or
        // error text: only which sign-in it was and what kind of failure.
        trackRestore({
          source: "restore",
          outcome: "failed",
          reason: classifyAuthErrorReason(error),
          authMode: "openfort",
        });
        return null;
      }
    }
  );

  /** Ends the Openfort session on this device, even offline, and forgets the record. */
  const signOutOpenfort = async () => {
    clearStoredOpenfortAccount(storage);
    await wallet.signOut();
  };

  return {
    requestCode,
    authenticateOpenfort,
    restoreOpenfort,
    signOutOpenfort,
    endUnfinishedSignIn,
  };
}

export type OpenfortSessionServices = ReturnType<typeof createOpenfortSessionServices>;

export const openfortSessionServices: OpenfortSessionServices = createOpenfortSessionServices();
