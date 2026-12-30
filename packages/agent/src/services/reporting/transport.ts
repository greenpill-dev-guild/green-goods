/**
 * The transport contract every chat adapter implements. The WhatsApp adapter normalizes Meta
 * webhooks into these events; the synthetic test transport and the Telegram-shaped fixtures use
 * the same shape, so the coordinator never learns which platform a message came from.
 *
 * A provider realm names one business sender or bot identity (for example
 * `whatsapp:<phone-number-id>`), so identical user IDs from different senders never collide.
 */
export interface InboundMediaReference {
  /** Set by durable intake before earlier downloads can finish. */
  waitingLimitReached?: boolean;
  providerMediaId: string;
  declaredMime?: string;
  declaredName?: string;
  declaredSize?: number;
}

export interface InboundMessageEvent {
  kind: "message";
  providerRealm: string;
  /** Provider event identity: realm plus this ID is the inbound uniqueness key. */
  eventId: string;
  providerMessageId: string;
  chat: { externalChatId: string; threadId?: string; kind: "direct" | "group" };
  sender: { externalSubjectId: string };
  sentAt: number;
  text?: string;
  /** Interactive reply identifier the agent issued, e.g. `p:<promptId>:<optionId>`. */
  replyId?: string;
  replyToProviderMessageId?: string;
  media?: InboundMediaReference[];
  /**
   * Shared by files the sender sent together as one album, which still arrive as one event each,
   * in any order. The core puts an album's files in order by `sentAt`, then by
   * `providerMessageId`, comparing digits as numbers.
   */
  mediaGroupId?: string;
  locale?: string;
}

type DeliveryStatus = "sent" | "delivered" | "read" | "failed";

export interface InboundStatusEvent {
  kind: "delivery_status";
  providerRealm: string;
  eventId: string;
  providerMessageId: string;
  status: DeliveryStatus;
  errorCode?: string;
  occurredAt: number;
}

export type NormalizedInboundEvent = InboundMessageEvent | InboundStatusEvent;

interface OutboundChoice {
  id: string;
  label: string;
}

export interface OutboundLink {
  url: string;
  label: string;
}

export interface OutboundMessage {
  text: string;
  choices?: OutboundChoice[];
  link?: OutboundLink & { copyLabel?: string };
  /**
   * Public records to read, in the order to offer them. Nothing is signed there, so a channel
   * draws them however it can (buttons, a list, lines of text) and none needs a copy control.
   */
  records?: OutboundLink[];
  /** A value the reader may want to paste elsewhere, such as their account address. */
  copy?: { label: string; text: string };
  /**
   * The command menu this chat should show, for a channel that keeps one per chat. Every reply
   * carries it; once the reply is sent the channel redraws the menu, only when it changes, and one
   * without menus ignores it.
   */
  menu?: ChatMenu;
}

/** A chat's command menu: in the chat's language, with the steward's commands for a steward. */
export interface ChatMenu {
  locale: string;
  steward: boolean;
}

export interface OutboundRequest {
  providerRealm: string;
  /** Decrypted only for the send; never logged. */
  externalChatId: string;
  threadId?: string;
  message: OutboundMessage;
  /** Stable across retries so providers that support it can deduplicate. */
  idempotencyKey: string;
}

/**
 * `accepted` is not delivery: later statuses arrive as inbound events. `uncertain` means the
 * provider may have accepted the message but the response was lost, so a retry could duplicate.
 */
export type OutboundResult =
  | { status: "accepted"; providerMessageId: string }
  | { status: "retryable"; errorCode: string; retryAfterMs?: number }
  | { status: "terminal"; errorCode: string }
  | { status: "uncertain"; errorCode: string };

/** A question already sent whose choices a later question has replaced. */
export interface RetiredQuestion {
  providerRealm: string;
  /** Decrypted only for the edit; never logged. */
  externalChatId: string;
  providerMessageId: string;
  /**
   * The question as it was sent, while the outbox still holds it, so the channel can keep what is
   * not a choice: a link, a copy button, records. A discarded report's sent text is purged; without
   * it every button comes off.
   */
  message?: OutboundMessage;
}

export interface OutboundTransport {
  send(request: OutboundRequest): Promise<OutboundResult>;
  /**
   * Takes the choices off a question once the next question is sent, for a channel that can edit
   * a message it sent. Best effort, and never throws: a button left behind still reaches the core,
   * which puts the open question again. A channel that cannot edit leaves this out.
   */
  retireChoices?(question: RetiredQuestion): Promise<void>;
  /**
   * Sets a chat's own command menu once a reply that carries one has been sent, for a channel
   * that keeps a menu per chat. It runs beside the replies after it and never throws: a chat left
   * with an older menu still takes every typed command. A channel without per-chat menus leaves
   * this out.
   */
  drawMenu?(chat: { providerRealm: string; externalChatId: string }, menu: ChatMenu): Promise<void>;
}

/** Fetches provider media into bounded memory; adapters own authentication and redirects. */
export interface InboundMediaFetcher {
  fetch(
    providerRealm: string,
    media: InboundMediaReference,
    limits: { maxBytes: number; timeoutMs: number }
  ): Promise<{ bytes: Uint8Array; providerMime?: string }>;
}
