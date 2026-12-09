import { CID } from "multiformats/cid";
import { sha256 } from "viem";

/** Pinata's small JSON files use a single raw SHA-256 block. */
export function rawCommitmentMetadataCid(bytes: Uint8Array): string {
  // The header encodes CIDv1, raw, SHA-256, and a 32-byte digest.
  return CID.decode(Uint8Array.of(0x01, 0x55, 0x12, 0x20, ...sha256(bytes, "bytes"))).toString();
}
