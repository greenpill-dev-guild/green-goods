/**
 * useRewardShares Hook
 *
 * The Safe-paid shares of one promise's reward (PRD-1556): what each person the
 * promise pays is owed in each part, whether the reward payer has recorded it as
 * paid, and how the paying garden's Safe pays what is still owed: one Safe
 * transaction its owners approve from their own accounts. The shares are
 * computed in `modules/commitment-pooling/reward-payer`, the paid state is read
 * from the payer on its chain, and a payment goes through `reward-pay-send`,
 * which reads again before asking for any signature.
 *
 * @module hooks/commitment-pooling/useRewardShares
 */

import { type QueryKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import {
  gardenRewardPayment,
  type RewardPayerShare,
  type RewardShareRecipient,
  readRewardShareTransaction,
  rewardLegShares,
  rewardPayerShareId,
  rewardSharesOwed,
} from "../../modules/commitment-pooling/reward-payer";
import {
  type RewardPayOutcome,
  type RewardPayStep,
  readRewardSafePayment,
  sendRewardSharePayment,
} from "../../modules/commitment-pooling/reward-pay-send";
import { createRewardPayChain } from "../../modules/commitment-pooling/reward-safe-chain";
import {
  type RewardSafeSyncOutcome,
  sendRewardSafeSync,
} from "../../modules/commitment-pooling/reward-safe-sync";
import type { RewardLeg } from "../../modules/commitment-pooling/reward-legs";
import type { Address } from "../../types/domain";
import { isZeroAddress } from "../../utils/blockchain/address";
import { getNetworkContracts, getRewardPayerDeployment } from "../../utils/blockchain/contracts";
import { readPayoutShareRecipients } from "../../modules/commitment-pooling/data-settlement-chain";
import { usePrimaryAddress } from "../auth/usePrimaryAddress";
import { useTransactionSender } from "../blockchain/useTransactionSender";

/** One share and who paid it: null while unpaid, undefined until the payer has answered. */
export interface RewardShareState extends RewardPayerShare {
  shareId: `0x${string}`;
  paidBy: Address | null | undefined;
}

interface RewardSharesInput {
  /** The chain the promise and its Safe-paid parts live on (Arbitrum for the pilot). */
  chainId: number;
  commitmentId: bigint;
  legs: readonly RewardLeg[];
  recipients: readonly RewardShareRecipient[];
}

/** The shares and who paid each, read only: no wallet or sign-in is involved. */
function useRewardShareStates(input: RewardSharesInput) {
  const { chainId, commitmentId } = input;
  const contracts = getNetworkContracts(chainId);
  // The payer counts as deployed only once verify has recorded its address and deploy block.
  const payer = getRewardPayerDeployment(chainId)?.address ?? null;
  const shares = input.legs.flatMap((leg) =>
    leg.chainId === chainId
      ? rewardLegShares({
          promiseChainId: chainId,
          promiseModule: contracts.commitmentPoolingModule,
          commitmentId,
          leg,
          recipients: input.recipients,
        })
      : []
  );
  const ids = shares.map(rewardPayerShareId);
  const enabled = Boolean(payer) && ids.length > 0;
  const read = useQuery({
    queryKey: commitmentPoolingKeys.rewardShares(chainId, commitmentId, ids.join(",")),
    queryFn: async () => {
      const chain = createRewardPayChain(chainId);
      return Promise.all(ids.map((id) => chain.paidBy(payer as Address, id)));
    },
    enabled,
  });
  const states: RewardShareState[] = shares.map((share, index) => {
    const who = read.data?.[index];
    return {
      ...share,
      shareId: ids[index] as `0x${string}`,
      paidBy: who === undefined ? undefined : isZeroAddress(who) ? null : who,
    };
  });
  return {
    payer,
    shares: states,
    queryKey: commitmentPoolingKeys.rewardShares(chainId, commitmentId, ids.join(",")),
    isReading: unanswered(enabled, read),
    readFailed: read.isError,
  };
}

/**
 * A read that should answer and hasn't: loading, or paused while offline or
 * waiting to try again, when TanStack reports neither loading nor an error.
 */
function unanswered(enabled: boolean, read: { data: unknown }): boolean {
  return enabled && read.data === undefined;
}

/**
 * A promise's Safe-paid shares, and paying what is owed from the paying garden's Safe: where the
 * Safe's payment of the owed shares stands, and the connected owner's step towards it.
 */
export function useRewardShares(
  input: RewardSharesInput & {
    /** The garden that pays: its Safe on the promise's chain holds and pays the part. */
    garden: Address | null;
    /** The part being paid, by its token. */
    token: Address | null;
    /** An independently set USDC amount can be paid in selected shares. */
    selectable?: boolean;
  }
) {
  const state = useRewardShareStates(input);
  const selection = input.selectable
    ? {
        source: "settlement" as const,
        verify: async () => {
          const plan = await readPayoutShareRecipients(input);
          if (!plan?.finalized) return false;
          const { chainId, commitmentId } = input;
          const currentIds = input.legs.flatMap((leg) =>
            rewardLegShares({
              promiseChainId: chainId,
              promiseModule: getNetworkContracts(chainId).commitmentPoolingModule,
              commitmentId,
              leg,
              recipients: plan.recipients,
            }).map(rewardPayerShareId)
          );
          return (
            currentIds.slice().sort().join(",") ===
            state.shares
              .map((share) => share.shareId)
              .sort()
              .join(",")
          );
        },
      }
    : undefined;
  return useRewardSharePayment({ ...input, ...state, selection });
}

/** Approve or pay the selected, verified shares from the garden's Safe. */
export function useRewardSharePayment(input: {
  chainId: number;
  commitmentId: bigint;
  payer: Address | null;
  garden: Address | null;
  token: Address | null;
  shares: RewardShareState[];
  queryKey: QueryKey;
  isReading: boolean;
  readFailed: boolean;
  selection?: {
    source: "settlement" | "recognition";
    verify: () => Promise<boolean>;
  };
}) {
  const { chainId, commitmentId, payer, shares: states, queryKey, isReading, readFailed } = input;
  const queryClient = useQueryClient();
  const sender = useTransactionSender();
  const account = usePrimaryAddress();
  const [step, setStep] = useState<RewardPayStep | null>(null);
  const [isPaying, setIsPaying] = useState(false);
  const reward = gardenRewardPayment(chainId, input.garden);
  const safe = reward?.safe ?? null;
  const token = input.token;
  const part = token
    ? states.filter((share) => share.token.toLowerCase() === token.toLowerCase())
    : [];
  // A share whose paid state hasn't answered is neither owed nor paid yet.
  const answered = part.length > 0 && part.every((share) => share.paidBy !== undefined);
  const allOwed = answered && !readFailed ? rewardSharesOwed(part, safe) : [];
  const owedIdsNow = allOwed.map((share) => share.shareId);
  const selectionKey = `${chainId}:${commitmentId}:${token}`;
  const [selection, setSelection] = useState<{ key: string; ids: readonly string[] } | null>(null);
  const selectedIds =
    selection?.key === selectionKey
      ? owedIdsNow.filter((id) => selection.ids.includes(id))
      : owedIdsNow;
  const owed = input.selection
    ? allOwed.filter((share) => selectedIds.includes(share.shareId))
    : allOwed;
  const selected = input.selection ? owed : part;
  const recognition = input.selection?.source === "recognition";
  const owedIds = owed.map((share) => share.shareId).join(",");
  // Keyed on the reader too: the read says whether they wear the garden's steward hat.
  const paymentKey = commitmentPoolingKeys.rewardSafePayment(
    chainId,
    commitmentId,
    safe ?? "",
    `${owedIds}|${account ?? ""}`
  );
  const paymentEnabled = Boolean(payer && safe) && owed.length > 0;
  const payment = useQuery({
    queryKey: paymentKey,
    queryFn: () =>
      readRewardSafePayment({
        chain: createRewardPayChain(chainId),
        payer: payer as Address,
        safe: safe as Address,
        gate: reward?.gate as Address,
        signerHat: reward?.signerHat as bigint,
        viewer: account ?? null,
        partShares: selected,
        shown: owed,
      }),
    enabled: paymentEnabled,
    // Approvals, the nonce and the balance change on chain without this app, so the section reads
    // them afresh whenever it opens rather than from a read made minutes ago.
    staleTime: 0,
    refetchOnMount: "always",
  });

  // A payment read that finds a share paid since the shares were read: read the shares again, so
  // the owed list, and the payment built from it, catch up. Keyed on what the shares read was
  // asked, so it rereads once per stale list, never per render.
  const stale = payment.data?.status === "refused" && payment.data.refusal === "already-paid";
  const shareIds = states.map((share) => share.shareId).join(",");
  useEffect(() => {
    if (!stale) return;
    void queryClient.invalidateQueries({
      queryKey: recognition
        ? commitmentPoolingKeys.usdcRequestReward(chainId, commitmentId)
        : commitmentPoolingKeys.rewardShares(chainId, commitmentId, shareIds),
    });
  }, [stale, owedIds, shareIds, chainId, commitmentId, queryClient, recognition]);

  /**
   * The connected owner's step towards paying every share still owed in the part: their approval
   * of the Safe's payment, or the payment itself when theirs completes the threshold. It reads
   * again before any signature.
   */
  const payOwed = async (intent: "approve" | "pay"): Promise<RewardPayOutcome> => {
    if (!payer || !reward) return { status: "refused-before-asking", refusal: "no-shares" };
    if (!sender || !account) return { status: "refused-before-asking", refusal: "not-a-steward" };
    if (readFailed || payment.isError || payment.data?.status !== "ready") {
      return { status: "refused-before-asking", refusal: "unreadable" };
    }
    setIsPaying(true);
    try {
      return await sendRewardSharePayment({
        sender,
        chain: createRewardPayChain(chainId),
        chainId,
        payer,
        safe: reward.safe,
        gate: reward.gate,
        signerHat: reward.signerHat,
        account,
        intent,
        partShares: selected,
        shown: owed,
        verifySelection: input.selection?.verify,
        expectedTransactionHash: payment.data.transaction.hash,
        onStep: setStep,
      });
    } finally {
      setIsPaying(false);
      setStep(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: paymentKey }),
        // The Pool tab's payment of several promises reads this one's shares too.
        queryClient.invalidateQueries({
          queryKey: commitmentPoolingKeys.usdcPayoutEntry(chainId, commitmentId, safe ?? ""),
        }),
        queryClient.invalidateQueries({
          queryKey: commitmentPoolingKeys
            .rewardSafeBulkPayment(chainId, safe ?? "", "")
            .slice(0, -1),
        }),
      ]);
    }
  };

  /**
   * The connected steward brings the Safe's signers up to date before approving: the gate removes
   * owners who no longer wear the steward hat, and the steward claims a seat if they have none.
   */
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

  return {
    /** Null until the payer is deployed on this chain: nothing can be paid or read. */
    payer,
    /** The paying garden's Safe; null when the garden has none recorded on this chain. */
    safe,
    shares: states,
    /** The part's shares still owed, once every share's paid state has answered. */
    owed,
    remaining:
      answered && !readFailed ? allOwed.reduce((total, share) => total + share.amount, 0n) : null,
    selectedIds,
    select: (id: string, checked: boolean) =>
      setSelection((previous) => {
        const prior = previous?.key === selectionKey ? previous.ids : owedIdsNow;
        const ids = prior.filter((value) => value !== id);
        return { key: selectionKey, ids: checked ? [...ids, id] : ids };
      }),
    isReading,
    readFailed,
    /** Where the Safe's payment of the owed shares stands, read afresh. */
    payment: payment.data ?? null,
    paymentReading: unanswered(paymentEnabled, payment) && !payment.isError,
    paymentReadFailed: payment.isError,
    /** The connected account, which pays only as a steward with a seat on the Safe. */
    account: account ?? null,
    payOwed,
    syncSigners,
    /** Recover the paid-share read before asking for a new Safe proposal. */
    recheckPayment: () => {
      if (readFailed) {
        void queryClient.refetchQueries({ queryKey, exact: true });
      } else {
        void payment.refetch();
      }
    },
    isPaying,
    step,
  };
}

