/**
 * XState auth transitions keep passkey, email and wallet identities mutually exclusive.
 * External wallet events are always received; switching the primary identity is explicit.
 * Session replacement and sign-out revoke chain-client resolvers before clearing credentials.
 * Stored recovery metadata supports restoring wallet/embedded connectors and passkey sessions.
 */

import { type Hex } from "viem";
import { assign, fromPromise, setup } from "xstate";
import { DEFAULT_CHAIN_ID } from "../config/default-chain";
import { logger } from "../modules/app/logger";
import { invalidateSmartAccountClientResolver } from "../modules/auth/smartAccountClientResolver";
import { authOpenfortSessionStates, authOpenfortSignInStates } from "./authOpenfortStates";
import { authGlobalWalletEvents, authStartupStates } from "./authStartupState";
import { LegacyPasskeyRetryError } from "./auth-passkey-errors";
import type {
  AuthContext,
  AuthEvent,
  AuthInput,
  OpenfortOperationInput,
  OpenfortSessionResult,
  PasskeyOperationInput,
  PasskeySessionResult,
  RestoreSessionInput,
  RestoreSessionResult,
  WalletConnectionType,
} from "./authMachine.types";

// Re-exported so every existing importer keeps its import path.
export type {
  AuthContext,
  AuthEvent,
  AuthInput,
  OpenfortOperationInput,
  OpenfortSessionResult,
  PasskeyOperationInput,
  PasskeySessionResult,
  RestoreSessionInput,
  RestoreSessionResult,
  WalletConnectionType,
} from "./authMachine.types";

// ============================================================================
// MACHINE SETUP
// ============================================================================

