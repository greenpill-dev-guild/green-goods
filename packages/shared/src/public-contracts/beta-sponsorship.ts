import { isHex, keccak256, type Hex } from "viem";

export const BETA_SPONSORSHIP_ORIGIN = "https://beta.greengoods.app";
export const BETA_SPONSORSHIP_PATH = "/api/beta/sponsorship";
export const BETA_SPONSORSHIP_PROOF_LIFETIME = 300;

export function buildBetaSponsorshipMessage(
  operation: {
    sender: string;
    nonce: string;
    callData: Hex;
    factory?: unknown;
    factoryData?: unknown;
  },
  expiresAt: number
) {
  const factory = typeof operation.factory === "string" ? operation.factory.toLowerCase() : "none";
  const factoryData =
    typeof operation.factoryData === "string" && isHex(operation.factoryData)
      ? keccak256(operation.factoryData)
      : "none";
  return [
    "Authorize Green Goods beta gas sponsorship",
    `Site: ${BETA_SPONSORSHIP_ORIGIN}`,
    "Chain: 42161",
    `Wallet: ${operation.sender.toLowerCase()}`,
    `Operation nonce: ${operation.nonce.toLowerCase()}`,
    `Calls hash: ${keccak256(operation.callData)}`,
    `Factory: ${factory}`,
    `Factory data hash: ${factoryData}`,
    `Expires: ${new Date(expiresAt * 1000).toISOString()}`,
  ].join("\n");
}
