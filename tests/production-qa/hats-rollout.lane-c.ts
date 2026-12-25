import { createRequire } from "node:module";
import { resolve } from "node:path";
import {
  BaseError,
  BlockNotFoundError,
  MethodNotFoundRpcError,
  MethodNotSupportedRpcError,
  createPublicClient,
  decodeErrorResult,
  encodeAbiParameters,
  getAddress,
  http,
  keccak256,
  parseAbi,
  toHex,
  zeroAddress,
  zeroHash,
} from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { blocked, expect, identityAddress, profile, test } from "./qa-test";

// The root QA runner has no Shared dependency. Resolve its public subpath in the workspace that owns it.
const requireShared = createRequire(resolve(__dirname, "../../packages/shared/package.json"));
const { getCampaignCookieJarPayoutAsset } = requireShared(
  "@green-goods/shared/utils/cookie-jar-campaign"
);

const rpc = createPublicClient({ chain: arbitrum, transport: http(process.env.TAS_HATS_RPC_URL) });
const abi = parseAbi([
  "function getGardenJar(address garden,address asset) view returns(address)",
  "function hatsJarFactory() view returns(address)",
  "function isFactoryJar(address jar) view returns(bool)",
  "function FAMILY() view returns(bytes32)",
  "function VERSION() view returns(uint256)",
  "function GARDEN() view returns(address)",
  "function CURRENCY() view returns(address)",
  "function isOperator(address actor) view returns(bool)",
  "function isOwner(address actor) view returns(bool)",
  "function policy() view returns(uint256 maxClaimCeiling,uint256 minCooldown,uint256 dailyBudget,address recoveryRecipient)",
  "function setOperationalLimits(uint256 limit,uint256 cooldown)",
  "function maxWithdrawal() view returns(uint256)",
  "function withdrawalInterval() view returns(uint256)",
  "function pendingPolicyHash() view returns(bytes32)",
  "function POLICY_DELAY() view returns(uint256)",
  "function cancelPolicy()",
  "function executePolicy(bytes32 hash)",
  "function proposePolicy((uint256 maxClaimCeiling,uint256 minCooldown,uint256 dailyBudget,address recoveryRecipient) proposal)",
  "function withdraw(uint256 amount,string purpose)",
  "error EnforcedPause()",
  "function pause()",
  "function unpause()",
  "function paused() view returns(bool)",
  "error NotOwner()",
  "error NotOperator()",
  "error InvalidOperationalLimits()",
  "error UnexpectedPolicy()",
  "error PolicyNotReady(uint256 readyAt)",
]);

async function reviewedJar() {
  const pin = process.env.GREEN_GOODS_QA_HATS_REVIEW_BLOCK;
  const steward = identityAddress("steward");
  const gardener = identityAddress("gardener");
  if (!pin || !profile.gardenAddress || !steward || !gardener || profile.chainId !== arbitrum.id)
    blocked(
      "Needs the reviewed Arbitrum rollout block, designated garden and separate QA steward and gardener."
    );
  if (!/^[1-9]\d*$/.test(pin)) throw new Error("Invalid reviewed jar block");
  expect(await rpc.getChainId(), "the reviewed archive is on Arbitrum").toBe(arbitrum.id);
  const blockNumber = BigInt(pin);
  const garden = getAddress(profile.gardenAddress);
  const asset = getAddress(getCampaignCookieJarPayoutAsset(arbitrum.id, "weth")!.address!);
  const registry = { address: getAddress(deployment.cookieJarModule), abi, blockNumber } as const;
  const [jar, factory, block] = await Promise.all([
    rpc.readContract({ ...registry, functionName: "getGardenJar", args: [garden, asset] }),
    rpc.readContract({ ...registry, functionName: "hatsJarFactory" }),
    rpc.getBlock({ blockNumber }),
  ]);
  if (jar === zeroAddress || factory === zeroAddress)
    blocked("The reviewed QA garden needs a registered Hats jar and reviewed factory.");
  expect(
    await rpc.readContract({
      abi,
      blockNumber,
      address: factory,
      functionName: "isFactoryJar",
      args: [jar],
    })
  ).toBe(true);
  const target = { address: jar, abi, blockNumber } as const;
  expect(await rpc.readContract({ ...target, functionName: "FAMILY" })).toBe(
    keccak256(toHex("GREEN_GOODS_GARDEN_COOKIE_JAR"))
  );
  expect(await rpc.readContract({ ...target, functionName: "VERSION" })).toBe(1n);
  expect(getAddress(await rpc.readContract({ ...target, functionName: "GARDEN" }))).toBe(garden);
  expect(getAddress(await rpc.readContract({ ...target, functionName: "CURRENCY" }))).toBe(asset);
  const operator = getAddress(steward);
  const member = getAddress(gardener);
  const [canOperate, memberCanOperate, isOwner, policy] = await Promise.all([
    rpc.readContract({ ...target, functionName: "isOperator", args: [operator] }),
    rpc.readContract({ ...target, functionName: "isOperator", args: [member] }),
    rpc.readContract({ ...target, functionName: "isOwner", args: [operator] }),
    rpc.readContract({ ...target, functionName: "policy" }),
  ]);
  if (!canOperate || memberCanOperate || isOwner)
    blocked(
      "Needs a steward with operator-only authority and a separate gardener without operator authority at the reviewed block."
    );
  return { block, target, operator, member, policy, call: { to: jar, abi } as const };
}

