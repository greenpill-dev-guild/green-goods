import { useBatchCapability } from "../blockchain/useBatchCapability";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useIntl } from "react-intl";
import {
  batchSaveActOutcome,
  recordedSendAct,
  type SendActContext,
} from "../../modules/app/sendActAnalytics";
import { toastService } from "../../components/toast";
import type { Address } from "../../types/domain";
import { GardenAccountABI } from "../../utils/blockchain/contracts";
import {
  createGardenSettingsChain,
  type GardenSettingsBatchOutcome,
  type GardenSettingsChange,
  type GardenSettingsHold,
  gardenSettingsBudget,
  gardenSettingsDomain,
  moveOnFromGardenSettingsHold,
  readGardenSettingsHold,
  sendGardenSettingsBatch,
} from "../../modules/garden/settings-batch";
import { updateGarden } from "../../modules/garden/update-garden-command";
import { isBatchEnabled } from "../../modules/transactions/batch-enablement";
import { batchRailOf, smartAccountProfileOf } from "../../modules/transactions/batch-account";
import { createMutationErrorHandler } from "../../utils/errors/mutation-error-handler";
import { useUser } from "../auth/useUser";
import { useCurrentChain } from "../blockchain/useChainConfig";
import { useContractTxSender } from "../blockchain/useContractTxSender";
import { useTransactionSender } from "../blockchain/useTransactionSender";
import { useHeldBatches } from "./useHeldBatches";
import { batchKeys, gardensKeys } from "../../config/query-keys/garden";

export type {
  GardenSettingsBatchOutcome,
  GardenSettingsChange,
  GardenSettingsHold,
} from "../../modules/garden/settings-batch";

interface UpdateGardenStringParam {
  gardenAddress: Address;
  value: string;
}

interface UpdateGardenBoolParam {
  gardenAddress: Address;
  value: boolean;
}

interface UpdateGardenNumberParam {
  gardenAddress: Address;
  value: number;
}

/**
 * Creates a mutation hook for a GardenAccount string-update function.
 *
 * Each function (updateName, updateDescription, etc.) follows the same pattern:
 * call `functionName(string)` on the garden's smart account address.
 */
function useGardenStringMutation(
  functionName: string,
  source: string,
  toastContext: string,
  loadingMessageId: string,
  successMessageId: string
) {
  const { formatMessage } = useIntl();
  const queryClient = useQueryClient();
  const sendContractTx = useContractTxSender();
  const authMode = sendContractTx.authMode;
  const act: SendActContext = {
    act: "garden_update",
    operation: functionName,
    authMode,
    chainId: sendContractTx.chainId,
  };
  const handleError = createMutationErrorHandler({ source, toastContext });

  return useMutation({
    mutationFn: recordedSendAct(act, async (params: UpdateGardenStringParam) => {
      return updateGarden(
        {
          gardenAddress: params.gardenAddress,
          abi: GardenAccountABI,
          functionName,
          value: params.value,
        },
        { sender: sendContractTx }
      );
    }),
    onMutate: () => {
      const toastId = toastService.loading({
        title: formatMessage({ id: loadingMessageId, defaultMessage: "Updating..." }),
      });
      return { toastId };
    },
    onSuccess: (_txHash, _params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      toastService.success({
        title: formatMessage({ id: successMessageId, defaultMessage: "Updated" }),
      });
      queryClient.invalidateQueries({ queryKey: gardensKeys.all });
    },
    onError: (error, _params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      handleError(error, {});
    },
  });
}

/**
 * Update a garden's name. Requires the garden owner role.
 * Calls `updateName(string)` on the GardenAccount contract.
 */
export function useUpdateGardenName() {
  return useGardenStringMutation(
    "updateName",
    "useUpdateGardenName",
    "update garden name",
    "app.garden.update.name.loading",
    "app.garden.update.name.success"
  );
}

/**
 * Update a garden's description. Requires the steward role.
 * Calls `updateDescription(string)` on the GardenAccount contract.
 */
