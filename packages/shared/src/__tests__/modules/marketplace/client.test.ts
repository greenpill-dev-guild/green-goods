/**
 * Marketplace order nonce tests
 *
 * The exchange refuses a listing (`NoncesInvalid`) whose global nonce is not the seller's ask
 * nonce, or whose order nonce was used before, so a wrong one gives a listing nobody can buy.
 *
 * @vitest-environment node
 */

import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  type Hex,
  parseAbi,
} from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Address } from "../../../types/domain";

const ARBITRUM = 42161;
const CELO = 42220;
const EXCHANGE = "0xcE8fa09562f07c23B9C21b5d0A29a293F8a8BC83";
const SIGNER: Address = "0xDeaDbeefdEAdbeefdEadbEEFdeadbeEFdEaDbeeF";
const NOW = Date.UTC(2026, 11, 26, 12);

// Written from the exchange's own source, not taken from the reader, so a wrong ABI there fails.
const EXCHANGE_ABI = parseAbi([
  "function userBidAskNonces(address user) view returns (uint256 bidNonce, uint256 askNonce)",
]);

const request =
  vi.fn<(call: { method: string; params: [{ to: Address; data: Hex }] }) => Promise<Hex>>();
const publicClient = createPublicClient({ transport: custom({ request }, { retryCount: 0 }) });

/** The module as a fresh visit loads it: its order nonce counter has not started. */
async function openVisit() {
  vi.resetModules();
  const { getOrderNonces } = await import("../../../modules/marketplace/client");
  return (chainId = ARBITRUM) => getOrderNonces(SIGNER, chainId, publicClient);
}

describe("getOrderNonces", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    request.mockReset();
    request.mockResolvedValue(
      encodeFunctionResult({
        abi: EXCHANGE_ABI,
        functionName: "userBidAskNonces",
        result: [3n, 7n],
      })
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists with the seller's ask nonce, read from the exchange", async () => {
    const readNonces = await openVisit();

    expect((await readNonces()).globalNonce).toBe(7n);
    expect(request).toHaveBeenCalledOnce();
    const [{ method, params }] = request.mock.calls[0];
    expect(method).toBe("eth_call");
    expect(params[0].to).toBe(EXCHANGE);
    expect(decodeFunctionData({ abi: EXCHANGE_ABI, data: params[0].data })).toEqual({
      functionName: "userBidAskNonces",
      args: [SIGNER],
    });
  });

  it("gives each listing of a visit its own order nonce, even when two start at once", async () => {
    const readNonces = await openVisit();

    const nonces = [await readNonces(), ...(await Promise.all([readNonces(), readNonces()]))];

    expect(new Set(nonces.map(({ orderNonce }) => orderNonce)).size).toBe(3);
  });

  it("does not repeat an earlier visit's order nonces", async () => {
    const earlier = await openVisit();
    const used = [await earlier(), await earlier()].map(({ orderNonce }) => orderNonce);

    vi.setSystemTime(NOW + 60_000);
    const later = await openVisit();

    expect(used).not.toContain((await later()).orderNonce);
  });

  it("fails when the exchange cannot be read, and reads again on the next try", async () => {
    const readNonces = await openVisit();
    request.mockRejectedValueOnce(new Error("RPC unavailable"));

    await expect(readNonces()).rejects.toThrow("RPC unavailable");
    expect((await readNonces()).globalNonce).toBe(7n);
  });

  it("refuses a chain with no marketplace before asking the network", async () => {
    const readNonces = await openVisit();

    await expect(readNonces(CELO)).rejects.toThrow(
      `Marketplace configuration incomplete on chain ${CELO}`
    );
    expect(request).not.toHaveBeenCalled();
  });
});
