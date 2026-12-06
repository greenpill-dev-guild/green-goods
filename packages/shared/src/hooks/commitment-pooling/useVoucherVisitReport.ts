/**
 * useVoucherVisitReport Hook
 *
 * The steward's report of a member's hub day (PRD-1670), for Confirm Your Visit: the promise's
 * newest evidence whose payload parses as a visit report (PRD-1669's read). Null while there is
 * none; the split still starts from what the escrow holds, never from a report alone.
 *
 * @module hooks/commitment-pooling/useVoucherVisitReport
 */

import { useQuery } from "@tanstack/react-query";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import type { VoucherVisitReport } from "../../modules/commitment-pooling/voucher-console";
import { readVoucherVisitReports } from "../../modules/commitment-pooling/voucher-visit-report";
import { greenGoodsIndexer } from "../../modules/data/graphql-client";

async function readEvidenceDocument(cid: string): Promise<unknown> {
  const { commitmentDocumentStore } = await import(
    "../../modules/commitment-pooling/document-store"
  );
  return commitmentDocumentStore.readJson(cid);
}

/** The visit report on a hub-day promise, read only while `enabled`. */
export function useVoucherVisitReport(input: {
  chainId: number;
  commitmentId: bigint | null;
  enabled: boolean;
}): { report: VoucherVisitReport | null; isLoading: boolean } {
  const { chainId, commitmentId, enabled } = input;
  const query = useQuery({
    queryKey: commitmentPoolingKeys.voucherVisitReport(chainId, commitmentId?.toString() ?? ""),
    queryFn: async () => {
      const { reports } = await readVoucherVisitReports(
        { chainId, commitmentIds: [commitmentId!] },
        { reader: greenGoodsIndexer, readJson: readEvidenceDocument }
      );
      return reports.get(commitmentId!) ?? null;
    },
    enabled: enabled && commitmentId !== null,
    staleTime: 30_000,
  });
  return { report: query.data ?? null, isLoading: query.isLoading };
}
