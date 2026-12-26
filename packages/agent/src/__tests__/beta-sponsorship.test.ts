import { Hono } from "hono";
import {
  concat,
  encodeAbiParameters,
  encodeFunctionData,
  parseAbi,
  parseAbiParameters,
  zeroAddress,
  type Hex,
} from "viem";
import { entryPoint07Address } from "viem/account-abstraction";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer, type AgentServer } from "../api/server";
import { registerBetaSponsorshipRoute } from "../api/routes/beta-sponsorship";
import { readBetaSponsorshipConfig } from "../services/beta-sponsorship";
import { logger } from "../services/logger";

const root = "0xf401f34378384713222d1d21f63359cc4e8a858a";
const usdc = "0xaf88d065e77c8cc2239327c5edb3a432268e5831";
const dai = "0xda10009cbd5d07dd0cecc66161fc93d7c9000da1";
const arb = "0x912ce59144191c1204e64559fe8253a0e49e6548";
const sender = "0x1000000000000000000000000000000000000001";
const stageEnv = {
  APP_ENV: "staging",
  PIMLICO_BETA_API_KEY: "fixture-server-credential",
  BETA_SPONSORSHIP_POLICY_ID: "sp_beta_fixture",
  BETA_SPONSORSHIP_TOKEN: "fixture-operator-token-32-characters",
} as const;

const join = { target: root, value: 0n, callData: "0xb10006a6" } as const;
const transfer = encodeFunctionData({
  abi: parseAbi(["function transfer(address,uint256)"]),
  args: [sender, 1n],
});
const sendUsdc = { target: usdc, value: 0n, callData: transfer } as const;
const sendDai = { ...sendUsdc, target: dai } as const;
const sendArb = { ...sendUsdc, target: arb } as const;

function kernelCall(
  calls: readonly (typeof join | typeof sendUsdc | typeof sendDai | typeof sendArb)[],
  mode?: Hex
) {
  const first = calls[0]!;
  const payload =
    calls.length === 1
      ? concat([first.target, `0x${first.value.toString(16).padStart(64, "0")}`, first.callData])
      : encodeAbiParameters(parseAbiParameters("(address target,uint256 value,bytes callData)[]"), [
          calls,
        ]);
  return encodeFunctionData({
    abi: parseAbi(["function execute(bytes32,bytes)"]),
    args: [mode ?? `0x${calls.length === 1 ? "00" : "01"}${"00".repeat(31)}`, payload],
  });
}

function operation(callData: Hex) {
  return {
    sender,
    callData,
    nonce: "0x0",
    callGasLimit: "0x20000",
    verificationGasLimit: "0xf4240",
    preVerificationGas: "0x10000",
    maxFeePerGas: "0x4000000",
    maxPriorityFeePerGas: "0x0",
  };
}

const initialDeployment = {
  factory: "0xd703aae79538628d27099b8c4f621be4ccd142d5",
  factoryData: encodeFunctionData({
    abi: parseAbi(["function deployWithFactory(address,bytes,bytes32)"]),
    args: ["0x2577507b78c2008ff367261cb6285d44ba5ef2e9", "0x1234", `0x${"00".repeat(32)}`],
  }),
} as const;

const paymasterData = {
  paymaster: "0x2000000000000000000000000000000000000002",
  paymasterData: "0x1234",
  paymasterVerificationGasLimit: "0x10000",
  paymasterPostOpGasLimit: "0x0",
};

