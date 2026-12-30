import { createLogger } from "../logger";
import { captureAgentException } from "../analytics";
import { readControl } from "./controls";
import { inTransaction } from "./database";
import { decryptConversationChat } from "./identity-store";
import type { ReportingCore } from "./runtime";
import type { OutboundMessage, OutboundTransport } from "./transport";

const log = createLogger("reporting");

/**
 * Durable reply outbox. Reply intents commit with the domain transition that produced them, and
 * only this dispatcher sends. Replies in one conversation go out in commit order; a newer prompt
 * suppresses unsent older prompts, and once sent takes the buttons off the question it replaced
 * where the channel can edit a sent message. A private notification rechecks the recipient's live
 * binding and identity epoch at send time, so relinking silences the old channel.
 */
export interface ReplyIntent {
  conversationId: string;
  subjectId: string;
  participantId: string | null;
  bindingId: string | null;
  identityEpoch: number | null;
  operationId?: string | null;
  promptId?: string | null;
  dedupeKey: string;
  replyKind: string;
  audience: "conversation" | "bound_participant";
  message: OutboundMessage;
}

function payloadContext(outboxId: string): string {
  return `delivery_outbox.payload:${outboxId}`;
}

/** A reply as it was written, or null once retention has removed its content. */
export function readReplyMessage(
  core: ReportingCore,
  row: { id: string; payload_ciphertext: string | null }
): OutboundMessage | null {
  return row.payload_ciphertext
    ? (JSON.parse(
        core.keyring.open(row.payload_ciphertext, payloadContext(row.id))
      ) as OutboundMessage)
    : null;
}

/** Call inside the committing transaction. A repeated dedupe key returns null and sends nothing. */
export function enqueueReply(core: ReportingCore, intent: ReplyIntent): string | null {
  const id = core.ids.id();
  const now = core.clock.now();
  const inserted = core.db
    .query(
      `INSERT OR IGNORE INTO delivery_outbox
         (id, conversation_id, participant_id, channel_subject_id, channel_binding_id, identity_epoch,
          operation_id, prompt_id, provider_realm, dedupe_key, reply_kind, audience, payload_ciphertext,
          state, next_attempt_at, dispatch_seq, created_at, updated_at)
       SELECT $id, $conversation, $participant, $subject, $binding, $epoch, $operation, $prompt,
              c.provider_realm, $dedupe, $kind, $audience, $payload, 'pending', $now,
              (SELECT COALESCE(MAX(dispatch_seq), 0) + 1 FROM delivery_outbox), $now, $now
       FROM conversations c WHERE c.id = $conversation`
    )
    .run({
      id,
      conversation: intent.conversationId,
      participant: intent.participantId,
      subject: intent.subjectId,
      binding: intent.bindingId,
      epoch: intent.identityEpoch,
      operation: intent.operationId ?? null,
      prompt: intent.promptId ?? null,
      dedupe: intent.dedupeKey,
      kind: intent.replyKind,
      audience: intent.audience,
      payload: core.keyring.seal(JSON.stringify(intent.message), payloadContext(id)),
      now,
    });
  if (inserted.changes !== 1) return null;
  if (intent.promptId) {
    core.db
      .query(
        `UPDATE delivery_outbox SET state = 'suppressed', updated_at = $now
         WHERE conversation_id = $conversation AND prompt_id IS NOT NULL AND prompt_id <> $prompt
           AND state IN ('pending','retry_wait')`
      )
      .run({ conversation: intent.conversationId, prompt: intent.promptId, now });
  }
  return id;
}

export function retryDelayMs(attempt: number): number {
  return Math.min(10 * 60 * 1000, 5_000 * 2 ** Math.max(0, attempt - 1)) + ((attempt * 137) % 1000);
}

/**
 * Replies allowed without live processing consent: the notice itself, answers to consent
 * decisions, help, word that messages came too fast, and outcome notices for publications already sent. Everything else waiting for
 * a participant who withdrew is suppressed at the dispatch boundary.
 */
const CONSENT_EXEMPT = new Set([
  "prompt:processing_consent",
  "consent.declined",
  "consent.stopped",
  "consent.deleted",
  "consent.deletedPublished",
  "help",
  "intake.limited",
  "publish.confirmed",
  "publish.published",
  "publish.unknown",
  "publish.uncertain",
  "publish.reverted",
  "publish.stillConfirming",
  "publish.unconfirmed",
  "publish.attestationUnread",
  "publish.publishedChecking",
  "review.recorded",
  "review.recordedChecking",
  "review.stillConfirming",
  "review.unconfirmed",
  "review.attestationUnread",
]);

