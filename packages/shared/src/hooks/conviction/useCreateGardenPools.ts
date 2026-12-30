import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { useIntl } from "react-intl";
import { recordedSendAct, type SendActContext } from "../../modules/app/sendActAnalytics";
import { toastService } from "../../components/toast";
import type { Address } from "../../types/domain";
import { GARDENS_MODULE_ABI } from "../../utils/blockchain/abis/conviction";
import { normalizeAddress } from "../../utils/blockchain/address";
import { readGardensModule } from "../../utils/blockchain/garden-modules";
import { createMutationErrorHandler } from "../../utils/errors/mutation-error-handler";
import { GardenUnreadableError } from "../../utils/errors/unsent-failures";
import { useCurrentChain } from "../blockchain/useChainConfig";
import { useContractTxSender } from "../blockchain/useContractTxSender";
import { INDEXER_LAG_SCHEDULE_MS } from "../../config/query-keys/constants";
import { communityKeys } from "../../config/query-keys/identity";
import { yieldKeys } from "../../config/query-keys/vault";
import { useProgressiveInvalidation } from "../utils/useTimeout";

/**
 * Hook for creating signal pools for a garden.
 *
 * Pools are auto-created during mint (onGardenMinted → attemptPoolCreation).
 * If automatic creation fails, stewards can call GardensModule.createGardenPools(garden)
 * as a retry/fallback to create pools after the fact.
 *
 * This is idempotent on-chain: the contract reverts with PoolsAlreadyExist
 * if pools are already created.
 */
export function useCreateGardenPools(gardenAddress?: Address) {
  const { formatMessage } = useIntl();
  const chainId = useCurrentChain();
  const queryClient = useQueryClient();
  const sendContractTx = useContractTxSender();
  const authMode = sendContractTx.authMode;
  const act: SendActContext = {
    act: "conviction",
    operation: "createGardenPools",
    authMode,
    chainId,
  };
  const handleError = createMutationErrorHandler({
    source: "useCreateGardenPools",
    toastContext: "pool creation",
    formatMessage,
  });

  const normalizedGarden = gardenAddress ? normalizeAddress(gardenAddress) : undefined;

  const lastGardenRef = useRef<string>("");
  const { start: schedulePoolSync } = useProgressiveInvalidation(
    useCallback(() => {
      const garden = lastGardenRef.current;
      if (garden) {
        queryClient.invalidateQueries({
          queryKey: communityKeys.pools(garden, chainId),
        });
        queryClient.invalidateQueries({
          queryKey: yieldKeys.wiring(garden, chainId),
        });
      }
    }, [queryClient, chainId]),
    INDEXER_LAG_SCHEDULE_MS
  );

  return useMutation({
    mutationFn: recordedSendAct(act, async () => {
      if (!normalizedGarden) {
        throw new Error("Garden address is required");
      }

      const lookup = await readGardensModule(normalizedGarden as Address, chainId);
      if (lookup.status === "unreadable") throw new GardenUnreadableError({ cause: lookup.error });
      if (lookup.status === "none") {
        throw new Error("GardensModule not found for this garden");
      }

      return sendContractTx({
        address: lookup.address,
        abi: GARDENS_MODULE_ABI,
        functionName: "createGardenPools",
        args: [normalizedGarden],
      });
    }),
    onMutate: () => {
      const toastId = toastService.loading({
        title: formatMessage({ id: "app.pools.creating" }),
      });
      return { toastId };
    },
    onSuccess: (_txHash, _vars, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      toastService.success({
        title: formatMessage({ id: "app.pools.createSuccess" }),
      });

      if (normalizedGarden) {
        lastGardenRef.current = normalizedGarden;
        queryClient.invalidateQueries({
          queryKey: communityKeys.pools(normalizedGarden, chainId),
        });
        queryClient.invalidateQueries({
          queryKey: yieldKeys.wiring(normalizedGarden, chainId),
        });
      }
      schedulePoolSync();
    },
    onError: (error, _vars, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      handleError(error, {
        metadata: { gardenAddress: normalizedGarden },
      });
    },
  });
}
