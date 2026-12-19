import { useMutation, useQueryClient } from "@tanstack/react-query";
import { readContract } from "@wagmi/core";
import { useRef } from "react";
import { useIntl } from "react-intl";
import type { Hex } from "viem";
import { toastService } from "../../components/toast";
import { ENDOWMENT_DEPOSITS_ENABLED } from "../../config/app";
import { batchKeys } from "../../config/query-keys/garden";
import { getWagmiConfig } from "../../config/wallet-config";
import { recordedSendAct, type SendActContext } from "../../modules/app/sendActAnalytics";
import { depositDomain } from "../../modules/garden/deposit-batch";
import { requireConfirmed } from "../../modules/transactions/confirmation";
import { SEND_STAGE_WORDS } from "../../modules/transactions/send-stage";
import type { OctantVaultWalletEndowPreparedTransaction as PreparedEndow } from "../../modules/vault-crowdfunding";
import {
  assertOctantDepositUnheld,
  sendOctantWalletBatch,
} from "../../modules/vault-crowdfunding/wallet-endow-batch";
import type { Address } from "../../types/domain";
import { ERC20_ALLOWANCE_ABI, ERC20_BALANCE_ABI } from "../../utils/blockchain/abis/erc20";
import { OCTANT_VAULT_ABI } from "../../utils/blockchain/abis/octant";
import { createMutationErrorHandler } from "../../utils/errors/mutation-error-handler";
import {
  isRecoverableAllowanceReadError,
  mayStillLand,
} from "../../utils/errors/tx-error-classifier";
import { useUser } from "../auth/useUser";
import { useTransactionSender } from "../blockchain/useTransactionSender";
import { useSafeMutation } from "../utils/useSafeMutation";
import {
  shouldShowErrorToast,
  shouldShowLifecycleToast,
  type VaultDepositFailureReason,
  VaultDepositStageError,
  type VaultMutationOptions,
} from "./vault-helpers";

const OCTANT_V2_ETHEREUM_CHAIN_ID = 1;

function addressesEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

