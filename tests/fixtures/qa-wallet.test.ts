import type { BrowserContext, Page } from "@playwright/test";
import { getAddress, type Hex, toHex, verifyMessage } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SEND_METHODS } from "./qa-cdp";
import {
  answerSiwe,
  installQaWallet,
  isSignInRequest,
  publicRpcUrl,
  QA_WALLET_RDNS,
  qaWalletConfig,
  qaWalletInit,
} from "./qa-wallet";

type Provider = {
  request: (args: { method: string; params?: unknown }) => Promise<unknown>;
};

const STEWARD = "0x027efcf069847641bbe1e76dca2379bd2e428c2f";

/** Runs the page script against a stand-in window and returns what it announced. */
function announceInStandInWindow(refusals: string[], signing = false, siwe = false) {
  const page = new EventTarget() as EventTarget & Record<string, unknown>;
  const config = qaWalletConfig(STEWARD, 42161, signing, siwe);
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

  it("hands personal_sign to the SIWE check only when the run signs in", async () => {
    const { page, announced, config } = announceInStandInWindow(refusals, false, true);
    const asked: unknown[] = [];
    const binding = config.siwe?.binding;
    if (!binding) throw new Error("no SIWE binding");
    page[binding] = async (_method: string, params: unknown) => {
      asked.push(params);
      return { ok: true, result: "0xsigned" };
    };
    const wallet = announced[0].provider;
    await expect(
      wallet.request({ method: "personal_sign", params: ["0x01", STEWARD] })
    ).resolves.toBe("0xsigned");
    for (const method of ["eth_sign", "eth_signTypedData_v4", "eth_sendTransaction"]) {
      await expect(wallet.request({ method, params: [] })).rejects.toMatchObject({ code: 4001 });
    }
    expect(asked).toEqual([["0x01", STEWARD]]);
    expect(refusals).toEqual(["eth_sign", "eth_signTypedData_v4", "eth_sendTransaction"]);
  });

  it("hands approved typed data to the QA signer and still refuses other signatures", async () => {
    const { page, announced, config } = announceInStandInWindow(refusals, true);
    const handed: string[] = [];
    const binding = config.signing?.binding;
    if (!binding) throw new Error("no signing binding");
    page[binding] = async (method: string) => {
      handed.push(method);
      return { ok: true, result: "0xsig" };
    };
    const wallet = announced[0].provider;
    await expect(
      wallet.request({ method: "eth_signTypedData_v4", params: [STEWARD, "{}"] })
    ).resolves.toBe("0xsig");
    for (const method of ["eth_sign", "eth_signTypedData", "eth_signTypedData_v3"]) {
      await expect(wallet.request({ method, params: [] })).rejects.toMatchObject({ code: 4001 });
    }
    expect(handed).toEqual(["eth_signTypedData_v4"]);
    expect(refusals).toEqual(["eth_sign", "eth_signTypedData", "eth_signTypedData_v3"]);
  });

  it("answers with the account the run selected and tells listeners when it switches", async () => {
    const page = new EventTarget() as EventTarget & Record<string, unknown>;
    const config = qaWalletConfig(STEWARD, 42161);
    config.account = { binding: "__account", event: "qa:accounts" };
    const gardener = getAddress("0x1111111111111111111111111111111111111111");
    let selected: string = getAddress(STEWARD);
    page[config.account.binding] = async () => selected;
    page[config.binding] = async (method: string) => {
      refusals.push(method);
    };
    vi.stubGlobal("window", page);
    let wallet: Provider & { on: (event: string, listener: (a: unknown) => void) => void };
    page.addEventListener("eip6963:announceProvider", (event) => {
      wallet = (event as CustomEvent).detail.provider;
    });
    qaWalletInit(config);
    await expect(wallet!.request({ method: "eth_accounts" })).resolves.toEqual([selected]);
    const heard: unknown[] = [];
    wallet!.on("accountsChanged", (accounts) => heard.push(accounts));
    selected = gardener;
    page.dispatchEvent(new CustomEvent("qa:accounts", { detail: [gardener] }));
    expect(heard).toEqual([[gardener]]);
    await expect(wallet!.request({ method: "eth_requestAccounts" })).resolves.toEqual([gardener]);
    expect(refusals).toEqual([]);
  });

  it("needs an address and a chain it knows", () => {
    expect(() => qaWalletConfig("steward", 42161)).toThrow(/address/);
    expect(() => publicRpcUrl(123_456_789_012)).toThrow(/123456789012/);
    expect(publicRpcUrl(42161)).toMatch(/^https:\/\//);
  });
});

