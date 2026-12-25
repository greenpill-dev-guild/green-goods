import {
  GRANT_LIMITS,
  isDelegationAvailable,
  type PermissionModuleEntry,
} from "@green-goods/shared/modules/agent-reporting";
import { gardenLabel } from "./coordinator/prompting";
import { deletionRequested } from "./deletion";
import { loadDraft } from "./drafts";
import { liveGrant } from "./grants-store";
import { participantWriter } from "./notify";
import type { OperationRecord } from "./operations";
import { accountById } from "./participants";
import type { ReportingCore } from "./runtime";

/**
 * A passkey account's first report from chat is signed for that report alone: the choice of how
 * to publish in chat comes after it lands, when the person has seen one report through. Only work
 * the Agent recorded counts, a chat publication or a work a steward reviewed in chat: the Agent
 * cannot read what the account published in the app, and the permission offered is a chat one.
 */
export function isFirstReport(
  core: ReportingCore,
  input: { chainId: number; account: string; exceptDraftId?: string }
): boolean {
  return (
    core.db
      .query(
        `SELECT 1 FROM work_records WHERE chain_id = $chain AND LOWER(attester) = $account
           AND (draft_id IS NULL OR draft_id <> $except) LIMIT 1`
      )
      .get({
        chain: input.chainId,
        account: input.account.toLowerCase(),
        except: input.exceptDraftId ?? "",
      }) === null
  );
}

/**
 * Once the first report a passkey account signed by itself is published, the chat says that
 * reporting in chat will be offered with the next report. A permission is approved together with
 * the report it first publishes, so it cannot be approved here on its own. Only where the next
 * report would get that choice: a passkey account, permissions available on this chain, and no
 * permission for this garden already.
 */
export function offerPermissionAfterFirstReport(
  deps: { core: ReportingCore; delegationModules: readonly PermissionModuleEntry[] },
  operation: OperationRecord
): void {
  const { core } = deps;
  if (!operation.draftId || operation.authorizationMode !== "owner") return;
  if (!isDelegationAvailable(operation.chainId, deps.delegationModules)) return;
  const account = accountById(core, operation.authorAccountId);
  if (account?.kind !== "kernel") return;
  if (
    !isFirstReport(core, {
      chainId: operation.chainId,
      account: account.address,
      exceptDraftId: operation.draftId,
    })
  )
    return;
  const grant = liveGrant(core, {
    accountBindingId: account.id,
    purpose: "reporting",
    chainId: operation.chainId,
    gardenAddress: operation.gardenAddress,
  });
  if (grant) return;
  if (deletionRequested(core, operation.draftId)) return;
  const draft = loadDraft(core, operation.draftId);
  if (!draft) return;
  participantWriter(core, {
    participantId: draft.participantId,
    conversationId: draft.conversationId,
    dedupePrefix: `grant-later:${operation.id}`,
  })?.say("publish.grantLater", {
    garden: gardenLabel(core.gardens, operation.gardenAddress),
    count: GRANT_LIMITS.reporting.maxSubmissions,
  });
}
