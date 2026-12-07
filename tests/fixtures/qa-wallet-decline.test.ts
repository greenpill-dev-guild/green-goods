import { getAddress } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QA_WALLET_RDNS, qaWalletConfig, qaWalletInit } from "./qa-wallet";
import { declinedSends, declineSendsInit } from "./qa-wallet-decline";

type Provider = {
  request: (args: { method: string; params?: unknown }) => Promise<unknown>;
};

const GARDENER = "0x027efcf069847641bbe1e76dca2379bd2e428c2f";
const MODULE = "0x1111111111111111111111111111111111111111";
const DATA = "0xa9059cbb";
const KEY = "__greenGoodsQaDeclinedSends";

/** A page as the case reads it: its evaluate runs against the stand-in window. */
const reader = {
  evaluate: async (read: (key: string) => unknown, key: string) => read(key),
} as unknown as Parameters<typeof declinedSends>[0];

/**
 * Runs the QA wallet's page script, then the decline script, against a stand-in window, the order
 * Playwright runs them in. Returns the provider the page's own scripts would be handed.
 */
function pageWithDeclines(wallet = true) {
  const page = new EventTarget() as EventTarget & Record<string, unknown>;
  const refusals: string[] = [];
  const config = qaWalletConfig(GARDENER, 42161);
  page[config.binding] = async (method: string) => {
    refusals.push(method);
  };
  vi.stubGlobal("window", page);
  if (wallet) qaWalletInit(config);
  declineSendsInit({ rdns: QA_WALLET_RDNS, key: KEY });
  const announced: Provider[] = [];
  page.addEventListener("eip6963:announceProvider", (event) =>
    announced.push((event as CustomEvent).detail.provider)
  );
  page.dispatchEvent(new Event("eip6963:requestProvider"));
  return { refusals, provider: announced[0] };
}

describe("declining the QA wallet's prompt", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("answers a send with a user rejection and keeps it unsigned, and the wallet never sees it", async () => {
    const { refusals, provider } = pageWithDeclines();
    const send = provider.request({
      method: "eth_sendTransaction",
      params: [{ from: GARDENER, to: MODULE, data: DATA, value: "0x0" }],
    });
    await expect(send).rejects.toMatchObject({ code: 4001 });
    expect(refusals).toEqual([]);
    await expect(declinedSends(reader)).resolves.toEqual([
      { to: getAddress(MODULE), data: DATA, value: 0n },
    ]);
  });

  it("declines each later send too, in order", async () => {
    const { provider } = pageWithDeclines();
    for (const value of [undefined, "0x2a"])
      await expect(
        provider.request({
          method: "ETH_SENDTRANSACTION",
          params: [{ to: MODULE, data: DATA, value }],
        })
      ).rejects.toMatchObject({ code: 4001 });
    const sends = await declinedSends(reader);
    expect(sends.map((send) => send.value)).toEqual([0n, 42n]);
  });

  it("passes every other request to the QA wallet, which still refuses signatures", async () => {
    const { refusals, provider } = pageWithDeclines();
    await expect(provider.request({ method: "eth_chainId" })).resolves.toBe("0xa4b1");
    await expect(
      provider.request({ method: "eth_signTypedData_v4", params: [GARDENER, "{}"] })
    ).rejects.toMatchObject({ code: 4001 });
    expect(refusals).toEqual(["eth_signTypedData_v4"]);
    await expect(declinedSends(reader)).resolves.toEqual([]);
  });

  it("says so when the page has no QA wallet to wrap", async () => {
    pageWithDeclines(false);
    await expect(declinedSends(reader)).rejects.toThrow(/declines no sends/);
  });

  it("refuses to read a send with no address to send to", async () => {
    const { provider } = pageWithDeclines();
    await expect(
      provider.request({ method: "eth_sendTransaction", params: [{ data: DATA }] })
    ).rejects.toMatchObject({ code: 4001 });
    await expect(declinedSends(reader)).rejects.toThrow(/no address to send to/);
  });
});
