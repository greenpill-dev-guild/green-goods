// The QA passkey in Playwright's own browser. Chromium's virtual authenticator holds the QA
// identity's real credential, so production's passkey directory, sign-in check, passkey account
// and bundler all see the real passkey; only the password manager's own prompt is not exercised.
// The credential comes from the secret the run is given (GREEN_GOODS_QA_PASSKEY): one passkey as
// Bitwarden exports it. It is read once, removed from the environment before the browser starts,
// and never written or printed. A read-only run never registers a passkey: the page's
// navigator.credentials.create is refused, and the request guard counts registrations as writes.
import type { BrowserContext, CDPSession, Page } from "@playwright/test";

export const QA_PASSKEY_ENV = "GREEN_GOODS_QA_PASSKEY";

export interface QaPasskey {
  /** The username the passkey was registered under, which the App's sign-in asks for. */
  userName: string;
  rpId: string;
  credentialId: Uint8Array;
  userHandle?: Uint8Array;
  /** PKCS#8 P-256 private key. */
  privateKey: Uint8Array;
  signCount: number;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fromBase64Url = (value: string) => new Uint8Array(Buffer.from(value, "base64url"));
const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

/** Bitwarden keeps its own passkeys' ids as GUIDs and imported ones as "b64." plus base64url. */
function bitwardenCredentialId(value: string): Uint8Array {
  if (value.startsWith("b64.")) return fromBase64Url(value.slice(4));
  if (GUID.test(value)) return new Uint8Array(Buffer.from(value.replace(/-/g, ""), "hex"));
  throw new Error("The QA passkey's credentialId is neither a GUID nor b64.-prefixed");
}

/**
 * Reads one passkey in Bitwarden's export shape (a `fido2Credentials` entry). Errors name the
 * field that is wrong, never its value.
 */
export function parseBitwardenPasskey(json: string): QaPasskey {
  let entry: Record<string, unknown>;
  try {
    entry = JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new Error("The QA passkey is not JSON");
  }
  const text = (field: string) => {
    const value = entry[field];
    if (typeof value !== "string" || value === "") {
      throw new Error(`The QA passkey has no ${field}`);
    }
    return value;
  };
  if (
    entry.keyType !== "public-key" ||
    entry.keyAlgorithm !== "ECDSA" ||
    entry.keyCurve !== "P-256"
  ) {
    throw new Error("The QA passkey must be an ECDSA P-256 public-key credential");
  }
  const signCount = Number(entry.counter ?? 0);
  if (!Number.isSafeInteger(signCount) || signCount < 0) {
    throw new Error("The QA passkey's counter is not a whole number");
  }
  const userHandle =
    typeof entry.userHandle === "string" && entry.userHandle !== "" ? entry.userHandle : undefined;
  return {
    userName: text("userName"),
    rpId: text("rpId"),
    credentialId: bitwardenCredentialId(text("credentialId")),
    userHandle: userHandle ? fromBase64Url(userHandle) : undefined,
    privateKey: fromBase64Url(text("keyValue")),
    signCount,
  };
}

/** Takes the passkey out of the environment, so the browser and its helpers never inherit it. */
export function takeQaPasskey(env: NodeJS.ProcessEnv = process.env): QaPasskey {
  const json = env[QA_PASSKEY_ENV];
  delete env[QA_PASSKEY_ENV];
  if (!json) throw new Error(`No QA passkey was given (${QA_PASSKEY_ENV})`);
  return parseBitwardenPasskey(json);
}

const REFUSAL_BINDING = "__greenGoodsQaPasskeyRefused";

/** Refuses passkey creation in every page of the context, reporting each attempt. */
export async function refusePasskeyCreation(
  context: BrowserContext,
  onRefused: (what: string) => void
): Promise<void> {
  await context.exposeBinding(REFUSAL_BINDING, (_source, what: string) => onRefused(what));
  await context.addInitScript((binding) => {
    const credentials = navigator.credentials;
    if (!credentials) return;
    credentials.create = async () => {
      const notify = (window as unknown as Record<string, unknown>)[binding];
      // Telling the run is best effort; the page still gets the refusal.
      if (typeof notify === "function") {
        Promise.resolve(notify("navigator.credentials.create")).catch(() => undefined);
      }
      throw new DOMException("This QA run never registers a passkey", "NotAllowedError");
    };
  }, REFUSAL_BINDING);
}

/**
 * Gives the page a virtual authenticator holding the QA passkey, with user verification and
 * presence answered automatically. Keep the returned session open while the page signs: the
 * authenticator goes away with it.
 */
export async function addQaPasskey(page: Page, passkey: QaPasskey): Promise<CDPSession> {
  const session = await page.context().newCDPSession(page);
  await session.send("WebAuthn.enable", { enableUI: false });
  const { authenticatorId } = await session.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await session.send("WebAuthn.addCredential", {
    authenticatorId,
    credential: {
      credentialId: toBase64(passkey.credentialId),
      isResidentCredential: true,
      rpId: passkey.rpId,
      privateKey: toBase64(passkey.privateKey),
      ...(passkey.userHandle ? { userHandle: toBase64(passkey.userHandle) } : {}),
      signCount: passkey.signCount,
    },
  });
  return session;
}
