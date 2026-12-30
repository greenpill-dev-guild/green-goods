import { channelControl, channelOfRealm } from "./channels";
import { activeConsentId } from "./consent";
import { readControl } from "./controls";
import { isPauseControl } from "./coordinator/commands";
import { inTransaction } from "./database";
import { findChannelSubject, resolveChannelSubject, resolveConversation } from "./identity-store";
import { filesWaiting, inboxFilesWaiting } from "./media-intake";
import { MAX_FILES_WAITING } from "./media/quota";
import { bindingForSubject } from "./participants";
import type { ReportingCore } from "./runtime";
import type { InboundMessageEvent, NormalizedInboundEvent } from "./transport";

/**
 * Durable inbound intake. One IMMEDIATE transaction deduplicates on (realm, event ID), resolves
 * the stable sender and conversation, and stores the sealed event. Adapters acknowledge the
 * provider only after this returns, so a storage failure is never acknowledged as success.
 *
 * A sender without processing consent is stored quarantined: only the consent exchange reads it,
 * and it expires with the pre-consent window if consent never arrives.
 */
export type IntakeResult =
  | { status: "accepted"; inboxEventId: string; conversationId: string | null }
  | { status: "duplicate"; inboxEventId: string };

export interface InboxEventRow {
  id: string;
  provider_realm: string;
  kind: "message" | "delivery_status";
  conversation_id: string | null;
  channel_subject_id: string | null;
  payload_ciphertext: string | null;
  state: "pending" | "quarantined" | "consumed" | "dead" | "expired";
  attempts: number;
  arrival_seq: number;
  received_at: number;
}

function payloadContext(inboxEventId: string): string {
  return `inbox_events.payload:${inboxEventId}`;
}

export function acceptInboundEvent(
  core: ReportingCore,
  event: NormalizedInboundEvent
): IntakeResult {
  return inTransaction(core.db, () => {
    const existing = core.db
      .query("SELECT id FROM inbox_events WHERE provider_realm = $realm AND event_id = $event")
      .get({ realm: event.providerRealm, event: event.eventId }) as { id: string } | null;
    if (existing) return { status: "duplicate" as const, inboxEventId: existing.id };

    const now = core.clock.now();
    const id = core.ids.id();
    let conversationId: string | null = null;
    let subjectId: string | null = null;
    let state: InboxEventRow["state"] = "pending";
    let expiresAt: number | null = null;
    let stored = event;
    let waitingFiles = 0;

    if (event.kind === "message") {
      const provisionalExpiry = now + core.settings.preConsentRetentionMs;
      subjectId = resolveChannelSubject(
        core,
        event.providerRealm,
        event.sender.externalSubjectId,
        provisionalExpiry
      ).id;
      conversationId = resolveConversation(
        core,
        event.providerRealm,
        event.chat,
        provisionalExpiry
      ).id;
      if (event.media?.length) {
        const binding = bindingForSubject(core, subjectId);
        const waiting =
          (binding ? filesWaiting(core, binding.participantId) : 0) +
          inboxFilesWaiting(core, binding?.participantId ?? null, subjectId);
        waitingFiles = Math.min(event.media.length, Math.max(0, MAX_FILES_WAITING - waiting));
        stored = {
          ...event,
          media: event.media.map((file, index) => ({
            ...file,
            waitingLimitReached: index >= waitingFiles,
          })),
        };
      }
      if (!activeConsentId(core, subjectId, "processing", core.settings.noticeVersion)) {
        state = "quarantined";
        expiresAt = provisionalExpiry;
      }
    }

    core.db
      .query(
        `INSERT INTO inbox_events
           (id, provider_realm, event_id, kind, arrival_seq, conversation_id, channel_subject_id,
            payload_ciphertext, state, received_at, expires_at, waiting_files)
         VALUES ($id, $realm, $event, $kind,
           (SELECT COALESCE(MAX(arrival_seq), 0) + 1 FROM inbox_events),
           $conversation, $subject, $payload, $state, $now, $expires, $waitingFiles)`
      )
      .run({
        id,
        realm: event.providerRealm,
        event: event.eventId,
        kind: event.kind,
        conversation: conversationId,
        subject: subjectId,
        payload: core.keyring.seal(JSON.stringify(stored), payloadContext(id)),
        waitingFiles,
        state,
        now,
        expires: expiresAt,
      });
    return { status: "accepted" as const, inboxEventId: id, conversationId };
  });
}

