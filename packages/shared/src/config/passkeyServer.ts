/**
 * Passkey Credential and Server Utilities
 *
 * Deployed sites use the Green Goods passkey directory, with the hosted Pimlico
 * server retained for legacy accounts. Local-only development can create credentials
 * without a server. Browser session helpers persist credential metadata locally.
 *
 * Reference: https://docs.pimlico.io/guides/how-to/signers/passkey
 */

import { createPasskeyServerClient as createPermissionlessPasskeyServerClient } from "permissionless/clients/passkeyServer";
import { startRegistration, verifyRegistration } from "permissionless/actions/passkeyServer";
import { http, type Address } from "viem";
import { createWebAuthnCredential, type P256Credential } from "viem/account-abstraction";
import { logger } from "../modules/app/logger";
import { setStoredCredential, setStoredRpId } from "../modules/auth/session";
import { PUBLIC_AGENT_ROUTES } from "../public-contracts/routes";
import {
  normalizePasskeyName,
  displayablePasskeyName,
  isRegistrablePasskeyName,
  PASSKEY_DISPLAY_NAMES_METHOD,
  PASSKEY_RP_ID,
  PASSKEY_RP_NAME,
} from "../public-contracts/passkey-directory";
import { getPimlicoBundlerUrl } from "./pimlico";
import {
  ENS_NAME_REGISTRATION_METHOD,
  type EnsNameRegistration,
  parseEnsNameRegistration,
} from "../public-contracts/ens-registration";

// ============================================================================
// RP ID CONFIGURATION
// ============================================================================

/**
 * The domain (RP ID) a passkey is created under decides where it can be used: a browser offers
 * it only for that exact domain, on that domain's own pages and its subdomains. Every later
 * sign-in and signature must name the same domain; Android's Credential Manager is strict
 * about it.
 *
 * `PASSKEY_RP_ID` is the domain every Green Goods site shares. The app chooses it only where it
 * runs the ceremony itself. When a passkey server issues the options, that server names the
 * domain: the Green Goods passkey directory issues the shared domain to every site, while the
 * hosted Pimlico server issues each site its own hostname.
 */
export { PASSKEY_RP_ID, PASSKEY_RP_NAME };

type PasskeyServerEnv = {
  DEV?: boolean;
  PROD?: boolean;
  VITE_PASSKEY_SERVER_ENABLED?: string;
  VITE_PASSKEY_RP_ID?: string;
  VITE_API_BASE_URL?: string;
};

/**
 * The keys this file reads, each by name. Vite pastes the whole env object into the bundle
 * wherever `import.meta.env` is read whole, and inlines one value where a key is named.
 */
function readPasskeyServerEnv(): PasskeyServerEnv {
  return {
    DEV: import.meta.env.DEV,
    PROD: import.meta.env.PROD,
    VITE_PASSKEY_SERVER_ENABLED: import.meta.env.VITE_PASSKEY_SERVER_ENABLED,
    VITE_PASSKEY_RP_ID: import.meta.env.VITE_PASSKEY_RP_ID,
    VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
  };
}

/**
 * Deployed sites always use the directory. Local development can opt into the local agent
 * with the existing server flag; otherwise its passkeys remain local-only.
 */
export function isPasskeyServerEnabled(env: PasskeyServerEnv = readPasskeyServerEnv()): boolean {
  if (env.PROD) return true;
  const configured = env.VITE_PASSKEY_SERVER_ENABLED?.trim().toLowerCase();
  if (configured === "true") return true;
  if (configured === "false") return false;

  return false;
}

export type PasskeyRecoveryContext = {
  userName: string;
};

export function normalizePasskeyAccountIdentifier(identifier: string): string {
  return normalizePasskeyName(identifier);
}

export function buildPasskeyRecoveryContext(identifier: string): PasskeyRecoveryContext {
  const userName = normalizePasskeyAccountIdentifier(identifier);
  if (userName.length < 3) {
    throw new Error("Username is required for passkey recovery");
  }
  return { userName };
}

/** The hosted Pimlico passkey server. It holds the accounts made before the directory. */
export function createPasskeyServerClient(chainId: number) {
  return createPermissionlessPasskeyServerClient({
    transport: http(getPimlicoBundlerUrl(chainId)),
  });
}

