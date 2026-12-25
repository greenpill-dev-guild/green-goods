import type { SmartAccountClient } from "permissionless";
import { getEASConfig, type EASConfig } from "../../config/blockchain";
import { assertLocalArbitrumForkSmartAccountsDisabled } from "../transactions/local-fork-safety";
import type { Address, Domain, WorkApprovalDraft, WorkDraft } from "../../types/domain";
import { debugError, debugLog } from "../../utils/debug";
import { encodeWorkApprovalData, encodeWorkData } from "../../utils/eas/encoders";
import { buildApprovalAttestTx, buildWorkAttestTx } from "../../utils/eas/transaction-builder";
import { resolveWorkSubmissionTitle } from "../../utils/work/workTitles";
import { simulateWorkSubmission } from "./simulate";

export interface PasskeySubmissionDeps {
  simulate?: typeof simulateWorkSubmission;
  encodeWork?: typeof encodeWorkData;
  encodeApproval?: typeof encodeWorkApprovalData;
  assertSmartAccountsAllowed?: typeof assertLocalArbitrumForkSmartAccountsDisabled;
  easConfig?: EASConfig;
}

function assertSmartAccount(
  client: SmartAccountClient | null
): asserts client is SmartAccountClient {
  if (!client) {
    throw new Error("Passkey client is not available. Please re-authenticate and try again.");
  }
  if (!client.account) {
    throw new Error("Passkey session is not ready. Please re-authenticate and try again.");
  }
}

export interface PasskeyWorkSubmissionParams {
  client: SmartAccountClient | null;
  draft: WorkDraft;
  gardenAddress: Address;
  actionUID: number;
  actionTitle: string;
  chainId: number;
  images: File[];
  /** Stable submission identity. Without it the metadata keeps the legacy shape. */
  clientWorkId?: string;
  /** The chosen Action's domain and slug (`workActionFields`); without them the metadata is legacy. */
  domain?: Domain | null;
  actionSlug?: string;
}

/** Submits a work attestation via the passkey smart account flow. */
export async function submitWorkWithPasskey(
  {
    client,
    draft,
    gardenAddress,
    actionUID,
    actionTitle,
    chainId,
    images,
    clientWorkId,
    domain,
    actionSlug,
  }: PasskeyWorkSubmissionParams,
  deps: PasskeySubmissionDeps = {}
): Promise<`0x${string}`> {
  debugLog("[PasskeySubmission] Submitting work via passkey", {
    gardenAddress,
    actionUID,
    chainId,
  });

  assertSmartAccount(client);

  // TypeScript doesn't understand that client is now guaranteed to be non-null after assertion
  const smartClient = client as SmartAccountClient;
  const smartAccount = smartClient.account!;

  const easConfig = deps.easConfig ?? getEASConfig(chainId);
  const simulate = deps.simulate ?? simulateWorkSubmission;
  const encodeWork = deps.encodeWork ?? encodeWorkData;
  const assertSmartAccountsAllowed =
    deps.assertSmartAccountsAllowed ?? assertLocalArbitrumForkSmartAccountsDisabled;

  try {
    debugLog("[PasskeySubmission] Simulating transaction before upload...");
    await simulate({
      draft,
      gardenAddress,
      actionUID,
      actionTitle,
      chainId,
      images,
      accountAddress: smartAccount.address as `0x${string}`,
    });
    debugLog("[PasskeySubmission] Simulation successful - proceeding to upload");
  } catch (error) {
    debugError("[PasskeySubmission] Simulation failed", error);
    throw error;
  }

  const attestationData = await encodeWork(
    {
      ...draft,
      title: resolveWorkSubmissionTitle({ draftTitle: draft.title, actionTitle, actionUID }),
      actionUID,
      media: images,
    },
    chainId,
    {
      gardenAddress,
      authMode: "passkey",
      uploaderAddress: smartAccount.address as `0x${string}`,
      clientWorkId,
      domain,
      actionSlug,
    }
  );

  const txParams = buildWorkAttestTx(easConfig, gardenAddress as `0x${string}`, attestationData);

  assertSmartAccountsAllowed();

  const hash = await smartClient.sendTransaction({
    account: smartAccount,
    chain: smartClient.chain,
    ...txParams,
  });

  debugLog("[PasskeySubmission] Passkey work submission sent", { hash });

  return hash;
}

export interface PasskeyApprovalSubmissionParams {
  client: SmartAccountClient | null;
  draft: WorkApprovalDraft;
  gardenAddress: Address;
  chainId: number;
}

/** Submits a work approval attestation using the authenticated passkey session. */
export async function submitApprovalWithPasskey(
  { client, draft, gardenAddress, chainId }: PasskeyApprovalSubmissionParams,
  deps: PasskeySubmissionDeps = {}
): Promise<`0x${string}`> {
  debugLog("[PasskeySubmission] Submitting approval via passkey", {
    gardenAddress,
    chainId,
  });

  assertSmartAccount(client);

  // TypeScript doesn't understand that client is now guaranteed to be non-null after assertion
  const smartClient = client as SmartAccountClient;

  const easConfig = deps.easConfig ?? getEASConfig(chainId);
  const encodeApproval = deps.encodeApproval ?? encodeWorkApprovalData;
  const assertSmartAccountsAllowed =
    deps.assertSmartAccountsAllowed ?? assertLocalArbitrumForkSmartAccountsDisabled;
  const attestationData = encodeApproval(draft, chainId);

  const txParams = buildApprovalAttestTx(
    easConfig,
    gardenAddress as `0x${string}`,
    attestationData
  );

  assertSmartAccountsAllowed();

  const hash = await smartClient.sendTransaction({
    account: smartClient.account!,
    chain: smartClient.chain,
    ...txParams,
  });

  debugLog("[PasskeySubmission] Passkey approval submission sent", { hash });

  return hash;
}