/**
 * Intake for a real chat channel: a message is taken only while its channel's operator control
 * is on. A closed channel's messages are not recorded at all, so the adapter can leave them to
 * whatever else serves that channel, such as the existing Telegram bot's own commands. The
 * exception is STOP, DELETE and CANCEL from someone reporting already knows, which reporting
 * carries out whatever the channel's state. Delivery statuses always pass, because they settle
 * messages the Agent already sent.
 */
export function acceptChannelEvent(
  core: ReportingCore,
  event: NormalizedInboundEvent
): IntakeResult | { status: "channel_closed" } {
  if (event.kind === "message") {
    const channel = channelOfRealm(event.providerRealm);
    if (!channel) return { status: "channel_closed" };
    // A paused channel still hands reporting STOP, DELETE and CANCEL from someone it knows, so
    // the menu's consent controls keep working; a stranger's go to the bot's own handlers.
    const paused = !readControl(core, channelControl(channel)).enabled;
    if (paused && !(isPauseControl(event) && knownSender(core, event)))
      return { status: "channel_closed" };
  }
  return acceptInboundEvent(core, event);
}

function knownSender(core: ReportingCore, event: InboundMessageEvent): boolean {
  return findChannelSubject(core, event.providerRealm, event.sender.externalSubjectId) !== null;
}

export function readInboxPayload<T extends NormalizedInboundEvent = InboundMessageEvent>(
  core: ReportingCore,
  row: Pick<InboxEventRow, "id" | "payload_ciphertext">
): T | null {
  return row.payload_ciphertext
    ? (JSON.parse(core.keyring.open(row.payload_ciphertext, payloadContext(row.id))) as T)
    : null;
}

/**
 * A conversation is ordered by arrival: its earliest pending event blocks later ones until due,
 * so a deferred message is never overtaken by a later correction. Events held for consent are the
 * exception; they wait aside so the consent answer itself can be read, and once their pre-consent
 * window has passed they are left for the retention sweep, never read again.
 */
const CANDIDATE_EVENTS = `
  kind = 'message' AND (state = 'pending' OR (state = 'quarantined' AND next_attempt_at <= $now
    AND (expires_at IS NULL OR expires_at > $now)))`;

/** Conversations whose next event is due, oldest arrival first. */
export function conversationsWithWork(core: ReportingCore, limit = 20): string[] {
  const rows = core.db
    .query(
      `SELECT conversation_id, MIN(arrival_seq) AS first FROM inbox_events
       WHERE conversation_id IS NOT NULL AND ${CANDIDATE_EVENTS}
       GROUP BY conversation_id ORDER BY first LIMIT $limit`
    )
    .all({ now: core.clock.now(), limit: limit * 4 }) as Array<{ conversation_id: string }>;
  return rows
    .map((row) => row.conversation_id)
    .filter((conversationId) => nextConversationEvent(core, conversationId) !== null)
    .slice(0, limit);
}

/** The next event a conversation must handle, or null while its earliest event is not yet due. */
export function nextConversationEvent(
  core: ReportingCore,
  conversationId: string
): InboxEventRow | null {
  const row = core.db
    .query(
      `SELECT id, provider_realm, kind, conversation_id, channel_subject_id, payload_ciphertext, state,
              attempts, arrival_seq, received_at, next_attempt_at
       FROM inbox_events
       WHERE conversation_id = $conversation AND ${CANDIDATE_EVENTS}
       ORDER BY arrival_seq LIMIT 1`
    )
    .get({ conversation: conversationId, now: core.clock.now() }) as
    | (InboxEventRow & { next_attempt_at: number })
    | null;
  return row && row.next_attempt_at <= core.clock.now() ? row : null;
}

/** How many of a conversation's waiting events are read to find an album's other files. */
const ALBUM_SCAN_LIMIT = 50;

