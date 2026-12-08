import { getStablecoinSendableTokens } from "@green-goods/shared/config/tokens";
import type { Address, Garden } from "@green-goods/shared/types/domain";
import { formatUnits, getAddress, isAddress, isAddressEqual, zeroAddress } from "viem";
import { arbitrum } from "viem/chains";

const DIGNITY_GARDEN_TOKEN_ID = 18n;
const RATE_MAX_AGE_MS = 5 * 24 * 60 * 60 * 1000;

export const VALR_URL = "https://www.valr.com/";
export const VALR_CASH_OUT_NETWORK = arbitrum;
export const VALR_CASH_OUT_TOKEN = getStablecoinSendableTokens(arbitrum.id).find(
  (token) => token.symbol === "USDC" && token.supported
);
export const ZAR_RATE_QUERY_KEY = ["wallet", "reference-rate", "USD", "ZAR"] as const;

export function isDignityGardener(gardens: readonly Garden[] | undefined, account: Address) {
  // Token 18 is Dignity's garden in the Arbitrum deployment's GardensModule (PRD-1658).
  return gardens?.some(
    (garden) =>
      garden.chainId === arbitrum.id &&
      garden.tokenID === DIGNITY_GARDEN_TOKEN_ID &&
      garden.gardeners.some((gardener) => isAddressEqual(gardener, account))
  );
}

export async function fetchRandReferenceRate(signal: AbortSignal) {
  const response = await fetch("https://api.frankfurter.dev/v2/rate/USD/ZAR", {
    signal,
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new Error("Rand reference rate unavailable");
  const { base, quote, rate, date } = (await response.json()) as Record<string, unknown>;
  if (
    base !== "USD" ||
    quote !== "ZAR" ||
    typeof rate !== "number" ||
    !Number.isFinite(rate) ||
    rate <= 0 ||
    typeof date !== "string"
  ) {
    throw new Error("Invalid rand reference rate");
  }
  return { rate, date };
}

export function estimateRand(
  amount: bigint,
  decimals: number,
  reference: Awaited<ReturnType<typeof fetchRandReferenceRate>> | undefined
) {
  if (!reference) return undefined;
  const age = Date.now() - Date.parse(reference.date);
  if (!Number.isFinite(age) || age < 0 || age > RATE_MAX_AGE_MS) return undefined;
  // The reference uses one US dollar per USDC. VALR supplies its own price at sale.
  return Number(formatUnits(amount, decimals)) * reference.rate;
}

export function valrDepositAddress(input: string, account: Address) {
  const address = input.trim();
  if (!isAddress(address) || address === zeroAddress || isAddressEqual(address, account)) {
    return null;
  }
  return getAddress(address);
}

function valrAddressKey(account: Address) {
  return `green-goods:valr:arbitrum-usdc:v1:${account.toLowerCase()}`;
}

export function readValrDepositAddress(account: Address) {
  try {
    return valrDepositAddress(localStorage.getItem(valrAddressKey(account)) ?? "", account);
  } catch {
    return null;
  }
}

export function saveValrDepositAddress(account: Address, address: Address) {
  try {
    localStorage.setItem(valrAddressKey(account), address);
  } catch {
    // The send can succeed on devices where site storage is blocked.
  }
}
