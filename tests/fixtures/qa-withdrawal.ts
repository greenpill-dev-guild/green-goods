// The only token movement supported by production QA. The private grant pins the individual
// signer and vault. Public deployment records bind the approved vault to the garden and WETH.
import {
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  encodeFunctionData,
  erc20Abi,
  erc4626Abi,
  getAddress,
  isAddressEqual,
  isAddress,
  parseAbi,
  parseEventLogs,
  zeroAddress,
} from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import gardenPool from "../../packages/contracts/deployments/100-aiyeloja-test-pool.json";
import { getCampaignCookieJarPayoutAsset } from "../../packages/shared/src/utils/cookie-jar-campaign";
import { type ApprovedCase, GuardRefusal, WITHDRAWAL_ID } from "./production-qa-guard";

export const WITHDRAWAL_AMOUNT = 1_000_000_000_000n;
export const WITHDRAWAL_FEE_CAP = 20_000_000_000_000n;
export const WITHDRAWAL_HUB = "https://hub.greengoods.app";
export const WITHDRAWAL_PATH = "/community/endowment/vault/withdraw";
export const withdrawalGarden = getAddress(gardenPool.garden);
export const withdrawalAsset = getAddress(
  getCampaignCookieJarPayoutAsset(arbitrum.id, "weth")!.address!
);
const abi = parseAbi([
  "function getVaultForAsset(address garden,address asset) view returns (address)",
  "function isStewardOf(address garden,address account) view returns (bool)",
  "function isOwnerOf(address garden,address account) view returns (bool)",
  "function maxWithdraw(address owner,uint256 maxLoss,address[] strategies) view returns (uint256)",
  "function withdraw(uint256 assets,address receiver,address owner,uint256 maxLoss,address[] strategies) returns (uint256)",
]);
// A zero maximum loss makes the deployed Octant vault revert if it cannot pay the exact amount.

export function withdrawalCall(owner: Address, maxLossBps: 0n | 100n = 0n): Hex {
  return encodeFunctionData({
    abi,
    functionName: "withdraw",
    args: [WITHDRAWAL_AMOUNT, owner, owner, maxLossBps, []],
  });
}

export function approvedWithdrawalVault(approved: ApprovedCase): Address {
  if (
    approved.caseId !== WITHDRAWAL_ID ||
    approved.chainId !== arbitrum.id ||
    approved.origin !== WITHDRAWAL_HUB ||
    approved.signerRole !== "steward" ||
    !isAddress(approved.gardenAddress) ||
    !isAddressEqual(approved.gardenAddress, withdrawalGarden) ||
    approved.maxBroadcasts !== 1 ||
    !/^\d+$/.test(approved.maxFeeWei) ||
    BigInt(approved.maxFeeWei) <= 0n ||
    BigInt(approved.maxFeeWei) > WITHDRAWAL_FEE_CAP ||
    approved.signatures?.length ||
    !approved.withdrawalVault ||
    !isAddress(approved.withdrawalVault) ||
    isAddressEqual(approved.withdrawalVault, zeroAddress)
  ) {
    throw new GuardRefusal(
      "not-approved",
      "ADM-067 needs a single-use production steward grant for the garden WETH vault"
    );
  }
  return getAddress(approved.withdrawalVault);
}

export function withdrawalRoute(url: string, garden: string): boolean {
  try {
    const page = new URL(url);
    const selected = page.searchParams.getAll("gardenId");
    return (
      page.origin === WITHDRAWAL_HUB &&
      page.pathname === WITHDRAWAL_PATH &&
      selected.length === 1 &&
      selected[0].toLowerCase() === garden.toLowerCase()
    );
  } catch {
    return false;
  }
}

export async function registeredWithdrawalVault(client: PublicClient, blockNumber?: bigint) {
  return client.readContract({
    address: getAddress(deployment.octantModule),
    abi,
    functionName: "getVaultForAsset",
    args: [withdrawalGarden, withdrawalAsset],
    blockNumber,
  });
}

export async function checkWithdrawalPosition(
  client: PublicClient,
  vault: Address,
  signer: Address
) {
  if ((await client.getChainId()) !== arbitrum.id)
    throw new GuardRefusal("wrong-chain", "ADM-067 requires Arbitrum One");
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  const [registered, asset, roles, available] = await Promise.all([
    registeredWithdrawalVault(client, blockNumber),
    client.readContract({ address: vault, abi: erc4626Abi, functionName: "asset", blockNumber }),
    Promise.all(
      (["isStewardOf", "isOwnerOf"] as const).map((functionName) =>
        client.readContract({
          address: getAddress(deployment.hatsModule),
          abi,
          functionName,
          args: [withdrawalGarden, signer],
          blockNumber,
        })
      )
    ),
    client.readContract({
      address: vault,
      abi,
      functionName: "maxWithdraw",
      args: [signer, 0n, []],
      blockNumber,
    }),
  ] as const);
  if (!isAddressEqual(registered, vault) || !isAddressEqual(asset, withdrawalAsset))
    throw new GuardRefusal(
      "wrong-target",
      "The approved vault is not the registered garden WETH vault"
    );
  if (!roles.some(Boolean) || available < WITHDRAWAL_AMOUNT)
    throw new GuardRefusal(
      "not-approved",
      "The approved steward needs a withdrawable WETH position"
    );
}

export function verifyWithdrawalReceipt(
  receipt: TransactionReceipt,
  vault: Address,
  owner: Address
) {
  const withdrawals = parseEventLogs({
    abi: erc4626Abi,
    eventName: "Withdraw",
    logs: receipt.logs,
  }).filter((log) => isAddressEqual(log.address, vault));
  const withdrawal = withdrawals[0]?.args;
  if (
    receipt.status !== "success" ||
    !receipt.to ||
    !isAddressEqual(receipt.to, vault) ||
    !isAddressEqual(receipt.from, owner) ||
    receipt.gasUsed * receipt.effectiveGasPrice > WITHDRAWAL_FEE_CAP ||
    withdrawals.length !== 1 ||
    !withdrawal ||
    withdrawal.assets !== WITHDRAWAL_AMOUNT ||
    withdrawal.shares <= 0n ||
    ![withdrawal.sender, withdrawal.owner, withdrawal.receiver].every((address) =>
      isAddressEqual(address, owner)
    )
  ) {
    throw new Error("ADM-067 receipt did not confirm the approved withdrawal");
  }
  const transfers = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs });
  const matches = (token: Address, from: Address, to: Address, value: bigint) =>
    transfers.filter(
      (log) =>
        isAddressEqual(log.address, token) &&
        isAddressEqual(log.args.from, from) &&
        isAddressEqual(log.args.to, to) &&
        log.args.value === value
    ).length === 1;
  if (
    !matches(vault, owner, zeroAddress, withdrawal.shares) ||
    !matches(withdrawalAsset, vault, owner, WITHDRAWAL_AMOUNT)
  )
    throw new Error("ADM-067 receipt did not confirm the share burn and WETH payout to the signer");
}
