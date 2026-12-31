import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { useIntl } from "react-intl";
import type { Address } from "viem";
import { recordedSendAct, type SendActContext } from "../../modules/app/sendActAnalytics";
import { toastService } from "../../components/toast";
import type { CookieJarWithdrawParams } from "../../types/cookie-jar";
import { COOKIE_JAR_ABI } from "../../utils/blockchain/abis/cookie-jar";
import { createMutationErrorHandler } from "../../utils/errors/mutation-error-handler";
import { useUser } from "../auth/useUser";
import { useCurrentChain } from "../blockchain/useChainConfig";
import { useContractTxSender } from "../blockchain/useContractTxSender";
import { useTransactionSender } from "../blockchain/useTransactionSender";
import {
  sendCheckpointedCall,
  requireConfirmed,
  reconcileTransaction,
} from "../../modules/transactions/confirmation";
import type { TxResult } from "../../modules/transactions/types";
import { waitForReceipt } from "../../modules/transactions/receipt-wait";
import { getWagmiConfig } from "../../config/wallet-config";
import { INDEXER_LAG_SCHEDULE_MS } from "../../config/query-keys/constants";
import { queryInvalidation } from "../../config/query-keys/invalidation";
import { useProgressiveInvalidation } from "../utils/useTimeout";

type TxErrorMode = "toast" | "inline" | "auto";

interface CookieJarMutationOptions {
  errorMode?: TxErrorMode;
}

function shouldShowErrorToast(mode: TxErrorMode = "auto"): boolean {
  return mode !== "inline";
}

export type ClaimPayment = TxResult;
type Withdrawal = CookieJarWithdrawParams & {
  checkpoint?: (payment: ClaimPayment | null) => Promise<void>;
  onWalletRequest?: () => void;
};
export function useCampaignCookieJarWithdraw(options: CookieJarMutationOptions = {}) {
  const { formatMessage } = useIntl();
  const queryClient = useQueryClient();
  const chainId = useCurrentChain();
  const { authMode, primaryAddress } = useUser();
  const sender = useTransactionSender();
  const act: SendActContext = {
    act: "cookie_jar_withdraw",
    operation: "campaign",
    authMode,
    chainId,
  };
  const showErrorToast = shouldShowErrorToast(options.errorMode);
  const lastParamsRef = useRef<{ jarAddress: Address } | null>(null);
  const handleError = createMutationErrorHandler({
    source: "useCampaignCookieJarWithdraw",
    toastContext: "campaign cookie jar withdraw",
  });
  const { start: scheduleFollowUp } = useProgressiveInvalidation(
    useCallback(() => {
      if (!lastParamsRef.current?.jarAddress) return;
      queryInvalidation
        .onCampaignCookieJarChanged(
          lastParamsRef.current.jarAddress,
          primaryAddress ?? undefined,
          chainId
        )
        .forEach((queryKey) => queryClient.invalidateQueries({ queryKey }));
    }, [chainId, primaryAddress, queryClient]),
    INDEXER_LAG_SCHEDULE_MS
  );

  const mutation = useMutation({
    retry: false,
    networkMode: "always",
    gcTime: 0,
    mutationFn: recordedSendAct(act, async (params: Withdrawal) => {
      if (!primaryAddress || !sender || (typeof navigator !== "undefined" && !navigator.onLine)) {
        throw new Error("Connected account required");
      }

      const call = {
        chainId,
        account: primaryAddress,
        address: params.jarAddress,
        abi: COOKIE_JAR_ABI,
        functionName: "withdraw",
        args: [params.amount, params.purpose],
      };
      if (!params.checkpoint) return requireConfirmed(await sender.sendContractCall(call)).hash;
      const persist = params.checkpoint;
      const payment = await sendCheckpointedCall(sender, call, persist, () => persist(null), {
        assertOwnership: () => sender.assertOwnership?.(primaryAddress, chainId),
        onBeforeBroadcast: async (reference) => {
          if (!reference) params.onWalletRequest?.();
        },
      });
      await persist(payment);
      return requireConfirmed(payment).hash;
    }),
    onMutate: () => {
      const toastId = toastService.loading({
        title: formatMessage({ id: "app.cookieJar.withdraw" }),
        message: formatMessage({ id: "app.cookieJar.withdrawing" }),
      });
      return { toastId };
    },
    onSuccess: (_txHash, params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      toastService.success({
        title: formatMessage({ id: "app.cookieJar.withdraw" }),
        message: formatMessage({ id: "app.cookieJar.withdrawSuccess" }),
      });
      lastParamsRef.current = { jarAddress: params.jarAddress };
      queryInvalidation
        .onCampaignCookieJarChanged(params.jarAddress, primaryAddress ?? undefined, chainId)
        .forEach((queryKey) => queryClient.invalidateQueries({ queryKey }));
      scheduleFollowUp();
    },
    onError: (error, params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      handleError(error, {
        metadata: {
          jarAddress: params?.jarAddress,
        },
        showToast: showErrorToast,
      });
    },
  });
  const reconcile = async (payment: ClaimPayment) => {
    if (!sender || !primaryAddress) return { status: "unresolved" as const };
    return reconcileTransaction(sender, payment, (hash, onReplaced) =>
      waitForReceipt(getWagmiConfig(), { hash, chainId, timeout: 15000, onReplaced })
    );
  };
  return { ...mutation, reconcile };
}