function archiveFailure(error: unknown): never {
  if (!(error instanceof BaseError)) throw error;
  const historyMissing = error.walk(
    (cause) =>
      cause instanceof BlockNotFoundError ||
      (cause instanceof BaseError &&
        /missing trie node|historical state.*(?:not available|unavailable)|state (?:is |has been )?pruned|header not found/i.test(
          cause.details || cause.shortMessage
        ))
  );
  if (historyMissing)
    blocked(
      "Needs an Arbitrum archive RPC retaining state at the reviewed Hats rollout block (TAS_HATS_RPC_URL)."
    );
  if (
    /eth_simulateV1/i.test(error.message) &&
    error.walk(
      (cause) =>
        cause instanceof MethodNotFoundRpcError || cause instanceof MethodNotSupportedRpcError
    )
  )
    blocked(
      "Needs an Arbitrum archive RPC supporting eth_simulateV1 for this unsigned Hats rehearsal (TAS_HATS_RPC_URL)."
    );
  // A viem error can contain the private RPC URL. Keep the failure and its class.
  throw new Error("Arbitrum RPC failed during the unsigned Hats rehearsal (" + error.name + ").");
}

async function simulateLimits() {
  const { block, call, operator, member, policy } = await reviewedJar();
  const [ceiling, cooldown] = policy;
  expect(ceiling).toBeGreaterThan(0n);
  expect(cooldown).toBeGreaterThan(0n);
  const set = { ...call, functionName: "setOperationalLimits" } as const;
  const [result] = await rpc.simulateBlocks({
    blockNumber: block.number,
    blocks: [
      {
        calls: [
          { ...set, account: operator, args: [ceiling, cooldown] as const },
          { ...set, account: member, args: [ceiling, cooldown] as const },
          { ...set, account: operator, args: [ceiling + 1n, cooldown] as const },
          { ...set, account: operator, args: [ceiling, cooldown - 1n] as const },
          { ...call, functionName: "maxWithdrawal" },
          { ...call, functionName: "withdrawalInterval" },
        ],
      },
    ],
  });
  expect(result.calls.map((c) => c.status)).toEqual([
    "success",
    "failure",
    "failure",
    "failure",
    "success",
    "success",
  ]);
  expect(
    result.calls.slice(1, 4).map((c) => decodeErrorResult({ abi, data: c.data }).errorName)
  ).toEqual(["NotOperator", "InvalidOperationalLimits", "InvalidOperationalLimits"]);
  expect(result.calls[4].result).toBe(ceiling);
  expect(result.calls[5].result).toBe(cooldown);
  blocked(
    "Unsigned operational limits verified. Daily spend, role revocation and legacy comparison require the isolated garden jar policy rehearsal."
  );
}

