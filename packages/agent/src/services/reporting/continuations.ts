import { createHash } from "node:crypto";
import type { ReportingPurpose } from "@green-goods/shared/modules/agent-reporting";
import { enqueueJob } from "./jobs";
import type { ReportingCore } from "./runtime";

/**
 * Browser continuation requests. A locator in `/agent/reporting/:requestId` is an opaque,
 * high-entropy reference to one purpose and one resource for one chat source; it is never a
 * credential. Only its hash is stored, a GET of the page never consumes it, and issuing a new
 * link for the same resource and purpose retires the previous one.
 */
export interface ContinuationRequest {
  id: string;
  purpose: ReportingPurpose;
  participantId: string | null;
  subjectId: string;
  bindingId: string | null;
  conversationId: string;
  providerRealm: string;
  resourceKind: "draft" | "review" | "grant" | "recovery" | "account";
  resourceId: string | null;
  resourceRevision: number | null;
  resourceDigest: string;
  expectedAccount: string | null;
  identityEpoch: number;
  expiresAt: number;
}

interface RequestRow {
  id: string;
  purpose: ReportingPurpose;
  participant_id: string | null;
  channel_subject_id: string;
  channel_binding_id: string | null;
  conversation_id: string;
  provider_realm: string;
  resource_kind: ContinuationRequest["resourceKind"];
  resource_id: string | null;
  resource_revision: number | null;
  resource_digest: string;
  expected_account: string | null;
  identity_epoch: number;
  expires_at: number;
}

