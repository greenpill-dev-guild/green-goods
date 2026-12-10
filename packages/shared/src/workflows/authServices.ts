import { type Hex, hexToBytes } from "viem";
import type { P256Credential } from "viem/account-abstraction";
import { fromPromise } from "xstate";
import type { AuthPasskeySource } from "../modules/app/analytics-events";
import { getPasskeyRequestIds, type PasskeyCredential } from "../modules/auth/session";
import {
  LEGACY_PASSKEY_PROFILE,
  PILOT_PASSKEY_PROFILE,
  KERNEL_033_PASSKEY_PROFILE,
  isKernel033PasskeyProfile,
} from "../modules/auth/account-profile";
import { guardSessionCommit } from "../modules/auth/sessionSignOut";
import { normalizePasskeyName, PASSKEY_RP_ID } from "../public-contracts/passkey-directory";
import { isPasskeyCredentialUnavailableError } from "../utils/errors/tx-error-classifier";
import {
  classifyAuthErrorReason,
  PasskeyNotFoundError,
  PasskeyServerLookupError,
} from "./auth-passkey-errors";
import {
  defaultPasskeyAdapters,
  type PasskeyAdapters,
  type PasskeyServerClientAdapter,
} from "./auth-passkey-adapters";
import {
  assertListedPasskey,
  registerServerPasskey,
  signInWithDirectory,
} from "./auth-passkey-directory";
import { matchesBrowserId, verifiedCredential } from "./auth-passkey-ids";
import type { PasskeyOperationInput, PasskeySessionResult } from "./authMachine.types";
import { createPasskeySessionServices } from "./auth-passkey-session";
import { type OpenfortSessionServices, openfortSessionServices } from "./auth-openfort-session";

type PasskeyServerCredential = { id: string; publicKey: Hex };
type PasskeyServerAuthenticationOptions = {
  challenge: Hex | Uint8Array | ArrayBuffer;
  rpId?: string;
  userVerification?: UserVerificationRequirement;
  uuid: string;
};
type PasskeyServerVerificationResult = {
  success?: boolean;
  id?: string;
  publicKey?: Hex;
  userName?: string;
  username?: string;
};
type VerifyAuthenticationInput = Parameters<PasskeyServerClientAdapter["verifyAuthentication"]>[0];

// The older hosted service issued credentials under the site that created them, but its
// lookup returns only the credential ID and key. These are the two historical hosted sites.
const HOSTED_PASSKEY_RP_IDS = ["beta.greengoods.app", "www.greengoods.app"] as const;

function strictArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function decodeChallenge(challenge: Hex | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof challenge === "string") return hexToBytes(challenge);
  return challenge instanceof Uint8Array ? challenge : new Uint8Array(challenge);
}

async function authenticateAcrossSites(
  adapters: PasskeyAdapters,
  assertActive: () => void,
  credentials: PasskeyServerCredential[],
  firstRpId: string,
  initialError: unknown
): Promise<{ response: Credential; rpId: string; verification: PasskeyServerVerificationResult }> {
  const site = adapters.getSiteRpId();
  if (site !== PASSKEY_RP_ID && !site.endsWith(`.${PASSKEY_RP_ID}`)) throw initialError;
  if (!isPasskeyCredentialUnavailableError(initialError)) throw initialError;

  for (const rpId of HOSTED_PASSKEY_RP_IDS) {
    if (rpId === firstRpId) continue;
    assertActive();
    try {
      // The hosted challenge belongs to the first domain. Verify a fresh challenge against
      // the hosted listing's key and exact credential ID, as with directory sign-in.
      const { held, response } = await assertListedPasskey(adapters, credentials, rpId);
      return {
        response,
        rpId,
        verification: { success: true, id: held.id, publicKey: held.publicKey },
      };
    } catch (error) {
      if (!isPasskeyCredentialUnavailableError(error)) throw error;
    }
  }
  throw initialError;
}

