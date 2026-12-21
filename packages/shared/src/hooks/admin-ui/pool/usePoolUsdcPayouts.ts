/**
 * usePoolUsdcPayouts Hook
 *
 * The garden's kept promises that still owe USDC from its Safe, and one Safe transaction that pays
 * them together from the Pool tab. Which promises it covers is fixed by the chain, never ticked
 * (`reward-pay-bulk`): every owner has to build the same transaction for their approvals to count.
 * A reward part's split is read from its G$ payout plan, a USDC-only Request's from its validated
 * recognition roster, and every share's paid state from the reward payer; the payment reads them
 * again, and the Safe, before any signature (`reward-pay-send`).
 *
 * @module hooks/admin-ui/pool/usePoolUsdcPayouts
 */

import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import type { Hex } from "viem";
import { commitmentPoolingKeys } from "../../../config/query-keys/commitment-pooling";
import { readPayoutShareRecipients } from "../../../modules/commitment-pooling/data-settlement-chain";
import { readUsdcRequestPayout } from "../../../modules/commitment-pooling/data-usdc-request";
import type { CommitmentMetadataV1 } from "../../../modules/commitment-pooling/metadata";
import { rewardUsdcToken } from "../../../modules/commitment-pooling/reward-legs";
import {
  planUsdcPayout,
  REWARD_SHARES_PER_SAFE_TRANSACTION,
  readUsdcPayoutEntry,
  selectUsdcPayoutCandidates,
  type UsdcPayoutCandidate,
  type UsdcPayoutEntry,
  type UsdcPayoutPlan,
  usdcPayoutNeedsAttention,
  usdcPayoutStillMatches,
} from "../../../modules/commitment-pooling/reward-pay-bulk";
import {
  type RewardPayOutcome,
  type RewardSafePaymentRead,
  readRewardSafePayment,
  sendRewardSharePayment,
} from "../../../modules/commitment-pooling/reward-pay-send";
import { gardenRewardPayment } from "../../../modules/commitment-pooling/reward-payer";
import { createRewardPayChain } from "../../../modules/commitment-pooling/reward-safe-chain";
import {
  type RewardSafeSyncOutcome,
  sendRewardSafeSync,
} from "../../../modules/commitment-pooling/reward-safe-sync";
import type { CommitmentReadModel } from "../../../modules/commitment-pooling/types-core";
import type { Address } from "../../../types/domain";
import { getNetworkContracts } from "../../../utils/blockchain/contracts";
import { usePrimaryAddress } from "../../auth/usePrimaryAddress";
import { useTransactionSender } from "../../blockchain/useTransactionSender";
import { useRewardSafeBalance } from "../../commitment-pooling/useRewardSafeBalance";

/** The payment this visit sent: paid, or out and not confirmed yet. */
interface UsdcPayoutSent {
  status: "paid" | "unconfirmed";
  promises: number;
  total: bigint;
  transactionHash: Hex | null;
  /** The garden whose Safe paid: another garden's Pool tab never shows it. */
  garden: Address;
}

export interface PoolUsdcPayouts {
  /** Something to show: a payment to make, or promises that couldn't be read or paid together. */
  available: boolean;
  /** The garden's Safe on this chain, which holds and pays the USDC. */
  safe: Address | null;
  symbol: string;
  decimals: number;
  /** The one payment the chain allows now; null until every candidate has been read. */
  plan: UsdcPayoutPlan | null;
  /** The most shares one payment carries; the promises past it wait for the next one. */
  sharesPerPayment: number;
  isReading: boolean;
  /** The Safe's balance in the payout token; null until it reads. */
  balance: bigint | null;
  /** Where the Safe's payment of the plan stands, read afresh; null with nothing to pay. */
  payment: RewardSafePaymentRead | null;
  paymentReading: boolean;
  paymentReadFailed: boolean;
  /** The connected account, which pays only as a steward with a seat on the Safe. */
  account: Address | null;
  /** A passkey's payment is sponsored; a wallet shows its own fee. */
  sponsored: boolean;
  /** The last payment this visit sent, so the card ends on it. */
  sent: UsdcPayoutSent | null;
  isPaying: boolean;
  /**
   * The connected owner's approval of the payment, or the payment when theirs completes it. Bound
   * to the Safe transaction the steward reviewed: a payment that changed since is refused.
   */
  pay: (intent: "approve" | "pay", reviewed: Hex) => Promise<RewardPayOutcome>;
  /** The connected steward brings the Safe's signers up to date before approving. */
  syncSigners: () => Promise<RewardSafeSyncOutcome>;
  /** Reads the promises that failed, the Safe's balance and the payment again. */
  recheck: () => void;
}

