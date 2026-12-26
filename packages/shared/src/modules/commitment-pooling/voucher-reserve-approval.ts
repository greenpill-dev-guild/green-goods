/**
 * The reserve Safe's own approve for the reward adapter (PRD-1671): the allowance limit the card
 * shows, decoded from the Safe's transaction, never an `Approval` event's value, which a spend can
 * emit too. Read from Gnosis logs, newest first, within a bound, and cached by the newest log.
 *
 * @module modules/commitment-pooling/voucher-reserve-approval
 */

import { compareAddresses } from "../../utils/blockchain/address";
import { getPublicClient } from "@wagmi/core";
import { decodeFunctionData, erc20Abi, type Hex, parseAbi, parseAbiItem } from "viem";
import { getWagmiConfig } from "../../config/wallet-config";
import type { Address } from "../../types/domain";

const APPROVAL = parseAbiItem(
  "event Approval(address indexed owner, address indexed spender, uint256 value)"
);

const SAFE_EXEC = parseAbi([
  "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures)",
]);

/** The `approve(spender, amount)` in a call to the token, or null when it is something else. */
function approvedAmount(data: Hex, spender: Address): bigint | null {
  try {
    const call = decodeFunctionData({ abi: erc20Abi, data });
    return call.functionName === "approve" && compareAddresses(call.args[0], spender)
      ? call.args[1]
      : null;
  } catch {
    return null;
  }
}

/** How many approvals back the walk reads before it calls the limit unknown. */
const APPROVAL_WALK_LIMIT = 20;
const APPROVAL_CACHE_LIMIT = 32;
/** The limit read from a reserve's approvals, by its newest `Approval` log: until a new one lands. */
const approvalCache = new Map<string, bigint | null>();

/** The Safe's own approve in a transaction: a direct `approve`, or one its `execTransaction` calls. */
function safeApproveIn(
  tx: { to: Address | null; input: Hex },
  input: { token: Address; owner: Address; spender: Address }
): bigint | null {
  if (tx.to && compareAddresses(tx.to, input.token)) return approvedAmount(tx.input, input.spender);
  if (!tx.to || !compareAddresses(tx.to, input.owner)) return null;
  try {
    const [to, , data, operation] = decodeFunctionData({ abi: SAFE_EXEC, data: tx.input }).args;
    return compareAddresses(to, input.token) && operation === 0
      ? approvedAmount(data, input.spender)
      : null;
  } catch {
    return null;
  }
}

/** A spend: the reward adapter's own call, or the token's `transferFrom` out of the reserve. */
function isSpend(
  tx: { to: Address | null; input: Hex },
  input: { token: Address; owner: Address; spender: Address }
): boolean {
  if (!tx.to) return false;
  if (compareAddresses(tx.to, input.spender)) return true;
  if (!compareAddresses(tx.to, input.token)) return false;
  try {
    const call = decodeFunctionData({ abi: erc20Abi, data: tx.input });
    return call.functionName === "transferFrom" && compareAddresses(call.args[0], input.owner);
  } catch {
    return false;
  }
}

/**
 * The reserve Safe's own approve, newest `Approval` first: an approval a spend emitted is passed
 * over, the first that is the Safe's approve is the limit, and any other (a MultiSend, a module or
 * 4337 route, `increaseAllowance`) makes it unknown rather than an older approve's amount. Past
 * `APPROVAL_WALK_LIMIT` transactions it is unknown too.
 */
async function walkSafeApprovals(
  hashes: readonly Hex[],
  getTransaction: (hash: Hex) => Promise<{ to: Address | null; input: Hex }>,
  input: { token: Address; owner: Address; spender: Address }
): Promise<bigint | null> {
  const seen = new Set<string>();
  for (const hash of hashes) {
    if (seen.has(hash.toLowerCase())) continue;
    seen.add(hash.toLowerCase());
    if (seen.size > APPROVAL_WALK_LIMIT) return null;
    const tx = await getTransaction(hash);
    const amount = safeApproveIn(tx, input);
    if (amount !== null) return amount;
    if (!isSpend(tx, input)) return null;
  }
  return null;
}

export async function defaultSafeApproval(input: {
  token: Address;
  owner: Address;
  spender: Address;
  fromBlock: bigint;
}): Promise<bigint | null> {
  const client = getPublicClient(getWagmiConfig(), { chainId: 100 });
  if (!client || client.chain?.id !== 100) throw new Error("Gnosis reader unavailable");
  const logs = await client.getLogs({
    address: input.token,
    event: APPROVAL,
    args: { owner: input.owner, spender: input.spender },
    fromBlock: input.fromBlock,
    toBlock: "latest",
  });
  if (!logs.length) return 0n;
  const newest = logs.at(-1)!;
  const key =
    `${input.token}:${input.owner}:${input.spender}:${newest.transactionHash}:${newest.logIndex}`.toLowerCase();
  if (approvalCache.has(key)) return approvalCache.get(key)!;
  const limit = await walkSafeApprovals(
    [...logs].reverse().map((log) => log.transactionHash),
    (hash) => client.getTransaction({ hash }),
    input
  );
  if (approvalCache.size >= APPROVAL_CACHE_LIMIT)
    approvalCache.delete(approvalCache.keys().next().value!);
  approvalCache.set(key, limit);
  return limit;
}