describe("beta sponsorship endpoint", () => {
  let app: AgentServer | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  function start(env: NodeJS.ProcessEnv = stageEnv) {
    const upstream = vi.fn(async (_url: URL, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      const result =
        request.method === "pm_getPaymasterStubData"
          ? paymasterData
          : { paymaster: paymasterData.paymaster, paymasterData: paymasterData.paymasterData };
      return Response.json({ jsonrpc: "2.0", id: request.id, result });
    });
    const config = readBetaSponsorshipConfig(env);
    app = createServer({
      isAIReady: () => true,
      fundingSweepIntervalMs: 0,
      chatMessageSweepIntervalMs: 0,
      gardenJoinRequestSweepIntervalMs: 0,
      betaSponsorship: config && { ...config, fetch: upstream as unknown as typeof fetch },
    });
    return upstream;
  }

  function request(params: unknown[], options?: { method?: string; authorization?: string }) {
    return app!.request("/api/beta/sponsorship", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: options?.authorization ?? `Bearer ${stageEnv.BETA_SPONSORSHIP_TOKEN}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: options?.method ?? "pm_getPaymasterData",
        params,
      }),
    });
  }

  it.each([
    [
      "a first-time root garden join",
      { ...operation(kernelCall([join])), ...initialDeployment },
      "pm_getPaymasterData",
    ],
    ["a USDC transfer", operation(kernelCall([sendUsdc])), "pm_getPaymasterData"],
    [
      "an atomic USDC and DAI batch",
      operation(kernelCall([sendUsdc, sendDai])),
      "pm_getPaymasterStubData",
    ],
  ])("relays %s with the server credential and policy", async (_name, userOperation, method) => {
    const upstream = start();
    const response = await request([userOperation, entryPoint07Address, "0xa4b1"], { method });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      jsonrpc: "2.0",
      id: 7,
      result:
        method === "pm_getPaymasterStubData"
          ? paymasterData
          : { paymaster: paymasterData.paymaster, paymasterData: paymasterData.paymasterData },
    });
    expect(upstream).toHaveBeenCalledOnce();
    const [url, init] = upstream.mock.calls[0]!;
    expect(url.hostname).toBe("api.pimlico.io");
    expect(url.searchParams.get("apikey")).toBe(stageEnv.PIMLICO_BETA_API_KEY);
    expect(JSON.parse(String(init.body))).toEqual({
      jsonrpc: "2.0",
      id: 7,
      method,
      params: [
        userOperation,
        entryPoint07Address,
        "0xa4b1",
        { sponsorshipPolicyId: "sp_beta_fixture" },
      ],
    });
  });

  it.each([
    ["an unlisted token", operation(kernelCall([sendArb])), entryPoint07Address, "0xa4b1"],
    [
      "a mixed allowlist batch",
      operation(kernelCall([sendUsdc, sendArb])),
      entryPoint07Address,
      "0xa4b1",
    ],
    ["malformed Kernel calldata", operation("0x"), entryPoint07Address, "0xa4b1"],
    [
      "a non-atomic execution mode",
      operation(kernelCall([join], `0x0001${"00".repeat(30)}`)),
      entryPoint07Address,
      "0xa4b1",
    ],
    [
      "an unlisted factory",
      { ...operation(kernelCall([join])), ...initialDeployment, factory: sender },
      entryPoint07Address,
      "0xa4b1",
    ],
    ["the wrong chain", operation(kernelCall([join])), entryPoint07Address, "0xa4ec"],
    ["the wrong EntryPoint", operation(kernelCall([join])), zeroAddress, "0xa4b1"],
  ])("denies %s before calling Pimlico", async (_name, userOperation, entryPoint, chain) => {
    const upstream = start();
    const response = await request([userOperation, entryPoint, chain]);
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("rejects a client-selected policy and transaction submission", async () => {
    const upstream = start();
    const params = [operation(kernelCall([join])), entryPoint07Address, "0xa4b1"];
    expect((await request([...params, { sponsorshipPolicyId: "sp_other" }])).status).toBe(400);
    expect((await request(params, { method: "eth_sendUserOperation" })).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("requires the beta operator token and caps operator requests", async () => {
    const upstream = start();
    const params = [operation(kernelCall([join])), entryPoint07Address, "0xa4b1"];
    expect((await request(params, { authorization: "" })).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
    for (let i = 0; i < 30; i += 1) expect((await request(params)).status).toBe(200);
    expect((await request(params)).status).toBe(429);
    expect(upstream).toHaveBeenCalledTimes(30);
  });

  it("checks the signed call and nonce for the single beta wallet before forwarding", async () => {
    const betaApp = new Hono();
    const config = readBetaSponsorshipConfig({ ...stageEnv, BETA_SPONSORSHIP_WALLET: sender })!;
    const upstream = vi.fn(async () =>
      Response.json({ jsonrpc: "2.0", id: 7, result: paymasterData })
    );
    const verify = vi.fn<(input: { message: string }) => Promise<boolean>>();
    registerBetaSponsorshipRoute(
      betaApp,
      { ...config, fetch: upstream as unknown as typeof fetch },
      verify
    );

    const origin = "https://beta.greengoods.app";
    const base = "/api/beta/sponsorship";
    const draft = (userOperation: ReturnType<typeof operation>) => ({
      jsonrpc: "2.0",
      id: 7,
      method: "pm_getPaymasterData",
      params: [userOperation, entryPoint07Address, "0xa4b1"],
    });
    const post = (path: string, body: object, requestOrigin = origin) =>
      betaApp.request(path, {
        method: "POST",
        headers: { Origin: requestOrigin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const joinOperation = operation(kernelCall([join]));
    const initial = await post(`${base}/challenge`, draft(joinOperation));
    expect(initial.status).toBe(200);
    expect(initial.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    const challenge = (await initial.json()) as { message: string; expiresAt: number };
    verify.mockImplementation(async ({ message }) => message === challenge.message);
    const walletProof = { signature: "0x1234", expiresAt: challenge.expiresAt };

    expect((await post(base, draft(joinOperation))).status).toBe(401);
    expect(
      (await post(base, { ...draft({ ...joinOperation, sender: usdc }), walletProof })).status
    ).toBe(403);
    expect(
      (await post(base, { ...draft(joinOperation), walletProof }, "https://greengoods.app")).status
    ).toBe(401);
    expect(
      (await post(base, { ...draft({ ...joinOperation, nonce: "0x1" }), walletProof })).status
    ).toBe(401);
    expect(
      (await post(base, { ...draft(operation(kernelCall([sendUsdc]))), walletProof })).status
    ).toBe(401);
    expect(upstream).not.toHaveBeenCalled();

    expect((await post(base, { ...draft(joinOperation), walletProof })).status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
    expect(verify).toHaveBeenLastCalledWith(
      expect.objectContaining({ address: sender, chainId: 42161 })
    );
  });

  it("answers unavailable and records it when the wallet proof cannot be checked", async () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const betaApp = new Hono();
    const config = readBetaSponsorshipConfig({ ...stageEnv, BETA_SPONSORSHIP_WALLET: sender })!;
    registerBetaSponsorshipRoute(betaApp, config, async () => {
      throw new Error("RPC timeout");
    });
    const response = await betaApp.request("/api/beta/sponsorship", {
      method: "POST",
      headers: { Origin: "https://beta.greengoods.app", "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "pm_getPaymasterData",
        params: [operation(kernelCall([join])), entryPoint07Address, "0xa4b1"],
        walletProof: { signature: "0x1234", expiresAt: Math.floor(Date.now() / 1000) + 60 },
      }),
    });

    expect(response.status).toBe(503);
    expect(logged).toHaveBeenCalledWith(
      { route: "beta-sponsorship", stage: "wallet_proof", errorName: "Error" },
      "Public route unavailable"
    );
    logged.mockRestore();
  });

  it("keeps the upstream credential and provider errors out of responses", async () => {
    const upstream = start();
    upstream.mockRejectedValueOnce(
      new Error(`upstream URL included ${stageEnv.PIMLICO_BETA_API_KEY}`)
    );
    const response = await request([operation(kernelCall([join])), entryPoint07Address, "0xa4b1"]);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      jsonrpc: "2.0",
      id: 7,
      error: { code: -32002, message: "Paymaster request failed" },
    });
  });

  it.each([
    { ...stageEnv, APP_ENV: "production" },
    { ...stageEnv, FLY_APP_NAME: "green-goods" },
    {
      ...stageEnv,
      PIMLICO_BETA_API_KEY: undefined,
      PIMLICO_API_KEY: "existing-agent-key",
      VITE_PIMLICO_API_KEY: "browser-key",
    },
  ] as const)("does not mount the route outside a configured staging Agent", async (env) => {
    const upstream = start(env);
    expect(
      (await request([operation(kernelCall([join])), entryPoint07Address, "0xa4b1"])).status
    ).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});
