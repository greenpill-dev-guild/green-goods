import type { HypercertAttestation } from "../../types/hypercerts";

export function createMockAttestation(
  overrides: Partial<HypercertAttestation> = {}
): HypercertAttestation {
  return {
    id: `attestation-${Math.random().toString(36).slice(2)}`,
    workUid: `work-${Math.random().toString(36).slice(2)}`,
    gardenId: "garden-1",
    title: "Test Work",
    workScope: ["gardening"],
    gardenerAddress: "0x0000000000000000000000000000000000000001",
    mediaUrls: [],
    createdAt: 1704067200, // 2024-01-01
    approvedAt: 1704153600, // 2024-01-02
    ...overrides,
  };
}