/**
 * The other files of the album an event belongs to: the messages of its conversation waiting in
 * the same state, from the same sender, with the same album ID, in arrival order. Only events in
 * the same state join, so a file held for consent is never read with consented ones.
 */
export function albumItems(
  core: ReportingCore,
  first: InboxEventRow,
  mediaGroupId: string
): Array<{ row: InboxEventRow; message: InboundMessageEvent }> {
  const rows = core.db
    .query(
      `SELECT id, provider_realm, kind, conversation_id, channel_subject_id, payload_ciphertext, state,
              attempts, arrival_seq, received_at
       FROM inbox_events
       WHERE conversation_id = $conversation AND channel_subject_id = $subject AND kind = 'message'
         AND state = $state AND id <> $first AND (expires_at IS NULL OR expires_at > $now)
       ORDER BY arrival_seq LIMIT $limit`
    )
    .all({
      conversation: first.conversation_id,
      subject: first.channel_subject_id,
      state: first.state,
      first: first.id,
      now: core.clock.now(),
      limit: ALBUM_SCAN_LIMIT,
    }) as InboxEventRow[];
  return rows.flatMap((row) => {
    const message = readInboxPayload<InboundMessageEvent>(core, row);
    return message?.mediaGroupId === mediaGroupId ? [{ row, message }] : [];
  });
}

/**
 * Leaves events waiting until `at` without counting an attempt: an album still arriving waits
 * whole, so its first file holds back the messages that follow it.
 */
export function waitInboxEvents(
  core: ReportingCore,
  inboxEventIds: readonly string[],
  at: number
): void {
  for (const id of inboxEventIds) {
    core.db.query("UPDATE inbox_events SET next_attempt_at = $at WHERE id = $id").run({ id, at });
  }
}

export function consumeInboxEvent(core: ReportingCore, inboxEventId: string): void {
  core.db
    .query(
      "UPDATE inbox_events SET state = 'consumed', consumed_at = $now, last_error_code = NULL WHERE id = $id"
    )
    .run({ id: inboxEventId, now: core.clock.now() });
}

/**
 * Consumes an album's other files with its first. Their words and files are recorded once, under
 * the first file's source entry, which retention purges with the report; their own copies go now.
 */
export function consumeAlbumItems(core: ReportingCore, inboxEventIds: readonly string[]): void {
  for (const id of inboxEventIds) {
    consumeInboxEvent(core, id);
    core.db.query("UPDATE inbox_events SET payload_ciphertext = NULL WHERE id = $id").run({ id });
  }
}

/** Holds events until consent releases them or their pre-consent window expires. */
export function quarantineInboxEvents(core: ReportingCore, inboxEventIds: readonly string[]): void {
  for (const id of inboxEventIds) {
    core.db
      .query(
        "UPDATE inbox_events SET state = 'quarantined', next_attempt_at = COALESCE(expires_at, $far) WHERE id = $id"
      )
      .run({ id, far: core.clock.now() + core.settings.preConsentRetentionMs });
  }
}

/** Records a failed turn; after the attempt budget the event is parked for an operator, not lost. */
export function deferInboxEvent(
  core: ReportingCore,
  inboxEventId: string,
  errorCode: string,
  delayMs: number
): void {
  core.db
    .query(
      `UPDATE inbox_events
       SET attempts = attempts + 1, last_error_code = $code, next_attempt_at = $next,
           state = CASE WHEN attempts + 1 >= $max THEN 'dead' ELSE state END
       WHERE id = $id`
    )
    .run({
      id: inboxEventId,
      code: errorCode,
      next: core.clock.now() + delayMs,
      max: core.settings.maxEventAttempts,
    });
}

/** Releases a subject's quarantined events once processing consent exists. */
export function releaseQuarantine(core: ReportingCore, subjectId: string): number {
  return core.db
    .query(
      `UPDATE inbox_events SET state = 'pending', expires_at = NULL, next_attempt_at = 0
       WHERE channel_subject_id = $subject AND state = 'quarantined'`
    )
    .run({ subject: subjectId }).changes;
}
