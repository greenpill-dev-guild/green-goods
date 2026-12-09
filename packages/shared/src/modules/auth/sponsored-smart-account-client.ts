import { createSmartAccountClient, type SmartAccountClient } from "permissionless";
import { http, isAddress, isAddressEqual } from "viem";
import type { SmartAccount } from "viem/account-abstraction";
import { getChain } from "../../config/chains";
import {
  createPimlicoClientForChain,
  getPimlicoBundlerUrl,
  getPimlicoSponsorshipPolicyId,
} from "../../config/pimlico";
import { ENV } from "../../lib/env";
import { BETA_SPONSORSHIP_ORIGIN } from "../../public-contracts/beta-sponsorship";
import { createBetaPaymaster } from "./beta-paymaster";

/**
 * The one way a Green Goods smart account sends: Pimlico's bundler, Pimlico's paymaster under
 * the chain's sponsorship policy, and Pimlico's fast gas price. Passkey and email accounts
 * differ only in the owner that signs; the account builds the same client.
 */
export function createSponsoredSmartAccountClient(
  account: SmartAccount,
  chainId: number
): SmartAccountClient {
  const pimlicoClient = createPimlicoClientForChain(chainId);
  const testWallet = ENV.VITE_BETA_SPONSORSHIP_WALLET?.trim();
  const useBetaPaymaster =
    globalThis.location?.origin === BETA_SPONSORSHIP_ORIGIN &&
    chainId === 42161 &&
    testWallet &&
    isAddress(testWallet) &&
    isAddressEqual(account.address, testWallet);
  return createSmartAccountClient({
    account,
    chain: getChain(chainId),
    bundlerTransport: http(getPimlicoBundlerUrl(chainId)),
    paymaster: useBetaPaymaster ? createBetaPaymaster(account) : pimlicoClient,
    ...(useBetaPaymaster
      ? {}
      : { paymasterContext: { sponsorshipPolicyId: getPimlicoSponsorshipPolicyId(chainId) } }),
    userOperation: {
      estimateFeesPerGas: async () => {
        const { fast } = await pimlicoClient.getUserOperationGasPrice();
        return {
          maxFeePerGas: fast.maxFeePerGas,
          maxPriorityFeePerGas: fast.maxPriorityFeePerGas,
        };
      },
    },
  }) as SmartAccountClient;
}
