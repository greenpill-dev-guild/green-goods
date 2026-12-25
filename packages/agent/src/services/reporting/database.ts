import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createLogger } from "../logger";
import { REPORTING_MIGRATIONS, type ReportingMigration } from "./schema";

const log = createLogger("reporting");

/**
 * The reporting workflow keeps its own SQLite file beside the legacy agent database. The legacy
 * schema rewrites `user_version` on every open and holds custodial key material; these records
 * need a real migration version and must stay apart from that data.
 */
class ReportingSchemaVersionError extends Error {}

export function openReportingDatabase(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { strict: true, create: true });
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA foreign_keys = ON");
  // Intake acknowledges a provider only after commit, so a commit must survive power loss.
  db.exec("PRAGMA synchronous = FULL");
  migrateReportingDatabase(db);
  return db;
}

function migrateReportingDatabase(
  db: Database,
  migrations: readonly ReportingMigration[] = REPORTING_MIGRATIONS
): number {
  const { user_version: current } = db.query("PRAGMA user_version").get() as {
    user_version: number;
  };
  const latest = migrations.at(-1)?.version ?? 0;
  if (current > latest) {
    // An unknown future schema pauses service rather than guessing at its meaning.
    throw new ReportingSchemaVersionError(
      `Reporting database schema ${current} is newer than this build supports (${latest})`
    );
  }
  for (const migration of migrations) {
    if (migration.version <= current) continue;
    db.transaction(() => {
      for (const { table, column, definition } of migration.columns ?? []) {
        addColumnOnce(db, table, column, definition);
      }
      for (const statement of migration.statements) db.exec(statement);
      db.exec(`PRAGMA user_version = ${migration.version}`);
    }).immediate();
  }
  return latest;
}

/** Adds a column unless its table has it; the names come from the migration list, not input. */
function addColumnOnce(db: Database, table: string, column: string, definition: string): void {
  const columns = db.query(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (columns.some(({ name }) => name === column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

/** The effects waiting on the outermost `inTransaction` call in progress on each database. */
const afterCommit = new WeakMap<Database, Array<() => void>>();

/**
 * Runs `effect` once the `inTransaction` call in progress commits, or now when none is: a record
 * sent from inside a write must not describe a write that then rolls back. Effects of a rolled-back
 * transaction or savepoint are dropped. A transaction opened some other way does not hold them.
 */
export function afterTransaction(db: Database, effect: () => void): void {
  const pending = afterCommit.get(db);
  if (pending) pending.push(effect);
  else runEffect(effect);
}

/** An effect is a record of a committed write: its failure is logged, never the write's. */
function runEffect(effect: () => void): void {
  try {
    effect();
  } catch (error) {
    log.warn({ err: error }, "An effect after a committed reporting write failed");
  }
}

/** Runs synchronous work in one IMMEDIATE transaction; nested calls become savepoints. */
export function inTransaction<T>(db: Database, work: () => T): T {
  const outer = afterCommit.get(db);
  if (outer) {
    // A savepoint inside the outer call, whose commit runs the effects; one that rolls back drops
    // the effects it queued, even when the outer work catches its error and goes on.
    const queued = outer.length;
    try {
      return db.transaction(work).immediate();
    } catch (error) {
      outer.length = queued;
      throw error;
    }
  }
  const pending: Array<() => void> = [];
  afterCommit.set(db, pending);
  let result: T;
  try {
    result = db.transaction(work).immediate();
  } finally {
    afterCommit.delete(db);
  }
  for (const effect of pending) runEffect(effect);
  return result;
}
