/**
 * Marketplace order nonces
 *
 * Reads the signer's nonces from the HypercertExchange contract and picks a
 * fresh order nonce, so every signed listing is unique.
 *
 * @module modules/marketplace/client
 */

import type { Address, PublicClient } from "viem";

import { assertMarketplaceReady } from "../../utils/blockchain/contracts";
import { createLogger } from "../app/logger";

const log = createLogger({ source: "marketplace/client" });

/** Minimal ABI for reading user nonces from the HypercertExchange contract. */
const USER_BID_ASK_NONCES_ABI = [
  {
    type: "function",
    name: "userBidAskNonces",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [
      { name: "bidNonce", type: "uint256" },
      { name: "askNonce", type: "uint256" },
    ],
  },
] as const;

/**
 * Per-chain, per-session order nonce counters.
 *
 * LooksRare V2 `orderNonce` is chosen by the user and must be unique per order.
 * Each chain gets its own counter seeded from `Date.now()` on first access,
 * then incremented for each listing within the same session. This prevents
 * nonce leakage when a user switches chains mid-session.
 */
const sessionOrderNonces = new Map<number, bigint>();

/**
 * Fetch the signer's global (bid/ask) nonces from the HypercertExchange contract
 * and generate a unique per-session order nonce.
 *
 * The LooksRare V2 exchange tracks:
 * - `bidNonce` — global nonce for bid orders
 * - `askNonce` — global nonce for ask orders (used as globalNonce in MakerAsk)
 *
 * `orderNonce` is user-chosen and must be unique per order — we use a
 * per-session counter seeded from `Date.now()` to guarantee uniqueness.
 */
export async function getOrderNonces(
  signer: Address,
  chainId: number,
  publicClient: PublicClient
): Promise<{ globalNonce: bigint; orderNonce: bigint }> {
  const readiness = assertMarketplaceReady(chainId);

  const [bidNonce, askNonce] = (await publicClient.readContract({
    address: readiness.addresses.hypercertExchange,
    abi: USER_BID_ASK_NONCES_ABI,
    functionName: "userBidAskNonces",
    args: [signer],
  })) as [bigint, bigint];

  let nonce = sessionOrderNonces.get(chainId);
  if (nonce === undefined) {
    nonce = BigInt(Date.now());
  }
  const orderNonce = nonce;
  sessionOrderNonces.set(chainId, nonce + 1n);

  log.debug("Fetched order nonces", {
    signer,
    chainId,
    bidNonce: bidNonce.toString(),
    askNonce: askNonce.toString(),
    orderNonce: orderNonce.toString(),
  });

  return { globalNonce: askNonce, orderNonce };
}