/**
 * Replies that speak once, and only to a chat gone quiet. Anything the chat sends before one goes
 * out makes it untrue or needless, and a send that may have reached the chat has already spoken,
 * so either way it is dropped at the dispatch boundary rather than sent late or twice.
 */
const QUIET_CHAT_ONLY = new Set(["report.evidenceWaiting"]);

function heardSince(core: ReportingCore, conversationId: string, since: number): boolean {
  return (
    core.db
      .query(
        `SELECT 1 FROM inbox_events WHERE conversation_id = $conversation AND kind = 'message'
           AND received_at >= $since LIMIT 1`
      )
      .get({ conversation: conversationId, since }) !== null
  );
}

/** A send of the message `o` that may have reached the chat: one timed out, or cut off by a crash. */
export const MAY_HAVE_ARRIVED = `EXISTS (SELECT 1 FROM delivery_attempts t WHERE t.outbox_id = o.id
  AND t.state IN ('uncertain','dispatching'))`;

function mayHaveArrived(core: ReportingCore, outboxId: string): boolean {
  return (
    core.db
      .query(`SELECT 1 FROM delivery_outbox o WHERE o.id = $id AND ${MAY_HAVE_ARRIVED}`)
      .get({ id: outboxId }) !== null
  );
}

interface OutboxRow {
  id: string;
  conversation_id: string;
  channel_subject_id: string;
  prompt_id: string | null;
  dispatch_seq: number;
  reply_kind: string;
  channel_binding_id: string | null;
  identity_epoch: number | null;
  audience: "conversation" | "bound_participant";
  payload_ciphertext: string | null;
  attempts: number;
}

function claimNext(
  core: ReportingCore,
  conversationId: string
): { row: OutboxRow; attemptId: string } | null {
  return inTransaction(core.db, () => {
    const row = core.db
      .query(
        `SELECT id, conversation_id, channel_subject_id, prompt_id, dispatch_seq, reply_kind, channel_binding_id,
                identity_epoch, audience, payload_ciphertext, attempts, state, next_attempt_at,
                created_at
         FROM delivery_outbox WHERE conversation_id = $conversation
           AND state IN ('pending','retry_wait','dispatching') ORDER BY dispatch_seq LIMIT 1`
      )
      .get({ conversation: conversationId }) as
      | (OutboxRow & { state: string; next_attempt_at: number; created_at: number })
      | null;
    if (!row || row.state === "dispatching") return null;
    const now = core.clock.now();
    // Before its retry is due, so a dropped reply holds back none of those behind it.
    if (
      QUIET_CHAT_ONLY.has(row.reply_kind) &&
      (heardSince(core, conversationId, row.created_at) || mayHaveArrived(core, row.id))
    ) {
      core.db
        .query("UPDATE delivery_outbox SET state = 'suppressed', updated_at = $now WHERE id = $id")
        .run({ id: row.id, now });
      return claimNext(core, conversationId);
    }
    if (row.next_attempt_at > now) return null;
    const consented = core.db
      .query(
        `SELECT 1 AS ok FROM consent_records WHERE channel_subject_id = $subject
         AND purpose = 'processing' AND withdrawn_at IS NULL`
      )
      .get({ subject: row.channel_subject_id });
    if (!consented && !CONSENT_EXEMPT.has(row.reply_kind)) {
      core.db
        .query(
          `UPDATE delivery_outbox SET state = 'suppressed', last_error_code = 'consent_withdrawn',
             updated_at = $now WHERE id = $id`
        )
        .run({ id: row.id, now });
      return claimNext(core, conversationId);
    }
    if (row.audience === "bound_participant") {
      const live = core.db
        .query(
          `SELECT 1 AS ok FROM channel_bindings b JOIN participants p ON p.id = b.participant_id
           WHERE b.id = $binding AND b.status = 'active' AND p.identity_epoch = $epoch`
        )
        .get({ binding: row.channel_binding_id, epoch: row.identity_epoch });
      if (!live) {
        core.db
          .query(
            "UPDATE delivery_outbox SET state = 'suppressed', updated_at = $now WHERE id = $id"
          )
          .run({ id: row.id, now });
        return null;
      }
    }
    const attemptId = core.ids.id();
    core.db
      .query(
        "UPDATE delivery_outbox SET state = 'dispatching', attempts = attempts + 1, updated_at = $now WHERE id = $id"
      )
      .run({ id: row.id, now });
    core.db
      .query(
        `INSERT INTO delivery_attempts (id, outbox_id, attempt_number, provider_realm, state, created_at, updated_at)
         SELECT $attempt, id, attempts, provider_realm, 'dispatching', $now, $now FROM delivery_outbox WHERE id = $id`
      )
      .run({ attempt: attemptId, id: row.id, now });
    return { row: { ...row, attempts: row.attempts + 1 }, attemptId };
  });
}

