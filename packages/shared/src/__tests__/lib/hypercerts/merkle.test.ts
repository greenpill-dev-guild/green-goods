// @shared-graph isolate: @hypercerts-org/sdk sets BigInt.prototype.toJSON when it loads.
import { describe, it, expect } from "vitest";
import {
  generateMerkleTree,
} from "../../../lib/hypercerts/merkle";
import type { AllowlistEntry } from "../../../types/hypercerts";

const VALID_ADDRESS_1 = "0x0000000000000000000000000000000000000001" as const;
const VALID_ADDRESS_2 = "0x0000000000000000000000000000000000000002" as const;
const VALID_ADDRESS_3 = "0x0000000000000000000000000000000000000003" as const;
const CHECKSUM_ADDRESS = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045" as const; // Vitalik.eth

function createEntry(
  address: `0x${string}`,
  units: bigint,
  label?: string
): AllowlistEntry {
  return { address, units, label };
}

describe("generateMerkleTree", () => {
  it("throws for empty entries array", () => {
    expect(() => generateMerkleTree([])).toThrow("Allowlist cannot be empty");
  });

  it("generates tree for single entry", () => {
    const entries = [createEntry(VALID_ADDRESS_1, 1000n)];
    const result = generateMerkleTree(entries);

    expect(result.root).toBeDefined();
    expect(result.root).toMatch(/^0x[a-fA-F0-9]{64}$/);
    expect(result.leaves).toHaveLength(1);
    expect(result.tree).toBeDefined();
  });

  it("generates tree for multiple entries", () => {
    const entries = [
      createEntry(VALID_ADDRESS_1, 500n),
      createEntry(VALID_ADDRESS_2, 300n),
      createEntry(VALID_ADDRESS_3, 200n),
    ];
    const result = generateMerkleTree(entries);

    expect(result.root).toBeDefined();
    expect(result.leaves).toHaveLength(3);
    expect(result.leaves[0].address).toBe(VALID_ADDRESS_1);
    expect(result.leaves[0].units).toBe(500n);
  });

  it("normalizes addresses to checksum format", () => {
    const lowercaseAddress =
      "0xd8da6bf26964af9d7eed9e03e53415d37aa96045" as `0x${string}`;
    const entries = [createEntry(lowercaseAddress, 1000n)];
    const result = generateMerkleTree(entries);

    expect(result.leaves[0].address).toBe(CHECKSUM_ADDRESS);
  });

  it("throws for invalid address format", () => {
    const invalidAddress = "0xinvalid" as `0x${string}`;
    const entries = [createEntry(invalidAddress, 1000n)];

    expect(() => generateMerkleTree(entries)).toThrow();
  });

  it("produces consistent root for same entries", () => {
    const entries = [
      createEntry(VALID_ADDRESS_1, 500n),
      createEntry(VALID_ADDRESS_2, 500n),
    ];

    const tree1 = generateMerkleTree(entries);
    const tree2 = generateMerkleTree(entries);

    expect(tree1.root).toBe(tree2.root);
  });

  it("produces different root for different entries", () => {
    const entries1 = [
      createEntry(VALID_ADDRESS_1, 500n),
      createEntry(VALID_ADDRESS_2, 500n),
    ];
    const entries2 = [
      createEntry(VALID_ADDRESS_1, 600n),
      createEntry(VALID_ADDRESS_2, 400n),
    ];

    const tree1 = generateMerkleTree(entries1);
    const tree2 = generateMerkleTree(entries2);

    expect(tree1.root).not.toBe(tree2.root);
  });

  it("preserves entry order in leaves", () => {
    const entries = [
      createEntry(VALID_ADDRESS_3, 100n),
      createEntry(VALID_ADDRESS_1, 200n),
      createEntry(VALID_ADDRESS_2, 300n),
    ];
    const result = generateMerkleTree(entries);

    expect(result.leaves[0].address).toBe(VALID_ADDRESS_3);
    expect(result.leaves[1].address).toBe(VALID_ADDRESS_1);
    expect(result.leaves[2].address).toBe(VALID_ADDRESS_2);
  });

  it("holds every entry at its checksummed address and its units", () => {
    const entries = [
      createEntry(CHECKSUM_ADDRESS.toLowerCase() as `0x${string}`, 100n),
      createEntry(VALID_ADDRESS_2, 200n),
      createEntry(VALID_ADDRESS_3, 300n),
    ];
    const { tree, root } = generateMerkleTree(entries);

    expect(root).toBe(tree.root);
    for (const [address, units] of [
      [CHECKSUM_ADDRESS, 100n],
      [VALID_ADDRESS_2, 200n],
      [VALID_ADDRESS_3, 300n],
    ] as const) {
      expect(tree.verify([address, units], tree.getProof([address, units]))).toBe(true);
    }
    expect(() => tree.getProof([VALID_ADDRESS_2, 201n])).toThrow();
  });

  it("holds every entry of a long allowlist", () => {
    const entries = Array.from({ length: 100 }, (_, i) =>
      createEntry(`0x${String(i + 1).padStart(40, "0")}` as `0x${string}`, BigInt(1000 * (i + 1)))
    );
    const { tree, leaves } = generateMerkleTree(entries);

    expect(leaves).toHaveLength(100);
    expect(
      entries.every(({ address, units }) =>
        tree.verify([address, units], tree.getProof([address, units]))
      )
    ).toBe(true);
  });
});
