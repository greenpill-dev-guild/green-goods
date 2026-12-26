import type { Enum } from "envio";

import { CAPITAL_TYPE_MAP, DOMAIN_TYPE_MAP } from "./constants";

type Capital = Enum<"Capital">;
type Domain = Enum<"Domain">;

export function mapDomainType(value: bigint): Domain {
  return DOMAIN_TYPE_MAP[Number(value)] ?? "UNKNOWN";
}

export function expandDomainMask(mask: number): Domain[] {
  const domains: Domain[] = [];
  if (mask & 1) domains.push("SOLAR");
  if (mask & 2) domains.push("AGRO");
  if (mask & 4) domains.push("EDU");
  if (mask & 8) domains.push("WASTE");
  return domains;
}

export function mapCapitalType(value: bigint): Capital {
  return CAPITAL_TYPE_MAP[Number(value)] ?? "UNKNOWN";
}
