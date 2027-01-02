import { toHex } from "viem";
import {
  entryPoint07Address,
  type PaymasterClient,
  type SmartAccount,
} from "viem/account-abstraction";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBetaPaymaster } from "../../../modules/auth/beta-paymaster";
import { createSponsoredSmartAccountClient } from "../../../modules/auth/sponsored-smart-account-client";
import { buildBetaSponsorshipMessage } from "../../../public-contracts/beta-sponsorship";

const wallet = "0x1000000000000000000000000000000000000001" as const;
const otherWallet = "0x1000000000000000000000000000000000000002" as const;
const answer = {
  paymaster: "0x2000000000000000000000000000000000000002",
  paymasterData: "0x1234",
  paymasterVerificationGasLimit: "0x1",
  paymasterPostOpGasLimit: "0x1",
};
const operation = {
  sender: wallet,
  nonce: 1n,
  callData: "0xb10006a6",
  callGasLimit: 1n,
  verificationGasLimit: 1n,
  preVerificationGas: 1n,
  maxFeePerGas: 1n,
  maxPriorityFeePerGas: 1n,
  chainId: 42161,
  entryPointAddress: entryPoint07Address,
} as const;

type Posted = {
  method: string;
  params: [Parameters<typeof buildBetaSponsorshipMessage>[0], string, string];
  walletProof?: { expiresAt: number; signature: string };
};
type Challenge = { expiresAt: unknown; message: unknown };

const now = () => Math.floor(Date.now() / 1000);

/** The Agent's two routes, answering honestly unless a case changes the challenge. */
function startAgent(change: (challenge: Challenge) => Challenge = (challenge) => challenge) {
  const posts: { path: string; init: RequestInit; body: Posted }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Posted;
      posts.push({ path, init, body });
      if (!path.endsWith("/challenge")) {
        return Response.json({ jsonrpc: "2.0", id: 1, result: answer });
      }
      const expiresAt = now() + 300;
      const message = buildBetaSponsorshipMessage(body.params[0], expiresAt);
      return Response.json(change({ expiresAt, message }));
    })
  );
  return posts;
}

