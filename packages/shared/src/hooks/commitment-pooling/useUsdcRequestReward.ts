import { useQuery } from "@tanstack/react-query";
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
      source: "recognition",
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
  return { read, pay, selectedIds: pay.selectedIds, select: pay.select };
}
