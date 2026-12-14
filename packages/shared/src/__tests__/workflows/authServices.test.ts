import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SmartAccountClient } from "permissionless";
import type { Hex } from "viem";
import type { P256Credential } from "viem/account-abstraction";
import { createActor, type AnyActorLogic } from "xstate";
import type {
  AuthTelemetryAdapter,
  PasskeyAdapters,
  PasskeyServerClientAdapter,
  PasskeySessionAdapter,
} from "../../workflows/auth-passkey-adapters";
import { publishSignOut } from "../../modules/auth/sessionSignOut";
import type { PasskeyCredential } from "../../modules/auth/session";
import { createAuthServices } from "../../workflows/authServices";
import { passkeyServerRefusal } from "../test-utils/passkey-server-refusal";
import {
  LEGACY_PASSKEY_PROFILE,
  PILOT_PASSKEY_PROFILE,
  KERNEL_033_PASSKEY_PROFILE,
  type PasskeyAccountProfileId,
} from "../../modules/auth/account-profile";

const CHAIN_ID = 11155111;
const USER = "testuser";
const ADDRESS = "0x1111111111111111111111111111111111111111" as Hex;
const OTHER_ADDRESS = "0x9999999999999999999999999999999999999999" as Hex;
const CREDENTIAL: P256Credential = {
  id: "3q2-7w",
  publicKey: "0x1234",
  raw: undefined as unknown as PublicKeyCredential,
};
const SERVER_CREDENTIAL = { id: "deadbeef", publicKey: "0xabcd" as Hex };
const AUTH_RESPONSE = { id: CREDENTIAL.id, type: "public-key" } as PublicKeyCredential;
/** The site the app runs on in these tests, as the hosted server would name its passkeys. */
const SITE_HOST = "beta.greengoods.app";
/** What the directory holds for a name: the browser's own credential ID and the shared domain. */
const DIRECTORY_CREDENTIAL = {
  id: CREDENTIAL.id,
  publicKey: "0xd1ec" as Hex,
  rpId: "greengoods.app",
};

async function invoke<T>(logic: AnyActorLogic, input: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const actor = createActor(logic, { input });
    actor.subscribe({
      next: (snapshot) => {
        if (snapshot.status === "done") resolve(snapshot.output as T);
        if (snapshot.status === "error") reject(snapshot.error);
      },
      error: reject,
    });
    actor.start();
  });
}

function createHarness() {
  const state: {
    signedOut: boolean;
    authMode: "passkey" | "wallet" | "embedded" | "openfort" | null;
    credential: PasskeyCredential | null;
    rpId: string | null;
    userName: string | null;
    expectedAddress: Hex | null;
    serverEnabled: boolean;
    directoryEnabled: boolean;
    profile: PasskeyAccountProfileId;
    siteHost: string;
  } = {
    signedOut: false,
    authMode: null,
    credential: null,
    rpId: null,
    userName: null,
    expectedAddress: null,
    serverEnabled: false,
    directoryEnabled: false,
    profile: LEGACY_PASSKEY_PROFILE,
    siteHost: SITE_HOST,
  };

  const sessionSpies = {
    clearSignedOut: vi.fn(() => {
      state.signedOut = false;
    }),
    setCredential: vi.fn((credential: P256Credential) => {
      state.credential = credential;
    }),
    setRpId: vi.fn((rpId: string) => {
      state.rpId = rpId;
    }),
    setUserName: vi.fn((userName: string) => {
      state.userName = userName;
    }),
    setAddress: vi.fn((address: Hex) => {
      state.expectedAddress = address;
    }),
  };
  const session: PasskeySessionAdapter = {
    hasSignedOutSentinel: () => state.signedOut,
    clearSignedOutSentinel: sessionSpies.clearSignedOut,
    getAuthMode: () => state.authMode,
    getStoredCredential: () => state.credential,
    setStoredCredential: sessionSpies.setCredential,
    getStoredRpId: () => state.rpId,
    setStoredRpId: sessionSpies.setRpId,
    getStoredUsername: () => state.userName,
    setStoredUsername: sessionSpies.setUserName,
    getStoredSmartAccountAddress: () => state.expectedAddress,
    setStoredSmartAccountAddress: sessionSpies.setAddress,
    getStoredAccountProfile: () => state.profile,
    setStoredAccountProfile: vi.fn((profile) => {
      state.profile = profile;
    }),
    getStoredProfileAddress: () => null,
    setStoredProfileAddress: vi.fn(),
  };

  const telemetry: AuthTelemetryAdapter = {
    restore: vi.fn(),
    registerStarted: vi.fn(),
    registerSucceeded: vi.fn(),
    registerFailed: vi.fn(),
    loginStarted: vi.fn(),
    loginSucceeded: vi.fn(),
    loginFailed: vi.fn(),
  };
  const server = {
    getCredentials: vi.fn().mockResolvedValue([]),
    startRegistration: vi.fn().mockResolvedValue({
      challenge: new Uint8Array([1]),
      rp: { id: "greengoods.app" },
    }),
    verifyRegistration: vi.fn().mockResolvedValue({
      success: true,
      id: SERVER_CREDENTIAL.id,
      publicKey: SERVER_CREDENTIAL.publicKey,
      userName: USER,
    }),
    startAuthentication: vi.fn().mockResolvedValue({
      challenge: "0x010203",
      rpId: "greengoods.app",
      userVerification: "required",
      uuid: "auth-uuid",
    }),
    verifyAuthentication: vi.fn().mockResolvedValue({
      success: true,
      id: SERVER_CREDENTIAL.id,
      publicKey: SERVER_CREDENTIAL.publicKey,
      userName: USER,
    }),
  };
  // The Green Goods passkey directory: one domain for every site, and no sign-in endpoints.
  const directory = {
    getCredentials: vi.fn().mockResolvedValue([]),
    startRegistration: vi.fn().mockResolvedValue({
      challenge: new Uint8Array([1]),
      rp: { id: DIRECTORY_CREDENTIAL.rpId },
      accountProfile: LEGACY_PASSKEY_PROFILE,
    }),
    verifyRegistration: vi.fn().mockResolvedValue({
      success: true,
      id: DIRECTORY_CREDENTIAL.id,
      publicKey: DIRECTORY_CREDENTIAL.publicKey,
      userName: USER,
    }),
  };
  const calls = {
    buildRecoveryContext: vi.fn((userName: string) => ({
      userName: userName.trim().replace(/^@/, "").toLowerCase(),
    })),
    createLocalPasskey: vi.fn().mockResolvedValue(CREDENTIAL),
    createWebAuthnCredential: vi.fn().mockResolvedValue(CREDENTIAL),
    getWebAuthnCredential: vi.fn().mockResolvedValue(AUTH_RESPONSE),
    verifyAssertion: vi.fn().mockResolvedValue(true),
    buildSmartAccount: vi.fn().mockResolvedValue({
      client: { account: { address: ADDRESS } } as unknown as SmartAccountClient,
      address: ADDRESS,
    }),
  };
  const adapters: PasskeyAdapters = {
    hasPilotAccountProof: vi.fn(async () => true),
    session,
    telemetry,
    isServerEnabled: () => state.serverEnabled,
    buildRecoveryContext: calls.buildRecoveryContext,
    createServerClient: () => server as unknown as PasskeyServerClientAdapter,
    createDirectoryClient: () =>
      state.directoryEnabled ? (directory as unknown as PasskeyServerClientAdapter) : null,
    createLocalPasskey: (userName) => calls.createLocalPasskey(userName),
    createWebAuthnCredential: (options) => calls.createWebAuthnCredential(options),
    getWebAuthnCredential: (options) => calls.getWebAuthnCredential(options),
    verifyAssertion: (input) => calls.verifyAssertion(input),
    getRpId: () => "localhost",
    getSiteRpId: () => state.siteHost,
    randomChallenge: () => new Uint8Array([1, 2, 3]),
    buildSmartAccount: (credential, chainId, rpId, knownAddress, profile) =>
      profile
        ? calls.buildSmartAccount(credential, chainId, rpId, knownAddress, profile)
        : knownAddress
          ? calls.buildSmartAccount(credential, chainId, rpId, knownAddress)
          : calls.buildSmartAccount(credential, chainId, rpId),
  };
  return {
    state,
    sessionSpies,
    telemetry,
    server,
    directory,
    calls,
    adapters,
    services: createAuthServices(adapters),
  };
}

