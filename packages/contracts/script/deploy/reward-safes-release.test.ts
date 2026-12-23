// TEST-QUALITY: allow-small-test-file - no existing test covers the reward Safe release; its manifest rules, its factory call and its record merge are three separate subjects, and the fork rehearsal (test/fork/ArbitrumRewardSafe.t.sol) proves the deployed result.
import { readFileSync } from "node:fs";
import path from "node:path";
import { AbiCoder, Interface, ZeroAddress } from "ethers";
import { describe, expect, it } from "vitest";
import {
  assertNoRecordedShares,
  assertPlanInManifest,
  HSG,
  inspectRewardSafeManifest,
  isUnknownCommitment,
  mergeRewardSafeRecord,
  openRequestsFrom,
  type RewardSafeEntry,
  rewardSafeCall,
  REWARD_SHARE_PAID,
  rewardSafeReplacements,
  retiringSafes,
} from "./reward-safes-release";

const TECH_AND_SUN = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3";
const OWNER_HAT = 2480315916136414910792148560245724935181348720173456052029169193713664n;
const STEWARD_HAT = 2480315916136414910793610061883055838099552405006172335048825126256640n;
const manifest = () => JSON.parse(readFileSync(path.join(__dirname, "../../config/reward-safes-release.json"), "utf8"));

describe("garden reward Safe release", () => {
  it("plans only checksummed Arbitrum gardens, each named once", () => {
    expect(inspectRewardSafeManifest(manifest()).gardens.length).toBeGreaterThan(0);
    const broken = [
      (m: any) => (m.chainId = 42220),
      (m: any) => (m.gardens[0].garden = m.gardens[0].garden.toLowerCase()),
      (m: any) => m.gardens.push({ ...m.gardens[0], tokenId: 99 }),
      (m: any) => m.gardens.push({ ...m.gardens[0], garden: "0x0000000000000000000000000000000000000Ab1" }),
      (m: any) => (m.ownerHat = "1"),
    ];
    for (const breakIt of broken) {
      const m = manifest();
      breakIt(m);
      expect(() => inspectRewardSafeManifest(m)).toThrow();
    }
    // Verify records only what the committed manifest names, under its release and deployer.
    const committed = inspectRewardSafeManifest(manifest());
    const plan = { releaseId: committed.releaseId, deployer: committed.deployer, calls: committed.gardens };
    expect(() => assertPlanInManifest(plan, committed)).not.toThrow();
    expect(() => assertPlanInManifest({ ...plan, releaseId: "another-release" }, committed)).toThrow();
    expect(() =>
      assertPlanInManifest(
        { ...plan, calls: [{ tokenId: 99, garden: "0x0000000000000000000000000000000000000Ab1" }] },
        committed,
      ),
    ).toThrow(/not in the committed manifest/);
  });

  it("asks the factory for a locked gate over the steward hat that always pays on one steward's signature", () => {
    const call = rewardSafeCall(2, TECH_AND_SUN, OWNER_HAT, STEWARD_HAT);
    const [masterCopy, initializer, saltNonce] = new Interface([
      "function deployModule(address,bytes,uint256)",
    ]).decodeFunctionData("deployModule", call.data);
    expect(masterCopy).toBe(HSG.implementation);
    expect(String(saltNonce)).toBe(call.saltNonce);
    const [params] = new Interface(["function setUp(bytes)"]).decodeFunctionData("setUp", initializer);
    const [setup] = AbiCoder.defaultAbiCoder().decode(
      ["tuple(uint256,uint256[],address,tuple(uint8,uint120,uint120),bool,bool,address,address,address[])"],
      params,
    );
    expect(setup.toArray({ deep: true } as never)).toEqual([
      OWNER_HAT,
      [STEWARD_HAT],
      ZeroAddress,
      // ABSOLUTE, at least one and target one: however many stewards hold seats, one signs alone.
      [0n, 1n, 1n],
      true,
      true,
      HSG.implementation,
      ZeroAddress,
      [],
    ]);
    // test/fork/ArbitrumRewardSafe.t.sol computes the same address and deploys by the same formula through the live factory.
    expect(call.gate).toBe("0xcf302D11027445826c04bde5f98D15294e81a63B");
    expect(
      rewardSafeCall(5, "0xbcCE994513615988690aBCA373B1368218E4957C", OWNER_HAT + 1n, STEWARD_HAT + 1n).gate,
    ).not.toBe(call.gate);
  });

  it("adds a garden's Safe once and never changes or shares it unless asked to replace it", () => {
    const record = { schemaVersion: 2, chainId: 42161, description: "kept", safes: [entry(5, "5")] };
    const merged = mergeRewardSafeRecord(record, [entry(2, "2"), entry(5, "5")]);
    expect(merged.description).toBe("kept");
    expect((merged.safes as RewardSafeEntry[]).map((row) => row.tokenId)).toEqual([2, 5]);
    expect(merged).not.toHaveProperty("retired");
    expect(() => mergeRewardSafeRecord(record, [{ ...entry(5, "5"), signerHat: "8" }])).toThrow(/different/);
    expect(() => mergeRewardSafeRecord(record, [{ ...entry(2, "2"), safe: entry(5, "5").safe }])).toThrow(/share/);
    expect(() => mergeRewardSafeRecord(record, [{ ...entry(2, "2"), garden: entry(5, "5").gate }])).toThrow(/share/);
    expect(() => mergeRewardSafeRecord({ ...record, schemaVersion: 1 }, [])).toThrow(/Unexpected/);
    expect(() => mergeRewardSafeRecord({ ...record, retired: {} }, [])).toThrow(/Unexpected/);
  });

  it("replaces a garden's Safe by retiring its old row, keeping one current row per garden", () => {
    const record = { schemaVersion: 2, chainId: 42161, safes: [entry(2, "2"), entry(5, "5")] };
    const next = { ...entry(5, "5"), safe: `0x${"57".repeat(20)}`, gate: `0x${"58".repeat(20)}` };
    expect(rewardSafeReplacements(record, [entry(2, "2"), next])).toEqual([entry(5, "5")]);
    const merged = mergeRewardSafeRecord(record, [entry(2, "2"), next], { replace: true });
    expect(merged.safes).toEqual([entry(2, "2"), next]);
    expect(merged.retired).toEqual([entry(5, "5")]);
    // Verifying the same release again changes nothing.
    expect(mergeRewardSafeRecord(merged, [next], { replace: true })).toEqual(merged);
    // A retired Safe or gate never comes back, for its garden or another.
    expect(() => mergeRewardSafeRecord(merged, [entry(5, "5")], { replace: true })).toThrow(/share/);
    expect(() =>
      mergeRewardSafeRecord(merged, [{ ...entry(7, "7"), gate: entry(5, "5").gate }], { replace: true }),
    ).toThrow(/share/);
    // A replacement keeps its garden's token id.
    expect(() => mergeRewardSafeRecord(record, [{ ...next, tokenId: 6 }], { replace: true })).toThrow(/token id/);
  });
});