export function useUpdateGardenDescription() {
  return useGardenStringMutation(
    "updateDescription",
    "useUpdateGardenDescription",
    "update garden description",
    "app.garden.update.description.loading",
    "app.garden.update.description.success"
  );
}

/**
 * Update a garden's location. Requires the steward role.
 * Calls `updateLocation(string)` on the GardenAccount contract.
 */
export function useUpdateGardenLocation() {
  return useGardenStringMutation(
    "updateLocation",
    "useUpdateGardenLocation",
    "update garden location",
    "app.garden.update.location.loading",
    "app.garden.update.location.success"
  );
}

/**
 * Update a garden's banner image URL. Requires the steward role.
 * Calls `updateBannerImage(string)` on the GardenAccount contract.
 */
export function useUpdateGardenBannerImage() {
  return useGardenStringMutation(
    "updateBannerImage",
    "useUpdateGardenBannerImage",
    "update garden banner image",
    "app.garden.update.bannerImage.loading",
    "app.garden.update.bannerImage.success"
  );
}

/**
 * Update a garden's metadata. Requires the steward role.
 * Calls `updateMetadata(string)` on the GardenAccount contract.
 */
export function useUpdateGardenMetadata() {
  return useGardenStringMutation(
    "updateMetadata",
    "useUpdateGardenMetadata",
    "update garden metadata",
    "app.garden.update.metadata.loading",
    "app.garden.update.metadata.success"
  );
}

/**
 * Toggle a garden's open joining setting. Requires the steward role.
 * Calls `setOpenJoining(bool)` on the GardenAccount contract.
 */
export function useSetOpenJoining() {
  const { formatMessage } = useIntl();
  const queryClient = useQueryClient();
  const sendContractTx = useContractTxSender();
  const authMode = sendContractTx.authMode;
  const act: SendActContext = {
    act: "garden_update",
    operation: "setOpenJoining",
    authMode,
    chainId: sendContractTx.chainId,
  };
  const handleError = createMutationErrorHandler({
    source: "useSetOpenJoining",
    toastContext: "set open joining",
  });

  return useMutation({
    mutationFn: recordedSendAct(act, async (params: UpdateGardenBoolParam) => {
      return updateGarden(
        {
          gardenAddress: params.gardenAddress,
          abi: GardenAccountABI,
          functionName: "setOpenJoining",
          value: params.value,
        },
        { sender: sendContractTx }
      );
    }),
    onMutate: () => {
      const toastId = toastService.loading({
        title: formatMessage({
          id: "app.garden.update.openJoining.loading",
          defaultMessage: "Updating joining settings...",
        }),
      });
      return { toastId };
    },
    onSuccess: (_txHash, _params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      toastService.success({
        title: formatMessage({
          id: "app.garden.update.openJoining.success",
          defaultMessage: "Joining settings updated",
        }),
      });
      queryClient.invalidateQueries({ queryKey: gardensKeys.all });
    },
    onError: (error, _params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      handleError(error, {});
    },
  });
}

/**
 * Set a garden's maximum number of gardeners. Requires the steward role.
 * Calls `setMaxGardeners(uint256)` on the GardenAccount contract.
 */
export function useSetMaxGardeners() {
  const { formatMessage } = useIntl();
  const queryClient = useQueryClient();
  const sendContractTx = useContractTxSender();
  const authMode = sendContractTx.authMode;
  const act: SendActContext = {
    act: "garden_update",
    operation: "setMaxGardeners",
    authMode,
    chainId: sendContractTx.chainId,
  };
  const handleError = createMutationErrorHandler({
    source: "useSetMaxGardeners",
    toastContext: "set max gardeners",
  });

  return useMutation({
    mutationFn: recordedSendAct(act, async (params: UpdateGardenNumberParam) => {
      return updateGarden(
        {
          gardenAddress: params.gardenAddress,
          abi: GardenAccountABI,
          functionName: "setMaxGardeners",
          value: BigInt(params.value),
        },
        { sender: sendContractTx }
      );
    }),
    onMutate: () => {
      const toastId = toastService.loading({
        title: formatMessage({
          id: "app.garden.update.maxGardeners.loading",
          defaultMessage: "Updating max gardeners...",
        }),
      });
      return { toastId };
    },
    onSuccess: (_txHash, _params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      toastService.success({
        title: formatMessage({
          id: "app.garden.update.maxGardeners.success",
          defaultMessage: "Max gardeners updated",
        }),
      });
      queryClient.invalidateQueries({ queryKey: gardensKeys.all });
    },
    onError: (error, _params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      handleError(error, {});
    },
  });
}

