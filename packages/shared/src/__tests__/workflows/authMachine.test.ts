/**
 * Auth Machine Unit Tests
 *
 * Tests XState auth machine state transitions with mocked services.
 * Covers all authentication flows: passkey registration, passkey login,
 * wallet connection, session restoration, and error handling.
 */

import { createSmartAccountClientResolver } from "../../modules/auth/smartAccountClientResolver";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AnyActorRef, createActor, fromPromise } from "xstate";

import {
  authMachine,
  type AuthInput,
  type PasskeySessionResult,
} from "../../workflows/authMachine";
import { LegacyPasskeyRetryError } from "../../workflows/auth-passkey-errors";
import { createMockP256Credential, MOCK_ADDRESSES } from "../test-utils/mock-factories";
import { flushPromises } from "../test-utils/render-helpers";

// ============================================================================
// MOCK SETUP (before imports that use localStorage)
// ============================================================================

// Create localStorage mock
const createMockLocalStorage = () => {
  let store: Record<string, string> = {};
  return {
    getItem: vi.fn((key: string) => store[key] ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value;
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key];
    }),
    clear: vi.fn(() => {
      store = {};
    }),
    key: vi.fn((i: number) => Object.keys(store)[i] ?? null),
    get length() {
      return Object.keys(store).length;
    },
  };
};

// Setup global mocks before imports
const mockLocalStorage = createMockLocalStorage();
Object.defineProperty(global, "localStorage", {
  value: mockLocalStorage,
  writable: true,
  configurable: true,
});

// ============================================================================
// TEST HELPERS
// ============================================================================

const MOCK_CHAIN_ID = 11155111;
const MOCK_USERNAME = "testuser";

function createMockPasskeySessionResult(): PasskeySessionResult {
  return {
    credential: createMockP256Credential() as any,
    smartAccountClient: {
      account: { address: MOCK_ADDRESSES.smartAccount },
      sendTransaction: vi.fn(),
    } as any,
    smartAccountAddress: MOCK_ADDRESSES.smartAccount as `0x${string}`,
    userName: MOCK_USERNAME,
  };
}

/**
 * Create auth machine with mocked services
 */
function createTestMachine(
  serviceOverrides: {
    restoreSession?: () => Promise<PasskeySessionResult | null>;
    registerPasskey?: () => Promise<PasskeySessionResult>;
    authenticatePasskey?: () => Promise<PasskeySessionResult>;
  } = {}
) {
  const {
    restoreSession = () => Promise.resolve(null),
    registerPasskey = () => Promise.resolve(createMockPasskeySessionResult()),
    authenticatePasskey = () => Promise.resolve(createMockPasskeySessionResult()),
  } = serviceOverrides;

  return authMachine.provide({
    actors: {
      restoreSession: fromPromise(async () => restoreSession()),
      registerPasskey: fromPromise(async () => registerPasskey()),
      authenticatePasskey: fromPromise(async () => authenticatePasskey()),
    },
  });
}

/**
 * Start actor and wait for it to settle
 */
async function startAndSettle(
  machine: ReturnType<typeof createTestMachine>,
  input: Partial<AuthInput> = {}
): Promise<AnyActorRef> {
  const actor = createActor(machine, {
    input: { chainId: MOCK_CHAIN_ID, ...input },
  });
  actor.start();

  // Wait for initialization to complete
  await flushPromises();
  return actor;
}

// ============================================================================
// TESTS
// ============================================================================