/**
 * Sends due replies in commit order, one conversation at a time. Holds while messages are paused.
 * Once `stopping` is aborted it finishes the send in hand and claims no other reply.
 */
export async function dispatchOutbox(
  core: ReportingCore,
  transport: OutboundTransport,
  limit = 50,
  stopping?: AbortSignal
): Promise<{ sent: number; held: boolean }> {
  if (!readControl(core, "outbound_messages").enabled) return { sent: 0, held: true };
  const conversations = core.db
    .query(
      `SELECT DISTINCT conversation_id FROM delivery_outbox
       WHERE state IN ('pending','retry_wait') AND next_attempt_at <= $now LIMIT $limit`
    )
    .all({ now: core.clock.now(), limit }) as Array<{ conversation_id: string }>;
  let sent = 0;
  // Each question sent takes the buttons off the one before it. Those edits start at once and run
  // beside the sends after them, so none holds up a reply; the pass waits for them only at its end.
  const retiring: Array<Promise<void>> = [];
  for (const { conversation_id: conversationId } of conversations) {
    for (;;) {
      if (stopping?.aborted) return settled(retiring, { sent, held: false });
      const claim = claimNext(core, conversationId);
      if (!claim) break;
      const chat = decryptConversationChat(core, conversationId);
      const message = readReplyMessage(core, claim.row);
      const result =
        chat && message
          ? await transport
              .send({
                providerRealm: chat.providerRealm,
                externalChatId: chat.chatId,
                ...(chat.threadId ? { threadId: chat.threadId } : {}),
                message,
                idempotencyKey: claim.row.id,
              })
              .catch((error: unknown) => ({
                status: "uncertain" as const,
                errorCode: errorCodeOf(error),
              }))
          : ({ status: "terminal" as const, errorCode: "recipient_unavailable" } as const);
      recordSendResult(core, claim.row, claim.attemptId, result);
      if (result.status !== "accepted") break;
      sent += 1;
      if (chat && claim.row.prompt_id && transport.retireChoices)
        retiring.push(retireEarlierQuestion(core, transport, claim.row, chat));
      // A reply that carries the chat's menu sets it once sent. Not even the end of the pass waits
      // for that, so a slow Bot API delays no reply in this pass or the next. The channel keeps
      // one chat's menus in order, and setting one touches nothing the pass owns.
      if (chat && message?.menu && transport.drawMenu)
        void transport
          .drawMenu(
            { providerRealm: chat.providerRealm, externalChatId: chat.chatId },
            message.menu
          )
          .catch(() => undefined);
    }
  }
  return settled(retiring, { sent, held: false });
}

/** The pass's outcome once its edits have settled; they never reject. */
async function settled<T>(retiring: Array<Promise<void>>, outcome: T): Promise<T> {
  await Promise.allSettled(retiring);
  return outcome;
}

/**
 * A question just sent replaces the one sent before it, so that one's buttons come off. Each
 * question is retired by the next question to reach the chat, once; a question with no choices is
 * left alone. Whether it had choices is read from the question itself, which outlives the purge
 * of a cancelled report's sent text; the text, while held, lets the channel keep the question's
 * links. The lookup runs when this is called, before its first await.
 * Retiring is best effort and never rejects: a button left behind only puts the open question
 * again.
 */
async function retireEarlierQuestion(
  core: ReportingCore,
  transport: OutboundTransport,
  sent: OutboxRow,
  chat: { providerRealm: string; chatId: string }
): Promise<void> {
  try {
    const earlier = core.db
      .query(
        // The prompt and state terms match the index of sent questions word for word, so the
        // newest earlier question is the first entry read.
        `SELECT o.id, o.payload_ciphertext, p.options_json, a.provider_message_id
         FROM delivery_outbox o
           JOIN conversation_prompts p ON p.id = o.prompt_id
           JOIN delivery_attempts a ON a.outbox_id = o.id
         WHERE o.conversation_id = $conversation AND o.dispatch_seq < $seq
           AND o.prompt_id IS NOT NULL AND o.state IN ('accepted','sent','delivered','read')
           AND o.prompt_id <> $prompt
           AND a.state IN ('accepted','sent','delivered','read') AND a.provider_message_id IS NOT NULL
         ORDER BY o.dispatch_seq DESC LIMIT 1`
      )
      .get({
        conversation: sent.conversation_id,
        prompt: sent.prompt_id,
        seq: sent.dispatch_seq,
      }) as {
      id: string;
      payload_ciphertext: string | null;
      options_json: string;
      provider_message_id: string;
    } | null;
    if (!earlier || (JSON.parse(earlier.options_json) as unknown[]).length === 0) return;
    // The question as sent lets the channel keep its links; a purge leaves only the question row.
    const message = readReplyMessage(core, earlier);
    await transport.retireChoices?.({
      providerRealm: chat.providerRealm,
      externalChatId: chat.chatId,
      providerMessageId: earlier.provider_message_id,
      ...(message ? { message } : {}),
    });
  } catch (error) {
    log.warn({ error: errorCodeOf(error) }, "Could not retire an earlier question's buttons");
  }
}

