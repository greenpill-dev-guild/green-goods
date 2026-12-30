import type { Address } from "../../types/domain";
import type { CommitmentSeriesCycleSummaryRecord, CommitmentSeriesRecord } from "./types";
import { SERIES_FIELDS, type RawRow, integer, mapSeries, number, queryRows } from "./data-core";

export async function getCommitmentSeries(input: {
  chainId: number;
  poolId?: bigint;
  holder?: Address;
  state?: string;
}): Promise<CommitmentSeriesRecord[]> {
  const declarations = ["$chainId: Int!"];
  const clauses = ["chainId: { _eq: $chainId }", "creationSeen: { _eq: true }"];
  const variables: Record<string, unknown> = { chainId: input.chainId };
  if (input.poolId !== undefined) {
    declarations.push("$poolId: numeric!");
    clauses.push("poolId: { _eq: $poolId }");
    variables.poolId = input.poolId.toString();
  }
  if (input.holder) {
    declarations.push("$holder: String!");
    clauses.push("currentHolder: { _eq: $holder }");
    variables.holder = input.holder.toLowerCase();
  }
  if (input.state) {
    declarations.push("$state: commitmentseriesstate!");
    clauses.push("state: { _eq: $state }");
    variables.state = input.state;
  }
  const query = `query CommitmentSeriesList(${declarations.join(", ")}) { CommitmentSeries(where: { ${clauses.join(", ")} }, order_by: { seriesId: desc }) { ${SERIES_FIELDS} } }`;
  return (await queryRows(query, variables, "CommitmentSeries", "getCommitmentSeries")).map(
    mapSeries
  );
}

export function mapSeriesCycleSummary(row: RawRow): CommitmentSeriesCycleSummaryRecord {
  return {
    id: String(row.id),
    chainId: number(row.chainId),
    seriesId: integer(row.seriesId),
    seriesEntityId: String(row.seriesEntityId),
    cycleId: integer(row.cycleId),
    cycleEntityId: String(row.cycleEntityId),
    poolId: integer(row.poolId),
    poolEntityId: String(row.poolEntityId),
    instanceCount: integer(row.instanceCount),
    offeredCount: integer(row.offeredCount),
    acceptedCount: integer(row.acceptedCount),
    readyCount: integer(row.readyCount),
    fulfilledCount: integer(row.fulfilledCount),
    cancelledCount: integer(row.cancelledCount),
    expiredCount: integer(row.expiredCount),
    disputedCount: integer(row.disputedCount),
    updatedAt: number(row.updatedAt),
  };
}
