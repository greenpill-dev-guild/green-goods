import { withLinkLanguage } from "@green-goods/shared/modules/agent-reporting/link-language";
import { normalizeAgentLocale } from "../../../i18n";
import { drawsChoiceButtons, offersCommandMenu } from "../channels";
import { isReportingPage } from "../continuations";
import { type CopyValues, type ReportingCopyKey, reportingText } from "../copy";
import { enqueueReply } from "../outbox";
import { activeAccount, chosenLocale, type ParticipantBinding } from "../participants";
import { issuePrompt, type PromptOption, type PromptRecord, replyIdFor } from "../prompts";
import type { ReportingCore } from "../runtime";
import type { ChatMenu, OutboundLink, OutboundMessage } from "../transport";
import { commandReplyId } from "./commands";
import type { TurnContext } from "./context";

/**
 * Replies that point to the command menu on a channel that has one: help, and the account replies
 * that name the account command to send next. Their copy holds a `{menu}` placeholder, which stays
 * empty on a channel without a menu.
 */
const MENU_HINTS: Partial<Record<ReportingCopyKey, ReportingCopyKey>> = {
  help: "menu.commands",
  "chat.welcomeLinked": "menu.account",
  "link.already": "menu.account",
  "link.notLinked": "menu.account",
  "link.disconnected": "menu.account",
  "link.offerDeclined": "menu.account",
};

export interface ReplyTarget {
  /** Require this binding and identity epoch to remain active through delivery. */
  requireActive?: boolean;
  conversationId: string;
  subjectId: string;
  binding: ParticipantBinding | null;
  locale: string;
  /** Stable prefix for reply dedupe keys: an inbound event ID or a job's own identity. */
  dedupePrefix: string;
}

/**
 * Writes replies and questions for one conversation inside the caller's transaction. Replies get
 * deterministic dedupe keys (prefix, position, kind), so a replayed turn or job cannot enqueue a
 * message twice.
 */
export class ConversationWriter {
  private replyIndex = 0;
  private lead: string[] = [];

  constructor(
    readonly core: ReportingCore,
    readonly target: ReplyTarget
  ) {}

  /** Whether this conversation's channel draws choices as buttons, so no code needs typing. */
  usesButtons(): boolean {
    const realm = this.realm();
    return realm ? drawsChoiceButtons(realm) : false;
  }

  /** Whether this conversation's channel lists the bot's commands in a menu. */
  hasCommandMenu(): boolean {
    const realm = this.realm();
    return realm ? offersCommandMenu(realm) : false;
  }

  private realm(): string | null {
    const row = this.core.db
      .query("SELECT provider_realm FROM conversations WHERE id = $id")
      .get({ id: this.target.conversationId }) as { provider_realm: string } | null;
    return row?.provider_realm ?? null;
  }

  text(key: ReportingCopyKey, values: CopyValues = {}): string {
    const hint = MENU_HINTS[key];
    return reportingText(this.target.locale, key, {
      support: this.core.settings.supportContact,
      ...(hint ? { menu: this.hasCommandMenu() ? this.text(hint) : "" } : {}),
      ...values,
    });
  }

  /**
   * Words that open the next reply, so what was understood goes out with the question that
   * follows it instead of as a message of its own.
   */
  preface(text: string): void {
    this.lead.push(text);
  }

  /** Sends words still waiting for a reply as a message of their own. */
  flushPreface(): void {
    if (this.lead.length === 0) return;
    const text = this.lead.join("\n");
    this.lead = [];
    this.enqueue({ text }, "preface");
  }

  /**
   * A link in a reply opens one of the reporting pages, where an account signs. Those need the
   * person's own browser, so the reply says so and offers the link to copy. The page opens in the
   * chat's language.
   */
  reply(given: OutboundMessage, kind: string, promptId?: string, operationId?: string): void {
    const message = this.lead.length
      ? { ...given, text: `${this.lead.join("\n")}\n\n${given.text}` }
      : given;
    this.lead = [];
    this.enqueue(
      message.link
        ? {
            ...message,
            text: `${message.text.trimEnd()}\n\n${this.text("link.browserHint")}`,
            link: {
              ...message.link,
              url: this.inChatLanguage(message.link.url),
              copyLabel: this.text("link.copyButton"),
            },
          }
        : message,
      kind,
      promptId,
      operationId
    );
  }

  /**
   * A reporting page's link names the language this chat uses, and when the person chose it here,
   * if they did. The page weighs that against the reader's choice on the Green Goods sites: a
   * choice beats a guess, such as the language of the person's app, and the later choice wins.
   */
  private inChatLanguage(url: string): string {
    if (!isReportingPage(this.core, url)) return url;
    const locale = normalizeAgentLocale(this.target.locale);
    const participantId = this.target.binding?.participantId;
    const chosen = participantId ? chosenLocale(this.core, participantId) : null;
    const chosenHere = chosen !== null && normalizeAgentLocale(chosen.locale) === locale;
    return withLinkLanguage(url, { locale, chosenAt: chosenHere ? chosen.at : null });
  }

  private enqueue(
    message: OutboundMessage,
    kind: string,
    promptId?: string,
    operationId?: string
  ): void {
    const index = this.replyIndex;
    this.replyIndex += 1;
    const binding = this.target.binding;
    const menu = this.chatMenu();
    enqueueReply(this.core, {
      conversationId: this.target.conversationId,
      subjectId: this.target.subjectId,
      participantId: binding?.participantId ?? null,
      bindingId: binding?.bindingId ?? null,
      identityEpoch: binding?.identityEpoch ?? null,
      promptId: promptId ?? null,
      operationId: operationId ?? null,
      dedupeKey: `${this.target.dedupePrefix}:${index}:${kind}`,
      replyKind: kind,
      audience: this.target.requireActive ? "bound_participant" : "conversation",
      message: menu ? { ...message, menu } : message,
    });
  }

