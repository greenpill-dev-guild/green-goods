import {
  createOpenfortKernelAccount,
  createPasskeyKernelAccount,
} from "@green-goods/shared/modules/auth/passkey-kernel-account";
import { Hono } from "hono";
import {
  concat,
  createPublicClient,
  custom,
  encodeAbiParameters,
  encodeFunctionData,
  parseAbi,
  parseAbiParameters,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { entryPoint07Address } from "viem/account-abstraction";
import { toAccount } from "viem/accounts";
import { arbitrum } from "viem/chains";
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
const tokenCall = (signature: string, args: readonly unknown[]) => ({
  ...sendUsdc,
  callData: encodeFunctionData({ abi: parseAbi([signature]), args } as never) as Hex,
});

type Call = { target: Address; value: bigint; callData: Hex };

function kernelCall(calls: readonly Call[], mode?: Hex) {
  const first = calls[0];
  const payload =
    first && calls.length === 1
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

const kernel033Factory = "0x2577507b78c2008ff367261cb6285d44ba5ef2e9";
const deployThrough = (kernelFactory: Address) => ({
  factory: "0xd703aae79538628d27099b8c4f621be4ccd142d5" as Address,
  factoryData: encodeFunctionData({
    abi: parseAbi(["function deployWithFactory(address,bytes,bytes32)"]),
    args: [kernelFactory, "0x1234", zeroHash],
  }),
});
const initialDeployment = deployThrough(kernel033Factory);

// The most gas and the highest price the Agent will ask the sponsor to cover in one operation.
const gasCeilings = {
  callGasLimit: 3_000_000n,
  verificationGasLimit: 3_000_000n,
  preVerificationGas: 500_000n,
  maxFeePerGas: 1_000_000_000n,
  maxPriorityFeePerGas: 1_000_000_000n,
};
const atGasCeilings = Object.fromEntries(
  Object.entries(gasCeilings).map(([field, limit]) => [field, `0x${limit.toString(16)}`])
);

// Public fixture data only: a curve generator point and an owner that refuses to sign.
const fixturePasskey = {
  id: "3q2-7w",
  signingId: "3q2-7w",
  publicKey:
    "0x046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5",
} as const;
const betaOrigin = "https://beta.greengoods.app";
const betaPath = "/api/beta/sponsorship";
const betaDraft = (userOperation: object) => ({
  jsonrpc: "2.0",
  id: 7,
  method: "pm_getPaymasterData",
  params: [userOperation, entryPoint07Address, "0xa4b1"],
});

/** The route as the beta site reaches it, with the wallet check and the sponsor both faked. */
function startBetaWallet(verify: (input: { message: string }) => Promise<boolean>) {
  const betaApp = new Hono();
  const config = readBetaSponsorshipConfig({ ...stageEnv, BETA_SPONSORSHIP_WALLET: sender })!;
  const upstream = vi.fn(async () =>
    Response.json({ jsonrpc: "2.0", id: 7, result: paymasterData })
  );
  registerBetaSponsorshipRoute(
    betaApp,
    { ...config, fetch: upstream as unknown as typeof fetch },
    verify
  );
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    betaApp.request(path, {
      method: "POST",
      headers: { Origin: betaOrigin, "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  return { betaApp, post, upstream };
}

const refuseToSign = async (): Promise<never> => {
  throw new Error("Fixture owners never sign");
};
const fixtureOwner = toAccount({
  address: sender,
  signMessage: refuseToSign,
  signTypedData: refuseToSign,
  signTransaction: refuseToSign,
});
/** Reads as Arbitrum with no account deployed yet, and never reaches a network. */
const undeployedChain = createPublicClient({
  chain: arbitrum,
  transport: custom({
    request: async ({ method }) => {
      if (method === "eth_getCode") return "0x";
      throw new Error(`Unexpected RPC method: ${method}`);
    },
  }),
}).extend(() => ({
  call: async () => ({ data: encodeAbiParameters([{ type: "address" }], [sender]) }),
})) as unknown as Parameters<typeof createPasskeyKernelAccount>[0]["client"];
const passkeyAccount = (profile?: Parameters<typeof createPasskeyKernelAccount>[0]["profile"]) =>
  createPasskeyKernelAccount({
    client: undeployedChain,
    chainId: arbitrum.id,
    credential: fixturePasskey,
    rpId: "greengoods.app",
    profile,
  });

const paymasterData = {
  paymaster: "0x2000000000000000000000000000000000000002",
  paymasterData: "0x1234",
  paymasterVerificationGasLimit: "0x10000",
  paymasterPostOpGasLimit: "0x0",
};

describe("beta sponsorship endpoint", () => {
  let app: AgentServer | undefined;

  afterEach(async () => {
    vi.useRealTimers();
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

  // The policy pins factories and calldata by hand, so check it against what sign-in really builds.
  it.each([
    ["a legacy Kernel 0.3.1 passkey", () => passkeyAccount()],
    ["a Kernel 0.3.3 passkey", () => passkeyAccount("kernel-0.3.3")],
    ["a pilot Kernel 0.3.3 passkey", () => passkeyAccount("kernel-0.3.3-pilot")],
    [
      "an email account",
      () => createOpenfortKernelAccount({ client: undeployedChain, owner: fixtureOwner }),
    ],
  ])("covers the first operation %s builds, alone and in a batch", async (_name, build) => {
    const upstream = start();
    const account = await build();
    const joinCall = { to: join.target, value: join.value, data: join.callData };
    const sendCall = { to: sendUsdc.target, value: sendUsdc.value, data: sendUsdc.callData };
    const deployment = await account.getFactoryArgs();
    expect(deployment.factory).toBeDefined();
    for (const calls of [[joinCall], [joinCall, sendCall]]) {
      const userOperation = {
        ...operation(await account.encodeCalls(calls)),
        ...deployment,
        sender: account.address,
      };
      const response = await request([userOperation, entryPoint07Address, "0xa4b1"]);
      expect(response.status).toBe(200);
    }
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it.each<[string, Call[]]>([
    ["a join that also sends ETH", [{ ...join, value: 1n }]],
    ["ETH hidden in a batch", [join, { ...sendUsdc, value: 1n }]],
    ["a join of another garden", [{ ...join, target: sender }]],
    ["another call on the root garden", [{ ...join, callData: transfer }]],
    ["a join with trailing calldata", [{ ...join, callData: concat([join.callData, "0x00"]) }]],
    ["a token approval", [tokenCall("function approve(address,uint256)", [sender, 1n])]],
    [
      "a transfer from someone else",
      [tokenCall("function transferFrom(address,address,uint256)", [sender, root, 1n])],
    ],
    [
      "a transfer to the zero address",
      [tokenCall("function transfer(address,uint256)", [zeroAddress, 1n])],
    ],
    ["a transfer with trailing calldata", [{ ...sendUsdc, callData: concat([transfer, "0x00"]) }]],
    ["an empty batch", []],
    ["more than eight calls", Array.from({ length: 9 }, () => sendUsdc)],
  ])("denies %s before calling Pimlico", async (_name, calls) => {
    const upstream = start();
    const response = await request([operation(kernelCall(calls)), entryPoint07Address, "0xa4b1"]);
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ["an unlisted factory behind the meta factory", deployThrough(sender)],
    ["a factory with no data", { factory: initialDeployment.factory }],
    ["factory data with no factory", { factoryData: initialDeployment.factoryData }],
    [
      "another call on a listed factory",
      { factory: kernel033Factory, factoryData: initialDeployment.factoryData },
    ],
    [
      "a deployment with trailing calldata",
      { ...initialDeployment, factoryData: concat([initialDeployment.factoryData, "0x00"]) },
    ],
  ])("denies a first operation with %s", async (_name, deployment) => {
    const upstream = start();
    const userOperation = { ...operation(kernelCall([join])), ...deployment };
    const response = await request([userOperation, entryPoint07Address, "0xa4b1"]);
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("covers eight calls at every gas ceiling", async () => {
    const upstream = start();
    const calls = Array.from({ length: 8 }, () => sendUsdc);
    const userOperation = { ...operation(kernelCall(calls)), ...atGasCeilings };
    const response = await request([userOperation, entryPoint07Address, "0xa4b1"]);
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it.each([
    ...Object.entries(gasCeilings).map(
      ([field, limit]) =>
        [`${field} above its ceiling`, { [field]: `0x${(limit + 1n).toString(16)}` }] as const
    ),
    ["a missing gas limit", { callGasLimit: undefined }] as const,
    ["a paymaster the caller chose", { paymaster: sender }] as const,
    ["a zero sender", { sender: zeroAddress }] as const,
  ])("rejects %s", async (_name, change) => {
    const upstream = start();
    const userOperation = { ...operation(kernelCall([join])), ...change };
    const response = await request([userOperation, entryPoint07Address, "0xa4b1"]);
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses an oversized body", async () => {
    const upstream = start();
    const response = await request(["0".repeat(32 * 1024), entryPoint07Address, "0xa4b1"]);
    expect(response.status).toBe(413);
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
    const verify = vi.fn<(input: { message: string }) => Promise<boolean>>();
    const { post, upstream } = startBetaWallet(verify);
    const base = betaPath;
    const draft = betaDraft;
    const joinOperation = { ...operation(kernelCall([join])), ...initialDeployment };
    const initial = await post(`${base}/challenge`, draft(joinOperation));
    expect(initial.status).toBe(200);
    expect(initial.headers.get("Access-Control-Allow-Origin")).toBe(betaOrigin);
    const challenge = (await initial.json()) as { message: string; expiresAt: number };
    verify.mockImplementation(async ({ message }) => message === challenge.message);
    const walletProof = { signature: "0x1234", expiresAt: challenge.expiresAt };

    expect((await post(base, draft(joinOperation))).status).toBe(401);
    expect(
      (await post(base, { ...draft({ ...joinOperation, sender: usdc }), walletProof })).status
    ).toBe(403);
    expect(
      (
        await post(
          base,
          { ...draft(joinOperation), walletProof },
          { Origin: "https://greengoods.app" }
        )
      ).status
    ).toBe(401);
    expect(
      (await post(base, { ...draft({ ...joinOperation, nonce: "0x1" }), walletProof })).status
    ).toBe(401);
    expect(
      (
        await post(base, {
          ...draft({ ...joinOperation, callData: kernelCall([sendUsdc]) }),
          walletProof,
        })
      ).status
    ).toBe(401);
    const otherDeployment = deployThrough("0xaac5d4240af87249b3f71bc8e4a2cae074a3e419");
    expect(
      (await post(base, { ...draft({ ...joinOperation, ...otherDeployment }), walletProof })).status
    ).toBe(401);
    expect(upstream).not.toHaveBeenCalled();

    expect((await post(base, { ...draft(joinOperation), walletProof })).status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
    expect(verify).toHaveBeenLastCalledWith(
      expect.objectContaining({ address: sender, chainId: 42161, ...initialDeployment })
    );
  });

  it.each([
    ["has expired", { expiresIn: 0 }],
    ["outlives the five minutes a challenge allows", { expiresIn: 301 }],
    ["has an empty signature", { signature: "0x" }],
    ["has half a byte", { signature: "0x123" }],
    ["has an oversized signature", { signature: `0x${"00".repeat(4097)}` }],
  ])("refuses a wallet proof that %s without checking it", async (_name, change) => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z"), toFake: ["Date"] });
    const verify = vi.fn(async () => true);
    const { post, upstream } = startBetaWallet(verify);
    const { expiresIn, signature } = { expiresIn: 300, signature: "0x1234", ...change };
    const response = await post(betaPath, {
      ...betaDraft(operation(kernelCall([join]))),
      walletProof: { signature, expiresAt: Date.now() / 1000 + expiresIn },
    });
    expect(response.status).toBe(401);
    expect(verify).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  });

  it("issues a challenge only to the beta wallet, for an operation the policy covers", async () => {
    const { post } = startBetaWallet(async () => true);
    const challenge = `${betaPath}/challenge`;
    const joinOperation = operation(kernelCall([join]));
    expect((await post(challenge, betaDraft({ ...joinOperation, sender: usdc }))).status).toBe(403);
    expect((await post(challenge, betaDraft(operation(kernelCall([sendArb]))))).status).toBe(403);
    // The operator token sponsors directly; it is no way into the wallet's challenge.
    const operator = {
      Origin: "https://greengoods.app",
      Authorization: `Bearer ${stageEnv.BETA_SPONSORSHIP_TOKEN}`,
    };
    expect((await post(challenge, betaDraft(joinOperation), operator)).status).toBe(401);
  });

  it("counts challenges and sends together, apart from the operator's requests", async () => {
    const { post, upstream } = startBetaWallet(async () => false);
    const draft = betaDraft(operation(kernelCall([join])));
    const walletProof = { signature: "0x1234", expiresAt: Math.floor(Date.now() / 1000) + 60 };
    for (let i = 0; i < 15; i += 1) {
      expect((await post(`${betaPath}/challenge`, draft)).status).toBe(200);
      expect((await post(betaPath, { ...draft, walletProof })).status).toBe(401);
    }
    const limited = await post(betaPath, { ...draft, walletProof });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(upstream).not.toHaveBeenCalled();
    const authorization = `Bearer ${stageEnv.BETA_SPONSORSHIP_TOKEN}`;
    expect((await post(betaPath, draft, { Authorization: authorization })).status).toBe(200);
  });

  it("answers a preflight from the beta site only", async () => {
    const { betaApp } = startBetaWallet(async () => true);
    const preflight = (origin: string) =>
      betaApp.request(betaPath, { method: "OPTIONS", headers: { Origin: origin } });
    const allowed = await preflight(betaOrigin);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe(betaOrigin);
    const refused = await preflight("https://greengoods.app");
    expect(refused.status).toBe(403);
    expect(refused.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("answers unavailable and records it when the wallet proof cannot be checked", async () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const { post } = startBetaWallet(async () => {
      throw new Error("RPC timeout");
    });
    const response = await post(betaPath, {
      ...betaDraft(operation(kernelCall([join]))),
      walletProof: { signature: "0x1234", expiresAt: Math.floor(Date.now() / 1000) + 60 },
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
    ["names no paymaster", { ...paymasterData, paymaster: undefined }],
    [
      "asks for more gas than the ceiling",
      { ...paymasterData, paymasterPostOpGasLimit: "0x2dc6c1" },
    ],
  ])("does not pass on a sponsor answer that %s", async (_name, result) => {
    const upstream = start();
    upstream.mockResolvedValueOnce(Response.json({ jsonrpc: "2.0", id: 7, result }));
    const response = await request([operation(kernelCall([join])), entryPoint07Address, "0xa4b1"]);
    expect(response.status).toBe(502);
  });

  it("closes the browser path when the beta wallet is cleared, and keeps the operator's", async () => {
    start({ ...stageEnv, BETA_SPONSORSHIP_WALLET: " " });
    const params = [operation(kernelCall([join])), entryPoint07Address, "0xa4b1"];
    const fromBeta = (path: string) =>
      app!.request(path, {
        method: "POST",
        headers: { Origin: betaOrigin, "Content-Type": "application/json" },
        body: JSON.stringify(betaDraft(params[0] as object)),
      });
    expect((await fromBeta(betaPath)).status).toBe(401);
    expect((await fromBeta(`${betaPath}/challenge`)).status).toBe(401);
    expect((await request(params)).status).toBe(200);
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
    { ...stageEnv, BETA_SPONSORSHIP_POLICY_ID: undefined },
    { ...stageEnv, BETA_SPONSORSHIP_POLICY_ID: "beta_fixture" },
    { ...stageEnv, BETA_SPONSORSHIP_TOKEN: "short-operator-token" },
    { ...stageEnv, BETA_SPONSORSHIP_WALLET: "not-an-address" },
    { ...stageEnv, BETA_SPONSORSHIP_WALLET: zeroAddress },
  ] as const)("does not mount the route outside a configured staging Agent", async (env) => {
    const upstream = start(env);
    expect(
      (await request([operation(kernelCall([join])), entryPoint07Address, "0xa4b1"])).status
    ).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});
