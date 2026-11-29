import { getAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SEND_METHODS } from "./qa-cdp";
import { publicRpcUrl, QA_WALLET_RDNS, qaWalletConfig, qaWalletInit } from "./qa-wallet";

type Provider = {
  request: (args: { method: string; params?: unknown }) => Promise<unknown>;
};

const STEWARD = "0x027efcf069847641bbe1e76dca2379bd2e428c2f";

/** Runs the page script against a stand-in window and returns what it announced. */
function announceInStandInWindow(refusals: string[], signing = false) {
  const page = new EventTarget() as EventTarget & Record<string, unknown>;
  const config = qaWalletConfig(STEWARD, 42161, signing);
  page[config.binding] = async (method: string) => {
    refusals.push(method);
  };
  vi.stubGlobal("window", page);
  const announced: { info: { rdns: string; name: string }; provider: Provider }[] = [];
  page.addEventListener("eip6963:announceProvider", (event) =>
    announced.push((event as CustomEvent).detail)
  );
  qaWalletInit(config);
  return { page, announced, config };
}

describe("the QA wallet", () => {
  let refusals: string[];
  let rpcBodies: unknown[];

  beforeEach(() => {
    refusals = [];
    rpcBodies = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        rpcBodies.push(JSON.parse(init.body));
        return { json: async () => ({ jsonrpc: "2.0", id: 1, result: "0x10" }) };
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("announces itself once on load and again when a page asks", () => {
    const { page, announced } = announceInStandInWindow(refusals);
    expect(announced).toHaveLength(1);
    expect(announced[0].info.rdns).toBe(QA_WALLET_RDNS);
    page.dispatchEvent(new Event("eip6963:requestProvider"));
    expect(announced).toHaveLength(2);
    expect(announced[1].provider).toBe(announced[0].provider);
  });

  it("answers as the signer on the chain without signing", async () => {
    const { announced } = announceInStandInWindow(refusals);
    const wallet = announced[0].provider;
    const checksummed = getAddress(STEWARD);
    await expect(wallet.request({ method: "eth_requestAccounts" })).resolves.toEqual([checksummed]);
    await expect(wallet.request({ method: "eth_accounts" })).resolves.toEqual([checksummed]);
    await expect(wallet.request({ method: "eth_chainId" })).resolves.toBe("0xa4b1");
    await expect(
      wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xA4B1" }] })
    ).resolves.toBeNull();
    expect(refusals).toEqual([]);
  });

  it("refuses every signature and send and reports each one", async () => {
    const { announced } = announceInStandInWindow(refusals);
    const wallet = announced[0].provider;
    for (const method of ["personal_sign", "eth_sendTransaction", "eth_signTypedData_v4"]) {
      await expect(wallet.request({ method, params: [] })).rejects.toMatchObject({ code: 4001 });
    }
    await expect(
      wallet.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0x1" }] })
    ).rejects.toMatchObject({ code: 4001 });
    expect(refusals).toEqual([
      "personal_sign",
      "eth_sendTransaction",
      "eth_signTypedData_v4",
      "wallet_addEthereumChain",
    ]);
    expect(rpcBodies).toEqual([]);
  });

  it("refuses every method the read-only request guard counts as a write", () => {
    const refused = new Set(qaWalletConfig(STEWARD, 42161).refused);
    for (const method of SEND_METHODS) expect(refused).toContain(method);
  });

  it("stays on its chain and reports an attempt to leave it", async () => {
    const { announced } = announceInStandInWindow(refusals);
    await expect(
      announced[0].provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0x1" }],
      })
    ).rejects.toMatchObject({ code: 4902 });
    expect(refusals).toEqual(["wallet_switchEthereumChain"]);
  });

  it("forwards plain reads to the chain's public RPC", async () => {
    const { announced, config } = announceInStandInWindow(refusals);
    await expect(announced[0].provider.request({ method: "eth_blockNumber" })).resolves.toBe(
      "0x10"
    );
    expect(fetch).toHaveBeenCalledWith(config.rpcUrl, expect.anything());
    expect(rpcBodies).toEqual([{ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }]);
  });

  it("does not support other wallet methods", async () => {
    const { announced } = announceInStandInWindow(refusals);
    await expect(
      announced[0].provider.request({ method: "wallet_getCapabilities" })
    ).rejects.toMatchObject({ code: 4200 });
    expect(rpcBodies).toEqual([]);
  });

  it("hands only eth_sendTransaction to the QA signer when one is attached", async () => {
    const { page, announced, config } = announceInStandInWindow(refusals, true);
    const sends: unknown[] = [];
    const binding = config.signing?.binding;
    if (!binding) throw new Error("no signing binding");
    page[binding] = async (method: string, params: unknown) => {
      sends.push({ method, params });
      return sends.length === 1
        ? { ok: true, result: `0x${"ab".repeat(32)}` }
        : { ok: false, code: 4001, message: "not-approved: PWA-077 is not in approval x" };
    };
    const wallet = announced[0].provider;
    const tx = { from: STEWARD, to: STEWARD, data: "0x" };
    await expect(wallet.request({ method: "eth_sendTransaction", params: [tx] })).resolves.toBe(
      `0x${"ab".repeat(32)}`
    );
    await expect(
      wallet.request({ method: "eth_sendTransaction", params: [tx] })
    ).rejects.toMatchObject({ code: 4001, message: expect.stringMatching(/^not-approved/) });
    await expect(wallet.request({ method: "personal_sign", params: [] })).rejects.toMatchObject({
      code: 4001,
    });
    expect(sends).toHaveLength(2);
    expect(refusals).toEqual(["personal_sign"]);
    expect(new Set(config.refused)).not.toContain("eth_sendtransaction");
  });

  it("needs an address and a chain it knows", () => {
    expect(() => qaWalletConfig("steward", 42161)).toThrow(/address/);
    expect(() => publicRpcUrl(123_456_789_012)).toThrow(/123456789012/);
    expect(publicRpcUrl(42161)).toMatch(/^https:\/\//);
  });
});
