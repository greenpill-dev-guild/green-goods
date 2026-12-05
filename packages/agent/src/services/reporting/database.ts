import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { REPORTING_MIGRATIONS, type ReportingMigration } from "./schema";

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

/** Runs synchronous work in one IMMEDIATE transaction; nested calls become savepoints. */
const afterCommit = new WeakMap<Database, Array<() => void>>();

/**
 * Runs `effect` once the transaction in progress commits, or now when none is: a record sent from
 * inside a write must not describe a write that then rolls back. Effects of a rolled-back
 * transaction are dropped.
 */
export function afterTransaction(db: Database, effect: () => void): void {
  if (!db.inTransaction) return effect();
  const pending = afterCommit.get(db) ?? [];
  pending.push(effect);
  afterCommit.set(db, pending);
}

export function inTransaction<T>(db: Database, work: () => T): T {
  // A nested call is a savepoint inside the outer transaction, whose commit runs the effects.
  if (db.inTransaction) return db.transaction(work).immediate();
  try {
    const result = db.transaction(work).immediate();
    const pending = afterCommit.get(db) ?? [];
    afterCommit.delete(db);
    for (const effect of pending) effect();
    return result;
  } finally {
    afterCommit.delete(db);
  }
}