const authSetup = setup({
  types: {
    context: {} as AuthContext,
    events: {} as AuthEvent,
    input: {} as AuthInput,
  },
  actions: {
    // ─────────────────────────────────────────────────────────────────────────
    // Clear actions
    // ─────────────────────────────────────────────────────────────────────────

    /** Clear all auth state (full sign out) */
    clearAllAuthState: assign({
      credential: null,
      userName: null,
      smartAccountClient: null,
      resolveSmartAccountClient: ({ context }: { context: AuthContext }) => {
        invalidateSmartAccountClientResolver(context.resolveSmartAccountClient);
        return null;
      },
      smartAccountAddress: null,
      passkeyAccountProfile: null,
      originalAccount: false,
      createIfMissing: false,
      legacyPasskeyRpIds: undefined,
      walletAddress: null,
      embeddedAddress: null,
      openfortMethod: null,
      error: null,
      retryCount: 0,
      // Note: Keep externalWallet* - that's tracked independently
    }),

    /** Clear only passkey session (keep external wallet tracking) */
    clearPasskeySession: assign({
      credential: null,
      smartAccountClient: null,
      resolveSmartAccountClient: ({ context }: { context: AuthContext }) => {
        invalidateSmartAccountClientResolver(context.resolveSmartAccountClient);
        return null;
      },
      smartAccountAddress: null,
      passkeyAccountProfile: null,
    }),

    /** Clear only wallet auth (keep external wallet tracking) */
    clearWalletAuth: assign({
      walletAddress: null,
    }),

    /** Clear error state */
    clearError: assign({
      error: null,
    }),

    // ─────────────────────────────────────────────────────────────────────────
    // Store actions
    // ─────────────────────────────────────────────────────────────────────────

    /** Store passkey session from successful auth */
    storePasskeySession: assign(({ context, event }) => {
      invalidateSmartAccountClientResolver(context.resolveSmartAccountClient);
      const { output } = event as { output: PasskeySessionResult };
      return {
        credential: output.credential,
        smartAccountClient: output.smartAccountClient,
        resolveSmartAccountClient: output.resolveSmartAccountClient ?? null,
        smartAccountAddress: output.smartAccountAddress,
        passkeyAccountProfile: output.accountProfile ?? "kernel-0.3.1-legacy",
        userName: output.userName,
        error: null,
        retryCount: 0,
      };
    }),

    /** Mark an email attempt, so its failure is not retried as a passkey. */
    storeOpenfortIntent: assign({ openfortMethod: "email" as const }),

    /** Store an email session: the smart account its wallet owns, and no passkey. */
    storeOpenfortSession: assign(({ context, event }) => {
      invalidateSmartAccountClientResolver(context.resolveSmartAccountClient);
      const { output } = event as { output: OpenfortSessionResult };
      return {
        credential: null,
        smartAccountClient: output.smartAccountClient,
        resolveSmartAccountClient: output.resolveSmartAccountClient,
        smartAccountAddress: output.smartAccountAddress,
        passkeyAccountProfile: null,
        userName: output.userName,
        openfortMethod: output.method,
        error: null,
        retryCount: 0,
      };
    }),

    /** Store wallet address as primary auth; a wallet session is not an email one. */
    storeWalletAuth: assign({
      walletAddress: ({ context }) => context.externalWalletAddress,
      openfortMethod: null,
      error: null,
    }),

    /** Store embedded wallet address as primary auth */
    storeEmbeddedAuth: assign(({ event }) => {
      const e = event as { type: "LOGIN_EMBEDDED"; address: Hex };
      return {
        embeddedAddress: e.address,
        openfortMethod: null,
        error: null,
      };
    }),

    /** Promote the tracked embedded connector to primary auth during restore. */
    storeEmbeddedAuthFromExternal: assign({
      embeddedAddress: ({ context }) => context.externalWalletAddress,
      error: null,
    }),

    /** Clear embedded wallet auth */
    clearEmbeddedAuth: assign({
      embeddedAddress: null,
    }),

    /** Store userName for registration/login */
    storeUserName: assign({
      // A passkey attempt is not an email one, whatever came before it.
      openfortMethod: null,
      originalAccount: ({ event }) => "originalAccount" in event && event.originalAccount === true,
      createIfMissing: ({ event }) => "createIfMissing" in event && event.createIfMissing === true,
      legacyPasskeyRpIds: undefined,
      userName: ({ event }) => {
        const e = event as { userName: string };
        return e.userName;
      },
    }),

    storePasskeyRetry: assign(({ context }) =>
      context.error instanceof LegacyPasskeyRetryError
        ? { legacyPasskeyRpIds: context.error.rpIds, createIfMissing: false }
        : { legacyPasskeyRpIds: undefined }
    ),

    /** Store error from failed operation */
    storeError: assign({
      error: ({ event }) => {
        const e = event as { error: unknown };
        if (e.error instanceof Error) return e.error;
        if (typeof e.error === "string") return new Error(e.error);
        return new Error("Authentication failed");
      },
    }),

    /** Increment retry count */
    incrementRetry: assign({
      retryCount: ({ context }) => context.retryCount + 1,
    }),

    // ─────────────────────────────────────────────────────────────────────────
    // External wallet tracking (independent of auth state)
    // ─────────────────────────────────────────────────────────────────────────

    /** Track external wallet connection (doesn't change auth state) */
    trackExternalWalletConnected: assign({
      externalWalletConnected: true,
      externalWalletAddress: ({ event }) => {
        const e = event as { type: "EXTERNAL_WALLET_CONNECTED"; address: Hex };
        return e.address;
      },
      externalWalletConnectionType: ({ event }) => {
        const e = event as {
          type: "EXTERNAL_WALLET_CONNECTED";
          connectionType?: WalletConnectionType;
        };
        return e.connectionType ?? "wallet";
      },
    }),

    /** Track external wallet disconnection */
    trackExternalWalletDisconnected: assign({
      externalWalletConnected: false,
      externalWalletAddress: null,
      externalWalletConnectionType: null,
    }),

    // ─────────────────────────────────────────────────────────────────────────
    // Logging actions (for debugging)
    // ─────────────────────────────────────────────────────────────────────────

    /** Log when external wallet connects during passkey session */
    logWalletConnectedDuringPasskey: ({ context, event }) => {
      const e = event as { type: "EXTERNAL_WALLET_CONNECTED"; address: Hex };
      logger.debug("[AuthMachine] External wallet connected while in passkey mode.", {
        wallet: e.address,
        smartAccount: context.smartAccountAddress,
      });
    },

    /** Log when external wallet disconnects during wallet auth */
    logWalletDisconnectedDuringWalletAuth: ({ context }) => {
      logger.debug("[AuthMachine] External wallet disconnected while in wallet auth mode.", {
        previousWallet: context.walletAddress,
      });
    },

    /** Log when a wallet misses its restore window and the member stays signed in */
    logWalletKeptAfterRestoreTimeout: () => {
      logger.warn("[AuthMachine] Wallet did not reconnect in time; keeping the wallet session.");
    },
  },
  guards: {
    /** Can retry authentication (max 3 attempts) */
    canRetry: ({ context }) =>
      context.error instanceof LegacyPasskeyRetryError || context.retryCount < 3,

    /** External wallet is connected (can switch to wallet auth) */
    hasExternalWallet: ({ context }) => context.externalWalletConnected === true,

    hasRestoringWallet: ({ context }) => context.restoreAuthMode === "wallet",

    hasRestoringEmbedded: ({ context }) => context.restoreAuthMode === "embedded",

    hasRestoringOpenfort: ({ context }) => context.restoreAuthMode === "openfort",

    /** The failed attempt was an email code, which cannot be sent again. */
    wasOpenfortAttempt: ({ context }) => context.openfortMethod !== null,

    openfortRestored: ({ event }) =>
      (event as { output: OpenfortSessionResult | null }).output !== null,

    /** A wallet identity is known while its connector is away (remembered or in session). */
    hasRememberedWallet: ({ context }) => context.walletAddress !== null,

    hasTrackedWalletConnector: ({ context }) =>
      context.externalWalletConnected && context.externalWalletConnectionType === "wallet",

    hasTrackedEmbeddedConnector: ({ context }) =>
      context.externalWalletConnected && context.externalWalletConnectionType === "embedded",

    isEmbeddedDisconnect: ({ event }) =>
      (event as { connectionType?: WalletConnectionType }).connectionType === "embedded",

    /** Session was successfully restored */
    sessionRestored: ({ event }) => {
      const e = event as { output: RestoreSessionResult | null };
      return e.output !== null;
    },
  },
  actors: {
    // Placeholder actors with proper typing - actual implementations provided in authActor.ts
    restoreSession: fromPromise<RestoreSessionResult | null, RestoreSessionInput>(async () => {
      throw new Error("restoreSession actor not provided");
    }),
    registerPasskey: fromPromise<PasskeySessionResult, PasskeyOperationInput>(async () => {
      throw new Error("registerPasskey actor not provided");
    }),
    authenticatePasskey: fromPromise<PasskeySessionResult, PasskeyOperationInput>(async () => {
      throw new Error("authenticatePasskey actor not provided");
    }),
    authenticateOpenfort: fromPromise<OpenfortSessionResult, OpenfortOperationInput>(async () => {
      throw new Error("authenticateOpenfort actor not provided");
    }),
    restoreOpenfort: fromPromise<OpenfortSessionResult | null, RestoreSessionInput>(async () => {
      throw new Error("restoreOpenfort actor not provided");
    }),
  },
});

