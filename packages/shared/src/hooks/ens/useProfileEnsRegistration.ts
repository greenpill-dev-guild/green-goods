import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAddressEqual, type Address } from "viem";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { readEnsNameRegistration } from "../../config/passkeyServer";
import { ensKeys } from "../../config/query-keys/identity";
import { recordSendAct, sendActEnding } from "../../modules/app/sendActAnalytics";
import {
  TransactionRevertedError,
  type BroadcastReference,
} from "../../modules/transactions/types";
import { isEnsRegistrationEnabled } from "../../modules/ens/registration-rollout";
import {
  memberNameRegistrarAbi,
  type EnsNameRegistration,
} from "../../public-contracts/ens-registration";
import { normalizePasskeyName } from "../../public-contracts/passkey-directory";
import { useTransactionSender } from "../blockchain/useTransactionSender";

type PendingSubmission = {
  deadline: number;
  reference?: BroadcastReference;
  confirmed?: boolean;
};

export function useProfileEnsRegistration(account: Address, userName: string) {
  const sender = useTransactionSender();
  const queryClient = useQueryClient();
  const name = normalizePasskeyName(userName);
  const request = { account, userName: name };
  const queryKey = ensKeys.memberRegistration(account, name);
  const pendingKey = ensKeys.memberRegistrationSubmission(account, name);
  const { data: pending } = useQuery<PendingSubmission | null>({
    queryKey: pendingKey,
    queryFn: skipToken,
    initialData: null,
  });
  const status = useQuery({
    queryKey,
    queryFn: async () => {
      const submitted = queryClient.getQueryData<PendingSubmission | null>(pendingKey);
      const result = await readEnsNameRegistration(request);
      if (submitted) {
        const receipt =
          submitted.reference && !submitted.confirmed
            ? await sender?.reconcileBroadcast?.(submitted.reference)
            : undefined;
        const confirmed = submitted.confirmed || receipt?.status === "confirmed";
        // A ready read at or after expiry proves the previous grant cannot register now.
        const expired = result.status === "ready" && (result.checkedAt ?? 0) >= submitted.deadline;
        if (queryClient.getQueryData(pendingKey) === submitted) {
          if (
            result.status === "registered" ||
            receipt?.status === "reverted" ||
            (expired && !confirmed)
          ) {
            queryClient.setQueryData(pendingKey, null);
          } else if (confirmed && !submitted.confirmed) {
            queryClient.setQueryData(pendingKey, { ...submitted, confirmed: true });
          }
        }
      }
      // Grants are short-lived authority for the current click. Keep them out of the read cache.
      return result.status === "grant" ? ({ status: "off" } as const) : result;
    },
    refetchOnMount: "always",
    retry: false,
    refetchInterval: (query) => {
      if (pending || query.state.data?.status === "confirming") return 15_000;
      if (query.state.data?.status === "off" || query.state.status === "error") return 30_000;
      return false;
    },
  });

  const claim = useMutation({
    mutationFn: async (): Promise<EnsNameRegistration | undefined> => {
      if (
        !sender ||
        !isEnsRegistrationEnabled() ||
        queryClient.getQueryData(pendingKey) ||
        status.data?.status !== "ready"
      )
        return;
      const response = await readEnsNameRegistration({ ...request, requestGrant: true });
      if (response.status !== "grant") return response;

      const { grant } = response;
      if (
        !isEnsRegistrationEnabled() ||
        grant.chainId !== DEFAULT_CHAIN_ID ||
        !isAddressEqual(grant.account, account) ||
        grant.name !== name ||
        grant.deadline <= Date.now() / 1000 ||
        queryClient.getQueryData(pendingKey)
      )
        throw new Error("Username registration grant no longer matches this account");

      let broadcastStarted = false;
      try {
        const sent = await recordSendAct(
          {
            act: "ens_registration",
            operation: "claimName",
            authMode: "passkey",
            chainId: grant.chainId,
          },
          () =>
            sender.sendContractCall(
              {
                address: grant.registrar,
                account,
                chainId: grant.chainId,
                abi: memberNameRegistrarAbi,
                functionName: "claimName",
                args: [grant.name, BigInt(grant.deadline), grant.signature],
                value: 0n,
              },
              {
                onBeforeBroadcast: async (reference) => {
                  if (
                    !isEnsRegistrationEnabled() ||
                    grant.deadline <= Date.now() / 1000 ||
                    queryClient.getQueryData(pendingKey)
                  ) {
                    throw new Error("Username registration is no longer available");
                  }
                  broadcastStarted = true;
                  queryClient.setQueryData(pendingKey, { deadline: grant.deadline, reference });
                },
                onBroadcastReference: async (reference) => {
                  queryClient.setQueryData<PendingSubmission | null>(pendingKey, (submitted) =>
                    submitted?.deadline === grant.deadline ? { ...submitted, reference } : submitted
                  );
                },
              }
            ),
          undefined,
          (error) => {
            const ending = sendActEnding(error);
            return broadcastStarted && !(error instanceof TransactionRevertedError)
              ? { ...ending, outcome: "confirming" }
              : ending;
          }
        );
        queryClient.setQueryData<PendingSubmission | null>(pendingKey, (submitted) =>
          submitted?.deadline === grant.deadline
            ? {
                ...submitted,
                reference: sent.broadcastReference ?? submitted.reference,
                confirmed: sent.confirmation !== "pending",
              }
            : submitted
        );
      } catch (error) {
        if (error instanceof TransactionRevertedError) {
          queryClient.setQueryData<PendingSubmission | null>(pendingKey, (submitted) =>
            submitted?.deadline === grant.deadline ? null : submitted
          );
        }
        throw error;
      } finally {
        if (queryClient.getQueryData(pendingKey)) {
          await queryClient.invalidateQueries({ queryKey: ensKeys.all });
        }
      }
    },
    onSuccess(result) {
      if (result) queryClient.setQueryData(queryKey, result);
    },
  });

  const data = status.data;
  const stillConfirming =
    Boolean(pending) && data?.status !== "registered" && data?.status !== "off";
  return { status, claim, stillConfirming, canRegister: Boolean(sender) };
}
