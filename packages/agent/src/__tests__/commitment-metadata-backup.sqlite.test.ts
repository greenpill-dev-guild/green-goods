import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PUBLIC_AGENT_ROUTES } from "@green-goods/shared/public-contracts";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryPublicRateLimiter } from "../api/public-protection";
import { registerCommitmentMetadataBackupRoute } from "../api/routes/commitment-metadata-backup";
import { closeDB, initDB } from "../services/db";

const ORIGIN = "https://greengoods.app";
const GATEWAY = "https://pinata.test";
const CID = "bafkreib6olyekavtazwqchehmcuoqor2cvxsxmubi6moc2oh7is5rd6bgi";
const ORIGINAL = '{"version":1, "title":"Compost workshop", "description":"Legacy group note"}\n';
const GATEWAY_URL = `${GATEWAY}/ipfs/${CID}`;

describe("commitment metadata backup", () => {
  let directory: string;
  let databasePath: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "green-goods-metadata-backup-"));
    databasePath = join(directory, "agent.db");
    initDB(databasePath);
    vi.stubEnv("PINATA_GATEWAY_URL", GATEWAY);
  });
  afterEach(async () => {
    await closeDB();
    rmSync(directory, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function backupRequest(cid = CID, origin = ORIGIN) {
    const app = new Hono();
    registerCommitmentMetadataBackupRoute(app, {
      auth: async (_c, next) => next(),
      deps: {
        isAIReady: () => true,
        allowedOrigins: new Set([ORIGIN]),
        publicRateLimiter: new InMemoryPublicRateLimiter(),
      },
    });
    return app.request(PUBLIC_AGENT_ROUTES.commitmentMetadataBackup, {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify({ cid }),
    });
  }

  function readBackups() {
    const database = new Database(databasePath, { readonly: true });
    try {
      return database
        .query<{ cid: string; bytes: Uint8Array }, []>(
          "SELECT cid, bytes FROM commitment_metadata_backups"
        )
        .all();
    } finally {
      database.close();
    }
  }

  it("keeps the original legacy JSON bytes after reopening the database and deduplicates retries", async () => {
    const fetch = vi.fn(async () => new Response(ORIGINAL));
    vi.stubGlobal("fetch", fetch);

    const first = await backupRequest();
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true, cid: CID });
    expect(fetch).toHaveBeenCalledWith(
      new URL(GATEWAY_URL),
      expect.objectContaining({ cache: "no-store", redirect: "error" })
    );

    await closeDB();
    initDB(databasePath);
    expect((await backupRequest()).status).toBe(200);
    const rows = readBackups();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.cid).toBe(CID);
    expect(new TextDecoder().decode(rows[0]?.bytes)).toBe(ORIGINAL);
  });

  it.each([
    [403, "not pinned"],
    [200, '{"version":1,"title":"Wrong content"}'],
    [200, "a".repeat(65_537)],
  ])("refuses to acknowledge gateway status %s with invalid metadata", async (status, body) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status }))
    );
    expect((await backupRequest()).status).toBe(503);
    expect(readBackups()).toEqual([]);
  });

  it("rejects invalid CIDs and disallowed origins before reading the gateway", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect((await backupRequest("../other-resource")).status).toBe(400);
    expect((await backupRequest(CID, "https://other.example")).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    expect(readBackups()).toEqual([]);
  });

  it("withholds acknowledgement if verified bytes cannot be committed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(ORIGINAL))
    );
    await closeDB();
    expect((await backupRequest()).status).toBe(503);
    expect(readBackups()).toEqual([]);
  });
});
