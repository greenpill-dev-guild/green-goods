import { CID } from "multiformats/cid";
import { code as rawCodec } from "multiformats/codecs/raw";
import { create } from "multiformats/hashes/digest";
import { sha256 } from "viem";

/** Pinata's small JSON files use a single raw SHA-256 block. */
export function rawCommitmentMetadataCid(bytes: Uint8Array): string {
  return CID.createV1(rawCodec, create(0x12, sha256(bytes, "bytes"))).toString();
}
