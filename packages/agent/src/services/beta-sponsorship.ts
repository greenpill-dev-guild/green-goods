import {
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  isAddress,
  parseAbi,
  parseAbiParameters,
  slice,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { entryPoint07Address } from "viem/account-abstraction";

const arbitrumChainId = "0xa4b1";
const rootGarden = "0xf401f34378384713222d1d21f63359cc4e8a858a";
const transferableTokens = new Set([
  "0xaf88d065e77c8cc2239327c5edb3a432268e5831", // Arbitrum USDC
  "0xda10009cbd5d07dd0cecc66161fc93d7c9000da1", // Arbitrum DAI
]);

const kernelMetaFactory = "0xd703aae79538628d27099b8c4f621be4ccd142d5";
const kernelFactories = new Set([
  "0x2577507b78c2008ff367261cb6285d44ba5ef2e9",
  "0xaac5d4240af87249b3f71bc8e4a2cae074a3e419",
]);
const executionAbi = parseAbi(["function execute(bytes32 mode, bytes executionCalldata)"]);
const batchAbi = parseAbiParameters("(address target, uint256 value, bytes callData)[] calls");
const metaFactoryAbi = parseAbi(["function deployWithFactory(address,bytes,bytes32)"]);
const directFactoryAbi = parseAbi(["function createAccount(bytes,bytes32)"]);
const joinAbi = parseAbi(["function joinGarden()"]);
const tokenAbi = parseAbi(["function transfer(address,uint256)"]);
const singleMode = `0x${"00".repeat(32)}`;
const batchMode = `0x01${"00".repeat(31)}`;
const maxCalls = 8;

const gasBounds = {
  callGasLimit: 3_000_000n,
  verificationGasLimit: 3_000_000n,
  preVerificationGas: 500_000n,
  maxFeePerGas: 1_000_000_000n,
  maxPriorityFeePerGas: 1_000_000_000n,
};
const maxNonce = (1n << 256n) - 1n;
const userOperationFields = new Set([
  "sender",
  "nonce",
  "factory",
  "factoryData",
  "callData",
  "signature",
  ...Object.keys(gasBounds),
]);

interface BetaSponsorshipConfig {
  apiKey: string;
  policyId: string;
  operatorToken: string;
  testWallet?: Address;
  fetch?: typeof fetch;
}

type PaymasterMethod = "pm_getPaymasterData" | "pm_getPaymasterStubData";
type RpcId = string | number;
type SponsorshipRequest = {
  id: RpcId;
  method: PaymasterMethod;
  userOperation: Record<string, unknown> & { sender: Address; nonce: Hex; callData: Hex };
};
type Call = { target: Address; value: bigint; callData: Hex };

export function readBetaSponsorshipConfig(
  env: NodeJS.ProcessEnv
): BetaSponsorshipConfig | undefined {
  if (env.APP_ENV !== "staging") return undefined;
  if (env.FLY_APP_NAME && env.FLY_APP_NAME !== "green-goods-agent-staging") return undefined;
  const apiKey = env.PIMLICO_BETA_API_KEY?.trim();
  const policyId = env.BETA_SPONSORSHIP_POLICY_ID?.trim();
  const operatorToken = env.BETA_SPONSORSHIP_TOKEN?.trim();
  if (
    !apiKey ||
    !policyId ||
    !/^sp_[a-z0-9_]+$/.test(policyId) ||
    !operatorToken ||
    operatorToken.length < 32
  ) {
    return undefined;
  }
  const testWallet = env.BETA_SPONSORSHIP_WALLET?.trim();
  if (testWallet && !isNonzeroAddress(testWallet)) return undefined;
  return { apiKey, policyId, operatorToken, testWallet };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isByteString(value: unknown, maxBytes: number): value is Hex {
  return (
    typeof value === "string" &&
    value.length <= 2 + maxBytes * 2 &&
    /^0x(?:[a-f\d]{2})*$/.test(value.toLowerCase())
  );
}

function isQuantity(value: unknown, limit: bigint): value is Hex {
  return (
    typeof value === "string" &&
    value.length <= 66 &&
    /^0x(?:0|[1-9a-f][a-f\d]*)$/i.test(value) &&
    BigInt(value) <= limit
  );
}

function isNonzeroAddress(value: unknown): value is Address {
  return (
    typeof value === "string" &&
    isAddress(value, { strict: false }) &&
    value.toLowerCase() !== zeroAddress
  );
}

function decodeKernelCalls(data: Hex): Call[] {
  const outer = decodeFunctionData({ abi: executionAbi, data });
  if (encodeFunctionData({ abi: executionAbi, ...outer }).toLowerCase() !== data.toLowerCase()) {
    return [];
  }
  const [mode, execution] = outer.args;
  if (mode.toLowerCase() === singleMode && execution.length >= 106) {
    return [
      {
        target: slice(execution, 0, 20),
        value: BigInt(slice(execution, 20, 52)),
        callData: slice(execution, 52),
      },
    ];
  }
  if (mode.toLowerCase() !== batchMode) return [];
  const decoded = decodeAbiParameters(batchAbi, execution);
  if (encodeAbiParameters(batchAbi, decoded).toLowerCase() !== execution.toLowerCase()) return [];
  return [...decoded[0]];
}

function isAllowedCall({ target, value, callData }: Call): boolean {
  if (value !== 0n) return false;
  const address = target.toLowerCase();
  if (address === rootGarden)
    return callData.toLowerCase() === encodeFunctionData({ abi: joinAbi });
  if (!transferableTokens.has(address)) return false;
  const transfer = decodeFunctionData({ abi: tokenAbi, data: callData });
  return (
    isNonzeroAddress(transfer.args[0]) &&
    encodeFunctionData({ abi: tokenAbi, ...transfer }).toLowerCase() === callData.toLowerCase()
  );
}

function isAllowedFactory(factory: unknown, factoryData: unknown): boolean {
  if (factory === undefined && factoryData === undefined) return true;
  if (!isNonzeroAddress(factory) || !isByteString(factoryData, 4096)) return false;
  if (factory.toLowerCase() === kernelMetaFactory) {
    const decoded = decodeFunctionData({ abi: metaFactoryAbi, data: factoryData });
    return (
      kernelFactories.has(decoded.args[0].toLowerCase()) &&
      encodeFunctionData({ abi: metaFactoryAbi, ...decoded }).toLowerCase() ===
        factoryData.toLowerCase()
    );
  }
  if (!kernelFactories.has(factory.toLowerCase())) return false;
  const decoded = decodeFunctionData({ abi: directFactoryAbi, data: factoryData });
  return (
    encodeFunctionData({ abi: directFactoryAbi, ...decoded }).toLowerCase() ===
    factoryData.toLowerCase()
  );
}

export function validateBetaSponsorshipRequest(
  input: unknown
): { ok: true; request: SponsorshipRequest } | { ok: false; id: RpcId | null; denied?: true } {
  if (!isRecord(input)) return { ok: false, id: null };
  const { method, params } = input;
  const id =
    typeof input.id === "string" || (typeof input.id === "number" && Number.isSafeInteger(input.id))
      ? input.id
      : null;
  if (
    id === null ||
    input.jsonrpc !== "2.0" ||
    (method !== "pm_getPaymasterData" && method !== "pm_getPaymasterStubData") ||
    !Array.isArray(params) ||
    params.length !== 3
  )
    return { ok: false, id };

  const [operation, entryPoint, chainId] = params;
  if (
    chainId !== arbitrumChainId ||
    typeof entryPoint !== "string" ||
    entryPoint.toLowerCase() !== entryPoint07Address.toLowerCase()
  ) {
    return { ok: false, id, denied: true };
  }
  if (
    !isRecord(operation) ||
    Object.keys(operation).some((field) => !userOperationFields.has(field)) ||
    !isNonzeroAddress(operation.sender) ||
    !isQuantity(operation.nonce, maxNonce) ||
    (operation.signature !== undefined && !isByteString(operation.signature, 4096)) ||
    !isByteString(operation.callData, 4096) ||
    !Object.entries(gasBounds).every(([field, limit]) => isQuantity(operation[field], limit))
  )
    return { ok: false, id };

  try {
    const calls = decodeKernelCalls(operation.callData);
    if (
      !isAllowedFactory(operation.factory, operation.factoryData) ||
      calls.length === 0 ||
      calls.length > maxCalls ||
      !calls.every(isAllowedCall)
    ) {
      return { ok: false, id, denied: true };
    }
  } catch {
    return { ok: false, id, denied: true };
  }
  const { sender, nonce, callData } = operation;
  return {
    ok: true,
    request: { id, method, userOperation: { ...operation, sender, nonce, callData } },
  };
}

export async function requestBetaPaymasterData(
  config: BetaSponsorshipConfig,
  { id, method, userOperation }: SponsorshipRequest
) {
  const endpoint = new URL("https://api.pimlico.io/v2/42161/rpc");
  endpoint.searchParams.set("apikey", config.apiKey);
  const response = await (config.fetch ?? fetch)(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: [
        userOperation,
        entryPoint07Address,
        arbitrumChainId,
        { sponsorshipPolicyId: config.policyId },
      ],
    }),
    signal: AbortSignal.timeout(10_000),
    redirect: "error",
  });
  if (!response.ok) return undefined;
  const envelope: unknown = await response.json();
  if (
    !isRecord(envelope) ||
    envelope.jsonrpc !== "2.0" ||
    envelope.id !== id ||
    envelope.error !== undefined ||
    !isRecord(envelope.result)
  )
    return undefined;
  const {
    paymaster,
    paymasterData,
    paymasterVerificationGasLimit,
    paymasterPostOpGasLimit,
    isFinal,
  } = envelope.result;
  if (
    !isNonzeroAddress(paymaster) ||
    !isByteString(paymasterData, 4096) ||
    (paymasterVerificationGasLimit !== undefined &&
      !isQuantity(paymasterVerificationGasLimit, gasBounds.verificationGasLimit)) ||
    (paymasterPostOpGasLimit !== undefined &&
      !isQuantity(paymasterPostOpGasLimit, gasBounds.callGasLimit))
  )
    return undefined;
  return {
    paymaster,
    paymasterData,
    ...(paymasterVerificationGasLimit === undefined ? {} : { paymasterVerificationGasLimit }),
    ...(paymasterPostOpGasLimit === undefined ? {} : { paymasterPostOpGasLimit }),
    ...(method === "pm_getPaymasterStubData" && typeof isFinal === "boolean" ? { isFinal } : {}),
  };
}