export function createAuthServices(
  adapters: PasskeyAdapters = defaultPasskeyAdapters,
  openfort: Pick<
    OpenfortSessionServices,
    "authenticateOpenfort" | "restoreOpenfort"
  > = openfortSessionServices
) {
  const { session, telemetry } = adapters;

  const { buildSession, cachedPasskeyRpId, restoreSession } =
    createPasskeySessionServices(adapters);

  const matchesCachedUsername = (userName: string): boolean => {
    const storedUsername = session.getStoredUsername();
    return (
      storedUsername !== null &&
      normalizePasskeyName(storedUsername) === normalizePasskeyName(userName)
    );
  };

  const registerWithServer = async (
    assertActive: () => void,
    userName: string,
    chainId: number
  ) => {
    const registered = await registerServerPasskey(adapters, assertActive, userName, chainId);
    return buildSession(
      assertActive,
      registered.credential,
      registered.userName,
      chainId,
      registered.rpId,
      false,
      [],
      registered.accountProfile
    );
  };

  const authenticateWithServer = async (
    assertActive: () => void,
    userName: string,
    chainId: number,
    originalExpected?: Hex
  ): Promise<PasskeySessionResult | null> => {
    const context = adapters.buildRecoveryContext(userName);
    const client = adapters.createServerClient(chainId);
    const credentials = (await client.getCredentials({ context }).catch((error: unknown) => {
      throw new PasskeyServerLookupError(error);
    })) as PasskeyServerCredential[];
    if (credentials.length === 0) return null;
    const options = (await client.startAuthentication().catch((error: unknown) => {
      throw new PasskeyServerLookupError(error);
    })) as PasskeyServerAuthenticationOptions;
    const firstRpId = options.rpId || adapters.getRpId();
    assertActive();
    const { response, rpId, verification } = await adapters
      .getWebAuthnCredential({
        publicKey: {
          challenge: strictArrayBuffer(decodeChallenge(options.challenge)),
          rpId: firstRpId,
          userVerification: options.userVerification || "required",
          allowCredentials: credentials.flatMap((credential) =>
            getPasskeyRequestIds(credential).map((id) => ({
              id,
              type: "public-key",
              transports: ["internal", "hybrid"],
            }))
          ),
          timeout: 60_000,
        },
      })
      .then(
        async (response) => {
          if (!response) throw new Error("Passkey authentication was cancelled");
          const verification = (await client.verifyAuthentication({
            raw: response as PublicKeyCredential,
            uuid: options.uuid,
          } as unknown as VerifyAuthenticationInput)) as PasskeyServerVerificationResult;
          return { response, rpId: firstRpId, verification };
        },
        (error: unknown) =>
          authenticateAcrossSites(adapters, assertActive, credentials, firstRpId, error)
      );
    const credential = verifiedCredential(
      verification,
      {
        id: response.id,
        raw: response as P256Credential["raw"],
      },
      "Passkey server authentication failed"
    );
    const alternatives: PasskeyCredential[] = [{ ...credential, id: response.id }];
    const cached = session.getStoredCredential();
    const sameCredential = Boolean(
      cached &&
        cached.publicKey.toLowerCase() === credential.publicKey.toLowerCase() &&
        matchesBrowserId(cached, response.id)
    );
    if (sameCredential && cached) {
      alternatives.push({ ...credential, id: cached.id });
    }
    const switchingFromModernAccount =
      isKernel033PasskeyProfile(session.getStoredAccountProfile()) && !sameCredential;
    return buildSession(
      assertActive,
      credential,
      verification.userName || verification.username || context.userName,
      chainId,
      rpId,
      !switchingFromModernAccount,
      alternatives.filter(
        (candidate, index, all) =>
          candidate.id !== credential.id &&
          all.findIndex((other) => other.id === candidate.id) === index
      ),
      originalExpected || switchingFromModernAccount
        ? LEGACY_PASSKEY_PROFILE
        : session.getStoredAccountProfile(),
      originalExpected
    );
  };

  /**
   * Sign in by name. The directory answers for accounts made through it; every older account
   * stays on the hosted server, whose sign-in is unchanged. A directory that cannot be reached
   * only matters when the hosted server does not hold the name either.
   */
  const authenticateByName = async (
    assertActive: () => void,
    userName: string,
    chainId: number,
    originalExpected?: Hex
  ): Promise<PasskeySessionResult | null> => {
    let directoryFailure: PasskeyServerLookupError | undefined;
    try {
      const signIn = await signInWithDirectory(adapters, userName);
      if (signIn) {
        // A person switching to another passkey's account is not held to the address this
        // device remembers; the same passkey must still reach its own address.
        const { credential, rpId, switchingAccounts } = signIn;
        return await buildSession(
          assertActive,
          credential,
          signIn.userName,
          chainId,
          rpId,
          !switchingAccounts,
          [],
          originalExpected
            ? LEGACY_PASSKEY_PROFILE
            : signIn.accountProfile === KERNEL_033_PASSKEY_PROFILE
              ? KERNEL_033_PASSKEY_PROFILE
              : switchingAccounts
                ? LEGACY_PASSKEY_PROFILE
                : session.getStoredAccountProfile(),
          originalExpected
        );
      }
    } catch (error) {
      if (!(error instanceof PasskeyServerLookupError)) throw error;
      directoryFailure = error;
    }
    const fromHostedServer = await authenticateWithServer(
      assertActive,
      userName,
      chainId,
      originalExpected
    );
    if (!fromHostedServer && directoryFailure) throw directoryFailure;
    return fromHostedServer;
  };

  const authenticateFromCache = async (
    assertActive: () => void,
    userName: string | null,
    chainId: number,
    originalExpected?: Hex
  ) => {
    const credential = session.getStoredCredential();
    if (!credential) throw new PasskeyNotFoundError("device");
    const storedUsername = session.getStoredUsername();
    const rpId = cachedPasskeyRpId();
    if (userName && !matchesCachedUsername(userName)) throw new PasskeyNotFoundError("name");
    const challenge = adapters.randomChallenge();
    const response = await adapters.getWebAuthnCredential({
      publicKey: {
        challenge: strictArrayBuffer(challenge),
        rpId,
        userVerification: "required",
        allowCredentials: getPasskeyRequestIds(credential).map((id) => ({
          id,
          type: "public-key",
          transports: ["internal", "hybrid"],
        })),
        timeout: 60_000,
      },
    });
    if (!response) throw new Error("Passkey authentication was cancelled");
    if (!matchesBrowserId(credential, response.id))
      throw new Error("Passkey authentication verification failed");
    if (
      isKernel033PasskeyProfile(session.getStoredAccountProfile()) &&
      !(await adapters.verifyAssertion({
        response,
        publicKey: credential.publicKey,
        challenge,
        rpId,
      }))
    ) {
      throw new Error("Passkey authentication verification failed");
    }
    return buildSession(
      assertActive,
      { ...credential, signingId: response.id },
      storedUsername || userName || "",
      chainId,
      rpId,
      true,
      [],
      originalExpected ? LEGACY_PASSKEY_PROFILE : session.getStoredAccountProfile(),
      originalExpected
    );
  };

  const registerAccount = async (input: PasskeyOperationInput, assertActive: () => void) => {
    if (!input.userName) throw new Error("Username is required for registration");
    const serverEnabled = adapters.isServerEnabled();
    const source: AuthPasskeySource = serverEnabled ? "server" : "local_cache";
    telemetry.registerStarted({
      source,
      outcome: "started",
      passkeyServerEnabled: serverEnabled,
      hasLocalCredential: Boolean(session.getStoredCredential()),
    });
    try {
      const result = serverEnabled
        ? await registerWithServer(assertActive, input.userName, input.chainId)
        : await buildSession(
            assertActive,
            await adapters
              .createLocalPasskey(input.userName)
              .then((credential) => ({ ...credential, signingId: credential.id })),
            input.userName,
            input.chainId,
            adapters.getRpId(),
            false,
            [],
            LEGACY_PASSKEY_PROFILE
          );
      telemetry.registerSucceeded({
        source,
        outcome: "success",
        passkeyServerEnabled: serverEnabled,
        hasLocalCredential: true,
      });
      return result;
    } catch (error) {
      telemetry.registerFailed({
        source,
        outcome: "failed",
        reason: classifyAuthErrorReason(error),
        passkeyServerEnabled: serverEnabled,
        hasLocalCredential: Boolean(session.getStoredCredential()),
      });
      throw error;
    }
  };

  const registerPasskey = fromPromise<PasskeySessionResult, PasskeyOperationInput>(
    ({ input, signal }) => registerAccount(input, guardSessionCommit(signal))
  );

  const authenticatePasskey = fromPromise<PasskeySessionResult, PasskeyOperationInput>(
    async ({ input, signal }) => {
      const assertActive = guardSessionCommit(signal);
      const serverEnabled = adapters.isServerEnabled();
      const hasLocalCredential = Boolean(session.getStoredCredential());
      let source: AuthPasskeySource = serverEnabled && input.userName ? "server" : "local_cache";
      let attemptSource = source;
      telemetry.loginStarted({
        source,
        outcome: "started",
        passkeyServerEnabled: serverEnabled,
        hasLocalCredential,
      });
      try {
        let originalExpected: Hex | undefined;
        if (input.originalAccount) {
          const credential = session.getStoredCredential();
          if (!credential || session.getStoredAccountProfile() !== PILOT_PASSKEY_PROFILE)
            throw new Error("The original passkey account is unavailable");
          originalExpected =
            session.getStoredProfileAddress(LEGACY_PASSKEY_PROFILE, credential) ?? undefined;
          if (!originalExpected) throw new Error("The original passkey account is unavailable");
        }
        let result: (PasskeySessionResult & { source: AuthPasskeySource }) | null = null;
        if (serverEnabled && input.userName) {
          try {
            const serverResult = await authenticateByName(
              assertActive,
              input.userName,
              input.chainId,
              originalExpected
            );
            if (serverResult) result = { ...serverResult, source: "server" };
            else if (
              input.createIfMissing &&
              !input.originalAccount &&
              !(hasLocalCredential && matchesCachedUsername(input.userName))
            ) {
              result = { ...(await registerAccount(input, assertActive)), source: "server" };
            } else if (hasLocalCredential) {
              attemptSource = "local_cache";
              result = {
                ...(await authenticateFromCache(
                  assertActive,
                  input.userName,
                  input.chainId,
                  originalExpected
                )),
                source: "local_cache",
              };
            } else throw new PasskeyNotFoundError("name");
          } catch (serverError) {
            if (
              attemptSource === "server" &&
              hasLocalCredential &&
              matchesCachedUsername(input.userName) &&
              classifyAuthErrorReason(serverError) === "server_unavailable"
            ) {
              attemptSource = "local_cache";
              result = {
                ...(await authenticateFromCache(
                  assertActive,
                  input.userName,
                  input.chainId,
                  originalExpected
                )),
                source: "local_cache",
              };
            } else throw serverError;
          }
        } else {
          result = {
            ...(await authenticateFromCache(
              assertActive,
              input.userName,
              input.chainId,
              originalExpected
            )),
            source: "local_cache",
          };
        }
        source = result.source;
        telemetry.loginSucceeded({
          source,
          outcome: "success",
          reason: source === "local_cache" && serverEnabled ? "legacy_fallback" : undefined,
          passkeyServerEnabled: serverEnabled,
          hasLocalCredential: Boolean(session.getStoredCredential()),
        });
        return result;
      } catch (error) {
        telemetry.loginFailed({
          source: attemptSource,
          outcome: "failed",
          reason: classifyAuthErrorReason(error),
          passkeyServerEnabled: serverEnabled,
          hasLocalCredential: Boolean(session.getStoredCredential()),
        });
        throw error;
      }
    }
  );

  return {
    restoreSession,
    registerPasskey,
    authenticatePasskey,
    authenticateOpenfort: openfort.authenticateOpenfort,
    restoreOpenfort: openfort.restoreOpenfort,
  };
}

export const authServices = createAuthServices();
export const restoreSessionService = authServices.restoreSession;
export const registerPasskeyService = authServices.registerPasskey;
export const authenticatePasskeyService = authServices.authenticatePasskey;
