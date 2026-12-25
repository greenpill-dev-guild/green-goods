import {
  createPublicClient,
  erc20Abi,
  getAddress,
  http,
  keccak256,
  parseAbi,
  parseEventLogs,
  toBytes,
  zeroAddress,
} from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { getCampaignCookieJarPayoutAsset } from "../../packages/shared/src/utils/cookie-jar-campaign";
import { blocked, expect, identityAddress, profile, test } from "./qa-test";

// Each case starts at its own real Arbitrum block. Funding exists only inside
// eth_simulateV1. The QA wallet is never loaded and no account signs a call.
const client = createPublicClient({ chain: arbitrum, transport: http() });
const abi = parseAbi([
  "function getGardenJar(address garden,address asset) view returns(address)",
  "function GARDEN() view returns(address)",
  "function CURRENCY() view returns(address)",
  "function HATS() view returns(address)",
  "function GARDENER_HAT() view returns(uint256)",
  "function isWearerOfHat(address,uint256) view returns(bool)",
  "function paused() view returns(bool)",
  "function maxWithdrawal() view returns(uint256)",
  "function withdrawalInterval() view returns(uint256)",
  "function lastWithdrawalTime(address) view returns(uint256)",
  "function currencyHeldByJar() view returns(uint256)",
  "function deposit() payable",
  "function deposit(uint256 amount)",
  "function withdraw(uint256 amount,string purpose)",
  "event Deposited(address indexed funder,address indexed asset,uint256 amount)",
  "event Claimed(address indexed gardener,address indexed asset,uint256 amount,bytes32 purposeHash)",
]);
const amount = 1_000_000_000_000n;
const asset = getAddress(getCampaignCookieJarPayoutAsset(arbitrum.id, "weth")!.address!);

async function gardenJar(role: "steward" | "gardener") {
  const identity = identityAddress(role);
  if (!profile.gardenAddress || !identity || profile.chainId !== arbitrum.id)
    blocked("The private Arbitrum profile must name the garden and QA " + role);
  const garden = getAddress(profile.gardenAddress);
  const account = getAddress(identity);
  expect(await client.getChainId()).toBe(arbitrum.id);
  const block = await client.getBlock();
  const at = { abi, blockNumber: block.number } as const;
  const jar = await client.readContract({
    ...at,
    address: getAddress(deployment.cookieJarModule),
    functionName: "getGardenJar",
    args: [garden, asset],
  });
  if (jar === zeroAddress) blocked("No registered garden WETH jar");
  const target = { ...at, address: jar };
  const [actualGarden, currency, paused, balance] = await Promise.all([
    client.readContract({ ...target, functionName: "GARDEN" }),
    client.readContract({ ...target, functionName: "CURRENCY" }),
    client.readContract({ ...target, functionName: "paused" }),
    client.readContract({ ...target, functionName: "currencyHeldByJar" }),
  ]);
  expect(getAddress(actualGarden)).toBe(garden);
  expect(getAddress(currency)).toBe(asset);
  if (paused) blocked("The garden WETH jar is paused");
  if ((await client.getBalance({ address: account, blockNumber: block.number })) < amount)
    blocked("The QA wallet cannot wrap the simulated deposit at this block");
  const fund = [
    { account, to: asset, abi, functionName: "deposit", args: [], value: amount },
    { account, to: asset, abi: erc20Abi, functionName: "approve", args: [jar, amount] },
    { account, to: jar, abi, functionName: "deposit", args: [amount] },
    { to: jar, abi, functionName: "currencyHeldByJar" },
  ] as const;
  return { account, jar, block, balance, fund, target };
}

test("ADM-070 Credit the steward's exact deposit to the registered WETH payouts jar (unsigned rehearsal)", async () => {
  const { account, jar, block, balance, fund } = await gardenJar("steward");
  const [sim] = await client.simulateBlocks({
    blockNumber: block.number,
    blocks: [{ calls: fund }],
  });
  expect(sim.calls.map((c) => c.status)).toEqual(["success", "success", "success", "success"]);
  const deposited = parseEventLogs({ abi, eventName: "Deposited", logs: sim.calls[2].logs ?? [] });
  expect(deposited).toHaveLength(1);
  expect(getAddress(deposited[0].address)).toBe(jar);
  expect(deposited[0].args).toEqual({ funder: account, asset, amount });
  expect(sim.calls[3].result).toBe(balance + amount);
  await test.info().attach("Unsigned deposit", {
    body: JSON.stringify({ block: String(block.number), credited: String(amount) }),
  });
  blocked(
    "Unsigned deposit verified. The Hub wallet approval, rejection/retry, legacy passkey and live deposit remain outstanding."
  );
});

test("PWA-028 Reconcile a gardener's simulated jar claim with its own WETH balance", async () => {
  const { account, jar, block, balance, fund, target } = await gardenJar("gardener");
  const [hats, hat, limit, last, interval] = await Promise.all([
    client.readContract({ ...target, functionName: "HATS" }),
    client.readContract({ ...target, functionName: "GARDENER_HAT" }),
    client.readContract({ ...target, functionName: "maxWithdrawal" }),
    client.readContract({ ...target, functionName: "lastWithdrawalTime", args: [account] }),
    client.readContract({ ...target, functionName: "withdrawalInterval" }),
  ]);
  if (
    !(await client.readContract({
      ...target,
      address: hats,
      functionName: "isWearerOfHat",
      args: [account, hat],
    }))
  )
    blocked("The QA gardener does not wear this jar's gardener hat");
  if (limit === 0n || (last > 0n && last + interval > block.timestamp))
    blocked("The gardener cannot claim at this block due to its limit or cooldown");
  const credited = balance + amount;
  const max = credited < limit ? credited : limit;
  const purpose = "QA unsigned wallet claim";
  const wallet = { to: asset, abi: erc20Abi, functionName: "balanceOf", args: [account] } as const;
  const [sim] = await client.simulateBlocks({
    blockNumber: block.number,
    blocks: [
      {
        calls: [
          ...fund,
          wallet,
          { account, to: jar, abi, functionName: "withdraw", args: [max, purpose] },
          wallet,
          { to: jar, abi, functionName: "currencyHeldByJar" },
        ],
      },
    ],
  });
  expect(sim.calls.every((c) => c.status === "success")).toBe(true);
  expect(sim.calls[3].result).toBe(credited);
  const before = sim.calls[4].result;
  expect(before).toBeDefined();
  expect(sim.calls[6].result).toBe(before! + max);
  expect(sim.calls[7].result).toBe(credited - max);
  const claims = parseEventLogs({ abi, eventName: "Claimed", logs: sim.calls[5].logs ?? [] });
  expect(claims).toHaveLength(1);
  expect(getAddress(claims[0].address)).toBe(jar);
  expect(claims[0].args).toEqual({
    gardener: account,
    asset,
    amount: max,
    purposeHash: keccak256(toBytes(purpose)),
  });
  await test.info().attach("Unsigned funded claim", {
    body: JSON.stringify({ block: String(block.number), claimed: String(max) }),
  });
  blocked(
    "Simulated Max claim and payout verified. The Wallet drawer's purpose validation and live receipt remain outstanding."
  );
});