export function usePoolUsdcPayouts(input: {
  chainId: number;
  garden: Address;
  commitments: readonly CommitmentReadModel[];
  /** The promises' words by CID, which declare their USDC parts. */
  metadataByCID: ReadonlyMap<string, CommitmentMetadataV1>;
  /**
   * The words are still arriving. A promise whose words haven't loaded has no known USDC part, so
   * no payment is planned until they have: every owner plans from the same promises.
   */
  metadataLoading: boolean;
  /** Pause background reads while a modal overlays the Promises tab. */
  paused?: boolean;
}): PoolUsdcPayouts {
  const { chainId, garden, commitments, metadataByCID, metadataLoading, paused = false } = input;
  const queryClient = useQueryClient();
  const sender = useTransactionSender();
  const account = usePrimaryAddress();
  const [isPaying, setIsPaying] = useState(false);
  const [sent, setSent] = useState<UsdcPayoutSent | null>(null);
  // The share set just sent: not read or offered again until the list moves on or Check Again.
  const [held, setHeld] = useState<string | null>(null);
  const reward = gardenRewardPayment(chainId, garden);
  const token = rewardUsdcToken(chainId);
  const promiseModule = getNetworkContracts(chainId).commitmentPoolingModule;
  const safe = reward?.safe ?? null;
  const rewardToken = reward?.token ?? null;
  const readRecipients = (commitmentId: bigint) =>
    readPayoutShareRecipients({ chainId, commitmentId });

  const candidates = useMemo(
    () =>
      rewardToken
        ? selectUsdcPayoutCandidates({
            chainId,
            garden,
            token: rewardToken,
            commitments,
            metadataByCID,
          })
        : [],
    [rewardToken, chainId, garden, commitments, metadataByCID]
  );

  const entries = useQueries({
    queries: candidates.map((candidate) => ({
      queryKey: commitmentPoolingKeys.usdcPayoutEntry(chainId, candidate.commitmentId, safe ?? ""),
      queryFn: (): Promise<UsdcPayoutEntry> => {
        if (!reward) throw new Error("This garden has no reward Safe on this chain");
        const chain = createRewardPayChain(chainId);
        return readUsdcPayoutEntry({
          chainId,
          promiseModule,
          safe: reward.safe,
          candidate,
          readRecipients,
          paidBy: (shareId) => chain.paidBy(reward.payer, shareId),
          readRequest: readUsdcRequestPayout,
        });
      },
      enabled: reward !== null && !paused,
      // A promise with nothing left to pay stays that way: the payer never unpays a share.
      staleTime: (query: { state: { data?: UsdcPayoutEntry } }) =>
        query.state.data?.status === "nothing-owed" ? Number.POSITIVE_INFINITY : 30_000,
      refetchOnWindowFocus: paused ? false : undefined,
      refetchOnReconnect: paused ? false : undefined,
      retry: 1,
    })),
    combine: (results) => ({
      answered: results.every((result) => result.data !== undefined || result.isError),
      anyOwed: results.some((result) => result.data?.status === "owed"),
      entries: results.map(
        (result, index): UsdcPayoutEntry =>
          result.data ?? { candidate: candidates[index] as UsdcPayoutCandidate, status: "unread" }
      ),
      refetchFailed: () => {
        for (const result of results) if (result.isError) void result.refetch();
      },
    }),
  });
  const answered = entries.answered && !metadataLoading;
  const plan = reward && answered ? planUsdcPayout(entries.entries) : null;
  const parts = plan?.parts ?? [];
  const shareKey = plan?.shareIds.join(",") ?? "";
  const entryKey = (commitmentId: bigint | string) =>
    commitmentPoolingKeys.usdcPayoutEntry(chainId, commitmentId, safe ?? "");
  const partIds = parts.map((entry) => entry.commitmentId.toString()).join(",");

  const balance = useRewardSafeBalance({ chainId, garden, enabled: parts.length > 0 });

  // Keyed on the reader too: the read says whether they wear the garden's steward hat.
  const paymentKey = commitmentPoolingKeys.rewardSafeBulkPayment(
    chainId,
    safe ?? "",
    `${shareKey}|${account ?? ""}`
  );
  const paymentEnabled = reward !== null && parts.length > 0 && shareKey !== held && !paused;
  const payment = useQuery({
    queryKey: paymentKey,
    queryFn: () => {
      if (!reward) throw new Error("This garden has no reward Safe on this chain");
      return readRewardSafePayment({
        chain: createRewardPayChain(chainId),
        payer: reward.payer,
        safe: reward.safe,
        gate: reward.gate,
        signerHat: reward.signerHat,
        viewer: account ?? null,
        parts,
      });
    },
    enabled: paymentEnabled,
    // Approvals, the nonce and the balance change on chain without this app.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: paused ? false : undefined,
    refetchOnReconnect: paused ? false : undefined,
  });

  // A share paid since the read (from a promise's own page, say): read the list again, once.
  const stale =
    paymentEnabled && payment.data?.status === "refused" && payment.data.refusal === "already-paid";
  useEffect(() => {
    if (!stale) return;
    for (const commitmentId of partIds.split(",")) {
      void queryClient.invalidateQueries({
        queryKey: commitmentPoolingKeys.usdcPayoutEntry(chainId, commitmentId, safe ?? ""),
      });
    }
  }, [stale, partIds, chainId, safe, queryClient]);

  /** Everything a payment changes: the plan, each promise's own page, and the Safe's balance. */
  const refreshAfterPayment = (paid: readonly bigint[], landed: boolean) =>
    Promise.all([
      landed ? undefined : queryClient.invalidateQueries({ queryKey: paymentKey }),
      balance.refetch(),
      ...paid.flatMap((commitmentId) =>
        commitmentPoolingKeys
          .usdcPaidPromise(chainId, commitmentId, safe ?? "")
          .map((queryKey) => queryClient.invalidateQueries({ queryKey }))
      ),
    ]);

  const pay = async (intent: "approve" | "pay", reviewed: Hex): Promise<RewardPayOutcome> => {
    if (!reward || parts.length === 0) {
      return { status: "refused-before-asking", refusal: "no-shares" };
    }
    if (!sender || !account) return { status: "refused-before-asking", refusal: "not-a-steward" };
    if (!paymentEnabled || payment.isError || payment.data?.status !== "ready") {
      return { status: "refused-before-asking", refusal: "unreadable" };
    }
    const paying = parts;
    const total = plan?.total ?? 0n;
    let landed = false;
    setIsPaying(true);
    try {
      const outcome = await sendRewardSharePayment({
        sender,
        chain: createRewardPayChain(chainId),
        chainId,
        payer: reward.payer,
        safe: reward.safe,
        gate: reward.gate,
        signerHat: reward.signerHat,
        account,
        intent,
        parts: paying,
        verifySelection: () =>
          usdcPayoutStillMatches({
            chainId,
            promiseModule,
            parts: paying,
            readRecipients,
            readRequest: readUsdcRequestPayout,
          }),
        expectedTransactionHash: reviewed,
      });
      if (outcome.status === "paid" || outcome.status === "unconfirmed") {
        landed = true;
        setHeld(shareKey);
        queryClient.removeQueries({ queryKey: paymentKey, exact: true });
        setSent({
          status: outcome.status,
          promises: paying.length,
          total,
          transactionHash: outcome.transactionHash,
          garden,
        });
      }
      return outcome;
    } finally {
      setIsPaying(false);
      await refreshAfterPayment(
        paying.map((part) => part.commitmentId),
        landed
      );
    }
  };

  const syncSigners = async (): Promise<RewardSafeSyncOutcome> => {
    if (!reward) return { status: "refused-before-asking", refusal: "unreadable" };
    if (!sender || !account) return { status: "refused-before-asking", refusal: "not-a-steward" };
    setIsPaying(true);
    try {
      return await sendRewardSafeSync({
        sender,
        chain: createRewardPayChain(chainId),
        chainId,
        safe: reward.safe,
        gate: reward.gate,
        signerHat: reward.signerHat,
        account,
      });
    } finally {
      setIsPaying(false);
      await queryClient.invalidateQueries({ queryKey: paymentKey });
    }
  };

  const shownSent = sent?.garden === garden ? sent : null;
  return {
    // While a newly kept promise is read, the card keeps its place rather than blink out.
    available:
      reward !== null &&
      (usdcPayoutNeedsAttention(plan) ||
        isPaying ||
        shownSent !== null ||
        (!answered && entries.anyOwed)),
    safe,
    symbol: token?.symbol ?? "USDC",
    decimals: token?.decimals ?? 6,
    plan,
    sharesPerPayment: REWARD_SHARES_PER_SAFE_TRANSACTION,
    isReading: reward !== null && candidates.length > 0 && !answered,
    balance: balance.balance,
    // A held payment's cached read would offer Pay again; only the one being read is shown.
    payment: paymentEnabled ? (payment.data ?? null) : null,
    paymentReading: paymentEnabled && payment.data === undefined && !payment.isError,
    paymentReadFailed: paymentEnabled && payment.isError,
    account: account ?? null,
    sponsored: sender?.authMode === "passkey",
    sent: shownSent,
    isPaying,
    pay,
    syncSigners,
    recheck: () => {
      setHeld(null);
      setSent((current) => (current?.status === "unconfirmed" ? null : current));
      const unread = (plan?.skipped ?? []).filter((skip) => skip.reason === "unread");
      for (const id of [...parts, ...unread.map((skip) => skip.candidate)]) {
        void queryClient.invalidateQueries({ queryKey: entryKey(id.commitmentId) });
      }
      entries.refetchFailed();
      void balance.refetch();
      // Cleared, not refetched: the cached read from before the payment would offer Pay again.
      void queryClient.resetQueries({ queryKey: paymentKey });
    },
  };
}