function errorCodeOf(error: unknown): string {
  return error instanceof Error && error.name ? error.name.slice(0, 64) : "send_failed";
}

function recordSendResult(
  core: ReportingCore,
  row: OutboxRow,
  attemptId: string,
  result: Awaited<ReturnType<OutboundTransport["send"]>>
): void {
  inTransaction(core.db, () => {
    const now = core.clock.now();
    if (result.status === "accepted") {
      core.db
        .query(
          "UPDATE delivery_attempts SET state = 'accepted', provider_message_id = $message, updated_at = $now WHERE id = $id"
        )
        .run({ id: attemptId, message: result.providerMessageId, now });
      core.db
        .query(
          "UPDATE delivery_outbox SET state = 'accepted', last_error_code = NULL, updated_at = $now WHERE id = $id"
        )
        .run({ id: row.id, now });
      return;
    }
    const exhausted = row.attempts >= core.settings.maxOutboxAttempts;
    const terminal = result.status === "terminal" || exhausted;
    core.db
      .query(
        "UPDATE delivery_attempts SET state = $state, error_code = $code, updated_at = $now WHERE id = $id"
      )
      .run({
        id: attemptId,
        state: result.status === "uncertain" ? "uncertain" : "failed",
        code: result.errorCode,
        now,
      });
    const delay =
      result.status === "retryable" && result.retryAfterMs
        ? result.retryAfterMs
        : retryDelayMs(row.attempts);
    endOrRetry(core, row.id, { terminal, code: result.errorCode, next: now + delay, now });
  });
}

/**
 * A failed delivery waits for its next attempt, or ends once it is terminal or exhausted. Moving
 * into a wait leaves a warning; moving into the end leaves an error and an error event, since the
 * message never reaches the chat. A provider can repeat a failed status for one attempt, and a
 * repeat that leaves the state as it was records nothing, so it cannot flood the error tracker.
 * Only the reply's kind, the error code and the attempt count are recorded.
 */
export function endOrRetry(
  core: ReportingCore,
  outboxId: string,
  input: { terminal: boolean; code: string; next: number; now: number }
): void {
  const state = input.terminal ? "terminal_failed" : "retry_wait";
  const before = core.db
    .query("SELECT state, reply_kind, attempts FROM delivery_outbox WHERE id = $id")
    .get({ id: outboxId }) as { state: string; reply_kind: string; attempts: number } | null;
  core.db
    .query(
      `UPDATE delivery_outbox SET state = $state, last_error_code = $code, next_attempt_at = $next, updated_at = $now
       WHERE id = $id`
    )
    .run({ id: outboxId, state, code: input.code, next: input.next, now: input.now });
  if (!before || before.state === state) return;
  const fields = {
    replyKind: before.reply_kind,
    errorCode: input.code,
    attempt: before.attempts,
    maxAttempts: core.settings.maxOutboxAttempts,
  };
  if (!input.terminal) {
    log.warn(
      { ...fields, retryInMs: input.next - input.now },
      "Chat message not delivered; trying again"
    );
    return;
  }
  log.error(fields, "Chat message could not be delivered");
  captureAgentException(new Error("Chat message could not be delivered"), {
    source: "reporting.outbox",
    surface: "reporting",
    metadata: fields,
  });
}

/** A crash between claim and result leaves `dispatching`; treat it as uncertain and retry later. */
export function recoverStalledDispatches(core: ReportingCore, olderThanMs: number): number {
  const cutoff = core.clock.now() - olderThanMs;
  return core.db
    .query(
      `UPDATE delivery_outbox SET state = 'retry_wait', last_error_code = 'dispatch_interrupted', next_attempt_at = $now
       WHERE state = 'dispatching' AND updated_at < $cutoff`
    )
    .run({ cutoff, now: core.clock.now() }).changes;
}