/**
 * Save several garden settings under one signature, and settle a save whose outcome is unknown.
 *
 * `available` says a save can go as one batch now: its rail is listed, and the sender reports
 * atomic. Recovery does not depend on that, so a hold from an earlier save still shows after
 * batching is switched off.
 */
export function useGardenSettingsBatch(gardenAddress: Address) {
  const { formatMessage } = useIntl();
  const queryClient = useQueryClient();
  const chainId = useCurrentChain();
  const sender = useTransactionSender();
  const { primaryAddress: account, passkeyAccountProfile } = useUser();
  const handleError = createMutationErrorHandler({
    source: "useGardenSettingsBatch",
    toastContext: "save garden settings",
    formatMessage,
  });

  const batches = sender?.batches;
  const rail = batchRailOf(sender?.authMode);
  const profile =
    rail === "wallet" ? "eip-5792" : smartAccountProfileOf(sender?.authMode, passkeyAccountProfile);
  const listed = Boolean(
    batches &&
      account &&
      rail &&
      profile &&
      gardenSettingsBudget(rail, chainId) &&
      isBatchEnabled({ action: "garden-settings", rail, profile, chainId })
  );

  // Asked only once listed: until then no wallet hears from this hook.
  const { data: atomic } = useBatchCapability({
    sender,
    account,
    chainId,
    enabled: listed,
  });

  const domain = gardenSettingsDomain(gardenAddress);
  const holdKey = batchKeys.hold(domain, account ?? "", chainId);
  const batchInput = () => ({
    batches: batches!,
    chain: createGardenSettingsChain(chainId),
    gardenAddress,
    scope: { account: account!, chainId },
  });
  const refreshGarden = () => {
    void queryClient.invalidateQueries({ queryKey: gardensKeys.all });
    void queryClient.invalidateQueries({
      queryKey: ["readContract", { functionName: "gardenDomains", args: [gardenAddress] }],
    });
  };

  const sendBatch = useMutation({
    onMutate: () => queryClient.cancelQueries({ queryKey: holdKey }),
    mutationFn: recordedSendAct(
      { act: "garden_update", operation: "settingsBatch", authMode: rail, chainId },
      async (changes: readonly GardenSettingsChange[]): Promise<GardenSettingsBatchOutcome> => {
        try {
          return await sendGardenSettingsBatch({ ...batchInput(), rail: rail!, changes });
        } catch (error) {
          handleError(error, { authMode: rail, gardenAddress });
          return { status: "not-saved" };
        }
      },
      batchSaveActOutcome
    ),
    onSuccess: (outcome) => {
      if (outcome.status === "saved") refreshGarden();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: holdKey }),
  });

  const held = useHeldBatches<GardenSettingsHold, GardenSettingsChange>({
    domain,
    account,
    chainId,
    enabled: Boolean(batches && account) && !sendBatch.isPending,
    read: (shown) => readGardenSettingsHold(batchInput(), shown),
    moveOn: (hold) => moveOnFromGardenSettingsHold(batchInput(), hold),
    onSaved: refreshGarden,
    onError: (error) => handleError(error, { authMode: rail, gardenAddress }),
  });

  return {
    ...held,
    available: listed && atomic === "supported",
    send: (changes: readonly GardenSettingsChange[]) => sendBatch.mutateAsync(changes),
  };
}
