import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import { readUsdcRequestReward } from "../../modules/commitment-pooling/data-usdc-request";
import type {
  CommitmentReadModel,
  CommitmentContributorRecord,
} from "../../modules/commitment-pooling/types-core";
import { previewUsdcRequestTerms } from "../../modules/commitment-pooling/usdc-request-preview";
import { getRewardPayerDeployment } from "../../utils/blockchain/contracts";
import { useRewardSharePayment } from "./useRewardShares";

interface RequestRewardInput {
  commitment: CommitmentReadModel;
  rewardVersion: number | undefined;
  contributors: readonly CommitmentContributorRecord[] | undefined;
}
/** Token terms are visible at creation. Recognition and delivery are checked after fulfillment. */
export function useUsdcRequestReward(input: RequestRewardInput) {
  const { commitment, rewardVersion, contributors } = input;
  const terms = previewUsdcRequestTerms({ rewardVersion: rewardVersion ?? 0, request: commitment });
  const entries = (contributors ?? [])
    .flatMap((row) =>
      row.active &&
      row.approvedWorkCredits + row.evidenceCredits > 0 &&
      row.recognitionWeightBps !== null
        ? [{ contributor: row.contributor, recognitionWeightBps: row.recognitionWeightBps }]
        : []
    )
    .sort((a, b) => a.contributor.toLowerCase().localeCompare(b.contributor.toLowerCase()));
  const enabled =
    !!terms &&
    commitment.onchainState === "FULFILLED" &&
    commitment.counterpartyKind === "INDIVIDUAL" &&
    !!contributors;
  const queryKey = [
    ...commitmentPoolingKeys.usdcRequestReward(commitment.chainId, commitment.commitmentId),
    commitment.metadataCID,
    terms?.leg.amount.toString(),
    terms?.safe,
    commitment.considerationPaid,
    entries,
  ] as const;
  const readFresh = () => readUsdcRequestReward({ commitment, rewardVersion, entries });
  const query = useQuery({
    queryKey,
    queryFn: readFresh,
    enabled,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const reward = enabled && !query.isError ? (query.data ?? null) : null;
  return {
    terms,
    reward,
    queryKey,
    readFresh,
    refetch: query.refetch,
    isReading: enabled && query.isPending,
    readFailed: enabled && (query.isError || query.data === null),
  };
}

/** The Hub's selection is a subset of an exact, currently owed vector. The whole
 * vector and Request are revalidated before each approval and execution. */
export function useUsdcRequestPayment(input: RequestRewardInput) {
  const read = useUsdcRequestReward(input);
  const { commitment } = input;
  const { reward } = read;
  const stillOwed = reward?.owed ?? [];
  const request = `${commitment.chainId}:${commitment.commitmentId}`;
  const [selection, setSelection] = useState<{ request: string; ids: readonly string[] } | null>(
    null
  );
  const owedIds = stillOwed.map((share) => share.shareId);
  // Once edited, only those exact selected receipts can enter the proposal, even
  // after a failed read or another steward's payment changes what is still owed.
  const selectedIds =
    selection?.request === request ? owedIds.filter((id) => selection.ids.includes(id)) : owedIds;
  const pay = useRewardSharePayment({
    chainId: commitment.chainId,
    commitmentId: commitment.commitmentId,
    garden: commitment.payerGarden ?? null,
    payer: getRewardPayerDeployment(commitment.chainId)?.address ?? null,
    token: read.terms?.leg.token ?? null,
    shares: reward?.shares ?? [],
    queryKey: read.queryKey,
    isReading: read.isReading,
    readFailed: read.readFailed || reward?.remaining === null,
    selection: {
      ids: selectedIds,
      verify: async () => {
        const fresh = await read.readFresh();
        return (
          fresh !== null &&
          fresh.remaining !== null &&
          stillOwed.length === fresh.owed.length &&
          fresh.owed.every((row, index) => row.shareId === stillOwed[index]?.shareId)
        );
      },
    },
  });
  return {
    read,
    pay,
    selectedIds,
    select: (id: string, checked: boolean) =>
      setSelection((previous) => {
        const prior = previous?.request === request ? previous.ids : owedIds;
        const ids = prior.filter((value) => value !== id);
        return {
          request,
          ids: checked ? [...ids, id] : ids,
        };
      }),
  };
}