async function simulatePolicy() {
  const { block, target, call, operator, member, policy } = await reviewedJar();
  const address = process.env.GREEN_GOODS_QA_HATS_OWNER;
  if (!address)
    blocked("Needs a named QA owner of the reviewed rollout jar, separate from its steward.");
  const owner = getAddress(address);
  if (!(await rpc.readContract({ ...target, functionName: "isOwner", args: [owner] })))
    blocked("The designated QA owner must wear the owner Hat at this block.");
  if (
    (await rpc.readContract({ ...target, functionName: "paused" })) ||
    (await rpc.readContract({ ...target, functionName: "pendingPolicyHash" })) !== zeroHash
  )
    blocked("Needs a running QA jar without an existing policy proposal.");
  const [maxClaimCeiling, minCooldown, dailyBudget, recoveryRecipient] = policy;
  const proposal = { maxClaimCeiling, minCooldown, dailyBudget, recoveryRecipient };
  const replacement = { ...proposal, dailyBudget: dailyBudget === 1n ? 2n : 1n };
  const digest = (budget: bigint) =>
    keccak256(
      encodeAbiParameters(
        [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "address" }],
        [maxClaimCeiling, minCooldown, budget, recoveryRecipient]
      )
    );
  const oldHash = digest(dailyBudget);
  const nextHash = digest(replacement.dailyBudget);
  const delay = await rpc.readContract({ ...target, functionName: "POLICY_DELAY" });
  expect(delay).toBeGreaterThan(0n);
  const firstTime = block.timestamp + 1n;
  const [prepare, apply] = await rpc.simulateBlocks({
    blockNumber: block.number,
    blocks: [
      {
        blockOverrides: { time: firstTime },
        calls: [
          { ...call, account: owner, functionName: "proposePolicy", args: [proposal] },
          { ...call, account: owner, functionName: "executePolicy", args: [oldHash] },
          { ...call, account: owner, functionName: "cancelPolicy" },
          { ...call, account: owner, functionName: "proposePolicy", args: [replacement] },
          { ...call, functionName: "pendingPolicyHash" },
        ],
      },
      {
        blockOverrides: { time: firstTime + delay },
        calls: [
          { ...call, account: owner, functionName: "executePolicy", args: [oldHash] },
          { ...call, account: owner, functionName: "executePolicy", args: [nextHash] },
          { ...call, functionName: "policy" },
          { ...call, account: operator, functionName: "pause" },
          { ...call, account: operator, functionName: "unpause" },
          { ...call, functionName: "paused" },
          {
            ...call,
            account: member,
            functionName: "withdraw",
            args: [1n, "QA pause check"] as const,
          },
          { ...call, account: owner, functionName: "unpause" },
          { ...call, functionName: "paused" },
        ],
      },
    ],
  });
  expect(prepare.calls.map((c) => c.status)).toEqual([
    "success",
    "failure",
    "success",
    "success",
    "success",
  ]);
  expect(decodeErrorResult({ abi, data: prepare.calls[1].data })).toMatchObject({
    errorName: "PolicyNotReady",
    args: [firstTime + delay],
  });
  expect(prepare.calls[4].result).toBe(nextHash);
  expect(apply.calls.map((c) => c.status)).toEqual([
    "failure",
    "success",
    "success",
    "success",
    "failure",
    "success",
    "failure",
    "success",
    "success",
  ]);
  expect(decodeErrorResult({ abi, data: apply.calls[0].data }).errorName).toBe("UnexpectedPolicy");
  expect(decodeErrorResult({ abi, data: apply.calls[4].data }).errorName).toBe("NotOwner");
  expect(apply.calls[2].result).toEqual([
    maxClaimCeiling,
    minCooldown,
    replacement.dailyBudget,
    recoveryRecipient,
  ]);
  expect(apply.calls.at(5)?.result).toBe(true);
  const deniedClaim = apply.calls.at(6);
  if (!deniedClaim) throw new Error("Missing paused claim result");
  expect(decodeErrorResult({ abi, data: deniedClaim.data }).errorName).toBe("EnforcedPause");
  expect(apply.calls.at(8)?.result).toBe(false);
  blocked(
    "Unsigned policy succession and pause verified. Fixed-destination recovery requires the isolated jar recovery rehearsal."
  );
}

test("ROLL-005 Simulate the steward and gardener operational limit boundaries at the reviewed block", () =>
  simulateLimits().catch(archiveFailure));

test("ROLL-006 Simulate replacement policy, notice period and separate pause authority", () =>
  simulatePolicy().catch(archiveFailure));