function startPaymaster() {
  const signMessage = vi.fn(async (_input: { message: string }) => "0xabcd" as const);
  const account = { address: wallet, signMessage } as unknown as SmartAccount;
  return { paymaster: createBetaPaymaster(account), signMessage };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z"), toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("beta paymaster", () => {
  it("signs once for an operation and sends no credential, policy or extra field", async () => {
    const posts = startAgent();
    const { paymaster, signMessage } = startPaymaster();
    await paymaster.getPaymasterStubData(operation);
    await paymaster.getPaymasterData({
      ...operation,
      callGasLimit: 2n,
      context: { sponsorshipPolicyId: "sp_other" },
    });

    expect(signMessage).toHaveBeenCalledOnce();
    expect(posts.map(({ path, body }) => [path, body.method])).toEqual([
      ["/api/beta/sponsorship/challenge", "pm_getPaymasterStubData"],
      ["/api/beta/sponsorship", "pm_getPaymasterStubData"],
      ["/api/beta/sponsorship", "pm_getPaymasterData"],
    ]);
    const final = posts[2]!;
    expect(final.init.headers).toEqual({ "Content-Type": "application/json" });
    expect(final.body).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "pm_getPaymasterData",
      params: [
        {
          sender: wallet,
          nonce: "0x1",
          callData: operation.callData,
          callGasLimit: "0x2",
          verificationGasLimit: "0x1",
          preVerificationGas: "0x1",
          maxFeePerGas: "0x1",
          maxPriorityFeePerGas: "0x1",
        },
        entryPoint07Address,
        toHex(42161),
      ],
      walletProof: { expiresAt: now() + 300, signature: "0xabcd" },
    });
  });

  it("asks for a new signature when the operation changes or the proof runs out", async () => {
    startAgent();
    const { paymaster, signMessage } = startPaymaster();
    await paymaster.getPaymasterData(operation);
    await paymaster.getPaymasterData({ ...operation, nonce: 2n });
    expect(signMessage).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + 296_000);
    await paymaster.getPaymasterData({ ...operation, nonce: 2n });
    expect(signMessage).toHaveBeenCalledTimes(3);
  });

  it.each<[string, (challenge: Challenge) => Challenge]>([
    [
      "names other calls",
      ({ expiresAt }) => ({
        expiresAt,
        message: buildBetaSponsorshipMessage(
          { sender: wallet, nonce: "0x1", callData: "0xdeadbeef" },
          expiresAt as number
        ),
      }),
    ],
    ["is not the sponsorship text", ({ expiresAt }) => ({ expiresAt, message: "Sign in" })],
    [
      "has expired",
      () => ({
        expiresAt: now(),
        message: buildBetaSponsorshipMessage({ ...operation, nonce: "0x1" }, now()),
      }),
    ],
    [
      "lasts longer than the proof may",
      () => ({
        expiresAt: now() + 361,
        message: buildBetaSponsorshipMessage({ ...operation, nonce: "0x1" }, now() + 361),
      }),
    ],
  ])("does not sign a challenge that %s", async (_name, change) => {
    const posts = startAgent(change);
    const { paymaster, signMessage } = startPaymaster();
    await expect(paymaster.getPaymasterData(operation)).rejects.toThrow(
      "Invalid beta sponsorship challenge"
    );
    expect(signMessage).not.toHaveBeenCalled();
    expect(posts.map(({ path }) => path)).toEqual(["/api/beta/sponsorship/challenge"]);
  });

  it("asks again after a declined signature", async () => {
    startAgent();
    const { paymaster, signMessage } = startPaymaster();
    signMessage.mockRejectedValueOnce(new Error("User rejected"));
    await expect(paymaster.getPaymasterData(operation)).rejects.toThrow("User rejected");
    await expect(paymaster.getPaymasterData(operation)).resolves.toMatchObject({
      paymaster: answer.paymaster,
    });
    expect(signMessage).toHaveBeenCalledTimes(2);
  });

  it("fails when the Agent refuses, instead of asking another sponsor", async () => {
    const fetch = vi.fn(async () => Response.json({}, { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    const { paymaster, signMessage } = startPaymaster();
    await expect(paymaster.getPaymasterData(operation)).rejects.toThrow(
      "Beta gas sponsorship request failed"
    );
    expect(signMessage).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe("choosing the sponsor", () => {
  const beta = "https://beta.greengoods.app";

  it.each([
    ["the beta wallet on the beta site", beta, 42161, wallet, wallet, true],
    ["another account on the beta site", beta, 42161, wallet, otherWallet, false],
    ["the beta wallet on Celo", beta, 42220, wallet, wallet, false],
    ["the beta wallet on the App", "https://greengoods.app", 42161, wallet, wallet, false],
    ["the beta wallet on the Hub", "https://hub.greengoods.app", 42161, wallet, wallet, false],
    ["any account with no beta wallet set", beta, 42161, "", wallet, false],
    ["any account with a malformed beta wallet", beta, 42161, "0x1", wallet, false],
  ])("for %s", async (_name, origin, chainId, testWallet, address, throughAgent) => {
    const fetch = vi.fn(async (_url: string) => Response.json({}, { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("location", { origin });
    vi.stubEnv("VITE_PIMLICO_API_KEY", "test-api-key");
    vi.stubEnv("VITE_PIMLICO_SPONSORSHIP_POLICY_ID", "general-policy");
    vi.stubEnv("VITE_PIMLICO_CELO_SPONSORSHIP_POLICY_ID", undefined);
    vi.stubEnv("VITE_BETA_SPONSORSHIP_WALLET", testWallet);
    const client = createSponsoredSmartAccountClient(
      { address } as unknown as SmartAccount,
      chainId
    );
    const paymaster = client.paymaster as PaymasterClient;
    await expect(paymaster.getPaymasterData({ ...operation, chainId })).rejects.toThrow();
    expect(fetch.mock.calls[0]![0]).toBe(
      throughAgent
        ? "/api/beta/sponsorship/challenge"
        : `https://api.pimlico.io/v2/${chainId}/rpc?apikey=test-api-key`
    );
    expect(client.paymasterContext).toEqual(
      throughAgent ? undefined : { sponsorshipPolicyId: "general-policy" }
    );
  });
});
