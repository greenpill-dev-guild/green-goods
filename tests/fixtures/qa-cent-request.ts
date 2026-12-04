import { isDeepStrictEqual } from "node:util";
import { CID } from "multiformats/cid";
import {
  decodeFunctionData,
  encodeFunctionData,
  zeroAddress,
  zeroHash,
  type Abi,
  type Hex,
} from "viem";
import pooling from "../../packages/contracts/abis/ICommitmentPoolingModule.json";
import { usdCentsToGoodDollarWei } from "../../packages/shared/src/modules/wallet/good-dollar-price";

interface CentRequestTerms {
  poolId: bigint;
  cycleId: bigint;
  actionUID: bigint;
  price: bigint;
  title: string;
}

// The contract stores only the CID. A matched USDC leg would be in that document.
function matchesCentRequestMetadata(
  document: unknown,
  title: string,
  price: bigint,
  amount: bigint
) {
  return isDeepStrictEqual(document, {
    version: 1,
    title,
    reward: {
      version: 1,
      usdCents: "1",
      goodDollarWei: String(amount),
      goodDollarPrice: String(price),
    },
  });
}

export async function acceptsCentRequest(
  data: Hex,
  terms: CentRequestTerms,
  due: { earliest: bigint; latest: bigint },
  readMetadata: (cid: string) => Promise<unknown>
): Promise<boolean> {
  const amount = usdCentsToGoodDollarWei(1n, terms.price);
  if (amount <= 0n) return false;
  try {
    const abi = pooling as Abi;
    const decoded = decodeFunctionData({ abi, data });
    if (decoded.functionName !== "createCommitment") return false;
    const { creationRequestKey, dueDate, metadataCID } = decoded.args![0] as {
      creationRequestKey: Hex;
      dueDate: bigint;
      metadataCID: string;
    };
    const cid = CID.parse(metadataCID.replace(/^ipfs:\/\//, "")).toString();
    if (creationRequestKey === zeroHash || dueDate < due.earliest || dueDate > due.latest)
      return false;
    // Match all encoded terms, including the metadata reviewed for this case.
    const expected = encodeFunctionData({
      abi,
      functionName: "createCommitment",
      args: [
        {
          poolId: terms.poolId,
          cycleId: terms.cycleId,
          creationRequestKey,
          commitmentSeriesId: 0n,
          direction: 1,
          commitmentType: 0,
          claimType: 0,
          claimMode: 1,
          contributorPolicy: 0,
          onBehalfOf: zeroAddress,
          domainTags: [],
          requirements: [{ actionUID: terms.actionUID, requiredCount: 1 }],
          unitLabel: "hours",
          targetUnits: 1n,
          requiresAssessment: false,
          dueDate,
          metadataCID,
          needUID: zeroHash,
          counterCommitmentId: 0n,
          confirmers: [],
          confirmationThreshold: 1,
          protocolFallbackEnabled: false,
          consideration: { rail: 2, source: zeroAddress, token: zeroAddress, amount },
          declaredUnitValue: 0n,
          declaredValueBasis: "",
        },
      ],
    });
    return (
      data === expected &&
      matchesCentRequestMetadata(await readMetadata(cid), terms.title, terms.price, amount)
    );
  } catch {
    return false;
  }
}