describe("workflows/authMachine", () => {
  it.each(["originalAccount", "createIfMissing"] as const)(
    "carries %s only for the explicit sign-in attempt",
    async (intent) => {
      const attempts: unknown[] = [];
      const machine = createTestMachine().provide({
        actors: {
          authenticatePasskey: fromPromise(async ({ input }) => {
            attempts.push(input);
            return createMockPasskeySessionResult();
          }),
        },
      });
      const actor = await startAndSettle(machine);
      actor.send({ type: "LOGIN_PASSKEY_EXISTING", userName: MOCK_USERNAME, [intent]: true });
      await flushPromises();
      expect(attempts[0]).toMatchObject({ userName: MOCK_USERNAME, [intent]: true });
      actor.send({ type: "SIGN_OUT" });
      actor.send({ type: "LOGIN_PASSKEY_EXISTING", userName: MOCK_USERNAME });
      await flushPromises();
      expect(attempts[1]).toMatchObject({ userName: MOCK_USERNAME, [intent]: false });
      actor.stop();
    }
  );

  it("retries only the offered older domains and clears them on a new sign-in", async () => {
    const attempts: unknown[] = [];
    const rpIds = ["beta.greengoods.app"];
    const machine = createTestMachine().provide({
      actors: {
        authenticatePasskey: fromPromise(async ({ input }) => {
          attempts.push(input);
          if (attempts.length === 1) {
            throw new LegacyPasskeyRetryError(
              rpIds,
              new DOMException(
                "The operation either timed out or was not allowed.",
                "NotAllowedError"
              )
            );
          }
          return createMockPasskeySessionResult();
        }),
      },
    });
    const actor = await startAndSettle(machine);
    actor.send({ type: "LOGIN_PASSKEY_EXISTING", userName: MOCK_USERNAME, createIfMissing: true });
    await flushPromises();
    expect(attempts).toHaveLength(1);

    actor.send({ type: "RETRY" });
    await flushPromises();
    expect(attempts[1]).toMatchObject({
      userName: MOCK_USERNAME,
      legacyPasskeyRpIds: rpIds,
      createIfMissing: false,
    });

    actor.send({ type: "SIGN_OUT" });
    actor.send({ type: "LOGIN_PASSKEY_EXISTING", userName: MOCK_USERNAME });
    await flushPromises();
    expect(attempts[2]).not.toHaveProperty("legacyPasskeyRpIds");
    actor.stop();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockLocalStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ==========================================================================
  // INITIALIZATION TESTS
  // ==========================================================================

  describe("initializing state", () => {
    it("cancels initialization on sign-out and ignores a late restored passkey", async () => {
      let finishRestore = (_: PasskeySessionResult | null) => {};
      const machine = createTestMachine({
        restoreSession: () =>
          new Promise((resolve) => {
            finishRestore = resolve;
          }),
      });
      const pending = createActor(machine, { input: { chainId: MOCK_CHAIN_ID } });
      pending.start();
      expect(pending.getSnapshot().matches("initializing")).toBe(true);
      pending.send({ type: "SIGN_OUT" });
      expect(pending.getSnapshot().matches("unauthenticated")).toBe(true);
      finishRestore(createMockPasskeySessionResult());
      await flushPromises();
      expect(pending.getSnapshot().matches("unauthenticated")).toBe(true);
      expect(pending.getSnapshot().context.smartAccountAddress).toBeNull();
      pending.stop();
    });

    it("transitions to unauthenticated when no stored session", async () => {
      const machine = createTestMachine({
        restoreSession: () => Promise.resolve(null),
      });

      const actor = await startAndSettle(machine);
      const snapshot = actor.getSnapshot();

      expect(snapshot.matches("unauthenticated")).toBe(true);
      expect(snapshot.context.credential).toBeNull();
      expect(snapshot.context.smartAccountAddress).toBeNull();
    });

    it("transitions to authenticated.passkey when session restored", async () => {
      const mockSession = createMockPasskeySessionResult();
      const machine = createTestMachine({
        restoreSession: () => Promise.resolve(mockSession),
      });

      const actor = await startAndSettle(machine);
      const snapshot = actor.getSnapshot();

      expect(snapshot.matches({ authenticated: "passkey" })).toBe(true);
      expect(snapshot.context.credential).toEqual(mockSession.credential);
      expect(snapshot.context.smartAccountAddress).toBe(mockSession.smartAccountAddress);
      expect(snapshot.context.userName).toBe(mockSession.userName);
    });

    it("transitions to unauthenticated when restore fails", async () => {
      const machine = createTestMachine({
        restoreSession: () => Promise.reject(new Error("Restore failed")),
      });

      const actor = await startAndSettle(machine);
      const snapshot = actor.getSnapshot();

      expect(snapshot.matches("unauthenticated")).toBe(true);
      // Error should be cleared (we don't show error for restore failures)
      expect(snapshot.context.error).toBeNull();
    });

    it.each(["wallet", "embedded"] as const)(
      "keeps a persisted %s session in an explicit restoring state",
      async (restoreAuthMode) => {
        const actor = await startAndSettle(createTestMachine(), { restoreAuthMode });

        expect(actor.getSnapshot().matches({ restoring: restoreAuthMode })).toBe(true);
      }
    );

    it("restores a persisted wallet when its connector hydrates late", async () => {
      const actor = await startAndSettle(createTestMachine(), { restoreAuthMode: "wallet" });

      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
        connectionType: "wallet",
      });

      expect(actor.getSnapshot().matches({ authenticated: "wallet" })).toBe(true);
      expect(actor.getSnapshot().context.walletAddress).toBe(MOCK_ADDRESSES.gardener);
    });
  });

  // ==========================================================================
  // REGISTRATION TESTS (New User Flow)
  // ==========================================================================

  describe("registering state", () => {
    it("transitions from unauthenticated to registering on LOGIN_PASSKEY_NEW", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // Should be unauthenticated initially
      expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);

      // Send registration event
      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });

      // Wait for registration to complete
      await flushPromises();

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches({ authenticated: "passkey" })).toBe(true);
      expect(snapshot.context.userName).toBe(MOCK_USERNAME);
    });

    it("stores passkey session on successful registration", async () => {
      const mockSession = createMockPasskeySessionResult();
      const machine = createTestMachine({
        registerPasskey: () => Promise.resolve(mockSession),
      });
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });
      await flushPromises();

      const snapshot = actor.getSnapshot();
      expect(snapshot.context.smartAccountAddress).toBe(mockSession.smartAccountAddress);
      expect(snapshot.context.smartAccountClient).not.toBeNull();
    });

    it("transitions to error state on registration failure", async () => {
      const machine = createTestMachine({
        registerPasskey: () => Promise.reject(new Error("Registration failed")),
      });
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });
      await flushPromises();

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches("error")).toBe(true);
      expect(snapshot.context.error?.message).toBe("Registration failed");
      expect(snapshot.context.retryCount).toBe(1);
    });

    it("allows cancellation during registration", async () => {
      // Create a registration that never resolves
      const machine = createTestMachine({
        registerPasskey: () => new Promise(() => {}), // Never resolves
      });
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });

      // State should be registering
      expect(actor.getSnapshot().matches("registering")).toBe(true);

      // Cancel by signing out
      actor.send({ type: "SIGN_OUT" });

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches("unauthenticated")).toBe(true);
    });
  });

  // ==========================================================================
  // AUTHENTICATION TESTS (Existing User Flow)
  // ==========================================================================

  describe("authenticating state", () => {
    it("transitions from unauthenticated to authenticating on LOGIN_PASSKEY_EXISTING", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);

      actor.send({ type: "LOGIN_PASSKEY_EXISTING", userName: MOCK_USERNAME });
      await flushPromises();

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches({ authenticated: "passkey" })).toBe(true);
    });

    it("stores session data on successful authentication", async () => {
      const mockSession = createMockPasskeySessionResult();
      const machine = createTestMachine({
        authenticatePasskey: () => Promise.resolve(mockSession),
      });
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_PASSKEY_EXISTING", userName: MOCK_USERNAME });
      await flushPromises();

      const snapshot = actor.getSnapshot();
      expect(snapshot.context.credential).toEqual(mockSession.credential);
      expect(snapshot.context.smartAccountAddress).toBe(mockSession.smartAccountAddress);
    });

    it("transitions to error state on authentication failure", async () => {
      const machine = createTestMachine({
        authenticatePasskey: () => Promise.reject(new Error("No passkey found")),
      });
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_PASSKEY_EXISTING", userName: MOCK_USERNAME });
      await flushPromises();

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches("error")).toBe(true);
      expect(snapshot.context.error?.message).toBe("No passkey found");
    });
  });

  // ==========================================================================
  // WALLET CONNECTION TESTS
  // ==========================================================================

  describe("wallet_connecting state", () => {
    it("transitions from unauthenticated to wallet_connecting on LOGIN_WALLET", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_WALLET" });

      expect(actor.getSnapshot().matches("wallet_connecting")).toBe(true);
    });

    it("transitions to authenticated.wallet on EXTERNAL_WALLET_CONNECTED", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_WALLET" });
      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches({ authenticated: "wallet" })).toBe(true);
      expect(snapshot.context.walletAddress).toBe(MOCK_ADDRESSES.gardener);
    });

    it("transitions back to unauthenticated on MODAL_CLOSED", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_WALLET" });
      actor.send({ type: "MODAL_CLOSED" });

      expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);
    });

    it("can re-enter wallet_connecting after a dismissed modal (not stuck)", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // Open the modal, dismiss it, then try again — a cancelled wallet attempt
      // must never trap the user; LOGIN_WALLET has to work a second time.
      actor.send({ type: "LOGIN_WALLET" });
      expect(actor.getSnapshot().matches("wallet_connecting")).toBe(true);

      actor.send({ type: "MODAL_CLOSED" });
      expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);

      actor.send({ type: "LOGIN_WALLET" });
      expect(actor.getSnapshot().matches("wallet_connecting")).toBe(true);
    });

    it("falls back to unauthenticated after the wallet_connecting timeout", async () => {
      vi.useFakeTimers();
      try {
        const machine = createTestMachine();
        const actor = createActor(machine, {
          input: { chainId: MOCK_CHAIN_ID },
        });
        actor.start();
        await vi.advanceTimersByTimeAsync(0); // settle initialization
        expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);

        actor.send({ type: "LOGIN_WALLET" });
        expect(actor.getSnapshot().matches("wallet_connecting")).toBe(true);

        // A stalled/expired session must not freeze the UI for a full minute.
        await vi.advanceTimersByTimeAsync(20_000);
        expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    it("tracks EXTERNAL_WALLET_CONNECTED in unauthenticated state but doesn't auto-authenticate", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // Receive wallet connection from unauthenticated
      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });

      const snapshot = actor.getSnapshot();
      // Should still be unauthenticated (user must explicitly choose wallet auth)
      expect(snapshot.matches("unauthenticated")).toBe(true);
      // But external wallet should be tracked
      expect(snapshot.context.externalWalletConnected).toBe(true);
      expect(snapshot.context.externalWalletAddress).toBe(MOCK_ADDRESSES.gardener);
    });

    it("auto-authenticates with LOGIN_WALLET if external wallet already connected", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // First, connect wallet (tracked but not authenticated)
      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });

      expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);

      // Now explicitly request wallet login
      actor.send({ type: "LOGIN_WALLET" });

      const snapshot = actor.getSnapshot();
      // Should now be authenticated
      expect(snapshot.matches({ authenticated: "wallet" })).toBe(true);
      expect(snapshot.context.walletAddress).toBe(MOCK_ADDRESSES.gardener);
    });
  });

  // ==========================================================================
  // AUTHENTICATED STATE TESTS
  // ==========================================================================

  describe("authenticated.passkey state", () => {
    it("transitions to unauthenticated on SIGN_OUT", async () => {
      const mockSession = createMockPasskeySessionResult();
      const machine = createTestMachine({
        restoreSession: () => Promise.resolve(mockSession),
      });
      const actor = await startAndSettle(machine);

      expect(actor.getSnapshot().matches({ authenticated: "passkey" })).toBe(true);

      actor.send({ type: "SIGN_OUT" });

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches("unauthenticated")).toBe(true);
      expect(snapshot.context.credential).toBeNull();
      expect(snapshot.context.smartAccountClient).toBeNull();
    });
  });

  describe("authenticated.wallet state", () => {
    it("restores after a transient external wallet disconnect", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // First, enter wallet_connecting state
      actor.send({ type: "LOGIN_WALLET" });
      expect(actor.getSnapshot().matches("wallet_connecting")).toBe(true);

      // Then connect wallet (this authenticates in wallet_connecting state)
      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
        connectionType: "wallet",
      });

      expect(actor.getSnapshot().matches({ authenticated: "wallet" })).toBe(true);

      // Disconnect
      actor.send({ type: "EXTERNAL_WALLET_DISCONNECTED", connectionType: "wallet" });

      expect(actor.getSnapshot().matches({ restoring: "wallet" })).toBe(true);
      expect(actor.getSnapshot().context.walletAddress).toBe(MOCK_ADDRESSES.gardener);

      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
        connectionType: "wallet",
      });

      expect(actor.getSnapshot().matches({ authenticated: "wallet" })).toBe(true);
    });

    // PRD-1001: a wallet that drops while the member signs in their wallet app,
    // and never answers the reconnect window, must not end the member's session.
    it("keeps a wallet member signed in when the wallet does not come back in time", async () => {
      const actor = await startAndSettle(createTestMachine());
      const gardener = MOCK_ADDRESSES.gardener as `0x${string}`;
      actor.send({ type: "LOGIN_WALLET" });
      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: gardener,
        connectionType: "wallet",
      });
      actor.send({ type: "EXTERNAL_WALLET_DISCONNECTED", connectionType: "wallet" });

      actor.send({ type: "RESTORE_TIMEOUT" });

      expect(actor.getSnapshot().matches({ authenticated: "wallet" })).toBe(true);
      expect(actor.getSnapshot().context.walletAddress).toBe(gardener);
      expect(actor.getSnapshot().context.externalWalletConnected).toBe(false);

      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: gardener,
        connectionType: "wallet",
      });

      expect(actor.getSnapshot().matches({ authenticated: "wallet" })).toBe(true);
      expect(actor.getSnapshot().context.externalWalletConnected).toBe(true);
    });

    it.each([
      ["a remembered wallet stays signed in", MOCK_ADDRESSES.gardener, { authenticated: "wallet" }],
      ["a wallet with no remembered address signs out", undefined, "unauthenticated"],
    ] as const)("on a startup restore timeout, %s", async (_case, restoreAddress, expected) => {
      const actor = await startAndSettle(createTestMachine(), {
        restoreAuthMode: "wallet",
        restoreAddress: restoreAddress as `0x${string}` | undefined,
      });

      actor.send({ type: "RESTORE_TIMEOUT" });

      expect(actor.getSnapshot().matches(expected)).toBe(true);
      expect(actor.getSnapshot().context.walletAddress).toBe(restoreAddress ?? null);
    });

    it("keeps explicit sign-out final while a wallet is restoring", async () => {
      const actor = await startAndSettle(createTestMachine(), { restoreAuthMode: "wallet" });

      actor.send({ type: "SIGN_OUT" });
      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
        connectionType: "wallet",
      });

      expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);
      expect(actor.getSnapshot().context.walletAddress).toBeNull();
    });

    it("allows switching to passkey from wallet auth", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // First, enter wallet_connecting state
      actor.send({ type: "LOGIN_WALLET" });

      // Then connect wallet
      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });

      expect(actor.getSnapshot().matches({ authenticated: "wallet" })).toBe(true);

      // Switch to passkey
      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });
      await flushPromises();

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches({ authenticated: "passkey" })).toBe(true);
      expect(snapshot.context.walletAddress).toBeNull();
    });
  });

  // ==========================================================================
  // ERROR STATE TESTS
  // ==========================================================================

  describe("error state", () => {
    it("allows retry up to 3 times", async () => {
      let attemptCount = 0;
      const machine = createTestMachine({
        authenticatePasskey: () => {
          attemptCount++;
          return Promise.reject(new Error(`Attempt ${attemptCount} failed`));
        },
      });
      const actor = await startAndSettle(machine);

      // First attempt
      actor.send({ type: "LOGIN_PASSKEY_EXISTING", userName: MOCK_USERNAME });
      await flushPromises();

      expect(actor.getSnapshot().matches("error")).toBe(true);
      expect(actor.getSnapshot().context.retryCount).toBe(1);

      // Retry 1
      actor.send({ type: "RETRY" });
      await flushPromises();
      expect(actor.getSnapshot().context.retryCount).toBe(2);

      // Retry 2
      actor.send({ type: "RETRY" });
      await flushPromises();
      expect(actor.getSnapshot().context.retryCount).toBe(3);

      // Retry 3 - should go to unauthenticated (max retries)
      actor.send({ type: "RETRY" });
      await flushPromises();

      expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);
    });

    it("allows switching to wallet auth from error state", async () => {
      const machine = createTestMachine({
        registerPasskey: () => Promise.reject(new Error("Failed")),
      });
      const actor = await startAndSettle(machine);

      // Fail registration
      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });
      await flushPromises();

      expect(actor.getSnapshot().matches("error")).toBe(true);

      // Switch to wallet
      actor.send({ type: "LOGIN_WALLET" });

      expect(actor.getSnapshot().matches("wallet_connecting")).toBe(true);
      expect(actor.getSnapshot().context.error).toBeNull();
    });

    it("allows trying different passkey flow from error state", async () => {
      let registerCalled = false;
      const machine = createTestMachine({
        authenticatePasskey: () => Promise.reject(new Error("No passkey found")),
        registerPasskey: () => {
          registerCalled = true;
          return Promise.resolve(createMockPasskeySessionResult());
        },
      });
      const actor = await startAndSettle(machine);

      // Try to authenticate (fails)
      actor.send({ type: "LOGIN_PASSKEY_EXISTING", userName: MOCK_USERNAME });
      await flushPromises();

      expect(actor.getSnapshot().matches("error")).toBe(true);

      // Try registering instead
      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });
      await flushPromises();

      expect(registerCalled).toBe(true);
      expect(actor.getSnapshot().matches({ authenticated: "passkey" })).toBe(true);
    });

    it("stores error message from service failure", async () => {
      const machine = createTestMachine({
        registerPasskey: () => Promise.reject(new Error("Custom error message")),
      });
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });
      await flushPromises();

      expect(actor.getSnapshot().context.error?.message).toBe("Custom error message");
    });

    it("handles string errors", async () => {
      const machine = createTestMachine({
        registerPasskey: () => Promise.reject("String error"),
      });
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });
      await flushPromises();

      expect(actor.getSnapshot().context.error?.message).toBe("String error");
    });

    it("handles unknown error types", async () => {
      const machine = createTestMachine({
        registerPasskey: () => Promise.reject({ code: 500 }),
      });
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });
      await flushPromises();

      expect(actor.getSnapshot().context.error?.message).toBe("Authentication failed");
    });
  });

  // ==========================================================================
  // CONTEXT MANAGEMENT TESTS
  // ==========================================================================

  describe("context management", () => {
    it("clears all auth state on sign out", async () => {
      const mockSession = createMockPasskeySessionResult();
      const machine = createTestMachine({
        restoreSession: () => Promise.resolve(mockSession),
      });
      const actor = await startAndSettle(machine);

      const beforeSnapshot = actor.getSnapshot();
      expect(beforeSnapshot.context.credential).not.toBeNull();
      expect(beforeSnapshot.context.smartAccountAddress).not.toBeNull();

      actor.send({ type: "SIGN_OUT" });

      const afterSnapshot = actor.getSnapshot();
      expect(afterSnapshot.context.credential).toBeNull();
      expect(afterSnapshot.context.smartAccountAddress).toBeNull();
      expect(afterSnapshot.context.smartAccountClient).toBeNull();
      expect(afterSnapshot.context.userName).toBeNull();
      expect(afterSnapshot.context.walletAddress).toBeNull();
      expect(afterSnapshot.context.error).toBeNull();
      expect(afterSnapshot.context.retryCount).toBe(0);
    });

    it("stores userName when LOGIN_PASSKEY_NEW is sent", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: "alice" });

      // Even if still processing, userName should be stored
      expect(actor.getSnapshot().context.userName).toBe("alice");
    });

    it("clears error on successful transition", async () => {
      const machine = createTestMachine({
        authenticatePasskey: () => Promise.reject(new Error("Failed")),
        registerPasskey: () => Promise.resolve(createMockPasskeySessionResult()),
      });
      const actor = await startAndSettle(machine);

      // Create error
      actor.send({ type: "LOGIN_PASSKEY_EXISTING", userName: MOCK_USERNAME });
      await flushPromises();
      expect(actor.getSnapshot().context.error).not.toBeNull();

      // Successful registration should clear error
      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });
      await flushPromises();

      expect(actor.getSnapshot().context.error).toBeNull();
    });
  });

  // ==========================================================================
  // EMBEDDED WALLET TESTS
  // ==========================================================================

  describe("authenticated.embedded state", () => {
    it("transitions from unauthenticated to authenticated.embedded on LOGIN_EMBEDDED", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      expect(actor.getSnapshot().matches("unauthenticated")).toBe(true);

      actor.send({
        type: "LOGIN_EMBEDDED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches({ authenticated: "embedded" })).toBe(true);
      expect(snapshot.context.embeddedAddress).toBe(MOCK_ADDRESSES.gardener);
    });

    it("transitions to unauthenticated on SIGN_OUT from embedded", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // Enter embedded state
      actor.send({
        type: "LOGIN_EMBEDDED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });
      expect(actor.getSnapshot().matches({ authenticated: "embedded" })).toBe(true);

      // Sign out
      actor.send({ type: "SIGN_OUT" });

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches("unauthenticated")).toBe(true);
      expect(snapshot.context.embeddedAddress).toBeNull();
    });

    it("switches from embedded to wallet when external wallet is connected", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // Connect external wallet first
      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: MOCK_ADDRESSES.steward as `0x${string}`,
      });

      // Enter embedded state
      actor.send({
        type: "LOGIN_EMBEDDED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });
      expect(actor.getSnapshot().matches({ authenticated: "embedded" })).toBe(true);

      // Switch to wallet
      actor.send({ type: "SWITCH_TO_WALLET" });

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches({ authenticated: "wallet" })).toBe(true);
      expect(snapshot.context.walletAddress).toBe(MOCK_ADDRESSES.steward);
      expect(snapshot.context.embeddedAddress).toBeNull();
    });

    it("does not switch to wallet when no external wallet is connected", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // Enter embedded state without any external wallet
      actor.send({
        type: "LOGIN_EMBEDDED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });
      expect(actor.getSnapshot().matches({ authenticated: "embedded" })).toBe(true);

      // Try to switch to wallet - should stay in embedded
      actor.send({ type: "SWITCH_TO_WALLET" });

      expect(actor.getSnapshot().matches({ authenticated: "embedded" })).toBe(true);
    });

    it("switches from embedded to passkey (triggers authenticating)", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // Enter embedded state
      actor.send({
        type: "LOGIN_EMBEDDED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });
      expect(actor.getSnapshot().matches({ authenticated: "embedded" })).toBe(true);

      // Switch to passkey (requires userName)
      actor.send({ type: "SWITCH_TO_PASSKEY", userName: MOCK_USERNAME });

      // Should go through authenticating flow
      // Wait for authentication to complete
      await flushPromises();

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches({ authenticated: "passkey" })).toBe(true);
      expect(snapshot.context.embeddedAddress).toBeNull();
    });

    it("tracks external wallet events while in embedded state", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // Enter embedded state
      actor.send({
        type: "LOGIN_EMBEDDED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });

      // Connect external wallet
      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: MOCK_ADDRESSES.steward as `0x${string}`,
      });

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches({ authenticated: "embedded" })).toBe(true);
      expect(snapshot.context.externalWalletConnected).toBe(true);
      expect(snapshot.context.externalWalletAddress).toBe(MOCK_ADDRESSES.steward);
    });

    it("tracks external wallet disconnection while in embedded state", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      // Connect external wallet, then enter embedded
      actor.send({
        type: "EXTERNAL_WALLET_CONNECTED",
        address: MOCK_ADDRESSES.steward as `0x${string}`,
      });
      actor.send({
        type: "LOGIN_EMBEDDED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });

      // Disconnect external wallet
      actor.send({ type: "EXTERNAL_WALLET_DISCONNECTED" });

      const snapshot = actor.getSnapshot();
      // Should stay in embedded (embedded wallet != external wallet)
      expect(snapshot.matches({ authenticated: "embedded" })).toBe(true);
      expect(snapshot.context.externalWalletConnected).toBe(false);
    });

    it("clears embeddedAddress on sign out via clearAllAuthState", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      actor.send({
        type: "LOGIN_EMBEDDED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });

      expect(actor.getSnapshot().context.embeddedAddress).toBe(MOCK_ADDRESSES.gardener);

      actor.send({ type: "SIGN_OUT" });

      expect(actor.getSnapshot().context.embeddedAddress).toBeNull();
    });

    it("handles LOGIN_EMBEDDED from error state", async () => {
      const machine = createTestMachine({
        registerPasskey: () => Promise.reject(new Error("Failed")),
      });
      const actor = await startAndSettle(machine);

      // Create error state
      actor.send({ type: "LOGIN_PASSKEY_NEW", userName: MOCK_USERNAME });
      await flushPromises();
      expect(actor.getSnapshot().matches("error")).toBe(true);

      // Login with embedded
      actor.send({
        type: "LOGIN_EMBEDDED",
        address: MOCK_ADDRESSES.gardener as `0x${string}`,
      });

      const snapshot = actor.getSnapshot();
      expect(snapshot.matches({ authenticated: "embedded" })).toBe(true);
      expect(snapshot.context.error).toBeNull();
    });

    it("initializes with embeddedAddress as null in context", async () => {
      const machine = createTestMachine();
      const actor = await startAndSettle(machine);

      expect(actor.getSnapshot().context.embeddedAddress).toBeNull();
    });
  });
});

