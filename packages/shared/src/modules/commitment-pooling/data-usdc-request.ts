import { getAddress, isAddress, type Address, type Hex } from "viem";
import { compareAddresses } from "../../utils/blockchain/address";
import { CommitmentPoolingModuleABI, getNetworkContracts } from "../../utils/blockchain/contracts";
import { getCommitmentDetail } from "./data-commitments";
import { readSettlementFunction } from "./data-settlement-chain";
import { asRecord, mapCommitment } from "./data-settlement-chain-mappers";
import { REWARD_PAYER_ABI } from "./reward-payer";
import { hashRecognitionSnapshot, type RecognitionEntryInput } from "./settlement";
import type { CommitmentReadModel } from "./types-core";
import {
  previewUsdcRequest,
  previewUsdcRequestTerms,
  usdcRequestRecognitionEntries,
} from "./usdc-request-preview";

type RequestRecord = Parameters<typeof previewUsdcRequestTerms>[0]["request"] &
  Pick<CommitmentReadModel, "commitmentId" | "metadataCID">;

/** The index supplies candidate weights. The deployed validator recomputes eligibility
 * and every weight from the frozen credits and the cycle's immutable policy. */
export async function readUsdcRequestReward(
  input: {
    commitment: RequestRecord;
    rewardVersion: number | undefined;
    entries: readonly RecognitionEntryInput[];
  },
  read = readSettlementFunction
) {
  const { commitment, entries, rewardVersion } = input;
  const { chainId, commitmentId, metadataCID } = commitment;
  if (rewardVersion !== 2 || !metadataCID) return null;
  const terms = previewUsdcRequestTerms({ request: commitment, rewardVersion });
  if (!terms) return null;
  const { commitmentPoolingModule, rewardPayer } = getNetworkContracts(chainId);
  if (!rewardPayer) return null;
  const pool = (functionName: string, args: readonly unknown[]) =>
    read({
      address: commitmentPoolingModule,
      chainId,
      abi: CommitmentPoolingModuleABI,
      functionName,
      args,
    });
  const raw = asRecord(await pool("getCommitment", [commitmentId]));
  const actual = mapCommitment(raw);
  if (
    raw.metadataCID !== metadataCID ||
    raw.contributorsFrozen !== true ||
    actual.direction !== "REQUEST" ||
    actual.state !== "FULFILLED" ||
    Number(raw.counterpartyKind) !== 1 ||
    actual.considerationRail !== "ARBITRUM_EXTERNAL" ||
    actual.considerationAmount !== terms.leg.amount ||
    !compareAddresses(actual.considerationSource, terms.safe) ||
    !compareAddresses(actual.considerationToken, terms.leg.token) ||
    !compareAddresses(actual.payerGarden, commitment.payerGarden) ||
    actual.eligibleContributorCount === 0 ||
    actual.eligibleContributorCount !== entries.length
  )
    return null;

  const hash = hashRecognitionSnapshot({ chainId, commitmentId, entries });
  if ((await pool("validateRecognitionSnapshot", [commitmentId, entries, hash])) !== hash)
    return null;
  const snapshot = {
    rewardVersion,
    entries,
    validatedRecognitionHash: hash,
    request: {
      ...commitment,
      counterpartyKind: actual.counterpartyKind,
      onchainState: actual.state,
      considerationPaid:
        typeof raw.considerationPaid === "boolean" ? raw.considerationPaid : undefined,
    },
  };
  const split = previewUsdcRequest({ ...snapshot, paidBy: () => undefined });
  if (!split) return null;
  const paid = new Map<Hex, Address>();
  const receipts = await Promise.allSettled(
    split.shares.map(({ shareId }) =>
      read({
        address: rewardPayer,
        abi: REWARD_PAYER_ABI,
        functionName: "paidBy",
        args: [shareId],
        chainId,
      })
    )
  );
  for (const [index, receipt] of receipts.entries()) {
    const share = split.shares[index];
    if (
      share &&
      receipt.status === "fulfilled" &&
      typeof receipt.value === "string" &&
      isAddress(receipt.value)
    ) {
      paid.set(share.shareId, getAddress(receipt.value));
    }
  }
  return previewUsdcRequest({ ...snapshot, paidBy: (id) => paid.get(id) });
}

/**
 * A USDC-only Request's shares and what it still owes, read as its own page reads them: the index's
 * recognition roster, validated by the deployed module, then the payer's receipts. Null when the
 * Request can't be validated or offered.
 */
export async function readUsdcRequestPayout(commitment: CommitmentReadModel) {
  const detail = await getCommitmentDetail(commitment.chainId, commitment.commitmentId);
  return readUsdcRequestReward({
    commitment,
    rewardVersion: 2,
    entries: usdcRequestRecognitionEntries(detail?.contributors ?? []),
  });
}