// ============================================================================
// MACHINE DEFINITION
// ============================================================================

export const authMachine = authSetup.createMachine({
  id: "auth",
  initial: "initializing",
  context: ({ input }) => ({
    credential: null,
    userName: null,
    smartAccountClient: null,
    resolveSmartAccountClient: null,
    smartAccountAddress: null,
    passkeyAccountProfile: null,
    walletAddress: input?.restoreAuthMode === "wallet" ? (input.restoreAddress ?? null) : null,
    embeddedAddress: input?.restoreAuthMode === "embedded" ? (input.restoreAddress ?? null) : null,
    openfortMethod: null,
    externalWalletConnected: false,
    externalWalletAddress: null,
    externalWalletConnectionType: null,
    restoreAuthMode: input?.restoreAuthMode ?? null,
    chainId: input?.chainId ?? DEFAULT_CHAIN_ID,
    error: null,
    retryCount: 0,
  }),

  on: {
    ...authGlobalWalletEvents,
    SIGN_OUT: {
      target: ".unauthenticated",
      actions: "clearAllAuthState",
    },
  },

  states: {
    ...authStartupStates,

    // ═══════════════════════════════════════════════════════════════════════════
    // UNAUTHENTICATED
    // Ready for user to choose login method
    // ═══════════════════════════════════════════════════════════════════════════
    unauthenticated: {
      entry: "clearAllAuthState",

      on: {
        // User actions
        LOGIN_PASSKEY_NEW: {
          target: "registering",
          actions: "storeUserName",
        },
        LOGIN_PASSKEY_EXISTING: {
          target: "authenticating",
          actions: "storeUserName",
        },
        LOGIN_WALLET: [
          {
            // If external wallet already connected, go straight to authenticated
            guard: "hasExternalWallet",
            target: "authenticated.wallet",
            actions: "storeWalletAuth",
          },
          {
            // Otherwise, open modal and wait
            target: "wallet_connecting",
          },
        ],
        LOGIN_EMBEDDED: {
          target: "authenticated.embedded",
          actions: "storeEmbeddedAuth",
        },
        LOGIN_OPENFORT: {
          target: "authenticating_openfort",
          actions: "storeOpenfortIntent",
        },

        // External events
        EXTERNAL_WALLET_CONNECTED: {
          // Track but don't auto-login (user must explicitly choose wallet)
          actions: "trackExternalWalletConnected",
        },
      },
    },

    // ═══════════════════════════════════════════════════════════════════════════
    // REGISTERING (New User - Passkey)
    // Creating new passkey credential
    // ═══════════════════════════════════════════════════════════════════════════
    registering: {
      entry: "clearError",

      invoke: {
        src: "registerPasskey",
        input: ({ context }): PasskeyOperationInput => ({
          userName: context.userName,
          chainId: context.chainId,
          originalAccount: context.originalAccount,
        }),
        onDone: {
          target: "authenticated.passkey",
          actions: "storePasskeySession",
        },
        onError: {
          target: "error",
          actions: ["storeError", "incrementRetry"],
        },
      },

      on: {
        // Allow cancellation
        SIGN_OUT: {
          target: "unauthenticated",
          actions: "clearAllAuthState",
        },
        // EXTERNAL_WALLET_CONNECTED handled by global handler
      },
    },

    // ═══════════════════════════════════════════════════════════════════════════
    // AUTHENTICATING (Existing User - Passkey)
    // Logging in with existing passkey
    // ═══════════════════════════════════════════════════════════════════════════
    authenticating: {
      entry: "clearError",

      invoke: {
        src: "authenticatePasskey",
        input: ({ context }): PasskeyOperationInput => ({
          userName: context.userName,
          chainId: context.chainId,
          originalAccount: context.originalAccount,
          createIfMissing: context.createIfMissing,
          ...(context.legacyPasskeyRpIds && { legacyPasskeyRpIds: context.legacyPasskeyRpIds }),
        }),
        onDone: {
          target: "authenticated.passkey",
          actions: "storePasskeySession",
        },
        onError: {
          target: "error",
          actions: ["storeError", "incrementRetry"],
        },
      },

      on: {
        // Allow cancellation
        SIGN_OUT: {
          target: "unauthenticated",
          actions: "clearAllAuthState",
        },
        // EXTERNAL_WALLET_CONNECTED handled by global handler
      },
    },

    ...authOpenfortSignInStates,

    // ═══════════════════════════════════════════════════════════════════════════
    // WALLET_CONNECTING
    // Wallet modal is open, waiting for user to connect
    // ═══════════════════════════════════════════════════════════════════════════
    wallet_connecting: {
      after: {
        // Safety timeout: if the wallet modal stalls (e.g. mobile app-switch or
        // an expired WalletConnect session), fall back to unauthenticated. Kept
        // short so a stuck session doesn't freeze the login UI — the modal-close
        // subscription handles the common dismissal case faster.
        20_000: {
          target: "unauthenticated",
          actions: () => logger.warn("[AuthMachine] wallet_connecting timed out after 20s"),
        },
      },
      on: {
        // External wallet connected → authenticate with wallet
        EXTERNAL_WALLET_CONNECTED: {
          target: "authenticated.wallet",
          actions: ["trackExternalWalletConnected", "storeWalletAuth"],
        },
        // Wallet disconnected while waiting → abort
        EXTERNAL_WALLET_DISCONNECTED: {
          target: "unauthenticated",
        },
        // Modal closed without connecting
        MODAL_CLOSED: {
          target: "unauthenticated",
        },
        // User cancelled
        SIGN_OUT: {
          target: "unauthenticated",
          actions: "clearAllAuthState",
        },
      },
    },

    // ═══════════════════════════════════════════════════════════════════════════
    // AUTHENTICATED
    // User is authenticated (passkey OR wallet - mutually exclusive)
    // ═══════════════════════════════════════════════════════════════════════════
    authenticated: {
      initial: "passkey",

      states: {
        // ─────────────────────────────────────────────────────────────────────────
        // PASSKEY AUTHENTICATED
        // User authenticated via passkey smart account
        // ─────────────────────────────────────────────────────────────────────────
        passkey: {
          on: {
            SELECT_PILOT_ACCOUNT: { actions: "storePasskeySession" },
            // User explicitly wants to switch to wallet
            SWITCH_TO_WALLET: [
              {
                // Only if external wallet is connected
                guard: "hasExternalWallet",
                target: "wallet",
                actions: ["clearPasskeySession", "storeWalletAuth"],
              },
              {
                // No wallet connected - could show error or open modal
                // For now, do nothing (UI should disable button if no wallet)
                actions: () =>
                  logger.warn("[AuthMachine] SWITCH_TO_WALLET: No external wallet connected"),
              },
            ],

            // Sign out
            SIGN_OUT: {
              target: "#auth.unauthenticated",
              actions: "clearAllAuthState",
            },

            // External wallet connects while in passkey mode
            // We track it but DON'T auto-switch (user must explicitly switch)
            EXTERNAL_WALLET_CONNECTED: {
              actions: ["trackExternalWalletConnected", "logWalletConnectedDuringPasskey"],
            },

            // External wallet disconnects - just track it
            EXTERNAL_WALLET_DISCONNECTED: {
              actions: "trackExternalWalletDisconnected",
            },
          },
        },

        ...authOpenfortSessionStates,

        // ─────────────────────────────────────────────────────────────────────────
        // EMBEDDED WALLET AUTHENTICATED
        // User authenticated via AppKit embedded wallet (email/social)
        // ─────────────────────────────────────────────────────────────────────────
        embedded: {
          on: {
            SIGN_OUT: {
              target: "#auth.unauthenticated",
              actions: "clearAllAuthState",
            },
            SWITCH_TO_WALLET: [
              {
                guard: "hasExternalWallet",
                target: "wallet",
                actions: ["clearEmbeddedAuth", "storeWalletAuth"],
              },
              {
                actions: () =>
                  logger.warn("[AuthMachine] SWITCH_TO_WALLET: No external wallet connected"),
              },
            ],
            SWITCH_TO_PASSKEY: {
              target: "#auth.authenticating",
              actions: ["clearEmbeddedAuth", "storeUserName"],
            },
            EXTERNAL_WALLET_CONNECTED: {
              actions: "trackExternalWalletConnected",
            },
            EXTERNAL_WALLET_DISCONNECTED: [
              {
                guard: "isEmbeddedDisconnect",
                target: "#auth.restoring.embedded",
                actions: "trackExternalWalletDisconnected",
              },
              {
                actions: "trackExternalWalletDisconnected",
              },
            ],
          },
        },

        // ─────────────────────────────────────────────────────────────────────────
        // WALLET AUTHENTICATED
        // User authenticated via connected wallet (EOA)
        // ─────────────────────────────────────────────────────────────────────────
        wallet: {
          on: {
            // External wallet disconnected while using wallet auth → restore window;
            // the member stays signed in if the wallet does not come back in time.
            EXTERNAL_WALLET_DISCONNECTED: {
              target: "#auth.restoring.wallet",
              actions: ["logWalletDisconnectedDuringWalletAuth", "trackExternalWalletDisconnected"],
            },

            // Sign out
            SIGN_OUT: {
              target: "#auth.unauthenticated",
              actions: "clearAllAuthState",
            },

            // User wants to switch to passkey (new account)
            LOGIN_PASSKEY_NEW: {
              target: "#auth.registering",
              actions: ["clearWalletAuth", "storeUserName"],
            },

            // User wants to switch to passkey (existing account)
            LOGIN_PASSKEY_EXISTING: {
              target: "#auth.authenticating",
              actions: ["clearWalletAuth", "storeUserName"],
            },

            // Alias for switching to passkey
            SWITCH_TO_PASSKEY: {
              target: "#auth.authenticating",
              actions: ["clearWalletAuth", "storeUserName"],
            },

            // Track wallet reconnection (same or different wallet)
            EXTERNAL_WALLET_CONNECTED: {
              actions: ["trackExternalWalletConnected", "storeWalletAuth"],
            },
          },
        },
      },
    },

    // ═══════════════════════════════════════════════════════════════════════════
    // ERROR
    // Recoverable error state (failed auth attempt)
    // ═══════════════════════════════════════════════════════════════════════════
    error: {
      on: {
        // Retry authentication
        RETRY: [
          {
            // A spent code cannot be sent again: go back to choose or ask for a new one.
            guard: "wasOpenfortAttempt",
            target: "unauthenticated",
          },
          {
            guard: "canRetry",
            target: "authenticating",
            actions: "storePasskeyRetry",
          },
          {
            // Max retries reached, go back to unauthenticated
            target: "unauthenticated",
          },
        ],

        // Try different auth methods
        LOGIN_PASSKEY_NEW: {
          target: "registering",
          actions: ["clearError", "storeUserName"],
        },
        LOGIN_PASSKEY_EXISTING: {
          target: "authenticating",
          actions: ["clearError", "storeUserName"],
        },
        LOGIN_WALLET: [
          {
            guard: "hasExternalWallet",
            target: "authenticated.wallet",
            actions: ["clearError", "storeWalletAuth"],
          },
          {
            target: "wallet_connecting",
            actions: "clearError",
          },
        ],
        LOGIN_EMBEDDED: {
          target: "authenticated.embedded",
          actions: ["clearError", "storeEmbeddedAuth"],
        },
        LOGIN_OPENFORT: {
          target: "authenticating_openfort",
          actions: ["clearError", "storeOpenfortIntent"],
        },

        // Dismiss error and go back to unauthenticated
        DISMISS_ERROR: {
          target: "unauthenticated",
          actions: "clearError",
        },

        // Sign out
        SIGN_OUT: {
          target: "unauthenticated",
          actions: "clearAllAuthState",
        },

        // External wallet events handled by global handler
      },
    },
  },
});

// ============================================================================
// EXPORTS
// ============================================================================

export type AuthMachine = typeof authMachine;
export type AuthState = ReturnType<typeof authMachine.getInitialSnapshot>;
