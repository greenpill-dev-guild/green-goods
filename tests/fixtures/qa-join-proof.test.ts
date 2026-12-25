import { describe, expect, it } from "vitest";
import { toHex } from "viem";
import { buildGardenJoinProofMessage } from "../../packages/shared/src/public-contracts/join-request-auth";
import { matchesJoinProof, type JoinIntent } from "./qa-join-proof";

describe("one scoped review signature", () => {
  const garden = "0x0000000000000000000000000000000000000001",
    account = "0x0000000000000000000000000000000000000002";
  const intent: JoinIntent = {
    action: "decline",
    kind: "garden_membership",
    id: "qa-request",
    revision: 2,
    reason: "Fixture cycle complete",
  };
  const now = 1900000000,
    origin = "https://hub.example";
  const message = buildGardenJoinProofMessage(
    {
      version: 1,
      chainId: 42161,
      gardenAddress: garden,
      accountAddress: account,
      action: "decline",
      nonce: ("0x" + "ab".repeat(32)) as `0x${string}`,
      issuedAt: now,
      expiresAt: now + 300,
      requestId: intent.id,
      expectedRevision: 2,
    },
    { reason: intent.reason, state: "declined" }
  );
  const check = (text: string, at = now) =>
    matchesJoinProof([toHex(text), account], intent, origin, garden, account, 42161, at);
  it("accepts the canonical message during its five-minute window", () =>
    expect(check(message)).toBe(message));
  it.each([
    "qa-request",
    "Expected revision: 2",
    "State: declined",
    "Reason: Fixture cycle complete",
    "Chain ID: 42161",
    "Action: decline",
    garden,
    account,
  ])("refuses a changed %s", (field) =>
    expect(check(message.replace(field, field + "x"))).toBeNull());
  it("refuses expired proofs and appended authority", () => {
    expect(check(message, now + 300)).toBeNull();
    expect(check(message + "\nKind: steward_access")).toBeNull();
  });
});
