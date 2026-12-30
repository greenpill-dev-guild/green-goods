import { BROWSER_AND_DELIVERY_TABLES } from "./schema-delivery";
import { IDENTITY_AND_INTAKE_TABLES } from "./schema-identity";
import { WORKFLOW_TABLES } from "./schema-workflow";

export interface ReportingMigration {
  version: number;
  name: string;
  /**
   * Columns added before the statements run, each only when its table lacks it: a development
   * database may already have one from a branch build that gave its migration another number.
   */
  columns?: ReadonlyArray<{ table: string; column: string; definition: string }>;
  statements: readonly string[];
}

/**
 * SQLite cannot change a CHECK constraint in place, so the switch list is rebuilt: existing rows,
 * with their operator decisions and versions, are copied into a table that also accepts the
 * document and voice switches and one `channel_<name>` switch per chat channel.
 */
const DOCUMENT_VOICE_AND_CHANNEL_CONTROLS: readonly string[] = [
  `CREATE TABLE operating_controls_next (
    name TEXT PRIMARY KEY CHECK (
      name IN ('intake','model_processing','documents','voice','publication','outbound_messages')
      OR name GLOB 'channel_[a-z]*'
    ),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    version INTEGER NOT NULL CHECK (version >= 1),
    reason TEXT,
    updated_by TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `INSERT INTO operating_controls_next (name, enabled, version, reason, updated_by, updated_at)
   SELECT name, enabled, version, reason, updated_by, updated_at FROM operating_controls`,
  "DROP TABLE operating_controls",
  "ALTER TABLE operating_controls_next RENAME TO operating_controls",
];

/** Preserve historical attempts and outcomes while naming the dual-authority first-report send. */
const ACTIVATION_ATTEMPTS: readonly string[] = [
  "CREATE TEMP TABLE activation_outcomes_backup AS SELECT * FROM attempt_outcomes",
  "DROP TABLE attempt_outcomes",
  (WORKFLOW_TABLES.find((sql) => sql.startsWith("CREATE TABLE execution_attempts (")) as string)
    .replace("CREATE TABLE execution_attempts", "CREATE TABLE execution_attempts_next")
    .replace("('owner','delegated')", "('owner','delegated','activation')")
    .replace(
      "(authorization_mode = 'delegated')",
      "(authorization_mode IN ('delegated','activation'))"
    ),
  "INSERT INTO execution_attempts_next SELECT * FROM execution_attempts",
  "DROP TABLE execution_attempts",
  "ALTER TABLE execution_attempts_next RENAME TO execution_attempts",
  WORKFLOW_TABLES.find((sql) =>
    sql.startsWith("CREATE UNIQUE INDEX execution_attempts_one_unresolved")
  ) as string,
  WORKFLOW_TABLES.find((sql) => sql.startsWith("CREATE TABLE attempt_outcomes (")) as string,
  "INSERT INTO attempt_outcomes SELECT * FROM activation_outcomes_backup",
  "DROP TABLE activation_outcomes_backup",
];

const INTAKE_COLUMNS = [
  { table: "inbox_events", column: "shed_reason", definition: "TEXT" },
  { table: "model_calls", column: "person_key", definition: "TEXT" },
];
const INTAKE_INDEX = `CREATE INDEX IF NOT EXISTS inbox_events_subject
  ON inbox_events(channel_subject_id, received_at)`;

/** Append-only. Each migration runs in one IMMEDIATE transaction with its `user_version` bump. */
export const REPORTING_MIGRATIONS: readonly ReportingMigration[] = [
  {
    version: 1,
    name: "reporting core",
    statements: [...IDENTITY_AND_INTAKE_TABLES, ...WORKFLOW_TABLES, ...BROWSER_AND_DELIVERY_TABLES],
  },
  {
    version: 2,
    name: "document, voice and channel controls",
    statements: DOCUMENT_VOICE_AND_CHANNEL_CONTROLS,
  },
  { version: 3, name: "first-report grant activation attempts", statements: ACTIVATION_ATTEMPTS },
  {
    version: 4,
    name: "short browser account recognition",
    statements: [
      `CREATE TABLE browser_recognitions (
        token_hash TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL REFERENCES participants(id),
        account_address TEXT NOT NULL,
        identity_epoch INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX browser_recognitions_participant ON browser_recognitions(participant_id)`,
    ],
  },
  {
    version: 5,
    name: "model spend ledger",
    statements: [
      `CREATE TABLE model_calls (
        id TEXT PRIMARY KEY,
        day TEXT NOT NULL,
        provider TEXT NOT NULL CHECK (provider IN ('openai','jev')),
        model TEXT NOT NULL,
        purpose TEXT NOT NULL CHECK (purpose IN ('routing','extraction','media','transcription')),
        outcome TEXT NOT NULL CHECK (outcome IN ('answered','failed','unanswered')),
        input_tokens INTEGER CHECK (input_tokens >= 0),
        output_tokens INTEGER CHECK (output_tokens >= 0),
        cost_micro_usd INTEGER CHECK (cost_micro_usd >= 0),
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX model_calls_day ON model_calls(day)`,
    ],
  },
  {
    version: 6,
    name: "sent questions in the outbox",
    // Once a question is sent, the dispatcher takes the buttons off the question sent before it in
    // the same conversation. Only sent questions are indexed, so that lookup reads one entry and
    // the dispatcher's other lookups keep their state index. IF NOT EXISTS lets a database that
    // already built the index under another version number open again.
    statements: [
      `CREATE INDEX IF NOT EXISTS delivery_outbox_sent_questions
        ON delivery_outbox(conversation_id, dispatch_seq)
        WHERE prompt_id IS NOT NULL AND state IN ('accepted','sent','delivered','read')`,
    ],
  },
  {
    version: 7,
    name: "one acknowledgement per batch of files",
    columns: [{ table: "media_assets", column: "acknowledged_at", definition: "INTEGER" }],
    statements: [
      // Files already handled were answered one at a time when they were processed.
      `UPDATE media_assets SET acknowledged_at = updated_at WHERE acknowledged_at IS NULL
       AND state IN ('ready','needs_clarification','failed','unsupported','deleted')`,
    ],
  },
  {
    version: 8,
    name: "a conversation's pending goal",
    // What a person asked to do before it could start, such as a review asked for before an
    // account was linked. One row per conversation, read only by the identity that set it.
    statements: [
      `CREATE TABLE IF NOT EXISTS dialogue_goals (
        conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
        participant_id TEXT NOT NULL REFERENCES participants(id),
        identity_epoch INTEGER NOT NULL CHECK (identity_epoch >= 1),
        goal TEXT NOT NULL CHECK (goal IN ('review')),
        set_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`,
      // What a model's view of a conversation looks up on every turn it is built: the reviews and
      // review questions a chat has had, and the last reply that put a question.
      `CREATE INDEX IF NOT EXISTS review_intents_conversation
        ON review_intents(conversation_id, created_at)`,
      `CREATE INDEX IF NOT EXISTS conversation_prompts_reviews
        ON conversation_prompts(conversation_id, created_at) WHERE subject_kind = 'review'`,
      `CREATE INDEX IF NOT EXISTS delivery_outbox_prompt
        ON delivery_outbox(prompt_id, dispatch_seq) WHERE prompt_id IS NOT NULL`,
      // Where a model's view of a conversation starts: the account's last link or unlink, and
      // the chat's last closed report.
      `CREATE INDEX IF NOT EXISTS account_bindings_participant
        ON account_bindings(participant_id)`,
      `CREATE INDEX IF NOT EXISTS work_drafts_conversation
        ON work_drafts(conversation_id, updated_at)`,
    ],
  },
  {
    version: 9,
    name: "the question profile a report asks with",
    // `slug@version` of the profile a report took when it chose its activity. A report started
    // before this column existed has none, and keeps being asked from the activity's own words.
    columns: [{ table: "work_drafts", column: "question_profile", definition: "TEXT" }],
    statements: [],
  },
  {
    version: 10,
    name: "a person's say over last-report suggestions",
    // The suggestion itself is read from work_records. This holds only whether an account's
    // suggestions are off, and the time before which its published reports are no longer used.
    statements: [
      `CREATE TABLE IF NOT EXISTS report_suggestions (
        participant_id TEXT NOT NULL REFERENCES participants(id),
        chain_id INTEGER NOT NULL,
        account_address TEXT NOT NULL CHECK (account_address = lower(account_address)),
        disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
        forgotten_before INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (participant_id, chain_id, account_address)
      )`,
    ],
  },
  {
    version: 11,
    name: "dialogue planner switch",
    // The switch list's CHECK cannot change in place, so it is rebuilt once more, keeping every
    // operator decision and version. The new switch is seeded off by the runtime.
    statements: DOCUMENT_VOICE_AND_CHANNEL_CONTROLS.map((statement) =>
      statement.replace("'model_processing',", "'model_processing','dialogue_planner',")
    ),
  },
  {
    version: 12,
    name: "a language the person chose",
    // When the person last chose their language in the chat. A participant's language starts as
    // their messaging app's, which they never chose, so this is null until LANGUAGE sets it, as it
    // is for everyone who chose one before this column existed.
    columns: [{ table: "participants", column: "locale_chosen_at", definition: "INTEGER" }],
    statements: [],
  },
  {
    version: 13,
    name: "limits per person",
    // Which message limit a shed message met; its state is `dead`, since the state list's CHECK
    // cannot change in place. And whose model call each was, as a daily hash (model-spend.ts).
    columns: INTAKE_COLUMNS,
    statements: [
      INTAKE_INDEX,
      `CREATE INDEX IF NOT EXISTS delivery_outbox_limited
        ON delivery_outbox(conversation_id, created_at) WHERE reply_kind = 'intake.limited'`,
    ],
  },
  {
    version: 14,
    name: "pending media reservations",
    columns: [
      // A branch build used version 13 for waiting_files instead of the intake columns.
      ...INTAKE_COLUMNS,
      { table: "inbox_events", column: "waiting_files", definition: "INTEGER" },
    ],
    statements: [
      INTAKE_INDEX,
      "DROP INDEX IF EXISTS delivery_outbox_limited",
      `CREATE INDEX delivery_outbox_limited ON delivery_outbox(conversation_id, created_at)
        WHERE reply_kind IN ('intake.limited','media.storageFull')`,
      // Older envelopes are sealed and may lack consent. Hold the ten slots until the
      // message drains or expires, without opening it or replacing a known count.
      `UPDATE inbox_events SET waiting_files = 10 WHERE waiting_files IS NULL
        AND kind = 'message' AND state IN ('pending','quarantined') AND payload_ciphertext IS NOT NULL`,
      "CREATE INDEX IF NOT EXISTS inbox_waiting_files ON inbox_events(channel_subject_id, state) WHERE waiting_files > 0",
    ],
  },
  {
    version: 15,
    name: "a report its person asked to delete",
    // When DELETE reached an open report. A send already under way finishes, and this is what makes
    // its outcome purge the private copy instead of reopening the report.
    columns: [{ table: "work_drafts", column: "deletion_requested_at", definition: "INTEGER" }],
    // Earlier senders could crash after submitting without stamping the attempt.
    // Record uncertainty without inventing a submission time or releasing its budget.
    statements: [
      `UPDATE execution_attempts SET reason_code = 'handoff_unknown'
        WHERE state = 'signed' AND authorization_mode = 'delegated'
          AND submitted_at IS NULL AND reason_code IS NULL`,
    ],
  },
];
