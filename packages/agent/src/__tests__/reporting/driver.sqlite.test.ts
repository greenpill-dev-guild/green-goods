import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeAbiParameters, parseAbiParameters } from "viem";
import { describe, expect, it } from "vitest";
import { DRIVER_API_TOKEN, startDriver, WALLETS } from "./driver/server";
import { Browser, createTelegramWalkthrough, REPORTER, runWalkthrough } from "./driver/walkthrough";
import { completeGrantActivation, prepareGrantActivation } from "./support/activation";
import { ManualClock, TAS } from "./support/fixtures";

/**
 * Keeps the loopback development driver honest: the scripted walkthrough runs over real HTTP
 * against the production runtime composition with fixture chain, wallets and transport.
 */
describe("loopback reporting driver", () => {
  it("AGT-001 discards a declined report and pairs only the proven account in its own Telegram chat", async () => {
    const driver = await startDriver({ port: 0, clock: new ManualClock(Date.now()) });
    try {
      const walk = createTelegramWalkthrough(driver.url);
      const db = driver.runtime.core.db;
      const drafts = db.query("SELECT count(*) AS n FROM work_drafts");
      const accounts = db.query(
        "SELECT account_address FROM account_bindings WHERE status = 'active'"
      );
      const processingConsent = db.query(
        "SELECT count(*) AS n FROM consent_records WHERE purpose = 'processing' AND withdrawn_at IS NULL"
      );
      const gardenRoles = [...driver.chain.roles.entries()];
      const otherChat = ["303", "303"] as const;

      await walk.say(...REPORTER, "START");
      await walk.say(...REPORTER, "Today I planted twelve baobab seedlings by the fence");
      expect(drafts.get()).toEqual({ n: 0 });
      const pending = db
        .query<{ id: string; payload_ciphertext: string | null; state: string }, []>(
          "SELECT id, payload_ciphertext, state FROM inbox_events ORDER BY arrival_seq DESC LIMIT 1"
        )
        .get();
      if (!pending) throw new Error("The pre-consent report was not stored");
      expect(pending).toMatchObject({
        state: "quarantined",
        payload_ciphertext: expect.any(String),
      });
      const declined = await walk.press(...REPORTER, "No thanks");
      expect(declined.map(({ text }) => text)).toEqual([
        expect.stringContaining("I've removed what you sent"),
      ]);
      expect(
        db
          .query("SELECT payload_ciphertext, state FROM inbox_events WHERE id = $id")
          .get({ id: pending.id })
      ).toEqual({ state: "expired", payload_ciphertext: null });
      expect(drafts.get()).toEqual({ n: 0 });
      expect(processingConsent.get()).toEqual({ n: 0 });
      expect(accounts.all()).toEqual([]);

      const restart = await walk.say(...REPORTER, "START");
      expect(restart.map(({ text }) => text)).toContainEqual(
        expect.stringContaining("Do you agree?")
      );
      await walk.press(...REPORTER, "I agree");
      expect(processingConsent.get()).toEqual({ n: 1 });
      expect(drafts.get()).toEqual({ n: 0 });
      const intended = WALLETS.ada.address.toLowerCase();
      await walk.say(...REPORTER, WALLETS.ada.address);
      const link = walk.link(REPORTER[0]);
      const wrongWallet = new Browser(driver.url, driver.url);
      expect((await wrongWallet.open(link)).status).toBe(201);
      expect((await wrongWallet.prove("steward")).status).toBe(403);
      expect(accounts.all()).toEqual([]);

      const browser = new Browser(driver.url, driver.url);
      expect((await browser.open(link)).status).toBe(201);
      const proof = await browser.prove("ada");
      expect(proof.status).toBe(200);
      const code = proof.body.pairingCode;
      if (typeof code !== "string" || !/^\d{6}$/.test(code))
        throw new Error("The fixture proof did not return a six-digit pairing code");
      expect(accounts.all()).toEqual([]);
      await walk.say(...otherChat, "START");
      await walk.press(...otherChat, "I agree");
      const misdirected = await walk.say(...otherChat, `PAIR ${code}`);
      expect(misdirected.map(({ text }) => text)).toEqual([
        expect.stringContaining("That code doesn't match an open verification"),
      ]);
      expect(accounts.all()).toEqual([]);

      const paired = await walk.say(...REPORTER, code);
      expect(paired.map(({ chat, text }) => ({ chat, text }))).toEqual([
        {
          chat: REPORTER[0],
          text: expect.stringContaining(`Your account ${intended} is now linked`),
        },
      ]);
      expect(accounts.all()).toEqual([{ account_address: intended }]);
      const reporterAccount = await walk.say(...REPORTER, "ACCOUNT");
      expect(reporterAccount.map(({ text }) => text)).toEqual([
        expect.stringContaining(`This chat is connected to ${intended}`),
      ]);
      const otherAccount = await walk.say(...otherChat, "ACCOUNT");
      expect(otherAccount.map(({ text }) => text)).toEqual([
        expect.stringContaining("This chat isn't connected to an account"),
      ]);
      expect([...driver.chain.roles.entries()]).toEqual(gardenRoles);
      expect(drafts.get()).toEqual({ n: 0 });
      expect(driver.chain.receipts.size).toBe(0);
    } finally {
      await driver.stop();
    }
  });

  it("AGT-002 retries a corrected Telegram report once and AGT-003 reviews that same Work", async () => {
    const driver = await startDriver({ port: 0 });
    try {
      const { chain } = driver;
      const transcript = await runWalkthrough(driver.url, () => {}, {
        afterRejection: () => {
          expect(chain.receipts.size, "a declined signature sends no transaction").toBe(0);
          expect(chain.works.size, "a declined signature creates no Work").toBe(0);
        },
        beforeReview: () => {
          expect(chain.works.size, "the retry publishes exactly one Work").toBe(1);
          expect([...chain.works.values()][0]?.approved).toBeUndefined();
        },
      });
      const texts = transcript.map((message) => message.text);
      expect(texts.some((text) => text.startsWith("Photo added to your report."))).toBe(true);
      expect(texts.some((text) => text.includes("• Seedlings planted: 14 seedlings"))).toBe(true);
      expect(
        texts.filter((text) =>
          text.includes("The signature was declined, so nothing was published.")
        )
      ).toHaveLength(1);
      expect(texts.filter((text) => text.startsWith("Your report is published ✅"))).toHaveLength(
        1
      );

      const attestations = [...chain.attestations.values()];
      expect(attestations).toHaveLength(2);
      const [publication, review] = attestations;
      expect(publication).toMatchObject({
        schema: chain.deployment.work.schemaUID,
        attester: WALLETS.ada.address.toLowerCase(),
      });
      expect(review).toMatchObject({
        schema: chain.deployment.review.schemaUID,
        recipient: publication.recipient,
        attester: WALLETS.steward.address.toLowerCase(),
      });
      expect(review.attester).not.toBe(publication.attester);

      const [, , , metadataCid, mediaCids] = decodeAbiParameters(
        parseAbiParameters(chain.deployment.work.schema),
        publication.data
      );
      const metadata = driver.uploader.uploads.find((upload) => upload.cid === metadataCid);
      if (!metadata) throw new Error("The Work references missing fixture metadata");
      const photo = driver.uploader.uploads.find((upload) => upload.mime === "image/jpeg");
      if (!photo) throw new Error("The Work has no uploaded fixture photo");
      expect(mediaCids).toEqual([photo.cid]);
      expect(JSON.parse(new TextDecoder().decode(metadata.bytes))).toMatchObject({
        details: { seedlings: 14 },
        attachments: [{ cid: photo.cid, type: "image/jpeg" }],
      });

      const [, reviewedUid, approved, feedback] = decodeAbiParameters(
        parseAbiParameters(chain.deployment.review.schema),
        review.data
      );
      expect(reviewedUid).toBe(publication.uid);
      expect(approved).toBe(true);
      expect(feedback).toBe("Clear photos and counts, thank you");
      expect(chain.works.size).toBe(1);
      expect(chain.works.get(publication.uid)?.approved).toBe(true);
      const recorded = transcript.at(-1);
      expect(recorded?.text).toBe("Your review is recorded ✅");
      expect(recorded?.records).toContainEqual({
        label: "View the work",
        url: `https://arbitrum.easscan.org/attestation/view/${publication.uid}`,
      });
    } finally {
      await driver.stop();
    }
  });

  it("AGT-004 rejects wrong-account and expired links, then publishes from the owner's fresh link", async () => {
    const clock = new ManualClock(Date.now());
    const driver = await startDriver({ port: 0, clock });
    try {
      const walk = createTelegramWalkthrough(driver.url);
      await walk.authorizeReport(await walk.draftReport());
      const signingUrl = walk.link(REPORTER[0]);
      const forwarded = new Browser(driver.url, driver.url);
      expect((await forwarded.open(signingUrl)).status).toBe(201);
      const wrongAccount = await forwarded.prove("steward");
      expect(wrongAccount.status).toBe(403);
      expect(wrongAccount.body).toEqual({ ok: false, errorCode: "forbidden" });
      expect(await forwarded.access()).toEqual({
        status: 401,
        body: { ok: false, errorCode: "access_required" },
      });

      clock.advance(driver.runtime.core.settings.linkChallengeTtlMs);
      const expired = new Browser(driver.url, driver.url);
      expect(await expired.open(signingUrl)).toEqual({
        status: 404,
        body: { ok: false, errorCode: "unavailable" },
      });
      expect(driver.chain.receipts.size).toBe(0);
      expect(
        driver.runtime.core.db.query("SELECT count(*) AS n FROM execution_attempts").get()
      ).toEqual({ n: 0 });

      await walk.settle();
      await walk.say(...REPORTER, "RETRY");
      expect(walk.link(REPORTER[0])).not.toBe(signingUrl);
      await walk.completeSigning(REPORTER[0], "ada", "drafts", "send");
      expect([...driver.chain.works.values()]).toEqual([
        expect.objectContaining({ gardenerAddress: WALLETS.ada.address.toLowerCase() }),
      ]);
      expect(driver.chain.receipts.size).toBe(1);
    } finally {
      await driver.stop();
    }
  });

  it("AGT-005 deduplicates Telegram redelivery across restarts and reconciles one Work after a lost callback", async () => {
    const clock = new ManualClock(Date.now());
    const driver = await startDriver({ port: 0, clock });
    try {
      const walk = createTelegramWalkthrough(driver.url);
      const summary = await walk.draftReport();
      async function expectDuplicateDelivery() {
        const replay = await walk.replayLastDelivery();
        expect(replay.status).toBe(200);
        expect(await replay.json()).toMatchObject({ status: "duplicate" });
      }
      await expectDuplicateDelivery();
      await driver.restart();
      await expectDuplicateDelivery();
      expect(await walk.settle()).toEqual([]);
      expect(driver.runtime.core.db.query("SELECT count(*) AS n FROM work_drafts").get()).toEqual({
        n: 1,
      });
      expect(driver.chain.receipts.size).toBe(0);

      await walk.authorizeReport(summary);
      await walk.completeSigning(REPORTER[0], "ada", "drafts", "send_without_callback");
      const [originalUid] = driver.chain.works.keys();
      const [originalHash] = driver.chain.receipts.keys();
      expect(originalUid).toBeDefined();
      expect(originalHash).toBeDefined();
      expect(driver.chain.receipts.size).toBe(1);
      expect(driver.runtime.core.db.query("SELECT state FROM execution_attempts").get()).toEqual({
        state: "wallet_pending",
      });

      await driver.restart();
      await expectDuplicateDelivery();
      const pendingRetry = await walk.say(...REPORTER, "RETRY");
      expect(pendingRetry.some(({ link }) => link)).toBe(false);
      expect(driver.chain.receipts.size).toBe(1);

      clock.advance(driver.runtime.core.settings.walletResponseWindowMs);
      const replies = await walk.settle();
      expect(
        replies.filter(({ text }) => text.startsWith("Your report is published ✅"))
      ).toHaveLength(1);
      expect(
        driver.runtime.core.db
          .query("SELECT state, reason_code, transaction_hash FROM execution_attempts")
          .all()
      ).toEqual([
        { state: "confirmed", reason_code: "callback_missing", transaction_hash: originalHash },
      ]);

      const confirmedRetry = await walk.say(...REPORTER, "RETRY");
      expect(confirmedRetry.some(({ link }) => link)).toBe(false);
      await expectDuplicateDelivery();
      await walk.settle();
      expect([...driver.chain.works.keys()]).toEqual([originalUid]);
      expect(driver.chain.receipts.size).toBe(1);
    } finally {
      await driver.stop();
    }
  });

  it.each([
    "revoked",
    "expired",
  ] as const)("AGT-006 a scoped grant that is %s cannot publish another Work", async (loss) => {
    const clock = new ManualClock(Date.now());
    const driver = await startDriver({ port: 0, clock, delegation: true });
    try {
      const walk = createTelegramWalkthrough(driver.url);
      const { chain } = driver;
      const { sender, permissionId } = driver.delegation!;
      const account = WALLETS.ada.address.toLowerCase() as `0x${string}`;
      const permission = `${account}:${permissionId}`;

      await walk.authorizeReport(await walk.draftReport());
      await walk.press(...REPORTER, "Allow reporting in chat");
      const browser = new Browser(driver.url, driver.url);
      expect((await browser.open(walk.link(REPORTER[0]))).status).toBe(201);
      expect((await browser.prove("ada")).status).toBe(200);
      expect((await browser.access()).status).toBe(200);
      const grantBrowser = {
        request: <T>(method: string, path: string, options?: { body?: unknown }) =>
          browser.call<T>(method, `/api${path}`, options?.body),
      };
      const prepared = await prepareGrantActivation(grantBrowser, walk.settle, account);
      expect(prepared.grant.policy).toMatchObject({
        account,
        purpose: "reporting",
        chainId: 42161,
        gardenAddress: TAS.address.toLowerCase(),
        schemaUID: chain.deployment.work.schemaUID,
        maxSubmissions: 5,
      });
      expect(prepared.grant.policy.validUntil - prepared.grant.policy.validAfter).toBe(
        24 * 60 * 60_000
      );
      await completeGrantActivation(grantBrowser, prepared, async () => {
        const [activation] = sender.activationOperations.entries();
        if (!activation) throw new Error("The fixture did not sign the grant installation");
        const [hash, signed] = activation;
        chain.permissions.add(permission);
        expect((await sender.submit(signed)).accepted).toBe(true);
        return hash;
      });
      await walk.settle();
      clock.advance(30_000);
      await walk.settle();
      const db = driver.runtime.core.db;
      expect(db.query("SELECT state FROM execution_grants").get()).toEqual({ state: "active" });
      const [publishedUid] = chain.works.keys();
      expect(publishedUid).toBeDefined();
      expect(chain.receipts.size).toBe(1);

      await walk.say(...REPORTER, "NEW");
      const suggestion = await walk.say(...REPORTER, "We were back at the fence today");
      expect(suggestion.map(({ text }) => text)).toEqual([
        expect.stringContaining("TAS is your only garden"),
        expect.stringContaining("Same activity as last time: Tree planting"),
      ]);
      await walk.press(...REPORTER, "Yes");
      await walk.say(...REPORTER, "12");
      await walk.say(...REPORTER, "2");
      const summary = await walk.say(...REPORTER, "3 hours");
      const confirmation = walk.token(summary, "CONFIRM");

      // Change authority while the delegated report is prepared, before it can be sent.
      const roles = chain.gardenRoles.bind(chain);
      let changed = false;
      chain.gardenRoles = async (...args) => {
        const pending = db
          .query(
            "SELECT id FROM execution_operations WHERE state = 'prepared' AND authorization_mode = 'delegated'"
          )
          .get();
        if (pending && !changed) {
          changed = true;
          if (loss === "revoked") expect(chain.permissions.delete(permission)).toBe(true);
          else clock.advance(prepared.grant.policy.validUntil - clock.now());
        }
        return roles(...args);
      };
      const replies = await walk.say(...REPORTER, `CONFIRM ${confirmation}`);
      expect(changed).toBe(true);
      expect(sender.submitted).toBe(1);
      expect(chain.receipts.size).toBe(1);
      expect([...chain.works.keys()]).toEqual([publishedUid]);
      if (loss === "expired") {
        expect(sender.signed).toBe(1);
        expect(db.query("SELECT state FROM execution_grants").get()).toEqual({ state: "expired" });
        expect(
          db
            .query(
              "SELECT failure_code FROM execution_operations WHERE authorization_mode = 'delegated'"
            )
            .get()
        ).toEqual({ failure_code: "delegated_expired" });
        expect(replies.map(({ text }) => text).join("\n")).toMatch(
          /can't publish this one from chat[\s\S]*CONFIRM \d{4}/
        );
      } else {
        expect(await chain.permissionInstalled(42161, account, permissionId)).toBe(false);
      }
    } finally {
      await driver.stop();
    }
  });

  it("AGT-007 requires fresh consent after STOP and DELETE and preserves published Work", async () => {
    const driver = await startDriver({ port: 0, clock: new ManualClock(Date.now()) });
    try {
      const walk = createTelegramWalkthrough(driver.url);
      await walk.authorizeReport(await walk.draftReport());
      await walk.completeSigning(REPORTER[0], "ada", "drafts", "send");
      const db = driver.runtime.core.db;
      const [published] = driver.chain.attestations.values();
      expect(published?.uid).toBeDefined();
      const originalWork = db.query("SELECT * FROM work_records").all();
      expect(originalWork).toEqual([expect.objectContaining({ work_uid: published.uid })]);
      const activeConsent = () =>
        db
          .query(
            "SELECT count(*) AS n FROM consent_records WHERE purpose = 'processing' AND withdrawn_at IS NULL"
          )
          .get();
      const draftCount = () => db.query("SELECT count(*) AS n FROM work_drafts").get();
      const startDraft = async (description: string) => {
        await walk.say(...REPORTER, "NEW");
        await walk.say(...REPORTER, description);
        const draft = db
          .query<{ id: string }, []>(
            "SELECT id FROM work_drafts WHERE content_deleted_at IS NULL ORDER BY rowid DESC LIMIT 1"
          )
          .get();
        if (!draft) throw new Error("No private draft was created");
        expect(
          db
            .query(
              "SELECT content_ciphertext FROM draft_revisions WHERE draft_id = $id ORDER BY revision DESC LIMIT 1"
            )
            .get({ id: draft.id })
        ).toMatchObject({ content_ciphertext: expect.any(String) });
        return draft.id;
      };
      const agreeAgain = async () => {
        const start = await walk.say(...REPORTER, "START");
        expect(start.some(({ text }) => text.includes("Do you agree?"))).toBe(true);
        expect(activeConsent()).toEqual({ n: 0 });
        await walk.press(...REPORTER, "I agree");
        expect(activeConsent()).toEqual({ n: 1 });
      };

      const stoppedDraft = await startDraft("Today I planted three baobab seedlings by the fence");
      const stop = await walk.say(...REPORTER, "STOP");
      expect(stop.some(({ text }) => text.includes("You've stopped the assistant"))).toBe(true);
      expect(activeConsent()).toEqual({ n: 0 });
      expect(
        db
          .query(
            "SELECT lifecycle, content_deleted_at IS NOT NULL AS purged FROM work_drafts WHERE id = $id"
          )
          .get({ id: stoppedDraft })
      ).toEqual({ lifecycle: "cancelled", purged: 1 });
      const stoppedCount = draftCount();
      await walk.say(...REPORTER, "I weeded the beds this morning");
      expect(draftCount()).toEqual(stoppedCount);

      await agreeAgain();
      const deletedDraft = await startDraft("Today I planted four baobab seedlings by the fence");
      expect(deletedDraft).not.toBe(stoppedDraft);
      const deleted = await walk.say(...REPORTER, "DELETE");
      expect(
        deleted.some(({ text }) => text.includes("Published reports stay public on chain and IPFS"))
      ).toBe(true);
      expect(activeConsent()).toEqual({ n: 0 });
      expect(
        db.query("SELECT count(*) AS n FROM work_drafts WHERE content_deleted_at IS NULL").get()
      ).toEqual({ n: 0 });
      expect(
        db
          .query("SELECT count(*) AS n FROM draft_revisions WHERE content_ciphertext IS NOT NULL")
          .get()
      ).toEqual({ n: 0 });
      expect(
        db
          .query("SELECT count(*) AS n FROM source_entries WHERE content_ciphertext IS NOT NULL")
          .get()
      ).toEqual({ n: 0 });

      await agreeAgain();
      const freshDraft = await startDraft("Today I planted six baobab seedlings by the fence");
      expect([stoppedDraft, deletedDraft]).not.toContain(freshDraft);
      expect(db.query("SELECT * FROM work_records").all()).toEqual(originalWork);
      expect([...driver.chain.attestations.values()]).toEqual([published]);
      expect([...driver.chain.works.keys()]).toEqual([published.uid]);
      expect(driver.chain.receipts.size).toBe(1);
    } finally {
      await driver.stop();
    }
  });

  it("reports drain before voice is used and resumes accepted intake once after restart", async () => {
    const driver = await startDriver({ port: 0 });
    const health = `${driver.url}/reporting/ops/health`;
    const snapshot = async () => {
      const response = await fetch(health, {
        headers: { authorization: `Bearer ${DRIVER_API_TOKEN}` },
      });
      expect(response.status).toBe(200);
      return response.json();
    };
    try {
      const walk = createTelegramWalkthrough(driver.url);
      expect((await fetch(health)).status).toBe(401);
      expect(await snapshot()).toMatchObject({
        worker: "ready",
        controls: { voice: { enabled: false } },
      });
      driver.runtime.quiesce();
      driver.runtime.start();
      expect(await snapshot()).toMatchObject({ worker: "draining" });

      // The database stays open while HTTP drains. A successful intake must survive shutdown.
      expect(await walk.say(...REPORTER, "Today I planted twelve baobab seedlings")).toEqual([]);
      expect(await driver.runtime.tickOnce()).toEqual({
        statuses: 0,
        turns: 0,
        jobs: 0,
        sent: 0,
      });
      expect(await snapshot()).toMatchObject({ inbox: { quarantined: 1 } });

      await driver.restart();
      expect(await snapshot()).toMatchObject({ worker: "ready" });
      expect((await walk.replayLastDelivery()).status).toBe(200);
      expect(await walk.settle()).toHaveLength(1);
      const drafts = driver.runtime.core.db.query("SELECT count(*) AS n FROM work_drafts");
      expect(drafts.get()).toEqual({ n: 0 });
      await walk.press(...REPORTER, "I agree");
      expect(drafts.get()).toEqual({ n: 1 });
    } finally {
      await driver.stop();
    }
  });

  it("removes the data directory it made when it stops, and leaves a caller's in place", async () => {
    const driver = await startDriver({ port: 0 });
    expect(existsSync(driver.dataDir)).toBe(true);
    await driver.stop();
    expect(existsSync(driver.dataDir)).toBe(false);

    const callers = mkdtempSync(join(tmpdir(), "gg-driver-callers-"));
    try {
      const kept = await startDriver({ port: 0, dataDir: callers });
      await kept.stop();
      expect(existsSync(join(callers, "reporting.db"))).toBe(true);
    } finally {
      rmSync(callers, { recursive: true, force: true });
    }
  });
});
// TEST-QUALITY: allow-small-test-file - One full HTTP walkthrough owns driver composition, shutdown and report/review orchestration; its assertions cannot join individual coordinator suites.
