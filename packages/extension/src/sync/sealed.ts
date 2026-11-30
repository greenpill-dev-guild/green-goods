// A stand-in for the plan's encrypted file (C1 chooses age or HPKE). It seals bytes to one device's
// public key so the probe can show that a device carrying a file cannot open it while its recipient
// can. It is single-recipient and unreviewed: never use it for real records.
//
// Layout: "GGX1" | ephemeral P-256 public key (65 bytes, uncompressed) | IV (12) | AES-GCM ciphertext.

const MAGIC = Uint8Array.from([0x47, 0x47, 0x58, 0x31]);
const INFO = new TextEncoder().encode("grove direct-sync probe v1");
const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;

/** Web Crypto takes bytes backed by a plain ArrayBuffer; this copies a view into one. */
const own = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

export async function createDeviceKeys(): Promise<CryptoKeyPair> {
  // The private key is not extractable; only the public half leaves the device.
  return (await crypto.subtle.generateKey(ECDH, false, ["deriveBits"])) as CryptoKeyPair;
}

export async function exportPublicKey(key: CryptoKey): Promise<string> {
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  return Array.from(raw, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function importPublicKey(hex: string): Promise<CryptoKey> {
  const raw = Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16));
  if (raw.length !== 65) throw new Error("not an uncompressed P-256 public key");
  return crypto.subtle.importKey("raw", raw, ECDH, false, []);
}

async function contentKey(privateKey: CryptoKey, publicKey: CryptoKey, salt: Uint8Array): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: publicKey }, privateKey, 256);
  const material = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: own(salt), info: INFO },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function seal(plaintext: Uint8Array, recipientPublicKeyHex: string): Promise<Uint8Array> {
  const recipient = await importPublicKey(recipientPublicKeyHex);
  const ephemeral = (await crypto.subtle.generateKey(ECDH, true, ["deriveBits"])) as CryptoKeyPair;
  const ephemeralRaw = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  const key = await contentKey(ephemeral.privateKey, recipient, ephemeralRaw);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: MAGIC }, key, own(plaintext)));
  const out = new Uint8Array(MAGIC.length + ephemeralRaw.length + iv.length + ciphertext.length);
  out.set(MAGIC, 0);
  out.set(ephemeralRaw, MAGIC.length);
  out.set(iv, MAGIC.length + ephemeralRaw.length);
  out.set(ciphertext, MAGIC.length + ephemeralRaw.length + iv.length);
  return out;
}

/** The plaintext, or null when the file was sealed to another device or has been altered. */
export async function open(sealed: Uint8Array, privateKey: CryptoKey): Promise<Uint8Array | null> {
  if (sealed.length < 4 + 65 + 12 + 16 || MAGIC.some((byte, index) => sealed[index] !== byte)) return null;
  const ephemeralRaw = sealed.slice(4, 69);
  const iv = sealed.slice(69, 81);
  try {
    const ephemeral = await crypto.subtle.importKey("raw", ephemeralRaw, ECDH, false, []);
    const key = await contentKey(privateKey, ephemeral, ephemeralRaw);
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: MAGIC }, key, sealed.slice(81)));
  } catch (error) {
    // AES-GCM authentication fails for a file sealed to another key or altered in transit. That is
    // the expected answer for a carried file, so it is reported as "not mine" rather than thrown.
    if (error instanceof DOMException && error.name === "OperationError") return null;
    throw error;
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", own(bytes)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Which held files the peer lacks, in the order they were listed. */
export function missingFrom(peerHas: Iterable<string>, mine: Iterable<string>): string[] {
  const theirs = new Set(peerHas);
  return [...new Set(mine)].filter((id) => !theirs.has(id));
}