/**
 * Every sign-in by name asks the directory before the hosted server, so a directory that does
 * not answer must not hold older accounts up for long. The directory itself waits at most four
 * seconds on the hosted name list.
 *
 * The one retry covers lookups and the start of a sign-up. The passkey client sends the
 * registration itself (`pks_verifyRegistration`) once whatever the transport allows, which the
 * directory relies on: a registration answers one challenge, and a second copy would be refused
 * after the first had already been stored.
 */
const DIRECTORY_TIMEOUT_MS = 6_000;

/**
 * The directory uses the same agent API address as other Green Goods features. There is no
 * separate rollout URL. Local-only development does not create a server client.
 */
export function createPasskeyDirectoryClient(env: PasskeyServerEnv = readPasskeyServerEnv()) {
  const url = passkeyDirectoryUrl(env);
  if (!url) return null;
  const client = createPermissionlessPasskeyServerClient({
    transport: http(url, { timeout: DIRECTORY_TIMEOUT_MS, retryCount: 1 }),
  });
  return client.extend(() => ({
    startRegistration: (args: Parameters<typeof client.startRegistration>[0]) =>
      withDirectoryProfile(client, (source) => startRegistration(source, args)),
    verifyRegistration: (args: Parameters<typeof client.verifyRegistration>[0]) =>
      withDirectoryProfile(client, (source) => verifyRegistration(source, args)),
  }));
}

function passkeyDirectoryUrl(env: PasskeyServerEnv): string | null {
  if (!isPasskeyServerEnabled(env)) return null;
  const baseUrl =
    env.VITE_API_BASE_URL?.trim() ||
    (env.DEV ? "http://127.0.0.1:3005" : "https://agent.greengoods.app");
  return `${baseUrl.replace(/\/$/, "")}${PUBLIC_AGENT_ROUTES.passkeyDirectory}`;
}

/** Look up labels only. This RPC never returns sign-in credential material. */
export async function readPasskeyDisplayNames(chainId: number, addresses: readonly Address[]) {
  const url = passkeyDirectoryUrl(readPasskeyServerEnv());
  if (!url) return addresses.map(() => null);

  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: PASSKEY_DISPLAY_NAMES_METHOD,
      params: [{ chainId, addresses }],
    }),
    signal: AbortSignal.timeout(DIRECTORY_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error("Passkey names are unavailable");

  const body = (await response.json()) as { result?: unknown; error?: { code?: unknown } } | null;
  if (body?.error?.code === -32601) return addresses.map(() => null);
  const names = body?.result;
  if (!Array.isArray(names) || names.length !== addresses.length) {
    throw new Error("Invalid passkey name response");
  }
  return names.map((name: unknown) =>
    typeof name === "string" && isRegistrablePasskeyName(name) ? displayablePasskeyName(name) : null
  );
}

export async function readEnsNameRegistration(input: {
  account: Address;
  userName: string;
  requestGrant?: boolean;
}): Promise<EnsNameRegistration> {
  const url = passkeyDirectoryUrl(readPasskeyServerEnv());
  if (!url) return { status: "off" };
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: ENS_NAME_REGISTRATION_METHOD,
      params: [input],
    }),
    signal: AbortSignal.timeout(DIRECTORY_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error("Username registration is unavailable");
  const body = (await response.json()) as { result?: unknown; error?: { code?: unknown } } | null;
  if (body?.error?.code === -32601) return { status: "off" };
  return parseEnsNameRegistration(body?.result);
}

/** Keep the directory's recipe alongside the SDK's validated/decoded result, which drops extra fields. */
async function withDirectoryProfile<T extends object>(
  client: ReturnType<typeof createPermissionlessPasskeyServerClient>,
  action: (source: typeof client) => Promise<T>
): Promise<T & { accountProfile: unknown }> {
  let accountProfile: unknown;
  const request = (async (args, options) => {
    const response = await client.request(args, options);
    if (response && typeof response === "object" && "accountProfile" in response) {
      accountProfile = response.accountProfile;
    }
    return response;
  }) as typeof client.request;
  return { ...(await action({ ...client, request })), accountProfile };
}

export type PasskeyCeremonyBlockReason =
  | "no_browser_context"
  | "non_https_origin"
  | "preview_or_localhost_production"
  | "rp_origin_mismatch";

export type PasskeyCeremonyContextStatus =
  | {
      supported: true;
      rpId: string;
      origin: string;
    }
  | {
      supported: false;
      reason: PasskeyCeremonyBlockReason;
      rpId: string;
      origin: string;
    };