describe("createAuthServices", () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it("restores a selected pilot by derivation without an address override and requires its chain proof", async () => {
    harness.state.profile = PILOT_PASSKEY_PROFILE;
    harness.state.credential = CREDENTIAL;
    harness.state.expectedAddress = ADDRESS;
    const result = await invoke(harness.services.restoreSession, { chainId: 42161 });
    expect(result).toMatchObject({
      accountProfile: PILOT_PASSKEY_PROFILE,
      smartAccountAddress: ADDRESS,
    });
    expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
      CREDENTIAL,
      42161,
      "localhost",
      undefined,
      PILOT_PASSKEY_PROFILE
    );
    vi.mocked(harness.adapters.hasPilotAccountProof).mockResolvedValue(false);
    harness.sessionSpies.setAddress.mockClear();
    expect(await invoke(harness.services.restoreSession, { chainId: 42161 })).toBeNull();
    expect(harness.state.profile).toBe(PILOT_PASSKEY_PROFILE);
    expect(harness.sessionSpies.setAddress).not.toHaveBeenCalled();
  });

  it("uses the legacy profile when another verified hosted credential signs in after a pilot account", async () => {
    harness.state.profile = PILOT_PASSKEY_PROFILE;
    harness.state.credential = CREDENTIAL;
    harness.state.expectedAddress = OTHER_ADDRESS;
    harness.state.serverEnabled = true;
    harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
    const result = await invoke(harness.services.authenticatePasskey, {
      userName: USER,
      chainId: CHAIN_ID,
    });
    expect(result).toMatchObject({
      accountProfile: LEGACY_PASSKEY_PROFILE,
      smartAccountAddress: ADDRESS,
    });
    expect(harness.state.profile).toBe(LEGACY_PASSKEY_PROFILE);
    expect(harness.adapters.hasPilotAccountProof).not.toHaveBeenCalled();
  });

  it("restores a beta account and rebuilds its cross-chain clients with the recorded 0.3.3 recipe", async () => {
    harness.state.profile = "kernel-0.3.3";
    harness.state.credential = { ...CREDENTIAL, signingId: CREDENTIAL.id };
    harness.state.expectedAddress = ADDRESS;
    const result = await invoke<{
      accountProfile: string;
      resolveSmartAccountClient: (chainId: number) => Promise<unknown>;
    }>(harness.services.restoreSession, { chainId: 42161 });
    expect(result.accountProfile).toBe("kernel-0.3.3");
    expect(harness.adapters.hasPilotAccountProof).not.toHaveBeenCalled();
    harness.calls.buildSmartAccount.mockResolvedValueOnce({
      client: {
        account: { address: ADDRESS },
        chain: { id: 100 },
      } as unknown as SmartAccountClient,
      address: ADDRESS,
    });
    await result.resolveSmartAccountClient(100);
    expect(harness.calls.buildSmartAccount).toHaveBeenLastCalledWith(
      harness.state.credential,
      100,
      "localhost",
      undefined,
      "kernel-0.3.3"
    );
  });

  it("reopens the archived original address only after explicit verified passkey sign-in", async () => {
    harness.state.profile = PILOT_PASSKEY_PROFILE;
    harness.state.credential = CREDENTIAL;
    harness.state.expectedAddress = OTHER_ADDRESS;
    vi.spyOn(harness.adapters.session, "getStoredProfileAddress").mockImplementation((profile) =>
      profile === LEGACY_PASSKEY_PROFILE ? ADDRESS : null
    );
    const result = await invoke(harness.services.authenticatePasskey, {
      userName: "",
      chainId: 42161,
      originalAccount: true,
    });
    expect(result).toMatchObject({
      accountProfile: LEGACY_PASSKEY_PROFILE,
      smartAccountAddress: ADDRESS,
    });
    expect(harness.calls.verifyAssertion).toHaveBeenCalled();
    expect(harness.state.profile).toBe(LEGACY_PASSKEY_PROFILE);
    expect(harness.adapters.session.setStoredProfileAddress).toHaveBeenCalledWith(
      PILOT_PASSKEY_PROFILE,
      CREDENTIAL,
      OTHER_ADDRESS,
      "localhost",
      ""
    );
    expect(harness.adapters.hasPilotAccountProof).not.toHaveBeenCalled();
  });

  it.each(["cancel", "invalid_assertion", "address_mismatch"])(
    "keeps the pilot and original recovery metadata when original sign-in has %s",
    async (failure) => {
      harness.state.profile = PILOT_PASSKEY_PROFILE;
      harness.state.credential = CREDENTIAL;
      harness.state.expectedAddress = OTHER_ADDRESS;
      vi.spyOn(harness.adapters.session, "getStoredProfileAddress").mockImplementation((profile) =>
        profile === LEGACY_PASSKEY_PROFILE ? ADDRESS : null
      );
      if (failure === "cancel") harness.calls.getWebAuthnCredential.mockResolvedValueOnce(null);
      if (failure === "invalid_assertion")
        harness.calls.verifyAssertion.mockResolvedValueOnce(false);
      if (failure === "address_mismatch")
        harness.calls.buildSmartAccount.mockResolvedValue({
          client: { account: { address: OTHER_ADDRESS } } as SmartAccountClient,
          address: OTHER_ADDRESS,
        });
      await expect(
        invoke(harness.services.authenticatePasskey, {
          userName: "",
          chainId: 42161,
          originalAccount: true,
        })
      ).rejects.toBeInstanceOf(Error);
      expect(harness.state.profile).toBe(PILOT_PASSKEY_PROFILE);
      expect(harness.state.expectedAddress).toBe(OTHER_ADDRESS);
      expect(harness.adapters.session.setStoredProfileAddress).not.toHaveBeenCalled();
      expect(harness.adapters.session.setStoredAccountProfile).not.toHaveBeenCalled();
    }
  );

  it.each(["registerPasskey", "authenticatePasskey"] as const)(
    "does not cache a late %s result after another-tab logout",
    async (service) => {
      harness.state.credential = CREDENTIAL;
      harness.state.userName = USER;
      let finishBuild = () => {};
      harness.calls.buildSmartAccount.mockReturnValueOnce(
        new Promise((resolve) => {
          finishBuild = () =>
            resolve({
              client: { account: { address: ADDRESS } } as SmartAccountClient,
              address: ADDRESS,
            });
        })
      );
      const result = invoke(harness.services[service], { userName: USER, chainId: CHAIN_ID });
      const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
      await vi.waitFor(() => expect(harness.calls.buildSmartAccount).toHaveBeenCalled());
      harness.state.signedOut = true;
      publishSignOut();
      finishBuild();
      await rejected;
      expect(harness.sessionSpies.clearSignedOut).not.toHaveBeenCalled();
      expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
      expect(harness.state.credential).toEqual(CREDENTIAL);
      expect(harness.state.signedOut).toBe(true);
    }
  );

  it("does not update restoration metadata when another tab logs out during account construction", async () => {
    harness.state.credential = CREDENTIAL;
    let finishBuild = () => {};
    harness.calls.buildSmartAccount.mockReturnValueOnce(
      new Promise((resolve) => {
        finishBuild = () =>
          resolve({
            client: { account: { address: ADDRESS } } as SmartAccountClient,
            address: ADDRESS,
          });
      })
    );
    const result = invoke(harness.services.restoreSession, { chainId: CHAIN_ID });
    await vi.waitFor(() => expect(harness.calls.buildSmartAccount).toHaveBeenCalled());
    publishSignOut();
    finishBuild();
    await expect(result).resolves.toBeNull();
    expect(harness.sessionSpies.setAddress).not.toHaveBeenCalled();
  });

  it("does not clear logout when the invoking auth actor cancels a passkey ceremony", async () => {
    harness.state.credential = CREDENTIAL;
    harness.state.userName = USER;
    let finishBuild = () => {};
    harness.calls.buildSmartAccount.mockReturnValueOnce(
      new Promise((resolve) => {
        finishBuild = () =>
          resolve({
            client: { account: { address: ADDRESS } } as SmartAccountClient,
            address: ADDRESS,
          });
      })
    );
    const pending = createActor(harness.services.authenticatePasskey, {
      input: { userName: USER, chainId: CHAIN_ID },
    });
    pending.start();
    await vi.waitFor(() => expect(harness.calls.buildSmartAccount).toHaveBeenCalled());
    pending.stop();
    finishBuild();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.sessionSpies.clearSignedOut).not.toHaveBeenCalled();
    expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
  });

  describe("restoreSession", () => {
    it("does not restore after explicit sign-out", async () => {
      harness.state.credential = CREDENTIAL;
      harness.state.signedOut = true;
      await expect(
        invoke(harness.services.restoreSession, { chainId: CHAIN_ID })
      ).resolves.toBeNull();

      expect(harness.calls.buildSmartAccount).not.toHaveBeenCalled();
    });

    it.each(["wallet", "embedded", "openfort"] as const)(
      "does not let a cached passkey override %s session intent",
      async (authMode) => {
        harness.state.credential = CREDENTIAL;
        harness.state.authMode = authMode;

        await expect(
          invoke(harness.services.restoreSession, { chainId: CHAIN_ID })
        ).resolves.toBeNull();

        expect(harness.calls.buildSmartAccount).not.toHaveBeenCalled();
      }
    );

    it("restores a cached passkey session and refreshes the expected address", async () => {
      harness.state.credential = CREDENTIAL;
      harness.state.rpId = "greengoods.app";
      harness.state.userName = USER;

      await expect(
        invoke(harness.services.restoreSession, { chainId: CHAIN_ID })
      ).resolves.toMatchObject({
        credential: CREDENTIAL,
        smartAccountAddress: ADDRESS,
        userName: USER,
      });
      expect(harness.sessionSpies.setAddress).toHaveBeenCalledWith(ADDRESS);
      expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
        CREDENTIAL,
        CHAIN_ID,
        "greengoods.app"
      );
      expect(harness.telemetry.restore).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: "success" })
      );
    });

    it("fails closed on expected-address drift without changing cached identity", async () => {
      harness.state.credential = CREDENTIAL;
      harness.state.expectedAddress = OTHER_ADDRESS;

      await expect(
        invoke(harness.services.restoreSession, { chainId: CHAIN_ID })
      ).resolves.toBeNull();
      expect(harness.sessionSpies.setAddress).not.toHaveBeenCalled();
      expect(harness.telemetry.restore).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: "failed", reason: "address_mismatch" })
      );
    });

    it("reuses the stored address without deriving it over the network", async () => {
      harness.state.credential = CREDENTIAL;
      harness.state.expectedAddress = ADDRESS;

      await expect(
        invoke(harness.services.restoreSession, { chainId: CHAIN_ID })
      ).resolves.toMatchObject({ smartAccountAddress: ADDRESS });

      expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
        CREDENTIAL,
        CHAIN_ID,
        "localhost",
        ADDRESS
      );
    });
  });

  describe("registerPasskey", () => {
    it("does not register a ceremony after its auth invocation is cancelled", async () => {
      harness.state.serverEnabled = true;
      let finishCeremony!: (credential: typeof CREDENTIAL) => void;
      harness.calls.createWebAuthnCredential.mockReturnValueOnce(
        new Promise((resolve) => {
          finishCeremony = resolve;
        })
      );
      const operation = createActor(harness.services.registerPasskey, {
        input: { userName: USER, chainId: CHAIN_ID },
      });
      operation.start();
      await vi.waitFor(() =>
        expect(harness.calls.createWebAuthnCredential).toHaveBeenCalledTimes(1)
      );
      operation.stop();
      finishCeremony(CREDENTIAL);
      await vi.waitFor(() => expect(harness.telemetry.registerFailed).toHaveBeenCalled());
      expect(harness.server.verifyRegistration).not.toHaveBeenCalled();
      expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
    });

    it.each([false, true])(
      "does not register a late ceremony on the server (directory=%s)",
      async (directoryEnabled) => {
        harness.state.siteHost = "www.greengoods.app";
        harness.state.serverEnabled = true;
        harness.state.directoryEnabled = directoryEnabled;
        let finishCeremony!: (credential: typeof CREDENTIAL) => void;
        harness.calls.createWebAuthnCredential.mockReturnValueOnce(
          new Promise((resolve) => {
            finishCeremony = resolve;
          })
        );
        const pending = invoke(harness.services.registerPasskey, {
          userName: USER,
          chainId: CHAIN_ID,
        });
        const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
        await vi.waitFor(() =>
          expect(harness.calls.createWebAuthnCredential).toHaveBeenCalledTimes(1)
        );
        publishSignOut();
        finishCeremony(CREDENTIAL);
        await rejected;
        expect(harness.server.verifyRegistration).not.toHaveBeenCalled();
        expect(harness.directory.verifyRegistration).not.toHaveBeenCalled();
        expect(harness.calls.buildSmartAccount).not.toHaveBeenCalled();
        expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
      }
    );

    it("requires a username before invoking any passkey adapter", async () => {
      await expect(
        invoke(harness.services.registerPasskey, { userName: null, chainId: CHAIN_ID })
      ).rejects.toThrow("Username is required");
      expect(harness.calls.createLocalPasskey).not.toHaveBeenCalled();
    });

    it("registers locally, caches identity, and clears sign-out only after success", async () => {
      harness.state.signedOut = true;
      harness.state.rpId = "stale.example";

      await expect(
        invoke(harness.services.registerPasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({ smartAccountAddress: ADDRESS, userName: USER });
      expect(harness.calls.createLocalPasskey).toHaveBeenCalledWith(USER);
      expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
        { ...CREDENTIAL, signingId: CREDENTIAL.id },
        CHAIN_ID,
        "localhost"
      );
      expect(harness.sessionSpies.setCredential).toHaveBeenCalledWith({
        ...CREDENTIAL,
        signingId: CREDENTIAL.id,
      });
      expect(harness.sessionSpies.setRpId).toHaveBeenCalledWith("localhost");
      expect(harness.sessionSpies.clearSignedOut).toHaveBeenCalledTimes(1);
    });

    it("uses the normalized server recovery context and verified credential", async () => {
      harness.state.serverEnabled = true;

      await expect(
        invoke(harness.services.registerPasskey, {
          userName: " @TestUser ",
          chainId: CHAIN_ID,
        })
      ).resolves.toMatchObject({
        credential: expect.objectContaining({
          id: SERVER_CREDENTIAL.id,
          signingId: CREDENTIAL.id,
          publicKey: SERVER_CREDENTIAL.publicKey,
        }),
        userName: USER,
      });
      expect(harness.server.getCredentials).toHaveBeenCalledWith({ context: { userName: USER } });
      expect(harness.calls.createLocalPasskey).not.toHaveBeenCalled();
      expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
        expect.objectContaining({ id: SERVER_CREDENTIAL.id, signingId: CREDENTIAL.id }),
        CHAIN_ID,
        "greengoods.app"
      );
    });

    it("fails before ceremony when the recovery context is already registered", async () => {
      harness.state.serverEnabled = true;
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);

      await expect(
        invoke(harness.services.registerPasskey, { userName: USER, chainId: CHAIN_ID })
      ).rejects.toThrow("already registered");
      expect(harness.server.startRegistration).not.toHaveBeenCalled();
      expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
    });

    it("counts a refused sign-up by what the server said, not by the name that was typed", async () => {
      harness.state.serverEnabled = true;
      // The refusal quotes the request, so the typed name sits in the error's text.
      for (const [userName, refusal, reason] of [
        ["cancel-ana", "That name is already registered.", "recovery_context_taken"],
        ["network-ana", "Passkey verification failed.", "verification_failed"],
      ] as const) {
        harness.server.startRegistration.mockRejectedValue(
          await passkeyServerRefusal({ userName, message: refusal })
        );

        await expect(
          invoke(harness.services.registerPasskey, { userName, chainId: CHAIN_ID })
        ).rejects.toThrow(refusal);
        expect(harness.telemetry.registerFailed).toHaveBeenLastCalledWith(
          expect.objectContaining({ reason })
        );
      }
    });
  });

  describe("authenticatePasskey", () => {
    it("signs in without a requested name through the cache and preserves the stored username", async () => {
      harness.state.credential = CREDENTIAL;
      harness.state.userName = "stored-user";

      await expect(
        invoke(harness.services.authenticatePasskey, {
          userName: null,
          chainId: CHAIN_ID,
        })
      ).resolves.toMatchObject({ userName: "stored-user", smartAccountAddress: ADDRESS });
      expect(harness.calls.getWebAuthnCredential).toHaveBeenCalledTimes(1);
    });

    it("opens no prompt and makes no account when this device remembers no passkey", async () => {
      const attempt = invoke(harness.services.authenticatePasskey, {
        userName: "",
        chainId: CHAIN_ID,
      });

      // No name was given, so the refusal is about the device and blames no username.
      await expect(attempt).rejects.toMatchObject({
        name: "PasskeyNotFoundError",
        scope: "device",
      });
      expect(harness.calls.getWebAuthnCredential).not.toHaveBeenCalled();
      expect(harness.calls.createLocalPasskey).not.toHaveBeenCalled();
      expect(harness.calls.createWebAuthnCredential).not.toHaveBeenCalled();
      expect(harness.telemetry.loginFailed).toHaveBeenCalledWith(
        expect.objectContaining({ source: "local_cache", reason: "credential_not_found" })
      );
    });

    it("keeps sign-out durable when the local ceremony is dismissed", async () => {
      harness.state.credential = CREDENTIAL;
      harness.state.signedOut = true;
      harness.calls.getWebAuthnCredential.mockResolvedValue(null);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: null, chainId: CHAIN_ID })
      ).rejects.toThrow("cancelled");
      expect(harness.sessionSpies.clearSignedOut).not.toHaveBeenCalled();
      expect(harness.state.signedOut).toBe(true);
    });

    it("recovers through the hosted server without a local credential", async () => {
      harness.state.serverEnabled = true;
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({
        credential: expect.objectContaining({
          id: SERVER_CREDENTIAL.id,
          signingId: CREDENTIAL.id,
          publicKey: SERVER_CREDENTIAL.publicKey,
        }),
        smartAccountAddress: ADDRESS,
      });
      expect(harness.server.verifyAuthentication).toHaveBeenCalledWith(
        expect.objectContaining({ uuid: "auth-uuid" })
      );
      expect(harness.sessionSpies.setCredential).toHaveBeenCalledWith(
        expect.objectContaining({
          id: SERVER_CREDENTIAL.id,
          signingId: CREDENTIAL.id,
          publicKey: SERVER_CREDENTIAL.publicKey,
        })
      );
      expect(harness.sessionSpies.setRpId).toHaveBeenCalledWith("greengoods.app");
      expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
        expect.objectContaining({ id: SERVER_CREDENTIAL.id, signingId: CREDENTIAL.id }),
        CHAIN_ID,
        "greengoods.app"
      );
    });

    it("decodes hex credential IDs before the WebAuthn lookup", async () => {
      harness.state.serverEnabled = true;
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);

      await invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID });

      const request = harness.calls.getWebAuthnCredential.mock.calls[0]?.[0] as {
        publicKey?: { allowCredentials?: Array<{ id: ArrayBuffer }> };
      };
      expect(
        Array.from(new Uint8Array(request.publicKey?.allowCredentials?.[0]?.id ?? []))
      ).toEqual([0xde, 0xad, 0xbe, 0xef]);
    });

    it.each([USER, " @TESTUSER "])(
      "recovers the matching cached name %s when the server has no match",
      async (userName) => {
        harness.state.serverEnabled = true;
        harness.state.credential = CREDENTIAL;
        harness.state.userName = USER;

        await expect(
          invoke(harness.services.authenticatePasskey, { userName, chainId: CHAIN_ID })
        ).resolves.toMatchObject({ credential: CREDENTIAL, userName: USER });
        expect(harness.calls.getWebAuthnCredential).toHaveBeenCalledTimes(1);
        expect(harness.telemetry.loginSucceeded).toHaveBeenCalledWith(
          expect.objectContaining({ source: "local_cache", reason: "legacy_fallback" })
        );
      }
    );

    it.each(["missing", "unreachable", "local-only"] as const)(
      "never substitutes a cached account when another name is %s",
      async (lookup) => {
        harness.state.serverEnabled = lookup !== "local-only";
        harness.state.directoryEnabled = lookup !== "local-only";
        harness.state.credential = CREDENTIAL;
        harness.state.userName = USER;
        harness.state.expectedAddress = ADDRESS;
        harness.state.signedOut = true;
        if (lookup === "unreachable") {
          const failure = new Error("HTTP request failed");
          failure.name = "HttpRequestError";
          harness.directory.getCredentials.mockRejectedValue(failure);
          harness.server.getCredentials.mockRejectedValue(failure);
        }

        await expect(
          invoke(harness.services.authenticatePasskey, {
            userName: "another-name",
            chainId: CHAIN_ID,
          })
        ).rejects.toMatchObject(
          lookup === "unreachable"
            ? { name: "PasskeyServerLookupError" }
            : { name: "PasskeyNotFoundError", scope: "name" }
        );
        expect(harness.calls.getWebAuthnCredential).not.toHaveBeenCalled();
        expect(harness.calls.buildSmartAccount).not.toHaveBeenCalled();
        expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
        expect(harness.state.signedOut).toBe(true);
      }
    );

    it("falls back to local cache after a server lookup transport failure", async () => {
      harness.state.serverEnabled = true;
      harness.state.credential = CREDENTIAL;
      harness.state.userName = USER;
      const failure = new Error("HTTP request failed");
      failure.name = "HttpRequestError";
      harness.server.getCredentials.mockRejectedValue(failure);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({ credential: CREDENTIAL });
      expect(harness.calls.getWebAuthnCredential).toHaveBeenCalledTimes(1);
    });

    it("does not retry locally after a user cancels the server ceremony", async () => {
      harness.state.serverEnabled = true;
      harness.state.credential = CREDENTIAL;
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
      const cancellation = new Error("The operation was not allowed");
      cancellation.name = "NotAllowedError";
      harness.calls.getWebAuthnCredential.mockRejectedValue(cancellation);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).rejects.toMatchObject({ name: "LegacyPasskeyRetryError", cause: cancellation });
      expect(harness.calls.getWebAuthnCredential).toHaveBeenCalledTimes(1);
      expect(harness.telemetry.loginFailed).toHaveBeenCalledWith(
        expect.objectContaining({ source: "server", reason: "cancelled" })
      );
    });

    it("attributes a dismissed local fallback to local_cache without a second ceremony", async () => {
      harness.state.serverEnabled = true;
      harness.state.credential = CREDENTIAL;
      harness.state.userName = USER;
      const cancellation = new Error("The operation was not allowed");
      cancellation.name = "NotAllowedError";
      harness.calls.getWebAuthnCredential.mockRejectedValue(cancellation);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).rejects.toThrow("not allowed");
      expect(harness.calls.getWebAuthnCredential).toHaveBeenCalledTimes(1);
      expect(harness.telemetry.loginFailed).toHaveBeenCalledWith(
        expect.objectContaining({ source: "local_cache", reason: "cancelled" })
      );
    });

    it.each([SERVER_CREDENTIAL.id, CREDENTIAL.id])(
      "preserves the saved account derived from %s during server recovery",
      async (identity) => {
        harness.state.serverEnabled = true;
        harness.state.expectedAddress = ADDRESS;
        harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
        harness.calls.buildSmartAccount.mockImplementation(async (credential: P256Credential) => ({
          client: {} as SmartAccountClient,
          address: credential.id === identity ? ADDRESS : OTHER_ADDRESS,
        }));
        await expect(
          invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
        ).resolves.toMatchObject({
          credential: { id: identity, signingId: CREDENTIAL.id },
          smartAccountAddress: ADDRESS,
        });
        expect(harness.sessionSpies.setAddress).toHaveBeenCalledExactlyOnceWith(ADDRESS);
        expect(harness.sessionSpies.setCredential).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ id: identity })
        );
      }
    );

    it("preserves an authenticated legacy ID spelling when it matches the expected address", async () => {
      harness.state.serverEnabled = true;
      harness.state.expectedAddress = ADDRESS;
      harness.state.credential = { ...CREDENTIAL, ...SERVER_CREDENTIAL, id: "0xDEADBEEF" };
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
      harness.calls.buildSmartAccount.mockImplementation(async (credential: P256Credential) => ({
        client: {} as SmartAccountClient,
        address: credential.id === "0xDEADBEEF" ? ADDRESS : OTHER_ADDRESS,
      }));
      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({ credential: { id: "0xDEADBEEF", signingId: CREDENTIAL.id } });
    });

    it("does not use an unrelated cached key to satisfy the saved address", async () => {
      harness.state.serverEnabled = true;
      harness.state.expectedAddress = OTHER_ADDRESS;
      harness.state.credential = { ...CREDENTIAL, id: "0xDEADBEEF" };
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).rejects.toThrow("expected account address");
      expect(
        harness.calls.buildSmartAccount.mock.calls.map(([credential]) => credential.id)
      ).not.toContain("0xDEADBEEF");
      expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
    });

    it.each([undefined, "", "cafe"])(
      "rejects an absent or unrelated verified server ID (%s)",
      async (id) => {
        harness.state.serverEnabled = true;
        harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
        harness.server.verifyAuthentication.mockResolvedValue({
          success: true,
          id,
          publicKey: SERVER_CREDENTIAL.publicKey,
        });
        await expect(
          invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
        ).rejects.toThrow("authentication failed");
        expect(harness.calls.buildSmartAccount).not.toHaveBeenCalled();
        expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
      }
    );

    it("pins the browser ID after a legacy cached hex ceremony without changing identity", async () => {
      harness.state.credential = { ...CREDENTIAL, id: SERVER_CREDENTIAL.id };
      await expect(
        invoke(harness.services.authenticatePasskey, { userName: null, chainId: CHAIN_ID })
      ).resolves.toMatchObject({
        credential: { id: SERVER_CREDENTIAL.id, signingId: CREDENTIAL.id },
      });
    });

    it("fails closed when a recovered credential rebuilds a different expected address", async () => {
      harness.state.serverEnabled = true;
      harness.state.expectedAddress = OTHER_ADDRESS;
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).rejects.toThrow("did not match the expected account address");
      expect(harness.sessionSpies.setAddress).not.toHaveBeenCalled();
    });
  });

  describe("with the passkey directory", () => {
    beforeEach(() => {
      harness.state.serverEnabled = true;
      harness.state.directoryEnabled = true;
      harness.state.siteHost = "www.greengoods.app";
    });

    it.each([
      { site: "www.greengoods.app", profile: "kernel-0.3.1-legacy" },
      { site: SITE_HOST, profile: "kernel-0.3.3" },
    ])("continues an available username with $profile on $site", async ({ site, profile }) => {
      harness.state.credential = CREDENTIAL;
      harness.state.userName = "remembered-gardener";
      harness.state.expectedAddress = OTHER_ADDRESS;
      harness.state.siteHost = site;
      harness.directory.startRegistration.mockResolvedValue({
        rp: { id: "greengoods.app" },
        accountProfile: profile,
      });
      harness.directory.verifyRegistration.mockResolvedValue({
        success: true,
        ...DIRECTORY_CREDENTIAL,
        userName: USER,
        accountProfile: profile,
      });

      await expect(
        invoke(harness.services.authenticatePasskey, {
          userName: USER,
          chainId: 42161,
          createIfMissing: true,
        })
      ).resolves.toMatchObject({
        userName: USER,
        smartAccountAddress: ADDRESS,
        accountProfile: profile,
      });
      expect(harness.directory.startRegistration).toHaveBeenCalledOnce();
      expect(harness.calls.getWebAuthnCredential).not.toHaveBeenCalled();
    });

    it("signs in to an existing username without starting registration", async () => {
      harness.directory.getCredentials.mockResolvedValue([DIRECTORY_CREDENTIAL]);

      await invoke(harness.services.authenticatePasskey, {
        userName: USER,
        chainId: CHAIN_ID,
        createIfMissing: true,
      });

      expect(harness.calls.getWebAuthnCredential).toHaveBeenCalledOnce();
      expect(harness.directory.startRegistration).not.toHaveBeenCalled();
      expect(harness.calls.createWebAuthnCredential).not.toHaveBeenCalled();
    });

    it.each([LEGACY_PASSKEY_PROFILE, KERNEL_033_PASSKEY_PROFILE])(
      "preserves a remembered %s account when its name is absent from both servers",
      async (profile) => {
        harness.state.credential = CREDENTIAL;
        harness.state.userName = USER;
        harness.state.profile = profile;
        harness.state.expectedAddress = ADDRESS;

        await expect(
          invoke(harness.services.authenticatePasskey, {
            userName: USER,
            chainId: 42161,
            createIfMissing: true,
          })
        ).resolves.toMatchObject({
          userName: USER,
          smartAccountAddress: ADDRESS,
          accountProfile: profile,
        });
        expect(harness.calls.getWebAuthnCredential).toHaveBeenCalledOnce();
        expect(harness.directory.startRegistration).not.toHaveBeenCalled();
        expect(harness.calls.createWebAuthnCredential).not.toHaveBeenCalled();
      }
    );

    it.each(["directory", "server"] as const)(
      "never creates an account when the %s name lookup fails",
      async (source) => {
        harness[source].getCredentials.mockRejectedValue(new Error("service unavailable"));

        await expect(
          invoke(harness.services.authenticatePasskey, {
            userName: USER,
            chainId: CHAIN_ID,
            createIfMissing: true,
          })
        ).rejects.toThrow();
        expect(harness.directory.startRegistration).not.toHaveBeenCalled();
        expect(harness.calls.createWebAuthnCredential).not.toHaveBeenCalled();
        expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
      }
    );

    it("keeps the remembered identity if a new-account prompt is canceled", async () => {
      harness.state.credential = CREDENTIAL;
      harness.state.userName = "remembered-gardener";
      harness.state.expectedAddress = OTHER_ADDRESS;
      harness.calls.createWebAuthnCredential.mockRejectedValue(
        new Error("Passkey prompt canceled")
      );

      await expect(
        invoke(harness.services.authenticatePasskey, {
          userName: USER,
          chainId: CHAIN_ID,
          createIfMissing: true,
        })
      ).rejects.toThrow("Passkey prompt canceled");
      expect(harness.state.credential).toBe(CREDENTIAL);
      expect(harness.state.userName).toBe("remembered-gardener");
      expect(harness.state.expectedAddress).toBe(OTHER_ADDRESS);
      expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
    });

    it("creates beta accounts with the shared 0.3.3 profile without requiring a legacy migration proof", async () => {
      harness.state.siteHost = SITE_HOST;
      harness.directory.startRegistration.mockResolvedValue({
        rp: { id: "greengoods.app" },
        accountProfile: "kernel-0.3.3",
      });
      harness.directory.verifyRegistration.mockResolvedValue({
        success: true,
        ...DIRECTORY_CREDENTIAL,
        userName: USER,
        accountProfile: "kernel-0.3.3",
      });
      const result = await invoke(harness.services.registerPasskey, {
        userName: USER,
        chainId: 42161,
      });
      expect(result).toMatchObject({
        accountProfile: "kernel-0.3.3",
        smartAccountAddress: ADDRESS,
      });
      expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
        expect.objectContaining({ signingId: CREDENTIAL.id }),
        42161,
        "greengoods.app",
        undefined,
        "kernel-0.3.3"
      );
      expect(harness.adapters.hasPilotAccountProof).not.toHaveBeenCalled();
    });

    it("stops a beta signup before creating a credential when the server cannot pin its profile", async () => {
      harness.state.siteHost = SITE_HOST;
      await expect(
        invoke(harness.services.registerPasskey, { userName: USER, chainId: 42161 })
      ).rejects.toThrow("account version");
      expect(harness.calls.createWebAuthnCredential).not.toHaveBeenCalled();
      expect(harness.directory.verifyRegistration).not.toHaveBeenCalled();
    });

    it("recovers a beta-created account on production with its recorded profile", async () => {
      harness.directory.getCredentials.mockResolvedValue([
        { ...DIRECTORY_CREDENTIAL, accountProfile: "kernel-0.3.3" },
      ]);
      const result = await invoke(harness.services.authenticatePasskey, {
        userName: USER,
        chainId: 42161,
      });
      expect(result).toMatchObject({
        accountProfile: "kernel-0.3.3",
        smartAccountAddress: ADDRESS,
      });
      expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
        expect.objectContaining({ id: CREDENTIAL.id }),
        42161,
        "greengoods.app",
        undefined,
        "kernel-0.3.3"
      );
      expect(harness.adapters.hasPilotAccountProof).not.toHaveBeenCalled();
    });

    it("refuses an unknown directory profile before deriving an account", async () => {
      harness.directory.getCredentials.mockResolvedValue([
        { ...DIRECTORY_CREDENTIAL, accountProfile: "unknown" },
      ]);
      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: 42161 })
      ).rejects.toThrow("account profile");
      expect(harness.calls.buildSmartAccount).not.toHaveBeenCalled();
      expect(harness.server.startAuthentication).not.toHaveBeenCalled();
    });

    it("signs a new account up under the domain every site shares", async () => {
      await expect(
        invoke(harness.services.registerPasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({
        credential: { id: DIRECTORY_CREDENTIAL.id, publicKey: DIRECTORY_CREDENTIAL.publicKey },
        userName: USER,
      });

      expect(harness.directory.verifyRegistration).toHaveBeenCalledWith({
        credential: CREDENTIAL,
        context: { userName: USER, accountProfileVersion: 1 },
      });
      expect(harness.server.startRegistration).not.toHaveBeenCalled();
      expect(harness.sessionSpies.setRpId).toHaveBeenCalledWith(DIRECTORY_CREDENTIAL.rpId);
      expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
        expect.objectContaining({ id: DIRECTORY_CREDENTIAL.id }),
        CHAIN_ID,
        DIRECTORY_CREDENTIAL.rpId
      );
    });

    it("signs in under the passkey's own domain and checks the device against the directory's key", async () => {
      harness.directory.getCredentials.mockResolvedValue([DIRECTORY_CREDENTIAL]);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({
        credential: { id: DIRECTORY_CREDENTIAL.id, publicKey: DIRECTORY_CREDENTIAL.publicKey },
        smartAccountAddress: ADDRESS,
        userName: USER,
      });

      const request = harness.calls.getWebAuthnCredential.mock.calls[0]?.[0] as {
        publicKey?: { rpId?: string };
      };
      expect(request.publicKey?.rpId).toBe(DIRECTORY_CREDENTIAL.rpId);
      expect(harness.calls.verifyAssertion).toHaveBeenCalledWith({
        response: AUTH_RESPONSE,
        publicKey: DIRECTORY_CREDENTIAL.publicKey,
        challenge: new Uint8Array([1, 2, 3]),
        rpId: DIRECTORY_CREDENTIAL.rpId,
      });
      expect(harness.server.startAuthentication).not.toHaveBeenCalled();
      expect(harness.sessionSpies.setRpId).toHaveBeenCalledWith(DIRECTORY_CREDENTIAL.rpId);
    });

    it("opens no account when the device's passkey does not match the directory's key", async () => {
      harness.directory.getCredentials.mockResolvedValue([DIRECTORY_CREDENTIAL]);
      harness.calls.verifyAssertion.mockResolvedValue(false);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).rejects.toThrow("authentication failed");

      expect(harness.calls.buildSmartAccount).not.toHaveBeenCalled();
      expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
      expect(harness.telemetry.loginFailed).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "verification_failed" })
      );
    });

    it("switches from an older account this site remembers, but holds the same passkey to its address", async () => {
      harness.directory.getCredentials.mockResolvedValue([DIRECTORY_CREDENTIAL]);
      harness.state.credential = CREDENTIAL;
      harness.state.expectedAddress = OTHER_ADDRESS;

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({ smartAccountAddress: ADDRESS });
      expect(harness.sessionSpies.setAddress).toHaveBeenLastCalledWith(ADDRESS);

      // The same key, remembered without its point prefix, is still the same passkey.
      harness.directory.getCredentials.mockResolvedValue([
        { ...DIRECTORY_CREDENTIAL, publicKey: `0x04${"ab".repeat(64)}` },
      ]);
      harness.state.credential = { ...CREDENTIAL, publicKey: `0x${"AB".repeat(64)}` };
      harness.state.expectedAddress = OTHER_ADDRESS;

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).rejects.toThrow("did not match the expected account address");
    });

    it("signs in to an entry whose ID is stored in hex, and keeps that string as the identity", async () => {
      // The bytes 0xdeadbeef: the browser names them 3q2-7w, and an adopted hosted account may
      // store them in hex. Kernel hashes the stored string, so the session must keep it.
      harness.directory.getCredentials.mockResolvedValue([
        { ...DIRECTORY_CREDENTIAL, id: "deadbeef" },
      ]);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({ credential: { id: "deadbeef", signingId: CREDENTIAL.id } });

      const request = harness.calls.getWebAuthnCredential.mock.calls[0]?.[0] as {
        publicKey?: { allowCredentials?: Array<{ id: BufferSource }> };
      };
      const offered = request.publicKey?.allowCredentials?.map(({ id }) =>
        Array.from(new Uint8Array(id as ArrayBuffer))
      );
      expect(offered).toContainEqual([0xde, 0xad, 0xbe, 0xef]);
      expect(harness.sessionSpies.setCredential).toHaveBeenCalledWith(
        expect.objectContaining({ id: "deadbeef" })
      );
    });

    it("opens each spelling's own account on a device that remembers the legacy one", async () => {
      // One passkey, two accounts to Kernel: the hex string this device kept, and the hosted
      // server's base64url string. Each name must reach its own address.
      const rememberLegacy = () => {
        harness.state.credential = {
          ...CREDENTIAL,
          id: "deadbeef",
          publicKey: DIRECTORY_CREDENTIAL.publicKey,
        };
        harness.state.expectedAddress = ADDRESS;
      };
      harness.calls.buildSmartAccount.mockImplementation(async (credential: P256Credential) => ({
        client: {} as SmartAccountClient,
        address: credential.id === "deadbeef" ? ADDRESS : OTHER_ADDRESS,
      }));

      rememberLegacy();
      harness.directory.getCredentials.mockResolvedValue([
        { ...DIRECTORY_CREDENTIAL, id: "deadbeef" },
      ]);
      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({ credential: { id: "deadbeef" }, smartAccountAddress: ADDRESS });

      rememberLegacy();
      harness.directory.getCredentials.mockResolvedValue([DIRECTORY_CREDENTIAL]);
      await expect(
        invoke(harness.services.authenticatePasskey, { userName: "hosted-name", chainId: CHAIN_ID })
      ).resolves.toMatchObject({
        credential: { id: CREDENTIAL.id },
        smartAccountAddress: OTHER_ADDRESS,
      });
    });

    it("leaves an account made before the directory on the hosted server", async () => {
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({ credential: { id: SERVER_CREDENTIAL.id } });

      expect(harness.directory.getCredentials).toHaveBeenCalledWith({
        context: { userName: USER, accountProfileVersion: 1 },
      });
      expect(harness.server.verifyAuthentication).toHaveBeenCalledTimes(1);
      expect(harness.calls.verifyAssertion).not.toHaveBeenCalled();
    });

    it("opens a legacy beta passkey on production after the current domain has no credential", async () => {
      harness.state.siteHost = "greengoods.app";
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
      harness.calls.getWebAuthnCredential.mockRejectedValueOnce(
        new DOMException("No passkey available", "NotAllowedError")
      );

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({
        credential: { id: SERVER_CREDENTIAL.id, signingId: AUTH_RESPONSE.id },
        smartAccountAddress: ADDRESS,
      });

      expect(harness.calls.getWebAuthnCredential).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ publicKey: expect.objectContaining({ rpId: SITE_HOST }) })
      );
      expect(harness.calls.verifyAssertion).toHaveBeenCalledWith(
        expect.objectContaining({ publicKey: SERVER_CREDENTIAL.publicKey, rpId: SITE_HOST })
      );
      expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
        expect.objectContaining({ id: SERVER_CREDENTIAL.id }),
        CHAIN_ID,
        SITE_HOST
      );
      expect(harness.server.verifyAuthentication).not.toHaveBeenCalled();
    });

    it("offers a separate beta retry after Chrome's generic passkey refusal", async () => {
      harness.state.siteHost = "greengoods.app";
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
      const refused = new DOMException(
        "The operation either timed out or was not allowed.",
        "NotAllowedError"
      );
      harness.calls.getWebAuthnCredential.mockRejectedValueOnce(refused);

      const input = { userName: USER, chainId: CHAIN_ID };
      const rpIds = ["beta.greengoods.app", "www.greengoods.app"];
      await expect(invoke(harness.services.authenticatePasskey, input)).rejects.toMatchObject({
        name: "LegacyPasskeyRetryError",
        rpIds,
        cause: refused,
      });
      expect(harness.calls.getWebAuthnCredential).toHaveBeenCalledOnce();
      expect(harness.calls.buildSmartAccount).not.toHaveBeenCalled();

      await expect(
        invoke(harness.services.authenticatePasskey, { ...input, legacyPasskeyRpIds: rpIds })
      ).resolves.toMatchObject({
        credential: { id: SERVER_CREDENTIAL.id, signingId: AUTH_RESPONSE.id },
        smartAccountAddress: ADDRESS,
      });
      expect(harness.calls.getWebAuthnCredential).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ publicKey: expect.objectContaining({ rpId: SITE_HOST }) })
      );
      expect(harness.calls.verifyAssertion).toHaveBeenCalledWith(
        expect.objectContaining({ publicKey: SERVER_CREDENTIAL.publicKey, rpId: SITE_HOST })
      );
    });

    it("offers the remaining older domain without opening another prompt after a retry closes", async () => {
      harness.state.siteHost = "greengoods.app";
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
      const refused = new DOMException(
        "The operation either timed out or was not allowed.",
        "NotAllowedError"
      );
      harness.calls.getWebAuthnCredential.mockRejectedValueOnce(refused);

      await expect(
        invoke(harness.services.authenticatePasskey, {
          userName: USER,
          chainId: CHAIN_ID,
          legacyPasskeyRpIds: ["beta.greengoods.app", "www.greengoods.app"],
        })
      ).rejects.toMatchObject({
        name: "LegacyPasskeyRetryError",
        rpIds: ["www.greengoods.app"],
      });
      expect(harness.calls.getWebAuthnCredential).toHaveBeenCalledOnce();
      expect(harness.calls.buildSmartAccount).not.toHaveBeenCalled();
    });

    it("skips a rejected related origin on beta and tries www on the same legacy retry", async () => {
      harness.state.siteHost = "greengoods.app";
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
      harness.calls.getWebAuthnCredential.mockRejectedValueOnce(
        new DOMException(
          "The relying party ID is not a registrable domain suffix.",
          "SecurityError"
        )
      );

      await expect(
        invoke(harness.services.authenticatePasskey, {
          userName: USER,
          chainId: CHAIN_ID,
          legacyPasskeyRpIds: ["beta.greengoods.app", "www.greengoods.app"],
        })
      ).resolves.toMatchObject({
        credential: { id: SERVER_CREDENTIAL.id, signingId: AUTH_RESPONSE.id },
        smartAccountAddress: ADDRESS,
      });

      expect(harness.calls.getWebAuthnCredential).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          publicKey: expect.objectContaining({ rpId: "beta.greengoods.app" }),
        })
      );
      expect(harness.calls.getWebAuthnCredential).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          publicKey: expect.objectContaining({ rpId: "www.greengoods.app" }),
        })
      );
      expect(harness.calls.verifyAssertion).toHaveBeenCalledWith(
        expect.objectContaining({
          publicKey: SERVER_CREDENTIAL.publicKey,
          rpId: "www.greengoods.app",
        })
      );
      expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
        expect.objectContaining({ id: SERVER_CREDENTIAL.id }),
        CHAIN_ID,
        "www.greengoods.app"
      );
    });

    it("skips a rejected related origin on beta during explicit missing-credential fallback", async () => {
      harness.state.siteHost = "greengoods.app";
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
      harness.calls.getWebAuthnCredential
        .mockRejectedValueOnce(new DOMException("No passkey available", "NotAllowedError"))
        .mockRejectedValueOnce(
          new DOMException(
            "The relying party ID is not a registrable domain suffix.",
            "SecurityError"
          )
        );

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({
        credential: { id: SERVER_CREDENTIAL.id, signingId: AUTH_RESPONSE.id },
        smartAccountAddress: ADDRESS,
      });

      expect(harness.calls.getWebAuthnCredential).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          publicKey: expect.objectContaining({ rpId: "www.greengoods.app" }),
        })
      );
      expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(
        expect.objectContaining({ id: SERVER_CREDENTIAL.id }),
        CHAIN_ID,
        "www.greengoods.app"
      );
    });

    it("rethrows SecurityError when every legacy related origin is rejected", async () => {
      harness.state.siteHost = "greengoods.app";
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
      const rejected = new DOMException(
        "The relying party ID is not a registrable domain suffix.",
        "SecurityError"
      );
      harness.calls.getWebAuthnCredential
        .mockRejectedValueOnce(rejected)
        .mockRejectedValueOnce(rejected);

      await expect(
        invoke(harness.services.authenticatePasskey, {
          userName: USER,
          chainId: CHAIN_ID,
          legacyPasskeyRpIds: ["beta.greengoods.app", "www.greengoods.app"],
        })
      ).rejects.toBe(rejected);
      expect(harness.calls.getWebAuthnCredential).toHaveBeenCalledTimes(2);
      expect(harness.calls.buildSmartAccount).not.toHaveBeenCalled();
    });

    it("fails closed when a legacy assertion on another site does not match the hosted key", async () => {
      harness.state.siteHost = "greengoods.app";
      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
      harness.calls.getWebAuthnCredential.mockRejectedValueOnce(
        new DOMException("No passkey available", "NotAllowedError")
      );
      harness.calls.verifyAssertion.mockResolvedValue(false);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).rejects.toThrow("Passkey server authentication failed");
      expect(harness.calls.buildSmartAccount).not.toHaveBeenCalled();
      expect(harness.sessionSpies.setCredential).not.toHaveBeenCalled();
    });

    it("reports a directory outage only when the hosted server does not hold the name either", async () => {
      const outage = new Error("HTTP request failed");
      outage.name = "HttpRequestError";
      harness.directory.getCredentials.mockRejectedValue(outage);

      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).rejects.toThrow("Passkey server lookup failed");
      expect(harness.telemetry.loginFailed).toHaveBeenLastCalledWith(
        expect.objectContaining({ reason: "server_unavailable" })
      );

      harness.server.getCredentials.mockResolvedValue([SERVER_CREDENTIAL]);
      await expect(
        invoke(harness.services.authenticatePasskey, { userName: USER, chainId: CHAIN_ID })
      ).resolves.toMatchObject({ credential: { id: SERVER_CREDENTIAL.id } });
    });
  });

  it("restores a hosted-server session saved without its domain under this site's hostname", async () => {
    harness.state.serverEnabled = true;
    harness.state.credential = CREDENTIAL;

    await invoke(harness.services.restoreSession, { chainId: CHAIN_ID });

    expect(harness.calls.buildSmartAccount).toHaveBeenCalledWith(CREDENTIAL, CHAIN_ID, SITE_HOST);
  });
});