describe("retiring a reward Safe", () => {
  const PAYER = { address: "0xEd1244F2c65f5Ddd052912Dd3F6E52A7f22F2829", deployBlock: 100 };
  const OLD_SAFE = "0xc7F6896E9459AE0131CD2b32bEbbBaBd2aA65F17";
  const paid = (recipient: string, payer: string) => {
    const event = REWARD_SHARE_PAID.getEvent("RewardSharePaid")!;
    const { data, topics } = REWARD_SHARE_PAID.encodeEventLog(event, [
      `0x${"ab".repeat(32)}`,
      19,
      recipient,
      payer,
      "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
      5_000_000,
      42161,
      "0x6BB5b0fd70b6771B0E955Fef37f8Bd2ce911470a",
    ]);
    return { data, topics };
  };
  /** An RPC that refuses spans wider than `limit` blocks and returns `logs` from the one holding `at`. */
  const provider = (logs: ReturnType<typeof paid>[], limit = Number.POSITIVE_INFINITY, at = 150) => {
    const spans: Array<[number, number]> = [];
    return {
      spans,
      getBlockNumber: async () => 200_000,
      getLogs: async ({ fromBlock, toBlock }: { fromBlock: number; toBlock: number }) => {
        if (toBlock - fromBlock > limit) throw new Error("block range too large");
        spans.push([fromBlock, toBlock]);
        return at >= fromBlock && at <= toBlock ? logs : [];
      },
    } as never as Parameters<typeof assertNoRecordedShares>[0] & { spans: Array<[number, number]> };
  };

  it("refuses a Safe the payer recorded receiving or paying a share, and passes one it never named", async () => {
    const someone = "0x0000000000000000000000000000000000007001";
    await expect(assertNoRecordedShares(provider([paid(OLD_SAFE, someone)]), [OLD_SAFE], PAYER)).rejects.toThrow(
      /can't be retired/,
    );
    await expect(assertNoRecordedShares(provider([paid(someone, OLD_SAFE)]), [OLD_SAFE], PAYER)).rejects.toThrow(
      /can't be retired/,
    );
    await expect(
      assertNoRecordedShares(
        provider([paid(someone, "0x0000000000000000000000000000000000007002")]),
        [OLD_SAFE],
        PAYER,
      ),
    ).resolves.toBeUndefined();
  });

  it("rechecks a garden's already-retired Safes on every run, with the one a new gate replaces", () => {
    const merged = mergeRewardSafeRecord(
      { schemaVersion: 2, chainId: 42161, safes: [entry(2, "2"), entry(5, "5")] },
      [{ ...entry(5, "5"), safe: `0x${"57".repeat(20)}`, gate: `0x${"58".repeat(20)}` }],
      { replace: true },
    );
    // Verifying the same release again replaces nothing, but its retired Safe is still checked.
    expect(retiringSafes(merged, [{ garden: entry(5, "5").garden, gate: `0x${"58".repeat(20)}` }])).toEqual([
      entry(5, "5").safe,
    ]);
    expect(retiringSafes(merged, [{ garden: entry(2, "2").garden, gate: `0x${"29".repeat(20)}` }])).toEqual([
      entry(2, "2").safe,
    ]);
    expect(retiringSafes(merged, [entry(2, "2")])).toEqual([]);
  });

  it("refuses while an unpaid, live USDC Request still pays from the Safe", () => {
    const request = { id: 7n, state: 5, rail: 1, source: OLD_SAFE, paid: false };
    expect(openRequestsFrom([request], [OLD_SAFE.toLowerCase()]).map((c) => c.id)).toEqual([7n]);
    for (const settled of [
      { ...request, paid: true },
      { ...request, state: 6 },
      { ...request, state: 7 },
      { ...request, rail: 2 },
      { ...request, source: "0x0000000000000000000000000000000000007001" },
    ])
      expect(openRequestsFrom([settled], [OLD_SAFE])).toEqual([]);
  });

  it("ends the commitment list only on the module's UnknownCommitment for that id", () => {
    const unknown = (id: bigint) => `0x0706b0e3${id.toString(16).padStart(64, "0")}`;
    expect(isUnknownCommitment({ code: "CALL_EXCEPTION", data: unknown(151n) }, 151n)).toBe(true);
    // Another id's revert, a revert with no data, and other errors are failed reads.
    expect(isUnknownCommitment({ code: "CALL_EXCEPTION", data: unknown(150n) }, 151n)).toBe(false);
    expect(isUnknownCommitment({ code: "CALL_EXCEPTION", data: null }, 151n)).toBe(false);
    expect(isUnknownCommitment({ code: "CALL_EXCEPTION", data: "0x" }, 151n)).toBe(false);
    expect(isUnknownCommitment(new Error("timeout"), 151n)).toBe(false);
  });

  it("reads every block from the payer's deployment, halving a span the RPC refuses", async () => {
    const narrow = provider([], 60_000);
    await assertNoRecordedShares(narrow, [OLD_SAFE], PAYER);
    expect(narrow.spans[0]![0]).toBe(100);
    expect(narrow.spans.at(-1)![1]).toBe(200_000);
    for (let i = 1; i < narrow.spans.length; i++) expect(narrow.spans[i]![0]).toBe(narrow.spans[i - 1]![1] + 1);
    await expect(assertNoRecordedShares(provider([], 5_000), [OLD_SAFE], PAYER)).rejects.toThrow(/range/);
  });
});

function entry(tokenId: number, digit: string): RewardSafeEntry {
  return {
    tokenId,
    garden: `0x${digit.repeat(40)}`,
    safe: `0x${`${digit}1`.repeat(20)}`,
    gate: `0x${`${digit}3`.repeat(20)}`,
    signerHat: "7",
  };
}
