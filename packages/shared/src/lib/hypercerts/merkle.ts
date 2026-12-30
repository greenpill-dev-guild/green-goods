import { parseAllowListEntriesToMerkleTree } from "@hypercerts-org/sdk";
import { type Address, getAddress, type Hex, isAddress } from "viem";

import type { AllowlistEntry } from "../../types/hypercerts";

type SDKMerkleTree = ReturnType<typeof parseAllowListEntriesToMerkleTree>;

interface MerkleLeaf {
  address: Address;
  units: bigint;
}

interface MerkleTree {
  tree: SDKMerkleTree;
  root: Hex;
  leaves: MerkleLeaf[];
}

function normalizeEntry(entry: AllowlistEntry): AllowlistEntry {
  if (!isAddress(entry.address)) {
    throw new Error(`Invalid allowlist address: ${entry.address}`);
  }

  return {
    ...entry,
    address: getAddress(entry.address),
  };
}

/**
 * Generates a Merkle tree using @hypercerts-org/sdk utilities (OpenZeppelin StandardMerkleTree).
 */
export function generateMerkleTree(entries: AllowlistEntry[]): MerkleTree {
  if (!entries.length) {
    throw new Error("Allowlist cannot be empty");
  }

  const normalized = entries.map(normalizeEntry);
  const tree = parseAllowListEntriesToMerkleTree(normalized);

  return {
    tree,
    root: tree.root as Hex,
    leaves: normalized.map((entry) => ({ address: entry.address, units: entry.units })),
  };
}
