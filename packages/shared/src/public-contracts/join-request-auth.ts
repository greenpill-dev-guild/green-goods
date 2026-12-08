import { getAddress } from "viem";
import type {
  GardenJoinProofContent,
  GardenJoinProofEnvelope,
  GardenJoinStewardGrantProof,
} from "./join-requests";

const AUTHORIZATION_PREFIX = "GG-JoinProof ";
const COUNT_AUTHORIZATION_PREFIX = "GG-JoinCount ";
const STEWARD_AUTHORIZATION_PREFIX = "GG-JoinSteward ";

function escapeProofField(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\r/g, "\\r").replace(/\n/g, "\\n");
}

export function buildGardenJoinProofMessage(
  proof: Omit<GardenJoinProofEnvelope, "signature" | "factory" | "factoryData">,
  content: GardenJoinProofContent = {}
): string {
  // A status read reconstructs the original signed create content. A create
  // verifier supplies its actual body, so changing that body still invalidates it.
  if (proof.readSelf && Object.keys(content).length === 0) {
    content = { ...proof.readSelf.content, note: proof.readSelf.content.note ?? null };
  }
  const lines = [
    "Green Goods Garden Join Request",
    "Version: 1",
    `Chain ID: ${proof.chainId}`,
    `Garden: ${proof.gardenAddress.toLowerCase()}`,
    `Account: ${proof.accountAddress.toLowerCase()}`,
    `Action: ${proof.action}`,
    `Nonce: ${proof.nonce.toLowerCase()}`,
    `Issued at: ${proof.issuedAt}`,
    `Expires at: ${proof.expiresAt}`,
  ];
  if (proof.kind) {
    lines.push(`Kind: ${proof.kind}`);
    if (proof.kind === "steward_access") lines.push("Requested role: Steward (Operator)");
  }
  if (proof.readSelf) {
    lines.push("Also authorize: read own join-request status until proof expiry");
    lines.push(`Audience: ${escapeProofField(proof.readSelf.audience)}`);
  }
  if (proof.requestId) lines.push(`Request ID: ${escapeProofField(proof.requestId)}`);
  if (proof.cursor) lines.push(`Cursor: ${escapeProofField(proof.cursor)}`);
  if (proof.expectedRevision !== undefined) {
    lines.push(`Expected revision: ${proof.expectedRevision}`);
  }
  if (content.displayName !== undefined) {
    lines.push(`Display name: ${escapeProofField(content.displayName)}`);
  }
  if (content.note !== undefined) lines.push(`Note: ${escapeProofField(content.note ?? "")}`);
  if (content.reason !== undefined) lines.push(`Reason: ${escapeProofField(content.reason)}`);
  if (content.requestedVia !== undefined) lines.push(`Requested via: ${content.requestedVia}`);
  if (content.state !== undefined) lines.push(`State: ${content.state}`);
  if (content.limit !== undefined) lines.push(`Limit: ${content.limit}`);
  return lines.join("\n");
}

export function encodeGardenJoinAuthorization(proof: GardenJoinProofEnvelope): string {
  const bytes = new TextEncoder().encode(JSON.stringify(proof));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoded = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${AUTHORIZATION_PREFIX}${encoded}`;
}

export function decodeGardenJoinAuthorization(value: string | null | undefined): unknown {
  if (!value?.startsWith(AUTHORIZATION_PREFIX)) return null;
  const encoded = value.slice(AUTHORIZATION_PREFIX.length).replace(/-/g, "+").replace(/_/g, "/");
  const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

export function encodeGardenJoinCountAuthorization(token: string): string {
  return `${COUNT_AUTHORIZATION_PREFIX}${token}`;
}

export function decodeGardenJoinCountAuthorization(
  value: string | null | undefined
): string | null {
  return value?.startsWith(COUNT_AUTHORIZATION_PREFIX)
    ? value.slice(COUNT_AUTHORIZATION_PREFIX.length)
    : null;
}

/**
 * What a steward signs at Hub sign-in, in the Sign-In with Ethereum (EIP-4361) shape, so a wallet
 * that checks the signing site against the domain named here can warn on a lookalike page. The
 * service accepts it only from the origin it names.
 */
export function buildGardenJoinStewardGrantMessage(
  proof: Omit<GardenJoinStewardGrantProof, "signature" | "factory" | "factoryData">
): string {
  return [
    `${new URL(proof.origin).host} wants you to sign in with your Ethereum account:`,
    getAddress(proof.accountAddress),
    "",
    "Green Goods Hub sign-in: read join requests in gardens where this account is a steward, for 30 days.",
    "",
    `URI: ${proof.origin}`,
    "Version: 1",
    `Chain ID: ${proof.chainId}`,
    `Nonce: ${proof.nonce.toLowerCase()}`,
    `Issued At: ${new Date(proof.issuedAt * 1000).toISOString()}`,
    `Expiration Time: ${new Date(proof.expiresAt * 1000).toISOString()}`,
  ].join("\n");
}

export function encodeGardenJoinStewardAuthorization(token: string): string {
  return `${STEWARD_AUTHORIZATION_PREFIX}${token}`;
}

export function decodeGardenJoinStewardAuthorization(
  value: string | null | undefined
): string | null {
  return value?.startsWith(STEWARD_AUTHORIZATION_PREFIX)
    ? value.slice(STEWARD_AUTHORIZATION_PREFIX.length)
    : null;
}
