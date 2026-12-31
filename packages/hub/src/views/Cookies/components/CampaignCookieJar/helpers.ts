import type { Address, Garden } from "@green-goods/shared/types/domain";
import { parseUnits } from "viem";

export const PUBLIC_COOKIE_BASE_URL = "https://greengoods.app/cookies";

export function parseAmountInput(value: string, decimals: number): bigint | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return parseUnits(trimmed, decimals);
  } catch {
    return null;
  }
}

export function publicJarLink(jarAddress: Address): string {
  return `${PUBLIC_COOKIE_BASE_URL}?jar=${jarAddress}`;
}

export function haveSameAddressSet(left: readonly Address[], right: readonly Address[]): boolean {
  if (left.length !== right.length) return false;
  const rightKeys = new Set(right.map((address) => address.toLowerCase()));
  return left.every((address) => rightKeys.has(address.toLowerCase()));
}

export function normalizeMetadataField(value: string | undefined): string {
  return value?.trim() ?? "";
}

export function gardensForAggregation(gardens: readonly Garden[]) {
  return gardens.map((garden) => ({
    id: garden.id,
    name: garden.name,
    stewards: garden.stewards,
  }));
}

export function formatCampaignDate(seconds: number | undefined, locale: string): string | null {
  if (!seconds) return null;
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(seconds * 1000);
}

export function mergeGardenSelection(current: readonly string[], gardenIds: readonly string[]) {
  const seen = new Set(current.map((id) => id.toLowerCase()));
  const next = [...current];
  for (const gardenId of gardenIds) {
    const key = gardenId.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(gardenId);
  }
  return next;
}
