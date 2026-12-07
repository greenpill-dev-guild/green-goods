import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { isAddressEqual, type Address } from "viem";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { readEnsNameRegistration } from "../../config/passkeyServer";
import { ensKeys } from "../../config/query-keys/identity";
import { recordSendAct, sendActEnding } from "../../modules/app/sendActAnalytics";
import { TransactionRevertedError } from "../../modules/transactions/types";
import { isEnsRegistrationEnabled } from "../../modules/ens/registration-rollout";
import {
  memberNameRegistrarAbi,
  type EnsNameRegistration,
} from "../../public-contracts/ens-registration";
import { normalizePasskeyName } from "../../public-contracts/passkey-directory";
import { useTransactionSender } from "../blockchain/useTransactionSender";

export function useProfileEnsRegistration(account: Address, userName: string) {
  const sender = useTransactionSender();
  const queryClient = useQueryClient();
  const name = normalizePasskeyName(userName);
  const request = { account, userName: name };
  const queryKey = ensKeys.memberRegistration(account, name);
  const pendingKey = [...queryKey, "submitted"] as const;
  const [submitted, setSubmitted] = useState(() => queryClient.getQueryData(pendingKey) === true);
  const status = useQuery({
    queryKey,
    queryFn: async () => {
      const result = await readEnsNameRegistration(request);
      // Grants are short-lived authority for the current click. Keep them out of the read cache.
      return result.status === "grant" ? ({ status: "off" } as const) : result;
    },
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.status === "confirming" ||
      (submitted && query.state.data?.status !== "registered")
        ? 15_000
        : false,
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
        await recordSendAct(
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
                onBeforeBroadcast: async () => {
                  if (!isEnsRegistrationEnabled() || queryClient.getQueryData(pendingKey)) {
                    throw new Error("Username registration is no longer available");
                  }
                  broadcastStarted = true;
                  queryClient.setQueryData(pendingKey, true);
                  setSubmitted(true);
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
        queryClient.setQueryData(pendingKey, true);
        setSubmitted(true);
      } catch (error) {
        if (error instanceof TransactionRevertedError) {
          queryClient.removeQueries({ queryKey: pendingKey, exact: true });
          setSubmitted(false);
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
  const stillConfirming = submitted && data?.status !== "registered" && data?.status !== "off";
  return { status, claim, stillConfirming, canRegister: Boolean(sender) };
}
