import {
  envelopeIssues,
  type PublicationEnvelope,
  resolveReportingDeployment,
} from "@green-goods/shared/modules/agent-reporting";
import { currentConfirmation } from "./confirmations";
import type { OperationSubject } from "./operation-subjects";
import type { OperationRecord } from "./operations";
import type { ReportingCore } from "./runtime";

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The envelope an operation would be sent with, or null unless it is exactly the one frozen for the
 * operation's revision, chain and garden and for this account. A wallet signs the envelope, so the
 * role that allows the send is read for the envelope's garden: an operation that names another one
 * was left behind by an earlier confirmation, and is refused.
 */
export function sendableEnvelope(
  core: ReportingCore,
  operation: OperationRecord,
  account: `0x${string}`
): PublicationEnvelope | null {
  const { envelope } = operation;
  if (
    !envelope ||
    envelope.kind !== operation.kind ||
    envelope.operationId !== operation.id ||
    envelope.revision !== operation.resourceRevision ||
    envelope.chainId !== operation.chainId ||
    !sameAddress(envelope.gardenAddress, operation.gardenAddress) ||
    envelope.payloadDigest !== operation.payloadDigest
  )
    return null;
  try {
    const deployment = resolveReportingDeployment(core.settings.chainId);
    return envelopeIssues(envelope, { deployment, account }).length === 0 ? envelope : null;
  } catch {
    // Fields that can't be read or encoded again are not the ones that were frozen.
    return null;
  }
}

/**
 * Whether the person's confirmation still stands for what the operation publishes: it is their
 * current one, given for this revision, account and garden, with consent in force.
 */
export function confirmationStands(
  core: ReportingCore,
  operation: OperationRecord,
  subject: OperationSubject
): boolean {
  const confirmation = currentConfirmation(
    core,
    subject.kind === "draft" ? { draftId: subject.id } : { reviewIntentId: subject.id }
  );
  return (
    confirmation !== null &&
    confirmation.id === operation.confirmationId &&
    confirmation.revision === operation.resourceRevision &&
    confirmation.accountBindingId === operation.authorAccountId &&
    confirmation.gardenChainId === operation.chainId &&
    sameAddress(confirmation.gardenAddress, operation.gardenAddress) &&
    subject.consented(confirmation.summaryDigest)
  );
}
