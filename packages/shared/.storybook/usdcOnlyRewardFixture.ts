import { zeroAddress } from "viem";
import {
  gardenRewardPayment,
  rewardPayerShareId,
} from "../src/modules/commitment-pooling/reward-payer";
import { hashRecognitionSnapshot } from "../src/modules/commitment-pooling/settlement";
import {
  previewUsdcRequest,
  previewUsdcRequestTerms,
} from "../src/modules/commitment-pooling/usdc-request-preview";
import { getNetworkContracts } from "../src/utils/blockchain/contracts";

function requestTerms() {
  const chainId = 42161;
  const garden = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3";
  const payment = gardenRewardPayment(chainId, garden);
  if (!payment) throw new Error("USDC preview needs the recorded pilot Safe and payer.");
  return {
    chainId,
    direction: "REQUEST",
    payerGarden: garden,
    considerationRail: "ARBITRUM_EXTERNAL",
    considerationSource: payment.safe,
    considerationToken: payment.token,
    considerationAmount: 20_000_000n,
  } as const;
}

/** Seed review can show the amount per Request before anyone takes it up. */
export function usdcOnlyTermsFixture() {
  const request = requestTerms();
  const preview = previewUsdcRequestTerms({ rewardVersion: 2, request });
  if (!preview) throw new Error("The fixture needs valid USDC terms.");
  return { ...preview, request };
}

export type UsdcReceiptScenario = "unpaid" | "partly-paid" | "receipts-disagree";

/** A fictional kept Request and recorded reads, using the pilot's checked-in route. */
export function usdcOnlyRewardFixture(scenario: UsdcReceiptScenario) {
  const request = requestTerms();
  const { chainId } = request;
  const commitmentId = 19n;
  const second = "0x2222222222222222222222222222222222222222";
  const entries = [
    { contributor: "0x1111111111111111111111111111111111111111", recognitionWeightBps: 6_000 },
    { contributor: second, recognitionWeightBps: 4_000 },
  ] as const;
  const recordedShare = rewardPayerShareId({
    promiseChainId: chainId,
    promiseModule: getNetworkContracts(chainId).commitmentPoolingModule,
    commitmentId,
    token: request.considerationToken,
    recipient: second,
    amount: 8_000_000n,
  });
  const preview = previewUsdcRequest({
    rewardVersion: 2,
    request: {
      ...request,
      commitmentId,
      counterpartyKind: "INDIVIDUAL",
      onchainState: "FULFILLED",
      considerationPaid: scenario === "receipts-disagree",
    },
    entries,
    validatedRecognitionHash: hashRecognitionSnapshot({ chainId, commitmentId, entries }),
    paidBy: (id) =>
      scenario !== "unpaid" && id === recordedShare ? request.considerationSource : zeroAddress,
  });
  if (!preview) throw new Error("The fixture must have a validated reward split.");
  return preview;
}
