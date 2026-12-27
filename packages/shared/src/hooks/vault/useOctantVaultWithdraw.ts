/**
 * Redeem shares from an Octant V2 campaign vault using the **connected wallet**
 * that owns the position, for the `/vaults` management surface.
 *
 * The repo's existing Garden vault withdrawal hook is Garden/indexer-oriented and
 * does NOT thread `chainId` through its reads/writes, so it silently targets the
 * app's default chain — wrong for these Ethereum-mainnet pilot vaults. This hook
 * mirrors {@link useOctantVaultWalletEndow}: it reads `maxRedeem` and sends
 * `redeem` through the transaction sender with an explicit `chainId`, prompting a
 * network switch when needed.
 *
 * Card/recovered email-wallet positions use a separate Thirdweb-signed path (the
 * shared package can't depend on `thirdweb/react`); both paths try the supported
 * Octant V2 vault/strategy redeem ABI shapes in the same order.
 *
 * @module hooks/vault/useOctantVaultRedeem
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { readContract } from "@wagmi/core";
import { useIntl } from "react-intl";
import { recordedSendAct, type SendActContext } from "../../modules/app/sendActAnalytics";
import { toastService } from "../../components/toast";
import { getWagmiConfig } from "../../config/wallet-config";
import { logger } from "../../modules/app/logger";
import { vaultsKeys } from "../../config/query-keys/vault";
import type { Address } from "../../types/domain";
import { OCTANT_VAULT_ABI } from "../../utils/blockchain/abis/octant";
import {
  getOctantVaultRedeemCallShape,
  OCTANT_VAULT_REDEEM_CALL_SHAPES,
  type OctantVaultRedeemCallVariant,
} from "../../utils/blockchain/octant-vault-redeem";
import { DEFAULT_WITHDRAW_MAX_LOSS_BPS } from "../../utils/blockchain/vaults";
import { createMutationErrorHandler } from "../../utils/errors/mutation-error-handler";
import { WithdrawalCheckFailedError } from "../../utils/errors/unsent-failures";
import { useUser } from "../auth/useUser";
import { useTransactionSender } from "../blockchain/useTransactionSender";
import { useSafeMutation } from "../utils/useSafeMutation";
import {
  shouldShowErrorToast,
  shouldShowLifecycleToast,
  type VaultMutationOptions,
} from "./vault-helpers";

const OCTANT_V2_ETHEREUM_CHAIN_ID = 1;

function addressesEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

/**
 * The redeemable shares at this slippage, from the first redeem shape the vault
 * answers. A vault that answers 0 is not accepting withdrawals; a vault that
 * answers none of the shapes was not read, which is a different failure.
 */
async function readMaxRedeemable(params: {
  chainId: number;
  vaultAddress: Address;
  owner: Address;
  maxLossBps: bigint;
}): Promise<{ shares: bigint; variant: OctantVaultRedeemCallVariant }> {
  let lastError: unknown;
  for (const shape of OCTANT_VAULT_REDEEM_CALL_SHAPES) {
    try {
      const result = await readContract(getWagmiConfig(), {
        address: params.vaultAddress,
        abi: OCTANT_VAULT_ABI,
        functionName: "maxRedeem",
        args: shape.maxRedeemArgs(params.owner, params.maxLossBps),
        chainId: params.chainId,
      });
      if (typeof result === "bigint") return { shares: result, variant: shape.variant };
      lastError = { unexpectedResultType: typeof result };
    } catch (error) {
      // Try the next Octant V2 / ERC-4626-compatible redeem shape.
      lastError = error;
    }
  }

  logger.error("[useOctantVaultRedeem] maxRedeem read failed for every redeem shape", {
    error: lastError,
    chainId: params.chainId,
    vaultAddress: params.vaultAddress,
    owner: params.owner,
  });
  throw new WithdrawalCheckFailedError({ cause: lastError });
}

export interface OctantVaultRedeemParams {
  /** Chain the vault lives on (Octant V2 Ethereum mainnet = 1). */
  chainId: number;
  vaultAddress: Address;
  /** Vault shares to redeem, in share base units. */
  shares: bigint;
  /** Position owner. Defaults to the connected wallet; must equal it. */
  owner?: Address;
  /** Where redeemed assets land. Defaults to the owner. */
  receiver?: Address;
  /** Slippage cap for `maxRedeem` in bps. Defaults to {@link DEFAULT_WITHDRAW_MAX_LOSS_BPS} (1%). */
  maxLossBps?: bigint;
}