type PasskeyCeremonyContextOptions = {
  env?: PasskeyServerEnv;
  location?: Pick<Location, "hostname" | "origin" | "protocol">;
};

export function classifyPasskeyCeremonyContext(
  options: PasskeyCeremonyContextOptions = {}
): PasskeyCeremonyContextStatus {
  const env = options.env ?? readPasskeyServerEnv();
  const location =
    options.location ?? (typeof window !== "undefined" ? window.location : undefined);
  const rpId = getPasskeyRpId(env, location);

  if (!location) {
    return {
      supported: false,
      reason: "no_browser_context",
      rpId,
      origin: "",
    };
  }

  const hostname = location.hostname;
  const origin = location.origin;
  const isLocalhost = hostname === "localhost" || hostname === "127.0.0.1";
  const isHttps = location.protocol === "https:" || (Boolean(env.DEV) && isLocalhost);

  if (!isHttps) {
    return {
      supported: false,
      reason: "non_https_origin",
      rpId,
      origin,
    };
  }

  if (Boolean(env.PROD) && (isLocalhost || hostname.endsWith(".vercel.app"))) {
    return {
      supported: false,
      reason: "preview_or_localhost_production",
      rpId,
      origin,
    };
  }

  const matchesRpId = hostname === rpId || (!isLocalhost && hostname.endsWith(`.${rpId}`));
  if (!matchesRpId) {
    return {
      supported: false,
      reason: "rp_origin_mismatch",
      rpId,
      origin,
    };
  }

  return {
    supported: true,
    rpId,
    origin,
  };
}

/**
 * Get the RP ID for passkey operations.
 * Uses hardcoded production domain for consistency.
 * Falls back to hostname only in development when on localhost.
 */
export function getPasskeyRpId(
  env: PasskeyServerEnv = readPasskeyServerEnv(),
  location?: Pick<Location, "hostname">
): string {
  // Deployed sites share the apex domain even if a retired staging override remains set.
  // Stored legacy credentials retain their original RP in the session/sign-in adapters.
  const envRpId = env.VITE_PASSKEY_RP_ID?.trim().toLowerCase();
  if (env.DEV && envRpId) {
    return envRpId;
  }

  const hostname =
    location?.hostname ?? (typeof window !== "undefined" ? window.location.hostname : undefined);

  // In development on localhost, use hostname to allow local testing
  // Note: Passkeys created on localhost won't work in production
  if (env.DEV && (hostname === "localhost" || hostname === "127.0.0.1")) {
    logger.warn(
      "[Passkey] Using local development host as RP ID. Passkeys created here will NOT work in production.",
      { hostname }
    );
    return hostname;
  }

  // Default to production domain
  return PASSKEY_RP_ID;
}

// ============================================================================
// CLIENT-ONLY CREDENTIAL CREATION
// ============================================================================

/**
 * Create a passkey credential (client-only, no server).
 *
 * This is a simplified approach that:
 * 1. Creates WebAuthn credential via browser API
 * 2. Stores credential in localStorage
 * 3. Stores RP ID for consistency on future authentications
 *
 * @param userName - Display name for the credential
 * @returns P256Credential for smart account creation
 */
export async function createPasskey(userName: string): Promise<P256Credential> {
  const rpId = getPasskeyRpId();

  logger.debug("[Passkey] Creating credential", { rpId, origin: window.location.origin });

  // Create WebAuthn credential using viem's helper
  const credential = await createWebAuthnCredential({
    name: userName,
    rp: {
      id: rpId,
      name: PASSKEY_RP_NAME,
    },
  });

  // Store credential in localStorage for session persistence
  setStoredCredential(credential);

  // Store RP ID for future authentications
  setStoredRpId(rpId);

  logger.debug("[Passkey] Credential created", { id: credential.id.substring(0, 16) });

  return credential;
}

// ============================================================================
// AVAILABILITY CHECK
// ============================================================================

/**
 * Check if passkeys are available on this device/browser.
 * Uses the Web Authentication API availability check.
 */
export async function isPasskeyAvailable(): Promise<boolean> {
  try {
    // Check if WebAuthn is supported
    if (!window.PublicKeyCredential) {
      return false;
    }

    // Check if platform authenticator (biometric/device) is available
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === "function") {
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }

    // Fallback: assume available if WebAuthn exists
    return true;
  } catch {
    return false;
  }
}
