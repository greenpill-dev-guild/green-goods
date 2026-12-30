import type { Address } from "../../types/domain";
import { greenGoodsIndexer } from "../data/graphql-client";
import type { SettlementAccountDetail } from "./types";
import { type RawRow } from "./data-core";
import { mapSettlementAccount, mapSettlementGardenRoute } from "./data-settlement-mappers";

export async function getSettlementAccount(
  sourceChainId: number,
  garden: Address
): Promise<SettlementAccountDetail> {
  const normalizedGarden = garden.toLowerCase();
  const accountId = `${sourceChainId}-${normalizedGarden}`;
  const query = `query SettlementAccount($accountId: String!, $sourceChainId: Int!, $garden: String!) {
    SettlementAccount(where: { id: { _eq: $accountId } }, limit: 1) {
      id chainId garden gardenId accountChainId account active recoveryOwners rolesModifier roleKey
      allowanceKey permissionsConfigHash recoveryConfigHash recoveryThreshold updatedAt
    }
    SettlementGardenRoute(where: { sourceChainId: { _eq: $sourceChainId }, garden: { _eq: $garden } }, limit: 1) {
      id chainId sourceChainId garden gardenId settlementAccountId safe rolesModifier roleKey
      allowanceKey permissionsConfigHash active configuredAt updatedAt
    }
  }`;
  const result = await greenGoodsIndexer.query<Record<string, RawRow[]>>(
    query,
    { accountId, sourceChainId, garden: normalizedGarden },
    "getSettlementAccount"
  );
  if (result.error) throw result.error;
  return {
    account: result.data?.SettlementAccount?.[0]
      ? mapSettlementAccount(result.data.SettlementAccount[0])
      : null,
    route: result.data?.SettlementGardenRoute?.[0]
      ? mapSettlementGardenRoute(result.data.SettlementGardenRoute[0])
      : null,
  };
}