export function useCookieJarWithdraw(
  gardenAddress: Address,
  options: CookieJarMutationOptions = {}
) {
  const { formatMessage } = useIntl();
  const queryClient = useQueryClient();
  const chainId = useCurrentChain();
  const { authMode, primaryAddress } = useUser();
  const showErrorToast = shouldShowErrorToast(options.errorMode);
  const sendContractTx = useContractTxSender();
  const withdrawAct: SendActContext = { act: "cookie_jar_withdraw", authMode, chainId };
  const handleError = createMutationErrorHandler({
    source: "useCookieJarWithdraw",
    toastContext: "cookie jar withdraw",
  });

  const lastParamsRef = useRef<{
    gardenAddress: string;
    jarAddress: string;
    userAddress: string | undefined;
  }>({
    gardenAddress,
    jarAddress: "",
    userAddress: undefined,
  });
  const { start: scheduleFollowUp } = useProgressiveInvalidation(
    useCallback(() => {
      if (lastParamsRef.current.gardenAddress && lastParamsRef.current.jarAddress) {
        queryInvalidation
          .onCookieJarWithdraw(
            lastParamsRef.current.gardenAddress,
            lastParamsRef.current.jarAddress,
            lastParamsRef.current.userAddress,
            chainId
          )
          .forEach((queryKey) => queryClient.invalidateQueries({ queryKey }));
      }
    }, [queryClient, chainId]),
    INDEXER_LAG_SCHEDULE_MS
  );

  return useMutation({
    mutationFn: recordedSendAct(withdrawAct, async (params: CookieJarWithdrawParams) => {
      if (!primaryAddress) {
        throw new Error("Connected account required");
      }

      return sendContractTx({
        address: params.jarAddress,
        abi: COOKIE_JAR_ABI,
        functionName: "withdraw",
        args: [params.amount, params.purpose],
      });
    }),
    onMutate: () => {
      const toastId = toastService.loading({
        title: formatMessage({ id: "app.cookieJar.withdraw" }),
        message: formatMessage({ id: "app.cookieJar.withdrawing" }),
      });
      return { toastId };
    },
    onSuccess: (_txHash, _params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      toastService.success({
        title: formatMessage({ id: "app.cookieJar.withdraw" }),
        message: formatMessage({ id: "app.cookieJar.withdrawSuccess" }),
      });

      lastParamsRef.current = {
        gardenAddress,
        jarAddress: _params.jarAddress,
        userAddress: primaryAddress ?? undefined,
      };
      queryInvalidation
        .onCookieJarWithdraw(
          gardenAddress,
          _params.jarAddress,
          primaryAddress ?? undefined,
          chainId
        )
        .forEach((queryKey) => queryClient.invalidateQueries({ queryKey }));
      scheduleFollowUp();
    },
    onError: (error, params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      handleError(error, {
        metadata: {
          gardenAddress,
          jarAddress: params?.jarAddress,
        },
        showToast: showErrorToast,
      });
    },
  });
}
