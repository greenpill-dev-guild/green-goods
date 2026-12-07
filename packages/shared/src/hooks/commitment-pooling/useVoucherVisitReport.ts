/**
 * useVoucherVisitReport Hook
 *
 * The steward's report of a member's hub day (PRD-1670), for Confirm Your Visit: PRD-1669's read,
 * the latest report a steward of the promise's pool or its lead provider attached before the
 * promise went ReadyForConfirmation. Null while there is none; the split still starts from what
 * the escrow holds, never from a report alone.
 *
 * @module hooks/commitment-pooling/useVoucherVisitReport
 */

import { useQuery } from "@tanstack/react-query";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import type { VoucherVisitReport } from "../../modules/commitment-pooling/voucher-console";
import {
  readVisitEvidenceDocument,
  readVoucherVisitReports,
} from "../../modules/commitment-pooling/voucher-visit-report";
import { readVoucherPromiseFacts } from "../../modules/commitment-pooling/voucher-promise-facts";
import { greenGoodsIndexer } from "../../modules/data/graphql-client";

/** The visit report on a hub-day promise, read only while `enabled`. */
export function useVoucherVisitReport(input: {
  chainId: number;
  commitmentId: bigint | null;
  enabled: boolean;
}): {
  report: VoucherVisitReport | null;
  isLoading: boolean;
  /** Some evidence, or who may report, couldn't be read: no report here may still be one. */
  unreadable: boolean;
  retry: () => void;
} {
  const { chainId, commitmentId, enabled } = input;
  const query = useQuery({
    queryKey: commitmentPoolingKeys.voucherVisitReport(chainId, commitmentId?.toString() ?? ""),
    queryFn: async () => {
      const id = commitmentId!;
      // Who may report: the promise's lead, and the stewards of the garden whose pool holds it.
      const facts = (
        await readVoucherPromiseFacts({ chainId, commitmentIds: [id] }, greenGoodsIndexer)
      ).get(id);
      // A promise the index can't place yet: who may report is unknown, so no report is no answer.
      if (!facts?.garden) return { report: null, unreadable: true };
      const { reports, unreadable } = await readVoucherVisitReports(
        {
          chainId,
          garden: facts.garden,
          promises: [{ commitmentId: id, leadProvider: facts.leadProvider }],
        },
        { reader: greenGoodsIndexer, readJson: readVisitEvidenceDocument }
      );
      return { report: reports.get(id) ?? null, unreadable };
    },
    enabled: enabled && commitmentId !== null,
    staleTime: 30_000,
  });
  return {
    report: query.data?.report ?? null,
    isLoading: query.isLoading,
    unreadable: query.isError || query.data?.unreadable === true,
    retry: () => void query.refetch(),
  };
}