/**
 * A promise's Safe-paid shares for anyone reading the reward, a gardener
 * included: it reads who the G$ payout plan pays, splits each part the same way
 * the steward's Hub does and reads which shares the payer has recorded. Before
 * the plan is finalized there is no split, so no shares.
 */
export function usePromiseRewardShares(input: {
  chainId: number;
  commitmentId: bigint;
  legs: readonly RewardLeg[];
  enabled?: boolean;
}) {
  const payerDeployed = getRewardPayerDeployment(input.chainId) !== null;
  const recipientsEnabled = (input.enabled ?? true) && payerDeployed && input.legs.length > 0;
  const recipientsRead = useQuery({
    queryKey: commitmentPoolingKeys.rewardShareRecipients(input.chainId, input.commitmentId),
    queryFn: () =>
      readPayoutShareRecipients({ chainId: input.chainId, commitmentId: input.commitmentId }),
    enabled: recipientsEnabled,
  });
  const plan = recipientsRead.data ?? null;
  const read = useRewardShareStates({
    chainId: input.chainId,
    commitmentId: input.commitmentId,
    legs: input.legs,
    // A caller that turned the reads off gets none, even from a plan read earlier.
    recipients: recipientsEnabled && plan?.finalized ? plan.recipients : [],
  });
  return {
    ...read,
    splitFixed: plan?.finalized === true,
    /** Either read still to answer: no part's state can be told yet. */
    isReading: unanswered(recipientsEnabled, recipientsRead) || read.isReading,
    readFailed: recipientsRead.isError || read.readFailed,
  };
}

/** The transaction that paid one share, once the payer has recorded it as paid. */
export function useRewardShareTransaction(input: {
  chainId: number;
  shareId: `0x${string}` | null;
}) {
  const deployment = getRewardPayerDeployment(input.chainId);
  return useQuery({
    queryKey: commitmentPoolingKeys.rewardShareTransaction(input.chainId, input.shareId ?? ""),
    queryFn: async () => {
      const { createPublicClientForChain } = await import("../../config/pimlico");
      return readRewardShareTransaction({
        client: createPublicClientForChain(input.chainId),
        payer: (deployment as NonNullable<typeof deployment>).address,
        fromBlock: (deployment as NonNullable<typeof deployment>).deployBlock,
        shareId: input.shareId as `0x${string}`,
      });
    },
    enabled: deployment !== null && input.shareId !== null,
    // A found transaction never changes; a scan that found none may be behind the payer's read.
    staleTime: (query) => (query.state.data ? Number.POSITIVE_INFINITY : 60_000),
    // The scan can run many log reads; a failed one isn't repeated whole.
    retry: false,
  });
}
