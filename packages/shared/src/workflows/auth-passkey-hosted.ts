import type { Hex } from "viem";
import { PASSKEY_RP_ID } from "../public-contracts/passkey-directory";
import { isPasskeyCredentialUnavailableError } from "../utils/errors/tx-error-classifier";
import type { PasskeyAdapters } from "./auth-passkey-adapters";
import { assertListedPasskey } from "./auth-passkey-directory";
import { LegacyPasskeyRetryError } from "./auth-passkey-errors";

export type PasskeyServerCredential = { id: string; publicKey: Hex };
export type PasskeyServerVerificationResult = {
  success?: boolean;
  id?: string;
  publicKey?: Hex;
  userName?: string;
  username?: string;
};
// The older hosted service issued credentials under the site that created them, but its
// lookup returns only the credential ID and key. These are the two historical hosted sites.
const HOSTED_PASSKEY_RP_IDS = ["beta.greengoods.app", "www.greengoods.app"] as const;

function eligibleHostedPasskeyDomains(adapters: PasskeyAdapters, firstRpId?: string) {
  const site = adapters.getSiteRpId();
  if (site !== PASSKEY_RP_ID && !site.endsWith("." + PASSKEY_RP_ID)) return [];
  return HOSTED_PASSKEY_RP_IDS.filter((rpId) => rpId !== firstRpId);
}

function isRelatedOriginRejectedError(error: unknown): boolean {
  return error instanceof Error && error.name === "SecurityError";
}

function offerHostedPasskeyRetry(error: unknown, rpIds: readonly string[]): never {
  // Chrome uses NotAllowedError for both a dismissed prompt and an unavailable credential.
  // Another browser prompt needs a new action when there is no explicit missing-credential signal.
  if (rpIds.length && error instanceof Error && error.name === "NotAllowedError") {
    throw new LegacyPasskeyRetryError(rpIds, error);
  }
  throw error;
}

async function authenticateHostedPasskeyOnDomain(
  adapters: PasskeyAdapters,
  assertActive: () => void,
  credentials: PasskeyServerCredential[],
  rpId: string
) {
  assertActive();
  // A hosted challenge is issued for one domain. Ask for a fresh challenge and verify it
  // against the key and exact credential ID from the hosted listing for the typed username.
  const { held, response } = await assertListedPasskey(adapters, credentials, rpId);
  const verification: PasskeyServerVerificationResult = {
    success: true,
    id: held.id,
    publicKey: held.publicKey,
  };
  return { response, rpId, verification };
}

export async function authenticateAcrossSites(
  adapters: PasskeyAdapters,
  assertActive: () => void,
  credentials: PasskeyServerCredential[],
  firstRpId: string,
  initialError: unknown
) {
  const rpIds = eligibleHostedPasskeyDomains(adapters, firstRpId);
  if (!isPasskeyCredentialUnavailableError(initialError)) {
    offerHostedPasskeyRetry(initialError, rpIds);
  }

  for (const [index, rpId] of rpIds.entries()) {
    try {
      return await authenticateHostedPasskeyOnDomain(adapters, assertActive, credentials, rpId);
    } catch (error) {
      if (!isPasskeyCredentialUnavailableError(error) && !isRelatedOriginRejectedError(error)) {
        offerHostedPasskeyRetry(error, rpIds.slice(index));
      }
    }
  }
  throw initialError;
}

export async function retryLegacyHostedPasskey(
  adapters: PasskeyAdapters,
  assertActive: () => void,
  credentials: PasskeyServerCredential[],
  legacyPasskeyRpIds?: readonly string[]
) {
  if (!legacyPasskeyRpIds?.length) return null;
  const allowed = eligibleHostedPasskeyDomains(adapters);
  const rpIds = legacyPasskeyRpIds.filter((id) => allowed.some((domain) => domain === id));
  if (rpIds.length === 0) return null;

  let lastError: unknown;
  for (const [index, rpId] of rpIds.entries()) {
    try {
      return await authenticateHostedPasskeyOnDomain(adapters, assertActive, credentials, rpId);
    } catch (error) {
      lastError = error;
      // A SecurityError rejects the related-origin check before opening a prompt, so try the next domain.
      if (isRelatedOriginRejectedError(error)) continue;
      offerHostedPasskeyRetry(error, rpIds.slice(index + 1));
    }
  }
  throw lastError;
}