export function hashSecret(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function toRequest(row: RequestRow | null): ContinuationRequest | null {
  return row
    ? {
        id: row.id,
        purpose: row.purpose,
        participantId: row.participant_id,
        subjectId: row.channel_subject_id,
        bindingId: row.channel_binding_id,
        conversationId: row.conversation_id,
        providerRealm: row.provider_realm,
        resourceKind: row.resource_kind,
        resourceId: row.resource_id,
        resourceRevision: row.resource_revision,
        resourceDigest: row.resource_digest,
        expectedAccount: row.expected_account,
        identityEpoch: row.identity_epoch,
        expiresAt: row.expires_at,
      }
    : null;
}

/** Where the browser pages a continuation opens live, under the configured browser origin. */
const REPORTING_PAGES = "/agent/reporting/";

/** Whether a link opens one of the reporting pages, rather than a public record or another site. */
export function isReportingPage(core: ReportingCore, url: string): boolean {
  return url.startsWith(`${core.settings.browserOrigin}${REPORTING_PAGES}`);
}

/** Presentation label for the originating chat; an allowlist, never a query parameter. */
export function channelLabel(providerRealm: string): string {
  const platform = providerRealm.split(":")[0] ?? "";
  if (platform === "whatsapp" || platform === "whatsapp-fixture") return "WhatsApp";
  if (platform === "telegram" || platform === "telegram-fixture") return "Telegram";
  return "Chat";
}

/**
 * Links to the pages where a report or a steward's decision is signed. When one expires, a job
 * checks whether it still waits for that signature and tells the chat (signing-links.ts).
 */
const WATCHED_PURPOSES: ReadonlySet<ReportingPurpose> = new Set([
  "publish_work",
  "grant_reporting",
  "review_decision",
  "grant_review",
]);

/** Checks on a signing link at `at`: when it expires, or when a page opened from it closes. */
export function watchLinkExpiry(core: ReportingCore, requestId: string, at: number): void {
  enqueueJob(core, {
    kind: "watch_signing_link",
    subjectId: requestId,
    dedupeKey: `link-watch:${requestId}:${at}`,
    runAfter: at,
  });
}

/** Retires the open links to one purpose and resource for a chat source, as a newer link does. */
export function revokeOpenRequests(
  core: ReportingCore,
  input: Pick<ContinuationRequest, "purpose" | "resourceKind" | "resourceId" | "subjectId">
): void {
  core.db
    .query(
      `UPDATE continuation_requests SET state = 'revoked'
       WHERE state = 'open' AND purpose = $purpose AND resource_kind = $kind
         AND COALESCE(resource_id, '') = COALESCE($resource, '') AND channel_subject_id = $subject`
    )
    .run({
      purpose: input.purpose,
      kind: input.resourceKind,
      resource: input.resourceId,
      subject: input.subjectId,
    });
}

/** Whether a newer link, or a newer answer in the chat, has retired this link. */
export function requestRevoked(core: ReportingCore, requestId: string): boolean {
  return (
    core.db
      .query("SELECT 1 FROM continuation_requests WHERE id = $id AND state = 'revoked'")
      .get({ id: requestId }) !== null
  );
}

export function issueContinuation(
  core: ReportingCore,
  input: Omit<ContinuationRequest, "id" | "expiresAt"> & { ttlMs?: number }
): { request: ContinuationRequest; url: string } {
  const now = core.clock.now();
  revokeOpenRequests(core, input);
  const id = core.ids.id();
  const locator = core.ids.token(24);
  const expiresAt = now + (input.ttlMs ?? core.settings.linkChallengeTtlMs);
  core.db
    .query(
      `INSERT INTO continuation_requests
         (id, locator_hash, purpose, participant_id, channel_subject_id, channel_binding_id, conversation_id,
          provider_realm, resource_kind, resource_id, resource_revision, resource_digest, expected_account,
          identity_epoch, state, created_at, expires_at)
       VALUES ($id, $hash, $purpose, $participant, $subject, $binding, $conversation, $realm, $kind, $resource,
               $revision, $digest, $account, $epoch, 'open', $now, $expires)`
    )
    .run({
      id,
      hash: hashSecret(locator),
      purpose: input.purpose,
      participant: input.participantId,
      subject: input.subjectId,
      binding: input.bindingId,
      conversation: input.conversationId,
      realm: input.providerRealm,
      kind: input.resourceKind,
      resource: input.resourceId,
      revision: input.resourceRevision,
      digest: input.resourceDigest,
      account: input.expectedAccount?.toLowerCase() ?? null,
      epoch: input.identityEpoch,
      now,
      expires: expiresAt,
    });
  if (WATCHED_PURPOSES.has(input.purpose)) watchLinkExpiry(core, id, expiresAt);
  const path = input.purpose === "recovery" ? `${REPORTING_PAGES}recover/` : REPORTING_PAGES;
  return {
    request: {
      ...input,
      id,
      expiresAt,
      expectedAccount: input.expectedAccount?.toLowerCase() ?? null,
    },
    url: `${core.settings.browserOrigin}${path}${locator}`,
  };
}

export function openRequestByLocator(
  core: ReportingCore,
  locator: string
): ContinuationRequest | null {
  return toRequest(
    core.db
      .query(
        "SELECT * FROM continuation_requests WHERE locator_hash = $hash AND state = 'open' AND expires_at > $now"
      )
      .get({ hash: hashSecret(locator), now: core.clock.now() }) as RequestRow | null
  );
}

export function requestById(core: ReportingCore, id: string): ContinuationRequest | null {
  return toRequest(
    core.db
      .query("SELECT * FROM continuation_requests WHERE id = $id")
      .get({ id }) as RequestRow | null
  );
}

/**
 * Where a page opened to link the account for a confirmed report carries on: that report's own
 * signing request, once the chat has confirmed the summary naming the account and the report is
 * ready to sign. Only a request for the same report, chat source and the account the page proved
 * qualifies; the browser must still be recognized for it, which checks the person, the live chat
 * binding and the identity epoch again. A link opened from CONNECT or START names no report and
 * carries on nowhere. `waiting` until the request exists; null where nothing carries on.
 */
export function signingAfterLink(
  core: ReportingCore,
  link: ContinuationRequest,
  account: string
): { status: "waiting" } | { status: "ready"; request: ContinuationRequest } | null {
  if (link.purpose !== "link_account" || link.resourceKind !== "draft" || !link.resourceId)
    return null;
  // Only a report still on its way to its owner's signature carries on: one that waits for its
  // authority, its signing request or the choice in chat. A report that is sent by a permission,
  // missing its garden role (it stays waiting for authority, and the page then waits until its
  // own time is up), done or cancelled has nothing for this page to sign.
  const open = core.db
    .query(
      `SELECT 1 FROM work_drafts WHERE id = $draft AND lifecycle = 'open'
         AND json_extract(machine_snapshot, '$.value') IN ('authority','grantChoice','preparing','awaitingWallet')`
    )
    .get({ draft: link.resourceId });
  if (!open) return null;
  const row = core.db
    .query(
      `SELECT * FROM continuation_requests
       WHERE resource_id = $draft AND purpose IN ('publish_work','grant_reporting') AND state = 'open'
         AND expires_at > $now AND channel_subject_id = $subject AND expected_account = $account
       ORDER BY created_at DESC LIMIT 1`
    )
    .get({
      draft: link.resourceId,
      now: core.clock.now(),
      subject: link.subjectId,
      account: account.toLowerCase(),
    }) as RequestRow | null;
  const request = toRequest(row);
  return request ? { status: "ready", request } : { status: "waiting" };
}

export function completeRequest(core: ReportingCore, requestId: string): void {
  core.db
    .query(
      "UPDATE continuation_requests SET state = 'completed', completed_at = $now WHERE id = $id AND state = 'open'"
    )
    .run({ id: requestId, now: core.clock.now() });
}
