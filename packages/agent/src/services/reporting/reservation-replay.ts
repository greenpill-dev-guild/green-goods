import { reportingDigest } from "@green-goods/shared/modules/agent-reporting";
import { latestAttempt } from "./attempts";
import { currentConfirmation } from "./confirmations";
import { readControl } from "./controls";
import { operationSubject } from "./operation-subjects";
import type { OperationRecord } from "./operations";
import type { ReportingCore } from "./runtime";
import type { BrowserSession } from "./sessions";

/**
 * The answer to an owner's reservation, kept under the page's idempotency key. When that answer is
 * lost the report is already `sending` and the wallet was never asked, so the page asks again and
 * gets the attempt it already holds, never a second one. Every function here runs inside the
 * caller's transaction, after the chain reads.
 */
export interface ReservationAnswer {
  attemptId: string;
  attemptNumber: number;
  /** The publication switch's version when the send was allowed. */
  permitVersion: number;
}

interface KeptReservation extends ReservationAnswer {
  /** When the Agent stops waiting for the wallet and starts checking the chain instead. */
  respondBy: number;
}

export interface ReservationRequest {
  session: BrowserSession;
  operationId: string;
  idempotencyKey: string;
  expectedAttemptVersion: number;
  payloadDigest: string;
}

const COMMAND = "reserve_owner_attempt";

function requestDigest(request: ReservationRequest): string {
  return reportingDigest("continuation-resource", {
    command: COMMAND,
    account: request.session.account.toLowerCase(),
    operationId: request.operationId,
    expectedAttemptVersion: request.expectedAttemptVersion,
    payloadDigest: request.payloadDigest,
  });
}

/** Call in the transaction that reserves, so an attempt and its key are kept together. */
export function keepReservation(
  core: ReportingCore,
  request: ReservationRequest,
  kept: KeptReservation
): void {
  core.db
    .query(
      `INSERT INTO command_idempotency (principal, idempotency_key, command, request_digest, response_json, created_at)
       VALUES ($principal, $key, $command, $digest, $response, $now)`
    )
    .run({
      principal: request.session.accountBindingId,
      key: request.idempotencyKey,
      command: COMMAND,
      digest: requestDigest(request),
      response: JSON.stringify(kept),
      now: core.clock.now(),
    });
}

/**
 * What the account's key already stands for: nothing yet (null), or the reservation it made, given
 * again only while everything that allowed the send still does, because this answer opens the
 * wallet. A refusal writes nothing: a lost answer never proves that nothing was sent, so the
 * attempt keeps its reservation until the watcher and the chain decide.
 */
export function replayReservation(
  core: ReportingCore,
  request: ReservationRequest,
  operation: OperationRecord
):
  | { ok: true; answer: ReservationAnswer }
  | { ok: false; errorCode: "conflict" | "paused" | "stale_revision" | "forbidden" }
  | null {
  const { session } = request;
  const row = core.db
    .query(
      `SELECT request_digest, response_json FROM command_idempotency
       WHERE principal = $principal AND idempotency_key = $key`
    )
    .get({ principal: session.accountBindingId, key: request.idempotencyKey }) as {
    request_digest: string;
    response_json: string;
  } | null;
  if (!row) return null;
  if (row.request_digest !== requestDigest(request)) return { ok: false, errorCode: "conflict" };

  const { respondBy, ...answer } = JSON.parse(row.response_json) as KeptReservation;
  const attempt = latestAttempt(core, operation.id);
  const stillWaiting =
    operation.state === "sending" &&
    operation.attemptVersion === answer.attemptNumber &&
    operation.payloadDigest === request.payloadDigest &&
    attempt?.id === answer.attemptId &&
    attempt.state === "wallet_pending" &&
    attempt.mode === "owner" &&
    attempt.payloadDigest === request.payloadDigest &&
    attempt.expectedAccount === session.account.toLowerCase() &&
    // The watcher may be late or stopped; the time it was given is over all the same.
    core.clock.now() < respondBy;
  if (!stillWaiting) return { ok: false, errorCode: "conflict" };

  // A pause ends every permit given before it, so resuming does not bring this one back.
  const publication = readControl(core, "publication");
  if (!publication.enabled || publication.version !== answer.permitVersion)
    return { ok: false, errorCode: "paused" };

  const subject = operationSubject(core, operation);
  if (subject?.revision !== operation.resourceRevision)
    return { ok: false, errorCode: "stale_revision" };
  const confirmation = currentConfirmation(
    core,
    subject.kind === "draft" ? { draftId: subject.id } : { reviewIntentId: subject.id }
  );
  if (
    confirmation?.id !== operation.confirmationId ||
    !subject.consented(confirmation.summaryDigest) ||
    attempt.identityEpoch !== session.identityEpoch
  )
    return { ok: false, errorCode: "forbidden" };
  return { ok: true, answer };
}
