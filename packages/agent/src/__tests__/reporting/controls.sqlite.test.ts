import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ensureControls,
  INITIAL_CONTROLS,
  readControl,
  setControl,
} from "../../services/reporting/controls";
import { openReportingDatabase } from "../../services/reporting/database";
import { createReportingKeyring } from "../../services/reporting/keyring";
import {
  DEFAULT_REPORTING_SETTINGS,
  randomIds,
  type ReportingCore,
  systemClock,
} from "../../services/reporting/runtime";
import { REPORTING_MIGRATIONS } from "../../services/reporting/schema";
import { fixedGardens, TEST_KEYS } from "./support/fixtures";

/** Operator switches live in the database, so a schema upgrade must keep every earlier decision. */
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gg-reporting-controls-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function coreFor(path: string): ReportingCore {
  return {
    db: openReportingDatabase(path),
    keyring: createReportingKeyring(TEST_KEYS),
    clock: systemClock,
    ids: randomIds,
    settings: {
      ...DEFAULT_REPORTING_SETTINGS,
      chainId: 42161,
      browserOrigin: "https://greengoods.test",
    },
    gardens: fixedGardens([]),
  };
}

describe("operator controls", () => {
  it("keeps an unseeded control closed", () => {
    const core = coreFor(join(dir, "reporting.db"));
    expect(readControl(core, "publication")).toEqual({ enabled: false, version: 0 });
    core.db.close();
  });

  it("records the actor and new control version in the same operator change", () => {
    const core = coreFor(join(dir, "reporting.db"));
    ensureControls(core, INITIAL_CONTROLS);
    expect(
      setControl(core, "voice", true, { actor: "pilot-operator", reason: "consented voice test" })
    ).toEqual({
      enabled: true,
      version: 2,
    });
    const audit = core.db
      .query("SELECT subject_id, detail_json FROM audit_events WHERE kind = 'control_changed'")
      .get() as {
      subject_id: string;
      detail_json: string;
    };
    expect(audit.subject_id).toBe("voice");
    expect(JSON.parse(audit.detail_json)).toEqual({ enabled: true, actor: "pilot-operator" });
    core.db.close();
  });
  it("starts a new database ready for Telegram text, photos and documents, with voice and WhatsApp off", () => {
    const core = coreFor(join(dir, "fresh.db"));
    ensureControls(core, INITIAL_CONTROLS);
    for (const name of [
      "intake",
      "publication",
      "documents",
      "model_processing",
      "channel_telegram",
    ] as const) {
      expect(readControl(core, name)).toEqual({ enabled: true, version: 1 });
    }
    expect(readControl(core, "voice")).toEqual({ enabled: false, version: 1 });
    expect(readControl(core, "channel_whatsapp")).toEqual({ enabled: false, version: 1 });
    core.db.close();
  });

  it("preserves operator pauses after a restart with enabled rollout defaults", () => {
    const path = join(dir, "paused.db");
    const original = coreFor(path);
    ensureControls(original, INITIAL_CONTROLS);
    for (const name of [
      "intake",
      "publication",
      "documents",
      "model_processing",
      "channel_telegram",
    ] as const) {
      setControl(original, name, false, { actor: "operator", reason: "maintenance" });
    }
    original.db.close();
    const reopened = coreFor(path);
    ensureControls(reopened, INITIAL_CONTROLS);
    for (const name of [
      "intake",
      "publication",
      "documents",
      "model_processing",
      "channel_telegram",
    ] as const) {
      expect(readControl(reopened, name)).toEqual({ enabled: false, version: 2 });
    }
    reopened.db.close();
  });
  it("keeps earlier decisions when the document, voice and channel switches are added", () => {
    const path = join(dir, "reporting.db");
    const first = new Database(path, { create: true, strict: true });
    for (const statement of REPORTING_MIGRATIONS[0]?.statements ?? []) first.exec(statement);
    first.exec("PRAGMA user_version = 1");
    first
      .query(
        `INSERT INTO operating_controls (name, enabled, version, updated_by, updated_at)
         VALUES ('publication', 1, 3, 'operator', 1)`
      )
      .run();
    first.close();

    const core = coreFor(path);
    ensureControls(core, INITIAL_CONTROLS);
    // The upgrade runs every later migration, so it ends on the newest schema.
    expect(core.db.query("PRAGMA user_version").get()).toEqual({
      user_version: REPORTING_MIGRATIONS.at(-1)?.version,
    });
    // Versions climb by one from 1. A number two branches both take, or one skipped for a branch
    // not yet merged, would leave a database that already reached it without the other change.
    expect(REPORTING_MIGRATIONS.map((migration) => migration.version)).toEqual(
      REPORTING_MIGRATIONS.map((_, index) => index + 1)
    );
    expect(readControl(core, "publication")).toEqual({ enabled: true, version: 3 });
    expect(readControl(core, "voice")).toEqual({ enabled: false, version: 1 });
    expect(setControl(core, "voice", true, { actor: "operator", reason: "pilot" })).toEqual({
      enabled: true,
      version: 2,
    });
    expect(readControl(core, "channel_telegram")).toEqual({ enabled: true, version: 1 });
    expect(
      setControl(core, "channel_telegram", true, { actor: "operator", reason: "pilot" }).enabled
    ).toBe(true);
    core.db.close();
  });

  it.each([
    "intake",
    "media",
  ])("upgrades the %s version of schema 13 without opening messages", (variant) => {
    const path = join(dir, "reporting.db");
    const old = openReportingDatabase(path);
    if (variant === "intake") {
      old.exec(
        "DROP INDEX inbox_waiting_files; ALTER TABLE inbox_events DROP COLUMN waiting_files"
      );
    } else {
      old.exec(
        "ALTER TABLE inbox_events DROP COLUMN shed_reason; ALTER TABLE model_calls DROP COLUMN person_key"
      );
    }
    old.exec(`INSERT INTO inbox_events (id,provider_realm,event_id,kind,arrival_seq,payload_ciphertext,state,received_at)
      VALUES ('a','chat','1','message',1,'sealed','quarantined',0),
             ('b','chat','2','message',2,'sealed','pending',0)`);
    if (variant === "media") old.exec("UPDATE inbox_events SET waiting_files = 2");
    old.exec("PRAGMA user_version = 13");
    old.close();
    const db = openReportingDatabase(path);
    try {
      expect(db.query("SELECT person_key FROM model_calls").all()).toEqual([]);
      expect(db.query("SELECT shed_reason, waiting_files FROM inbox_events").all()).toEqual(
        Array(2).fill({ shed_reason: null, waiting_files: variant === "intake" ? 10 : 2 })
      );
    } finally {
      db.close();
    }
  });

  it("upgrades a database that a branch build already gave a migration's column", () => {
    const adds = REPORTING_MIGRATIONS.findIndex((migration) =>
      migration.columns?.some(({ column }) => column === "acknowledged_at")
    );
    const path = join(dir, "reporting.db");
    const branch = new Database(path, { create: true, strict: true });
    for (const migration of REPORTING_MIGRATIONS.slice(0, adds)) {
      for (const statement of migration.statements) branch.exec(statement);
    }
    // A branch build numbered the same change differently, so the column is there already.
    branch.exec("ALTER TABLE media_assets ADD COLUMN acknowledged_at INTEGER");
    branch.exec(`PRAGMA user_version = ${adds}`);
    branch.close();

    const db = openReportingDatabase(path);
    expect(db.query("PRAGMA user_version").get()).toEqual({
      user_version: REPORTING_MIGRATIONS.at(-1)?.version,
    });
    db.close();
  });
});