export function useOctantVaultRedeem(options: VaultMutationOptions = {}) {
  const { formatMessage } = useIntl();
  const queryClient = useQueryClient();
  const { authMode, primaryAddress } = useUser();
  const sender = useTransactionSender();
  const redeemAct = (params: { chainId: number }): SendActContext => ({
    act: "vault_withdraw",
    operation: "octant_redeem",
    authMode: sender?.authMode,
    chainId: params.chainId,
  });
  const showLifecycleToast = shouldShowLifecycleToast(options.toastMode);
  const showErrorToast = showLifecycleToast && shouldShowErrorToast(options.errorMode);
  const handleError = createMutationErrorHandler({
    source: "useOctantVaultRedeem",
    toastContext: "Octant Vault Redeem",
    formatMessage,
  });

  const mutation = useMutation({
    mutationFn: recordedSendAct(redeemAct, async (params: OctantVaultRedeemParams) => {
      if (params.chainId !== OCTANT_V2_ETHEREUM_CHAIN_ID) {
        throw new Error("Octant vault withdrawals require Ethereum mainnet chain ID 1");
      }
      if (!sender) {
        throw new Error("TransactionSender not available — auth not initialized");
      }
      if (authMode !== "wallet" || sender.authMode !== "wallet" || !primaryAddress) {
        throw new Error("Octant vault withdrawals require a connected wallet");
      }

      const owner = (params.owner ?? primaryAddress) as Address;
      if (!addressesEqual(owner, primaryAddress)) {
        throw new Error("Octant vault withdrawal owner must be the connected wallet");
      }
      const receiver = (params.receiver ?? owner) as Address;
      const maxLossBps = params.maxLossBps ?? DEFAULT_WITHDRAW_MAX_LOSS_BPS;

      if (params.shares <= 0n) {
        throw new Error("Withdrawal must be greater than zero");
      }

      // Pre-check redeemable shares at this slippage so we fail clearly before the
      // wallet prompt rather than letting the on-chain call revert.
      const maxRedeemable = await readMaxRedeemable({
        chainId: params.chainId,
        vaultAddress: params.vaultAddress,
        owner,
        maxLossBps,
      });

      if (maxRedeemable.shares <= 0n) {
        throw new Error("Vault is not accepting withdrawals right now");
      }
      if (params.shares > maxRedeemable.shares) {
        throw new Error("Withdrawal exceeds the available share balance");
      }

      const redeemShape = getOctantVaultRedeemCallShape(maxRedeemable.variant);
      const result = await sender.sendContractCall({
        address: params.vaultAddress,
        abi: OCTANT_VAULT_ABI,
        functionName: "redeem",
        args: redeemShape.redeemArgs(params.shares, receiver, owner, maxLossBps),
        chainId: params.chainId,
      });
      return result.hash;
    }),
    onMutate: () => {
      if (!showLifecycleToast) return { toastId: undefined };
      const toastId = toastService.loading({
        title: formatMessage({ id: "public.vaults.manage.redeem.toastTitle" }),
      });
      return { toastId };
    },
    onSuccess: (_txHash, params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      if (showLifecycleToast) {
        toastService.success({
          title: formatMessage({ id: "public.vaults.manage.redeem.toastTitle" }),
          message: formatMessage({ id: "public.vaults.manage.redeem.toastSuccess" }),
        });
      }
      const owner = (params.owner ?? primaryAddress)?.toLowerCase() as Address | undefined;
      if (owner) {
        queryClient.invalidateQueries({
          queryKey: vaultsKeys.octantPositions(owner, params.chainId),
        });
      }
    },
    onError: (error, params, context) => {
      if (context?.toastId) toastService.dismiss(context.toastId);
      handleError(error, {
        metadata: {
          chainId: params?.chainId,
          vaultAddress: params?.vaultAddress,
          owner: params?.owner ?? primaryAddress ?? undefined,
        },
        showToast: showErrorToast,
      });
    },
  });

  return useSafeMutation(mutation);
}