export function useOctantVaultWalletEndow(options: VaultMutationOptions = {}) {
  const { formatMessage } = useIntl();
  const { authMode, primaryAddress } = useUser();
  const sender = useTransactionSender();
  const queryClient = useQueryClient();
  const act = (transaction: PreparedEndow): SendActContext => ({
    act: "vault_endow",
    authMode: sender?.authMode,
    chainId: transaction.chainId,
  });
  const showLifecycleToast = shouldShowLifecycleToast(options.toastMode);
  const showErrorToast = shouldShowErrorToast(options.errorMode);
  const handleError = createMutationErrorHandler({
    source: "useOctantVaultWalletEndow",
    toastContext: "Octant Wallet Endow",
  });
  const activeToastId = useRef<string | undefined>(undefined);
  // A deposit that went out with no receipt yet: what it waits for, in place of success.
  const unconfirmed = useRef<"still-confirming" | "safe-signers" | null>(null);
  // A deposit that settles as submitted (a Safe proposal, or past its receipt limit) has not
  // landed: its act ends still confirming, never confirmed.
  const recordedEndow = (run: (transaction: PreparedEndow) => Promise<Hex | null>) =>
    recordedSendAct(act, run, () => (unconfirmed.current ? "confirming" : "confirmed"));

  const holdKeyFor = (transaction: PreparedEndow) =>
    batchKeys.hold(
      depositDomain({ kind: "vault", address: transaction.vaultAddress }),
      primaryAddress ?? "",
      transaction.chainId
    );
  const mutation = useMutation({
    mutationKey: batchKeys.depositSend(primaryAddress ?? "", OCTANT_V2_ETHEREUM_CHAIN_ID),
    mutationFn: recordedEndow(async (transaction: PreparedEndow) => {
      unconfirmed.current = null;
      if (!ENDOWMENT_DEPOSITS_ENABLED) {
        throw new Error(formatMessage({ id: "public.fund.endowmentPause.title" }));
      }
      if (transaction.chainId !== OCTANT_V2_ETHEREUM_CHAIN_ID) {
        throw new Error("Octant Wallet Endow requires Ethereum mainnet chain ID 1");
      }
      if (!sender) {
        throw new Error("TransactionSender not available — auth not initialized");
      }
      if (authMode !== "wallet" || sender.authMode !== "wallet" || !primaryAddress) {
        throw new Error("Octant Wallet Endow requires a connected wallet");
      }
      // Before the approval starts: a wallet that has not answered is asked to reconnect.
      sender.assertReadyToSign?.();

      const receiver = transaction.receiver.receiverAddress;
      if (!addressesEqual(primaryAddress, receiver)) {
        throw new Error("Octant Wallet Endow receiver must be the connected wallet");
      }

      if (transaction.amount <= 0n) throw new Error("Endow amount must be greater than zero");
      if (
        transaction.wrapAmount !== undefined &&
        (!transaction.atomic ||
          transaction.wrapAmount < 0n ||
          transaction.wrapAmount > transaction.amount)
      )
        throw new Error("batch-invalid-wrap");
      await assertOctantDepositUnheld(sender, transaction);
      const chainId = transaction.chainId;
      const maxDepositResult = await readContract(getWagmiConfig(), {
        address: transaction.vaultAddress,
        abi: OCTANT_VAULT_ABI,
        functionName: "maxDeposit",
        args: [receiver],
        chainId,
      });
      const maxDeposit = typeof maxDepositResult === "bigint" ? maxDepositResult : 0n;

      if (maxDeposit <= 0n) {
        const [shutdownResult, depositLimitResult, totalAssetsResult] = await Promise.all([
          readContract(getWagmiConfig(), {
            address: transaction.vaultAddress,
            abi: OCTANT_VAULT_ABI,
            functionName: "isShutdown",
            args: [],
            chainId,
          }).catch(() => "read_failed" as const),
          readContract(getWagmiConfig(), {
            address: transaction.vaultAddress,
            abi: OCTANT_VAULT_ABI,
            functionName: "depositLimit",
            args: [],
            chainId,
          }).catch(() => "read_failed" as const),
          readContract(getWagmiConfig(), {
            address: transaction.vaultAddress,
            abi: OCTANT_VAULT_ABI,
            functionName: "totalAssets",
            args: [],
            chainId,
          }).catch(() => "read_failed" as const),
        ]);

        const isShutdown = shutdownResult === true;
        const depLimit = typeof depositLimitResult === "bigint" ? depositLimitResult : null;
        const totalAssets = typeof totalAssetsResult === "bigint" ? totalAssetsResult : null;

        let reason: VaultDepositFailureReason = "vaultUnavailable";
        let message = "Vault is not accepting deposits right now";

        if (isShutdown) {
          reason = "vaultShutdown";
          message = "Vault has been permanently shut down";
        } else if (depLimit !== null && depLimit === 0n) {
          reason = "depositLimitZero";
          message = "Vault deposit limit is zero";
        } else if (depLimit !== null && totalAssets !== null && totalAssets >= depLimit) {
          reason = "depositLimitReached";
          message = `Vault deposit limit reached (${totalAssets}/${depLimit})`;
        }

        const error = new VaultDepositStageError("deposit", message, reason);
        error.diagnostics = {
          chainId: String(chainId),
          vaultAddress: transaction.vaultAddress,
          receiver,
          maxDeposit: String(maxDeposit),
          isShutdown: String(shutdownResult),
          depositLimit: String(depositLimitResult),
          totalAssets: String(totalAssetsResult),
        };
        throw error;
      }
      if (transaction.amount > maxDeposit) {
        throw new VaultDepositStageError("deposit", "Endow amount exceeds the current vault limit");
      }

      // Pre-flight balance check (before any approval). The vault pulls `amount` of
      // the underlying asset (WETH) via transferFrom on deposit, so a wallet that
      // doesn't hold enough WETH makes the deposit revert in simulation. Surface this
      // clearly up front instead of letting the user approve a deposit that can't
      // succeed. A flaky balance read fails open — the on-chain deposit still guards funds.
      try {
        const balanceResult = await readContract(getWagmiConfig(), {
          address: transaction.assetAddress,
          abi: ERC20_BALANCE_ABI,
          functionName: "balanceOf",
          args: [primaryAddress as Address],
          chainId,
        });
        const balance = typeof balanceResult === "bigint" ? balanceResult : 0n;
        if (
          transaction.atomic &&
          (transaction.wrapAmount ?? 0n) !==
            (balance < transaction.amount ? transaction.amount - balance : 0n)
        )
          throw new Error("batch-intent-changed");
        if (balance + (transaction.wrapAmount ?? 0n) < transaction.amount) {
          const error = new VaultDepositStageError(
            "deposit",
            formatMessage({
              id: "public.vaults.walletEndow.insufficientWeth",
              defaultMessage:
                "This wallet needs more WETH for this endowment. Wrap ETH to WETH first, then try again.",
            }),
            "insufficientBalance"
          );
          error.diagnostics = {
            chainId: String(chainId),
            assetAddress: transaction.assetAddress,
            receiver,
            balance: String(balance),
            amount: String(transaction.amount),
          };
          throw error;
        }
      } catch (error) {
        if (transaction.atomic || error instanceof VaultDepositStageError) throw error;
        // Non-stage error => balance read failed; fall through and let the flow proceed.
      }

      const preApprovalPreview = await readContract(getWagmiConfig(), {
        address: transaction.vaultAddress,
        abi: OCTANT_VAULT_ABI,
        functionName: "previewDeposit",
        args: [transaction.amount],
        chainId,
      });
      const expectedShares = typeof preApprovalPreview === "bigint" ? preApprovalPreview : 0n;

      const checkSlippage = async () => {
        const freshPreview = await readContract(getWagmiConfig(), {
          address: transaction.vaultAddress,
          abi: OCTANT_VAULT_ABI,
          functionName: "previewDeposit",
          args: [transaction.amount],
          chainId,
        });
        const freshShares = typeof freshPreview === "bigint" ? freshPreview : 0n;
        const minShares = (expectedShares * 99n) / 100n;
        // Guard on the baseline (expectedShares), not freshShares: a fresh preview of
        // 0n — an unfavorable move all the way to zero, or a flaky post-approval read —
        // must abort the deposit rather than fall through and deposit blind. Only skip
        // the check when there was no usable baseline to compare against (expectedShares 0n).
        if (expectedShares > 0n && freshShares < minShares) {
          throw new VaultDepositStageError(
            "deposit",
            "Exchange rate moved unfavorably during approval. Please try again.",
            "slippage"
          );
        }
      };

      if (transaction.atomic) {
        return sendOctantWalletBatch({
          sender,
          transaction,
          checkBeforeDeposit: async () => {
            const max = await readContract(getWagmiConfig(), {
              address: transaction.vaultAddress,
              abi: OCTANT_VAULT_ABI,
              functionName: "maxDeposit",
              args: [receiver],
              chainId,
            });
            if (typeof max !== "bigint" || max < transaction.amount)
              throw new VaultDepositStageError(
                "deposit",
                "Endow amount exceeds the current vault limit"
              );
            const balance = await readContract(getWagmiConfig(), {
              address: transaction.assetAddress,
              abi: ERC20_BALANCE_ABI,
              functionName: "balanceOf",
              args: [receiver],
              chainId,
            });
            if (
              typeof balance !== "bigint" ||
              (balance < transaction.amount ? transaction.amount - balance : 0n) !==
                (transaction.wrapAmount ?? 0n)
            )
              throw new Error("batch-intent-changed");
            await checkSlippage();
            options.onLifecycleStep?.("deposit");
          },
        });
      }

      let allowance: bigint;
      try {
        const allowanceResult = await readContract(getWagmiConfig(), {
          address: transaction.assetAddress,
          abi: ERC20_ALLOWANCE_ABI,
          functionName: "allowance",
          args: [primaryAddress as Address, transaction.vaultAddress],
          chainId,
        });
        allowance = typeof allowanceResult === "bigint" ? allowanceResult : 0n;
      } catch (error) {
        if (!isRecoverableAllowanceReadError(error)) {
          throw error;
        }
        allowance = 0n;
      }

      if (allowance < transaction.amount) {
        try {
          // A Safe's proposal has not run yet: its approval may still land, but the
          // allowance cannot show it, so the deposit waits (PRD-1570).
          if (allowance > 0n) {
            options.onLifecycleStep?.("approvalReset");
            requireConfirmed(
              await sender.sendContractCall({
                address: transaction.assetAddress,
                abi: ERC20_ALLOWANCE_ABI,
                functionName: "approve",
                args: [transaction.vaultAddress, 0n],
                chainId,
              })
            );
          }

          options.onLifecycleStep?.("approval");
          requireConfirmed(
            await sender.sendContractCall({
              address: transaction.assetAddress,
              abi: ERC20_ALLOWANCE_ABI,
              functionName: "approve",
              args: [transaction.vaultAddress, transaction.amount],
              chainId,
            })
          );

          const refreshedAllowanceResult = await readContract(getWagmiConfig(), {
            address: transaction.assetAddress,
            abi: ERC20_ALLOWANCE_ABI,
            functionName: "allowance",
            args: [primaryAddress as Address, transaction.vaultAddress],
            chainId,
          });
          const refreshedAllowance =
            typeof refreshedAllowanceResult === "bigint" ? refreshedAllowanceResult : 0n;
          if (refreshedAllowance < transaction.amount) {
            throw new Error(
              "Token approval was confirmed, but allowance is still below the Endow amount."
            );
          }
        } catch (error) {
          // The cause stays, so a send that may still land reads as one.
          throw new VaultDepositStageError(
            "approval",
            error instanceof Error ? error.message : "Approval failed",
            undefined,
            { cause: error }
          );
        }
      }

      options.onLifecycleStep?.("approvalComplete");

      await checkSlippage();

      options.onLifecycleStep?.("deposit");
      if (showLifecycleToast && activeToastId.current) {
        toastService.loading({
          id: activeToastId.current,
          title: formatMessage({ id: "app.treasury.deposit" }),
          message: formatMessage({ id: "app.treasury.depositing" }),
        });
      }

      try {
        const result = await sender.sendContractCall({
          address: transaction.vaultAddress,
          abi: OCTANT_VAULT_ABI,
          functionName: "deposit",
          args: [transaction.amount, receiver],
          chainId,
        });
        // A Safe's proposal has not run: submitted, never endowed, and it names no transaction.
        if (result.confirmation === "pending") {
          unconfirmed.current =
            result.awaiting === "safe-signers" ? "safe-signers" : "still-confirming";
          return result.awaiting === "safe-signers" ? null : result.hash;
        }
        return result.hash;
      } catch (error) {
        // A deposit past its receipt limit went out and may still land: it settles as submitted,
        // so checkout never offers to deposit it again (PRD-1551).
        const sent = mayStillLand(error) ? (error as { hash?: Hex }).hash : undefined;
        if (sent) {
          unconfirmed.current = "still-confirming";
          return sent;
        }
        throw new VaultDepositStageError(
          "deposit",
          error instanceof Error ? error.message : "Deposit failed",
          undefined,
          { cause: error }
        );
      }
    }),
    onMutate: async (transaction) => {
      if (!ENDOWMENT_DEPOSITS_ENABLED) return;
      await queryClient.cancelQueries({ queryKey: holdKeyFor(transaction) });
      if (!showLifecycleToast) {
        activeToastId.current = undefined;
        return { toastId: undefined };
      }
      const toastId = toastService.loading({
        title: formatMessage({ id: "app.treasury.deposit" }),
        message: formatMessage({ id: "app.treasury.approving" }),
      });
      activeToastId.current = toastId;
      return { toastId };
    },
    onSettled: (_hash, _error, transaction) => {
      void queryClient.invalidateQueries({ queryKey: holdKeyFor(transaction) });
    },
    onSuccess: (_txHash, _transaction, context) => {
      options.onLifecycleStep?.("success");
      if (context?.toastId) toastService.dismiss(context.toastId);
      activeToastId.current = undefined;
      if (unconfirmed.current) {
        // Sent, not yet endowed: it says what it waits for, never success.
        const { label, detail } = SEND_STAGE_WORDS[unconfirmed.current];
        toastService.info({ title: formatMessage(label), message: formatMessage(detail!) });
      } else if (showLifecycleToast) {
        toastService.success({
          title: formatMessage({ id: "app.treasury.deposit" }),
          message: formatMessage({ id: "app.treasury.depositSuccess" }),
        });
      }
    },
    onError: (error, transaction, context) => {
      options.onLifecycleStep?.("error");
      if (context?.toastId) toastService.dismiss(context.toastId);
      activeToastId.current = undefined;
      const metadata = {
        chainId: transaction?.chainId,
        assetAddress: transaction?.assetAddress,
        vaultAddress: transaction?.vaultAddress,
        receiver: transaction?.receiver.receiverAddress,
      };
      if (error instanceof VaultDepositStageError) {
        if (error.reason === "insufficientBalance") {
          // User-actionable pre-flight (wallet lacks WETH): surfaced inline in the
          // checkout sheet, so keep telemetry but suppress a competing error toast.
          handleError(error, {
            metadata: { ...metadata, ...error.diagnostics },
            showToast: false,
          });
          return;
        }
        // An approval that may still land is not a failure: in either error mode the handler
        // reads its cause and says so, where the stage alone would say it failed (PRD-1570).
        const stillLanding = mayStillLand(error);
        if (showErrorToast && !stillLanding) {
          toastService.error({
            title: formatMessage({ id: "app.treasury.deposit" }),
            message: formatMessage({
              id:
                error.stage === "approval"
                  ? "app.treasury.approvalFailed"
                  : "app.treasury.depositFailed",
              defaultMessage:
                error.stage === "approval"
                  ? "Approval failed. Please try again."
                  : "Deposit failed. Please try again.",
            }),
            context: "Octant Wallet Endow",
            error,
          });
        }
        handleError(error, {
          metadata: { ...metadata, ...error.diagnostics },
          showToast: !showErrorToast || stillLanding,
        });
        return;
      }

      handleError(error, {
        metadata,
        showToast: showErrorToast,
      });
    },
  });

  return useSafeMutation(mutation);
}
