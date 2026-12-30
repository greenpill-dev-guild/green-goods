/**
 * The approvals given in a set of gardens, read together and de-duplicated.
 *
 * @module hooks/work/useAggregatedApprovals
 */

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { DEFAULT_RETRY_COUNT, STALE_TIME_MEDIUM } from "../../config/query-keys/constants";
import { approvalsKeys } from "../../config/query-keys/work";
import { getWorkApprovals } from "../../modules/data/eas";
import type { EASWorkApproval } from "../../types/eas-responses";
import type { Address } from "../../types/domain";

/**
 * Fetch work approvals for multiple recipients, de-duplicate by approval ID,
 * and return a flat array.
 *
 * @param recipients - Array of addresses (e.g. garden IDs) to query
 * @returns De-duplicated approvals across all recipients
 */
export async function fetchApprovalsByRecipients(recipients: string[]) {
  if (recipients.length === 0) return [];

  const uniqueRecipients = Array.from(
    new Map(
      recipients.filter(Boolean).map((recipient) => [recipient.toLowerCase(), recipient])
    ).values()
  );

  const approvalGroups = await Promise.all(
    uniqueRecipients.map((recipient) => getWorkApprovals(recipient))
  );

  const approvalById = new Map<string, (typeof approvalGroups)[number][number]>();
  for (const approvals of approvalGroups) {
    for (const approval of approvals) {
      approvalById.set(approval.id, approval);
    }
  }

  return Array.from(approvalById.values());
}

interface GardenApprovals {
  account: Address;
  gardens: string[];
  approvals: EASWorkApproval[];
}

/**
 * The approvals in every garden an account sent work to. An older page of work can add a garden,
 * which starts a new read; the last one answered stands in until then, so the list on screen does
 * not empty. `isRead` says which gardens the approvals given cover.
 */
export function useGardenApprovals(account: Address | undefined, gardens: string[]) {
  const query = useQuery({
    queryKey: approvalsKeys.byMyWorkGardens(account, gardens),
    queryFn: () => fetchApprovalsByRecipients(gardens),
    enabled: !!account && gardens.length > 0,
    staleTime: STALE_TIME_MEDIUM,
    retry: DEFAULT_RETRY_COUNT,
  });
  const [held, setHeld] = useState<GardenApprovals>();
  const { data } = query;
  useEffect(() => {
    if (!account || !data) return;
    setHeld((last) =>
      last?.approvals === data && last.account === account
        ? last
        : { account, gardens, approvals: data }
    );
  }, [account, data, gardens]);
  const standIn = held?.account === account ? held : undefined;
  return {
    ...query,
    data: data ?? standIn?.approvals,
    isRead: (garden: string) =>
      data !== undefined || Boolean(standIn && standIn.gardens.includes(garden)),
  };
}
