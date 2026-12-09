import { custom, isHex } from "viem";
import { createPaymasterClient, type SmartAccount } from "viem/account-abstraction";
import {
  BETA_SPONSORSHIP_PATH,
  BETA_SPONSORSHIP_PROOF_LIFETIME,
  buildBetaSponsorshipMessage,
} from "../../public-contracts/beta-sponsorship";

type Proof = { expiresAt: number; signature: `0x${string}` };

async function post(path: string, body: object) {
  const response = await fetch(`${BETA_SPONSORSHIP_PATH}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error("Beta gas sponsorship request failed");
  return response.json();
}

export function createBetaPaymaster(account: SmartAccount) {
  let currentProof: { operation: string; proof: Promise<Proof> } | undefined;

  return createPaymasterClient({
    transport: custom(
      {
        async request({ method, params }) {
          if (
            (method !== "pm_getPaymasterStubData" && method !== "pm_getPaymasterData") ||
            !Array.isArray(params) ||
            !params[0] ||
            typeof params[0] !== "object"
          )
            throw new Error("Unsupported beta sponsorship request");

          const [op, entryPoint, chainId] = params;
          const {
            sender,
            nonce,
            callData,
            factory,
            factoryData,
            callGasLimit,
            verificationGasLimit,
            preVerificationGas,
            maxFeePerGas,
            maxPriorityFeePerGas,
          } = op;
          if (typeof sender !== "string" || typeof nonce !== "string" || !isHex(callData)) {
            throw new Error("Invalid beta UserOperation");
          }
          const body = {
            jsonrpc: "2.0",
            id: 1,
            method,
            params: [
              {
                sender,
                nonce,
                callData,
                factory,
                factoryData,
                callGasLimit,
                verificationGasLimit,
                preVerificationGas,
                maxFeePerGas,
                maxPriorityFeePerGas,
              },
              entryPoint,
              chainId,
            ],
          };
          const operation = JSON.stringify([sender, nonce, callData, factory, factoryData]);
          let pending = currentProof?.operation === operation ? currentProof : undefined;
          let walletProof: Proof;
          try {
            if (!pending || (await pending.proof).expiresAt <= Date.now() / 1000 + 5) {
              const sign = async (): Promise<Proof> => {
                const challenge: { expiresAt?: unknown; message?: unknown } = await post(
                  "/challenge",
                  body
                );
                const { expiresAt, message } = challenge;
                const expectedOperation = { sender, nonce, callData, factory, factoryData };
                const now = Date.now() / 1000;
                if (
                  typeof expiresAt !== "number" ||
                  !Number.isSafeInteger(expiresAt) ||
                  expiresAt <= now ||
                  expiresAt > now + BETA_SPONSORSHIP_PROOF_LIFETIME + 60 ||
                  message !== buildBetaSponsorshipMessage(expectedOperation, expiresAt) ||
                  !account.signMessage
                ) {
                  throw new Error("Invalid beta sponsorship challenge");
                }
                return { expiresAt, signature: await account.signMessage({ message }) };
              };
              pending = { operation, proof: sign() };
              currentProof = pending;
            }
            walletProof = await pending.proof;
          } catch (error) {
            if (currentProof === pending) currentProof = undefined;
            throw error;
          }
          const response = await post("", { ...body, walletProof });
          if (!response?.result) throw new Error("Invalid beta sponsorship response");
          return response.result;
        },
      },
      { retryCount: 0 }
    ),
  });
}