  /**
   * The menu this chat should show, on a channel that has one: in the language the chat uses now,
   * so a language chosen here outranks the one the person's app is set to, and with REVIEW once the
   * linked account stewards a garden.
   */
  private chatMenu(): ChatMenu | null {
    if (!this.hasCommandMenu()) return null;
    const participantId = this.target.binding?.participantId;
    const account = participantId
      ? activeAccount(this.core, participantId, this.core.settings.chainId)
      : null;
    return {
      locale: this.target.locale,
      steward: account ? this.core.gardens.isSteward(account.address) : false,
    };
  }

  say(key: ReportingCopyKey, values: CopyValues = {}, link?: OutboundMessage["link"]): void {
    this.reply({ text: this.text(key, values), ...(link ? { link } : {}) }, key);
  }

  /** A reply that names the linked account, with a button that copies its address. */
  sayWithAccount(
    key: ReportingCopyKey,
    values: CopyValues,
    account: string,
    link?: OutboundMessage["link"]
  ): void {
    this.reply(
      {
        text: this.text(key, { account, ...values }),
        copy: { label: this.text("link.copyAddress"), text: account },
        ...(link ? { link } : {}),
      },
      key
    );
  }

  /**
   * A reply with buttons that each send a command word. It asks nothing, so the conversation's
   * open question stays open. A channel that draws no buttons shows the text alone, which then
   * has to name the words.
   */
  sayWithCommands(
    key: ReportingCopyKey,
    values: CopyValues,
    commands: ReadonlyArray<{ word: string; label: string }>
  ): void {
    const choices = commands.map(({ word, label }) => ({ id: commandReplyId(word), label }));
    this.reply({ text: this.text(key, values), ...(choices.length ? { choices } : {}) }, key);
  }

  /** A reply with links to public records. Nothing is signed there, so any browser will do. */
  sayWithRecords(key: ReportingCopyKey, records: OutboundLink[]): void {
    this.enqueue({ text: this.text(key), records }, key);
  }

  /** Issues the conversation's single open question and sends it with numbered choices. */
  ask(
    input: {
      subjectKind: PromptRecord["subjectKind"];
      resourceId: string | null;
      resourceRevision: number | null;
      kind: string;
      fieldKey?: string | null;
      options?: PromptOption[];
      page?: number;
    },
    text: (prompt: PromptRecord) => string,
    link?: OutboundMessage["link"],
    copy?: OutboundMessage["copy"]
  ): PromptRecord {
    const prompt = issuePrompt(this.core, {
      conversationId: this.target.conversationId,
      subjectId: this.target.subjectId,
      participantId: this.target.binding?.participantId ?? null,
      ...input,
    });
    const choices = prompt.options.map((option) => ({
      id: replyIdFor(prompt, option),
      label: option.label,
    }));
    const numbered =
      prompt.options.length > 0
        ? `\n${prompt.options.map((option, index) => `${index + 1}. ${option.label}`).join("\n")}`
        : "";
    this.reply(
      {
        text: `${text(prompt)}${numbered}`,
        ...(choices.length ? { choices } : {}),
        ...(link ? { link } : {}),
        ...(copy ? { copy } : {}),
      },
      `prompt:${input.kind}`,
      prompt.id
    );
    return prompt;
  }
}

/** A conversation writer bound to one inbound event, which also records its source entry. */
export class TurnWriter extends ConversationWriter {
  private sourceId: string | null = null;

  constructor(
    core: ReportingCore,
    readonly ctx: TurnContext
  ) {
    super(core, {
      conversationId: ctx.conversationId,
      subjectId: ctx.subjectId,
      get binding() {
        return ctx.binding;
      },
      get locale() {
        return ctx.locale;
      },
      dedupePrefix: ctx.event.id,
    });
  }

  /** The immutable record of this inbound message that field provenance points at. */
  sourceEntryId(): string {
    if (this.sourceId) return this.sourceId;
    const existing = this.core.db
      .query("SELECT id FROM source_entries WHERE inbox_event_id = $event")
      .get({ event: this.ctx.event.id }) as { id: string } | null;
    if (existing) return (this.sourceId = existing.id);
    const id = this.core.ids.id();
    const { message } = this.ctx;
    this.core.db
      .query(
        `INSERT INTO source_entries
           (id, conversation_id, channel_subject_id, channel_binding_id, participant_id, inbox_event_id,
            kind, content_ciphertext, received_at)
         VALUES ($id, $conversation, $subject, $binding, $participant, $event, $kind, $content, $received)`
      )
      .run({
        id,
        conversation: this.ctx.conversationId,
        subject: this.ctx.subjectId,
        binding: this.ctx.binding?.bindingId ?? null,
        participant: this.ctx.binding?.participantId ?? null,
        event: this.ctx.event.id,
        kind: message.replyId ? "reply" : message.media?.length ? "media" : "text",
        content: this.core.keyring.seal(
          JSON.stringify({
            text: message.text ?? null,
            replyId: message.replyId ?? null,
            media: message.media ?? [],
          }),
          `source_entries.content:${id}`
        ),
        received: message.sentAt,
      });
    return (this.sourceId = id);
  }
}
