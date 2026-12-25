import { setTimeout as delay } from "node:timers/promises";
import {
  createPublicClient,
  http,
  TransactionReceiptNotFoundError,
  type Chain,
  type Hash,
} from "viem";
import { arbitrum, celo } from "viem/chains";
import { blocked, expect } from "./qa-test";

export async function canonicalReceipt(
  chain: Chain,
  hash: Hash,
  options: { waitForReader?: boolean } = {}
) {
  // Historic Arbitrum receipts require an archive reader. The default sequencer
  // endpoint can return a legacy receipt decoding error for these blocks.
  const readers =
    chain.id === arbitrum.id
      ? ["https://arbitrum.drpc.org"]
      : chain.id === celo.id
        ? ["https://celo-rpc.publicnode.com", ...chain.rpcUrls.default.http]
        : chain.rpcUrls.default.http;
  for (const url of readers) {
    const client = createPublicClient({ chain, transport: http(url) });
    expect(await client.getChainId()).toBe(chain.id);
    const readReceipt = () =>
      client.getTransactionReceipt({ hash }).catch((error) => {
        if (error instanceof TransactionReceiptNotFoundError) return null;
        throw error;
      });
    let receipt = await readReceipt();
    if (options.waitForReader) {
      for (let retry = 0; !receipt && retry < 5; retry++) {
        await delay(3_000);
        receipt = await readReceipt();
      }
    }
    if (!receipt) continue;
    const block = await client.getBlock({ blockNumber: receipt.blockNumber });
    expect(receipt.transactionHash).toBe(hash);
    expect(receipt.status).toBe("success");
    expect(receipt.blockHash).toBe(block.hash);
    expect(block.transactions).toContain(hash);
    return receipt;
  }
  return blocked(
    `The configured ${chain.name} readers have no receipt for the indexed transaction`
  );
}