describe("passkey resolver session lifecycle", () => {
  function session() {
    const result = createMockPasskeySessionResult();
    result.smartAccountClient.chain = {
      id: MOCK_CHAIN_ID,
    } as typeof result.smartAccountClient.chain;
    result.resolveSmartAccountClient = createSmartAccountClientResolver({
      credential: result.credential,
      primaryClient: result.smartAccountClient,
      primaryChainId: MOCK_CHAIN_ID,
      expectedAddress: result.smartAccountAddress,
      buildSmartAccount: vi.fn(),
    });
    return result;
  }

  it("revokes the old resolver immediately on sign-out and creates a new session capability", async () => {
    const first = session();
    const second = session();
    const actor = await startAndSettle(
      createTestMachine({
        restoreSession: async () => first,
        authenticatePasskey: async () => second,
      })
    );
    expect(actor.getSnapshot().context.resolveSmartAccountClient).toBe(
      first.resolveSmartAccountClient
    );
    expect(await first.resolveSmartAccountClient!(MOCK_CHAIN_ID)).toBe(first.smartAccountClient);
    actor.send({ type: "SIGN_OUT" });
    expect(actor.getSnapshot().context.resolveSmartAccountClient).toBeNull();
    await expect(first.resolveSmartAccountClient!(MOCK_CHAIN_ID)).rejects.toMatchObject({
      code: "session_expired",
    });
    actor.send({ type: "LOGIN_PASSKEY_EXISTING", userName: MOCK_USERNAME });
    await flushPromises();
    expect(actor.getSnapshot().context.resolveSmartAccountClient).toBe(
      second.resolveSmartAccountClient
    );
    expect(await second.resolveSmartAccountClient!(MOCK_CHAIN_ID)).toBe(second.smartAccountClient);
    await expect(first.resolveSmartAccountClient!(MOCK_CHAIN_ID)).rejects.toMatchObject({
      code: "session_expired",
    });
    actor.stop();
  });

  it("revokes the passkey resolver when explicitly switching to the external wallet", async () => {
    const result = session();
    const actor = await startAndSettle(createTestMachine({ restoreSession: async () => result }));
    actor.send({ type: "EXTERNAL_WALLET_CONNECTED", address: MOCK_ADDRESSES.deployer });
    actor.send({ type: "SWITCH_TO_WALLET" });
    expect(actor.getSnapshot().context.resolveSmartAccountClient).toBeNull();
    await expect(result.resolveSmartAccountClient!(MOCK_CHAIN_ID)).rejects.toMatchObject({
      code: "session_expired",
    });
    actor.stop();
  });
});
