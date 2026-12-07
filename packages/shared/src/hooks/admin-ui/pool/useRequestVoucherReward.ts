/**
 * useRequestVoucherReward Hook
 *
 * A request's TSV reward in its inspector (PRD-1678), published through the
 * `useCommitmentDialogController` leaf: where the reward stands, which act the viewer may take now and
 * why not otherwise, and each act sent from the viewer's own wallet on the request's chain. Every
 * act reads the reward again first, so a stale screen never sends a call the module would refuse.
 *
 * @module hooks/admin-ui/pool/useRequestVoucherReward
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useIntl } from "react-intl";
import { commitmentPoolingKeys } from "../../../config/query-keys/commitment-pooling";
import { recordSendAct } from "../../../modules/app/sendActAnalytics";
import { readSettlementFunction } from "../../../modules/commitment-pooling/data-settlement-chain";
import { readRequestVoucherReward } from "../../../modules/commitment-pooling/request-voucher-reward-read";
import {
  requestRecognitionEntries,
  requestRewardAvailability,
  requestRewardCall,
  requestRewardRoute,
  type RequestRewardAct,
  type RequestRewardAvailability,
} from "../../../modules/commitment-pooling/request-voucher-reward";
import type { ServiceChainRead } from "../../../modules/commitment-pooling/service-access-chain";
import { hashRecognitionSnapshot } from "../../../modules/commitment-pooling/settlement";
import type {
  CommitmentContributorRecord,
  CommitmentReadModel,
} from "../../../modules/commitment-pooling/types-core";
import type { Address } from "../../../types/domain";
import { CommitmentPoolingModuleABI } from "../../../utils/blockchain/contracts";
import { createMutationErrorHandler } from "../../../utils/errors/mutation-error-handler";
import { usePrimaryAddress } from "../../auth/usePrimaryAddress";
import { useTransactionSender } from "../../blockchain/useTransactionSender";
import type { RequestVoucherRewardView } from "./controller.types";

const read = readSettlementFunction as ServiceChainRead;
const ACTS: readonly RequestRewardAct[] = ["attach", "approve", "freeze", "prepare", "dispatch"];

export function useRequestVoucherReward(input: {
  chainId: number;
  /** The pool's garden; the section shows in the TSV issuer's own pool. */
  garden: Address;
  commitment: Pick<CommitmentReadModel, "commitmentId" | "direction"> | null;
  contributors: readonly CommitmentContributorRecord[] | undefined;
  /** Owns or stewards the request's pool garden. */
  isSteward: boolean;
}): RequestVoucherRewardView | null {
  const { chainId, garden, commitment, contributors, isSteward } = input;
  const { formatMessage } = useIntl();
  const queryClient = useQueryClient();
  const sender = useTransactionSender();
  const viewer = (usePrimaryAddress() as Address | null) ?? null;
  const route = useMemo(() => requestRewardRoute(chainId), [chainId]);
  const commitmentId = commitment?.commitmentId;
  const enabled =
    commitment?.direction === "REQUEST" &&
    Boolean(route?.garden && route.garden.toLowerCase() === garden.toLowerCase());
  const queryKey = commitmentPoolingKeys.requestVoucherReward(chainId, commitmentId ?? 0n);
  const readFresh = () =>
    readRequestVoucherReward({ route: route!, commitmentId: commitmentId! }, read);
  const query = useQuery({
    queryKey,
    queryFn: readFresh,
    enabled,
    // Approvals, consents and the Gnosis arrival change without this app.
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: false,
  });
  const recognition = useMemo(() => requestRecognitionEntries(contributors ?? []), [contributors]);
  const reward = query.data ?? null;
  const mutation = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: async (act: RequestRewardAct) => {
      if (!sender) throw new Error("Connect a wallet first");
      if (!viewer) throw new Error("Sign in first");
      const fresh = await readFresh();
      const allowed = requestRewardAvailability(
        fresh,
        act,
        { account: viewer, isSteward },
        recognition.length
      );
      if (!allowed.ok) throw new Error(`The reward changed; review again (${allowed.reason})`);
      if (act === "prepare") {
        // The core recomputes the vector from the frozen credits; a mismatch reverts here first.
        await read({
          chainId,
          address: fresh.route.core,
          abi: CommitmentPoolingModuleABI,
          functionName: "validateRecognitionSnapshot",
          args: [
            fresh.commitmentId,
            recognition,
            hashRecognitionSnapshot({
              chainId,
              commitmentId: fresh.commitmentId,
              entries: recognition,
            }),
          ],
        });
      }
      const call = requestRewardCall(fresh, act, viewer, recognition);
      await recordSendAct(
        {
          act: "pool_voucher_award",
          operation: call.functionName,
          authMode: sender.authMode,
          chainId: call.chainId,
        },
        () => sender.sendContractCall(call)
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
    onError: (error, act) =>
      createMutationErrorHandler({
        source: "useRequestVoucherReward",
        toastContext: "request reward",
        formatMessage,
        getFallbackTitle: () =>
          formatMessage({
            id: "hub.garden.pool.requestReward.failedTitle",
            defaultMessage: "The reward step didn’t go through",
          }),
        getFallbackMessage: () =>
          formatMessage({
            id: "hub.garden.pool.requestReward.failedBody",
            defaultMessage: "Nothing changed. Check the reward and try again.",
          }),
      })(error, { metadata: { act, commitmentId: String(commitmentId) } }),
  });
  const availability = useMemo(() => {
    const entries = ACTS.map((act) => [
      act,
      reward
        ? requestRewardAvailability(reward, act, { account: viewer, isSteward }, recognition.length)
        : ({ ok: false, reason: "no-terms" } as const),
    ]);
    return Object.fromEntries(entries) as Record<RequestRewardAct, RequestRewardAvailability>;
  }, [reward, viewer, isSteward, recognition.length]);
  if (!enabled) return null;
  return {
    reward,
    isReading: query.isPending,
    readFailed: query.isError,
    refetch: () => void query.refetch(),
    viewer,
    availability,
    run: async (act) => {
      await mutation.mutateAsync(act);
    },
    running: mutation.isPending ? (mutation.variables ?? null) : null,
  };
}
