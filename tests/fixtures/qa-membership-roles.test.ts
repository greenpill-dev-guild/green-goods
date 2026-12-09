import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  hasCommitmentRole,
  requireCurrentGrant,
  requireExistingProtocolHat,
  restoringChanges,
  type RoleSnapshot,
} from "../production-qa/qa-membership";

const reader = vi.hoisted(() => ({
  getBlockNumber: vi.fn(),
  readContract: vi.fn(),
  getContractEvents: vi.fn(),
}));
vi.mock("viem", async (original) => ({
  ...(await original<typeof import("viem")>()),
  createPublicClient: () => reader,
}));
vi.mock("../production-qa/qa-test", () => ({
  blocked: (reason: string) => {
    throw new Error(reason);
  },
  expect,
  identityAddress: (role: string) =>
    role === "gardener"
      ? "0x0000000000000000000000000000000000000001"
      : "0x0000000000000000000000000000000000000002",
  profile: {
    chainId: 42161,
    gardenName: "Fixture",
    gardenAddress: "0x0000000000000000000000000000000000000003",
  },
}));

const account = "0x0000000000000000000000000000000000000001";
const original = "0xab";
function event(transactionHash: string, logIndex: number, eventName = "RoleGranted", role = 0) {
  return { transactionHash, logIndex, eventName, blockNumber: 10n, args: { role } };
}

describe("membership role restoration", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    reader.getBlockNumber.mockResolvedValue(10n);
  });
  it("accepts the original grant when only another role changed afterwards", async () => {
    reader.getContractEvents
      .mockResolvedValueOnce([event(original, 1), event("0xcd", 3, "RoleGranted", 2)])
      .mockResolvedValueOnce([]);
    await expect(requireCurrentGrant(account, 0, original, 10n)).resolves.toBeUndefined();
  });
  it("refuses a grant that was removed later in the same block", async () => {
    reader.getContractEvents
      .mockResolvedValueOnce([event(original, 1)])
      .mockResolvedValueOnce([event("0xde", 2, "RoleRevoked")]);
    await expect(requireCurrentGrant(account, 0, original, 10n)).rejects.toThrow(
      /later role changes/
    );
  });
  it("preserves a replacement grant after removal", async () => {
    reader.getContractEvents
      .mockResolvedValueOnce([event(original, 1), event("0xcd", 3)])
      .mockResolvedValueOnce([event("0xde", 2, "RoleRevoked")]);
    await expect(requireCurrentGrant(account, 0, original, 10n)).rejects.toThrow(
      /later role changes/
    );
  });
  it.each([
    "isGardenerOf",
    "isEvaluatorOf",
    "isOperatorOf",
    "isOwnerOf",
    "isFunderOf",
    "isCommunityOf",
  ])("detects pre-join eligibility through %s", async (held) => {
    reader.readContract.mockImplementation(
      ({ functionName, blockNumber }) => functionName === held && blockNumber === 9n
    );
    expect(await hasCommitmentRole(account, 9n)).toBe(true);
  });
  it("refuses a garden grant that would add a protocol-wide hat", async () => {
    reader.readContract
      .mockResolvedValueOnce(42n)
      .mockResolvedValueOnce(account)
      .mockResolvedValueOnce(false);
    await expect(requireExistingProtocolHat(account)).rejects.toThrow(/protocol Gardener hat/);
  });
  it("accepts an existing protocol hat", async () => {
    reader.readContract
      .mockResolvedValueOnce(42n)
      .mockResolvedValueOnce(account)
      .mockResolvedValueOnce(true);
    await expect(requireExistingProtocolHat(account)).resolves.toBeUndefined();
  });
  it("skips the ownership read when the protocol hat is disabled", async () => {
    reader.readContract.mockResolvedValueOnce(0n);
    await expect(requireExistingProtocolHat(account)).resolves.toBeUndefined();
    expect(reader.readContract).toHaveBeenCalledTimes(1);
  });
  it("allows the clean join baseline when none of the six hats is held", async () => {
    reader.readContract.mockResolvedValue(false);
    expect(await hasCommitmentRole(account, 9n)).toBe(false);
  });
});

describe("returning QA accounts to their starting roles", () => {
  const start: RoleSnapshot = {
    steward: ["Gardener", "Evaluator", "Steward"],
    gardener: ["Gardener"],
    evaluator: [],
  };
  it("changes nothing when every account holds its starting roles", () => {
    expect(restoringChanges(start, start, { gardener: ["Gardener"] })).toEqual({
      grant: [],
      revoke: [],
      outside: [],
    });
  });
  it("grants a lost role back and removes a gained one within the scope", () => {
    const now = { ...start, gardener: ["Community" as const] };
    expect(restoringChanges(start, now, { gardener: ["Gardener", "Community"] })).toEqual({
      grant: [{ account: "gardener", role: "Gardener" }],
      revoke: [{ account: "gardener", role: "Community" }],
      outside: [],
    });
  });
  it("leaves a change outside the scope for the end check", () => {
    const now = { ...start, gardener: [], evaluator: ["Gardener" as const] };
    expect(restoringChanges(start, now, { gardener: ["Gardener"] })).toEqual({
      grant: [{ account: "gardener", role: "Gardener" }],
      revoke: [],
      outside: [{ account: "evaluator", role: "Gardener" }],
    });
  });
  it("never removes a starting role the account still holds", () => {
    const now = { ...start, evaluator: ["Gardener" as const] };
    expect(
      restoringChanges(start, now, { gardener: ["Gardener"], evaluator: ["Gardener"] })
    ).toEqual({ grant: [], revoke: [{ account: "evaluator", role: "Gardener" }], outside: [] });
  });
});