describe("the QA wallet's sign-in signature", () => {
  const account = privateKeyToAccount(generatePrivateKey());
  const site = { domain: "hub.example.test", origin: "https://hub.example.test" };
  const now = new Date("2026-11-30T00:00:00Z");
  const message = (overrides: Partial<Parameters<typeof createSiweMessage>[0]> = {}) =>
    createSiweMessage({
      domain: site.domain,
      address: account.address,
      statement: "By signing, you are proving you own this wallet and logging in.",
      uri: `${site.origin}/`,
      version: "1",
      chainId: 42161,
      nonce: "abcdef12345678",
      issuedAt: new Date("2026-11-29T23:59:00Z"),
      ...overrides,
    });

  async function sign(params: unknown, caller = `${site.origin}/review/work`) {
    const refused: string[] = [];
    const answer = await answerSiwe(account, [site], caller, params, (m) => refused.push(m), now);
    return { answer, refused };
  }

  it("only signs for the currently selected account in an installed App window", async () => {
    const second = privateKeyToAccount(generatePrivateKey());
    let selected = account.address;
    let key: typeof account | undefined = account;
    const exposeBinding = vi.fn();
    const context = { exposeBinding, addInitScript: vi.fn() } as unknown as BrowserContext;
    const app = { domain: "app.example.test", origin: "https://app.example.test" };
    const frame = { url: () => app.origin };
    const page = { mainFrame: () => frame } as unknown as Page;
    const config = await installQaWallet(
      context,
      selected,
      42161,
      vi.fn(),
      undefined,
      {
        account: () => key,
        sites: (mainPage) => (mainPage === page ? [app] : []),
      },
      undefined,
      () => selected
    );
    const signIn = exposeBinding.mock.calls.find(([name]) => name === config.siwe?.binding)?.[1];
    const ask = (address: typeof selected, caller = frame) =>
      signIn({ page, frame: caller }, "personal_sign", [
        message({
          address,
          domain: app.domain,
          uri: app.origin,
          issuedAt: new Date(Date.now() - 1000),
        }),
        address,
      ]);
    await expect(ask(selected)).resolves.toMatchObject({ ok: true });
    selected = second.address;
    await expect(ask(account.address)).resolves.toMatchObject({ ok: false, code: 4001 });
    key = undefined;
    await expect(ask(selected)).resolves.toMatchObject({ ok: false, code: 4001 });
    key = second;
    await expect(ask(selected, { url: frame.url })).resolves.toMatchObject({
      ok: false,
      code: 4001,
    });
    await expect(ask(selected)).resolves.toMatchObject({ ok: true });
    await expect(ask(account.address)).resolves.toMatchObject({ ok: false, code: 4001 });
    selected = account.address;
    key = account;
    await expect(ask(selected)).resolves.toMatchObject({ ok: true });
  });

  it("signs the Hub's sign-in message for its identity, given as hex or text", async () => {
    const text = message();
    for (const raw of [toHex(text), text]) {
      const { answer, refused } = await sign([raw, account.address.toLowerCase()]);
      expect(refused).toEqual([]);
      if (!answer.ok) throw new Error(answer.message);
      await expect(
        verifyMessage({ address: account.address, message: text, signature: answer.result as Hex })
      ).resolves.toBe(true);
    }
  });

  it.each([
    ["another site's message", () => [message({ domain: "evil.example" }), account.address]],
    ["a URI off the Hub", () => [message({ uri: "https://evil.example/" }), account.address]],
    [
      "another address",
      () => [message({ address: "0x000000000000000000000000000000000000dEaD" }), account.address],
    ],
    [
      "a request for another signer",
      () => [message(), "0x000000000000000000000000000000000000dEaD"],
    ],
    [
      "an expired message",
      () => [message({ expirationTime: new Date("2026-11-29T00:00:00Z") }), account.address],
    ],
    ["a plain message", () => ["Transfer all funds", account.address]],
    ["a SIWE message with text appended", () => [`${message()}\nand more`, account.address]],
    ["no message", () => [undefined, account.address]],
    [
      "hex with a byte-order mark the check would not see",
      () => [`0xefbbbf${toHex(message()).slice(2)}`, account.address],
    ],
    ["hex that is not valid UTF-8", () => [`${toHex(message())}ff`, account.address]],
  ])("refuses %s and reports it", async (_case, params) => {
    const { answer, refused } = await sign(params());
    expect(answer).toMatchObject({ ok: false, code: 4001 });
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatch(/^personal_sign \(/);
  });

  it.each([
    "https://evil.example/frame",
    "https://hub.example.test.evil.example/",
    "about:blank",
  ])("refuses the Hub's own message when a frame at %s asks", async (caller) => {
    const { answer, refused } = await sign([toHex(message()), account.address], caller);
    expect(answer).toMatchObject({ ok: false, code: 4001 });
    expect(refused).toEqual([`personal_sign (a frame off ${site.origin} asked for a signature)`]);
  });

  it("signs another host's sign-in only when that host is among the sites", async () => {
    const other = { domain: "app.example.test", origin: "https://app.example.test" };
    const text = message({ domain: other.domain, uri: `${other.origin}/` });
    const signed: string[] = [];
    const ask = (sites: (typeof site)[]) =>
      answerSiwe(
        account,
        sites,
        `${other.origin}/garden`,
        [text, account.address],
        () => undefined,
        now,
        (s) => signed.push(s.domain)
      );
    await expect(ask([site])).resolves.toMatchObject({ ok: false, code: 4001 });
    await expect(ask([site, other])).resolves.toMatchObject({ ok: true });
    expect(signed).toEqual(["app.example.test"]);
  });

  it("lets through only the requests a wallet sign-in sends", () => {
    expect(isSignInRequest("POST", "https://api.openfort.io/iam/v2/auth/siwe/nonce")).toBe(true);
    expect(isSignInRequest("post", "https://api.openfort.io/iam/v2/auth/siwe/verify")).toBe(true);
    expect(isSignInRequest("PUT", "https://api.openfort.io/iam/v2/auth/siwe/nonce")).toBe(false);
    expect(isSignInRequest("POST", "https://api.openfort.io/iam/v2/auth/siwe/link")).toBe(false);
    expect(isSignInRequest("POST", "https://api.openfort.io/iam/v2/auth/siwe/nonce?x=1")).toBe(
      false
    );
    expect(isSignInRequest("POST", "https://evil.example/iam/v2/auth/siwe/nonce")).toBe(false);
    expect(isSignInRequest("POST", "https://api.openfort.io/v1/transaction_intents")).toBe(false);
    const grant = "https://agent.greengoods.app/public/join-requests/steward-grant";
    expect(isSignInRequest("POST", grant)).toBe(true);
    expect(isSignInRequest("DELETE", grant)).toBe(false);
    expect(isSignInRequest("POST", `${grant}/resolve`)).toBe(false);
  });
});
