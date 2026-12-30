import { REPORTING_MIGRATIONS } from "../../services/reporting/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setControl } from "../../services/reporting/controls";
import { DraftContentUnavailableError, loadDraft } from "../../services/reporting/drafts";
import { enqueueJob, replayFailedJob } from "../../services/reporting/jobs";
import { operationById } from "../../services/reporting/operations";
import { scheduleRetentionSweep } from "../../services/reporting/retention";
import {
  confirmedKernelReport,
  grantInBrowser,
  KERNEL,
  prepareActivation,
} from "./support/activation";
import { TAS } from "./support/fixtures";
import {
  adaAccount,
  confirmLinkAndPublish,
  openSigningPage,
  reportOutcome,
  reportUntilSummary,
  reserve,
} from "./support/flows";
import { ADA, Harness, summaryToken } from "./support/harness";

/**
 * Consent, withdrawal and retention through the real stores: what is removed, what survives as a
 * tombstone or receipt, and that withdrawal reaches the send and signing boundaries.
 */
let harness: Harness;

beforeEach(() => {
  harness = new Harness();
});

afterEach(() => {
  harness.close();
});

const DAY = 24 * 60 * 60 * 1000;

function one<T>(sql: string, params: Record<string, string | number> = {}): T {
  return harness.core.db.query(sql).get(params) as T;
}

async function sweep(): Promise<void> {
  harness.core.db.transaction(() => scheduleRetentionSweep(harness.core, 60_000)).immediate();
  await harness.drain();
}

function draftId(): string {
  return one<{ id: string }>("SELECT id FROM work_drafts ORDER BY created_at LIMIT 1").id;
}

describe("retention", () => {
  it("expires unconsented intake after 24 hours without reading it", async () => {
    await harness.say(ADA, "Here is my report about the fence planting");
    harness.clock.advance(DAY + 1);
    await sweep();
    expect(
      one("SELECT state, payload_ciphertext FROM inbox_events WHERE kind = 'message'")
    ).toEqual({
      state: "expired",
      payload_ciphertext: null,
    });
    expect(one("SELECT count(*) AS n FROM participants")).toEqual({ n: 0 });
  });

  it("expires a draft seven days after the gardener's last action, not after background work", async () => {
    await harness.say(ADA, "Today I planted twelve baobab seedlings by the fence");
    await harness.press(ADA, "I agree");
    harness.clock.advance(6 * DAY);
    // Agent-side work (an authority check, a retry) is not participant activity.
    harness.core.db
      .transaction(() =>
        enqueueJob(harness.core, {
          kind: "resolve_authority",
          subjectId: draftId(),
          dedupeKey: "background",
        })
      )
      .immediate();
    await harness.drain();
    harness.clock.advance(DAY);
    await sweep();

    expect(
      one("SELECT lifecycle, content_deleted_at IS NOT NULL AS purged FROM work_drafts")
    ).toEqual({
      lifecycle: "expired",
      purged: 1,
    });
    expect(() => loadDraft(harness.core, draftId())).toThrow(DraftContentUnavailableError);
    expect(
      one("SELECT count(*) AS n FROM source_entries WHERE content_ciphertext IS NOT NULL")
    ).toEqual({
      n: 0,
    });
    expect(harness.transport.sent.at(-1)?.message.text).toBe(
      "Your unfinished report expired after 7 days without activity, so its private content was removed."
    );
  });

  /** Lets a report expire while its garden question, which typed words answer, is open. */
  async function expireMidQuestion(): Promise<void> {
    await harness.say(ADA, "Today I planted twelve baobab seedlings by the fence");
    expect((await harness.press(ADA, "I agree")).join("\n")).toContain(
      "Which garden is this report for?"
    );
    harness.clock.advance(7 * DAY);
    await sweep();
  }

  async function expectNewReport(): Promise<void> {
    const replies = (await harness.say(ADA, "Today I watered the baobab seedlings")).join("\n");
    expect(replies).not.toContain("can't change it now");
    expect(replies).toContain("Which garden is this report for?");
    expect(
      harness.core.db.query("SELECT lifecycle FROM work_drafts ORDER BY created_at").all()
    ).toEqual([{ lifecycle: "expired" }, { lifecycle: "open" }]);
  }

  it("closes an expired report's question, so the next story starts a new report", async () => {
    await expireMidQuestion();
    expect(one("SELECT count(*) AS n FROM conversation_prompts WHERE state = 'open'")).toEqual({
      n: 0,
    });
    await expectNewReport();
  });

  it("frees a chat an earlier release left on an expired report's question", async () => {
    await expireMidQuestion();
    // Expiry used to leave the question open, so words sent to it were taken for its answer.
    harness.core.db
      .query(
        "UPDATE conversation_prompts SET state = 'open', resolved_at = NULL WHERE kind = 'select_garden'"
      )
      .run();
    await expectNewReport();
  });

  it("removes a published report's private content and keeps its receipt and envelope", async () => {
    await confirmLinkAndPublish(harness);
    const { browser, view, envelope } = await openSigningPage(harness);
    const attempt = await reserve(browser, view, envelope);
    const hash = harness.chain.submit({
      attester: adaAccount.address,
      to: envelope.call.to,
      data: envelope.call.data,
    });
    await reportOutcome(browser, view, envelope, attempt.body.attemptId, {
      kind: "broadcast",
      transactionHash: hash,
    });
    await harness.drain();

    expect(
      one("SELECT count(*) AS n FROM draft_revisions WHERE content_ciphertext IS NOT NULL")
    ).toEqual({
      n: 0,
    });
    expect(
      one("SELECT count(*) AS n FROM source_entries WHERE content_ciphertext IS NOT NULL")
    ).toEqual({
      n: 0,
    });
    // Tombstones and receipts survive: the published work, digests and the frozen envelope.
    expect(one("SELECT count(*) AS n FROM work_records")).toEqual({ n: 1 });
    expect(
      one<{ n: number }>(
        "SELECT count(*) AS n FROM draft_revisions WHERE content_digest IS NOT NULL"
      ).n
    ).toBeGreaterThan(0);
    const operation = operationById(harness.core, view.operation?.operationId ?? "");
    expect(operation?.envelope?.payloadDigest).toBe(envelope.payloadDigest);
    // The browser can no longer read private draft content.
    expect((await browser.request("GET", `/messaging/drafts/${view.resourceId}`)).status).toBe(404);
  });
});

describe("withdrawal", () => {
  it("STOP cancels and cleans the current report; DELETE removes all unpublished content", async () => {
    await harness.say(ADA, "Today I planted twelve baobab seedlings by the fence");
    await harness.press(ADA, "I agree");
    expect((await harness.say(ADA, "STOP"))[0]).toContain("stopped");
    expect(
      one("SELECT lifecycle, content_deleted_at IS NOT NULL AS purged FROM work_drafts")
    ).toEqual({
      lifecycle: "cancelled",
      purged: 1,
    });

    expect((await harness.say(ADA, "START"))[0]).toContain("Do you agree?");
    await harness.press(ADA, "I agree");
    await harness.say(ADA, "Weeded the beds this morning");
    await harness.say(ADA, "DELETE");
    expect(one("SELECT count(*) AS n FROM work_drafts WHERE content_deleted_at IS NULL")).toEqual({
      n: 0,
    });
    expect(
      one("SELECT count(*) AS n FROM source_entries WHERE content_ciphertext IS NOT NULL")
    ).toEqual({
      n: 0,
    });
  });

  it("suppresses queued replies at send time once processing consent is withdrawn", async () => {
    await harness.say(ADA, "Today I planted twelve baobab seedlings by the fence");
    await harness.press(ADA, "I agree");
    harness.core.db
      .query("UPDATE operating_controls SET enabled = 0 WHERE name = 'outbound_messages'")
      .run();
    await harness.say(ADA, "1");
    await harness.say(ADA, "STOP");
    harness.core.db
      .query("UPDATE operating_controls SET enabled = 1 WHERE name = 'outbound_messages'")
      .run();
    const before = harness.transport.sent.length;
    await harness.drain();
    expect(harness.transport.sent.slice(before).map((sent) => sent.message.text)).toEqual([
      expect.stringContaining("stopped"),
    ]);
    expect(
      one<{ n: number }>(
        "SELECT count(*) AS n FROM delivery_outbox WHERE last_error_code = 'consent_withdrawn'"
      ).n
    ).toBeGreaterThan(0);
  });

  it("blocks signing after consent is withdrawn even with a valid browser session", async () => {
    await confirmLinkAndPublish(harness);
    const { browser, view, envelope } = await openSigningPage(harness);
    await harness.say(ADA, "STOP");
    expect((await reserve(browser, view, envelope)).status).toBe(409);
    expect(one("SELECT count(*) AS n FROM execution_attempts")).toEqual({ n: 0 });
  });
});

describe("DELETE while a report is being sent (PRD-1089)", () => {
  const PUBLISHED_LINK = /https:\/\/arbitrum\.easscan\.org\/attestation\/view\/0x[0-9a-f]{64}/;

  /** The newest report and its send, as the database holds them. */
  function newest() {
    return one<{
      lifecycle: string;
      purged: number;
      content: number;
      operation: string;
      envelope: number;
      attempt: string | null;
    }>(
      `SELECT d.lifecycle, d.content_deleted_at IS NOT NULL AS purged,
         (SELECT count(*) FROM draft_revisions r WHERE r.draft_id = d.id AND r.content_ciphertext IS NOT NULL) AS content,
         o.state AS operation, o.prepared_envelope_ciphertext IS NOT NULL AS envelope,
         (SELECT a.state FROM execution_attempts a WHERE a.operation_id = o.id ORDER BY a.attempt_number DESC LIMIT 1) AS attempt
       FROM work_drafts d JOIN execution_operations o ON o.draft_id = d.id ORDER BY d.rowid DESC LIMIT 1`
    );
  }

  function expectNoPrivateChatCopy(): void {
    expect(
      one("SELECT count(*) AS n FROM source_entries WHERE content_ciphertext IS NOT NULL")
    ).toEqual({ n: 0 });
    expect(
      one("SELECT count(*) AS n FROM media_assets WHERE private_object_ciphertext IS NOT NULL")
    ).toEqual({ n: 0 });
  }

  const ERASED = { lifecycle: "cancelled", purged: 1, content: 0 };
  const budget = () =>
    one("SELECT submissions_reserved, submissions_consumed, gas_reserved FROM execution_grants");

  /** A passkey account that already reports from chat under a permission, one report spent. */
  async function chatPermission(): Promise<void> {
    allowKernel();
    await confirmedKernelReport(harness);
    await harness.press(ADA, "Allow reporting in chat");
    await grantInBrowser(harness);
    await harness.drain();
  }

  function allowKernel(): void {
    harness.chain.kernels.add(KERNEL);
    harness.reportedBefore(KERNEL);
    harness.chain.grantRole(TAS.address, KERNEL, { gardener: true });
    harness.delegationModules.push({
      moduleRef: "kernel-0.3.1-permission-v0.0.4",
      chainId: 42161,
      validatorAddress: "0x0000000000000000000000000000000000007a11",
      validatorCodeHash: `0x${"ab".repeat(32)}`,
    });
  }

  async function confirmNextReport(): Promise<void> {
    const summary = await reportUntilSummary(harness);
    await harness.say(ADA, `CONFIRM ${summaryToken(summary)}`);
  }

  /** Signs the next chat report and stops there, as a pause between signing and sending does. */
  async function signedButHeld(): Promise<void> {
    await chatPermission();
    const sign = harness.sender.sign.bind(harness.sender);
    harness.sender.sign = async (...args) => {
      const signed = await sign(...args);
      setControl(harness.core, "publication", false, { actor: "operator", reason: "hold" });
      return signed;
    };
    await confirmNextReport();
    expect(newest().attempt).toBe("signed");
  }

  async function resumePublishing(): Promise<void> {
    setControl(harness.core, "publication", true, { actor: "operator", reason: "resume" });
    harness.clock.advance(5 * 60_000);
    await harness.drain();
  }

  /** Reserves an owner attempt; `send` puts its transaction on chain, unseen until `reveal`. */
  async function ownerSend() {
    await confirmLinkAndPublish(harness);
    const { browser, view, envelope } = await openSigningPage(harness);
    const attempt = await reserve(browser, view, envelope);
    const send = (revert = false) => {
      const hash = harness.chain.submit({
        attester: adaAccount.address,
        to: envelope.call.to,
        data: envelope.call.data,
        revert,
      });
      harness.chain.hidden.add(hash);
      return hash;
    };
    const report = (outcome: Record<string, unknown>) =>
      reportOutcome(browser, view, envelope, attempt.body.attemptId, outcome);
    return { send, report };
  }

  async function reveal(): Promise<void> {
    harness.chain.hidden.clear();
    harness.clock.advance(30_000);
    await harness.drain();
  }

  it("erases a report that waits for its owner's signature, its prepared copy included", async () => {
    await confirmLinkAndPublish(harness);
    const { browser, view, envelope } = await openSigningPage(harness);
    const replies = await harness.say(ADA, "DELETE");
    expect(replies).toHaveLength(1);
    expect(newest()).toEqual({ ...ERASED, operation: "cancelled", envelope: 0, attempt: null });
    expectNoPrivateChatCopy();
    expect((await reserve(browser, view, envelope)).status).toBe(409);
  });

  it("purges a submitted send that lands when DELETE comes after STOP", async () => {
    const { send, report } = await ownerSend();
    await report({ kind: "broadcast", transactionHash: send() });
    await harness.say(ADA, "STOP");
    await harness.say(ADA, "Something sent before agreeing again");
    expect((await harness.say(ADA, "DELETE")).at(-1)).toContain("are being deleted");
    expect(one("SELECT count(*) AS n FROM inbox_events WHERE state = 'quarantined'")).toEqual({
      n: 0,
    });
    await reveal();
    expect(newest()).toMatchObject({ lifecycle: "published", purged: 1, content: 0 });
    expect(harness.transport.texts().at(-1)).toMatch(PUBLISHED_LINK);
  });

  it("erases the prepared copy of a report that STOP had already ended", async () => {
    await confirmLinkAndPublish(harness);
    await harness.say(ADA, "STOP");
    expect(newest()).toMatchObject({ ...ERASED, envelope: 1 });
    await harness.say(ADA, "DELETE");
    expect(newest()).toMatchObject({ ...ERASED, envelope: 0 });
  });

  it.each([
    false,
    true,
  ])("cancels a reserved send while it is being signed (signing fails: %s)", async (fails) => {
    await chatPermission();
    const sign = harness.sender.sign.bind(harness.sender);
    harness.sender.sign = async (...args) => {
      await harness.post(harness.message(ADA, { text: "DELETE" }));
      await harness.drain();
      if (fails) throw new Error("signer unavailable");
      return sign(...args);
    };
    const spent = budget();
    await confirmNextReport();
    await resumePublishing();

    expect(newest()).toEqual({
      ...ERASED,
      operation: "cancelled",
      envelope: 0,
      attempt: "released",
    });
    expect(budget()).toEqual(spent);
    expect(harness.sender.submitted).toBe(1);
    expectNoPrivateChatCopy();
  });

  it("cancels a signed send that was never submitted and never sends it later", async () => {
    await signedButHeld();
    expect(budget()).toMatchObject({ submissions_reserved: 1 });
    await harness.say(ADA, "DELETE");

    expect(newest()).toEqual({
      ...ERASED,
      operation: "cancelled",
      envelope: 0,
      attempt: "released",
    });
    expect(budget()).toEqual({ submissions_reserved: 0, submissions_consumed: 1, gas_reserved: 0 });
    expect(
      one(
        "SELECT signed_operation_ciphertext AS signed FROM execution_attempts ORDER BY rowid DESC LIMIT 1"
      )
    ).toEqual({ signed: null });
    expectNoPrivateChatCopy();

    // Neither resuming nor agreeing again brings the send back.
    await harness.say(ADA, "START");
    await harness.press(ADA, "I agree");
    await resumePublishing();
    expect(harness.sender.submitted).toBe(1);
    expect(newest().operation).toBe("cancelled");
  });

  it.each([
    false,
    true,
  ])("reconciles a crash during submission across upgrades (legacy: %s)", async (legacy) => {
    await signedButHeld();
    const { signed } = one<{ signed: string }>(
      "SELECT user_operation_hash AS signed FROM execution_attempts ORDER BY rowid DESC LIMIT 1"
    );
    const operation = operationById(
      harness.core,
      one<{ id: string }>("SELECT id FROM execution_operations ORDER BY rowid DESC LIMIT 1").id
    );
    // The bytes left and the process died before it could record the answer.
    harness.chain.submitUserOperation({
      account: KERNEL,
      to: operation?.envelope?.call.to ?? "",
      data: operation?.envelope?.call.data ?? "0x",
      userOperationHash: signed as `0x${string}`,
    });
    if (legacy) {
      const migration = REPORTING_MIGRATIONS.find(({ version }) => version === 15)!;
      for (const statement of migration.statements) harness.core.db.exec(statement);
    } else {
      harness.core.db
        .query("UPDATE execution_attempts SET submitted_at = $now WHERE state = 'signed'")
        .run({ now: harness.clock.now() });
    }
    const replies = await harness.say(ADA, "DELETE");

    expect(newest()).toMatchObject({ lifecycle: "published", purged: 1, content: 0 });
    expect(replies.at(-1)).toMatch(PUBLISHED_LINK);
    expect(budget()).toMatchObject({ submissions_reserved: 0, submissions_consumed: 2 });
  });

  it.each([
    false,
    true,
  ])("ends an unsigned activation on DELETE (wallet timed out: %s)", async (timedOut) => {
    allowKernel();
    await confirmedKernelReport(harness);
    await harness.press(ADA, "Allow reporting in chat");
    const { browser, path, signatureBody } = await prepareActivation(harness);
    expect(budget()).toMatchObject({ submissions_reserved: 1 });
    if (timedOut) {
      harness.clock.advance(harness.core.settings.walletResponseWindowMs);
      await harness.drain();
      expect(newest()).toMatchObject({ attempt: "uncertain", operation: "reconciling" });
    }
    await harness.say(ADA, "DELETE");

    expect(newest()).toEqual({
      ...ERASED,
      operation: "cancelled",
      envelope: 0,
      attempt: "released",
    });
    expect(one("SELECT state, submissions_reserved FROM execution_grants")).toEqual({
      state: "failed",
      submissions_reserved: 0,
    });
    const signature = await browser.request("POST", `${path}/signature`, { body: signatureBody });
    expect(signature.status).not.toBe(200);
  });

  it.each([
    [
      "en",
      "Your private copy is being deleted. One report was already published and stays public: ",
    ],
    [
      "es",
      "Tu copia privada se está eliminando. Un reporte ya se había publicado y sigue siendo público: ",
    ],
    [
      "pt",
      "Sua cópia privada está sendo apagada. Um relato já tinha sido publicado e continua público: ",
    ],
  ])("lets a submitted send land, then purges it and links it once (%s)", async (locale, text) => {
    const { send, report } = await ownerSend();
    await report({ kind: "broadcast", transactionHash: send() });
    await harness.drain();
    harness.core.db.query("UPDATE participants SET locale = $locale").run({ locale });
    await harness.say(ADA, "DELETE");
    expect(newest()).toMatchObject({ lifecycle: "open", purged: 0, operation: "reconciling" });

    const before = harness.transport.sent.length;
    await reveal();
    await reveal();
    expect(newest()).toMatchObject({
      lifecycle: "published",
      purged: 1,
      content: 0,
      operation: "published",
    });
    expectNoPrivateChatCopy();
    const { uid } = one<{ uid: string }>("SELECT work_uid AS uid FROM work_records");
    expect(harness.transport.texts().slice(before)).toEqual([
      `${text}https://arbitrum.easscan.org/attestation/view/${uid}.`,
    ]);
  });

  it("purges a submitted send that fails after DELETE instead of reopening it", async () => {
    const { send, report } = await ownerSend();
    await report({ kind: "broadcast", transactionHash: send(true) });
    await harness.drain();
    await harness.say(ADA, "DELETE");
    // Agreeing again must not bring the failed report back either.
    await harness.say(ADA, "START");
    await harness.press(ADA, "I agree");

    const before = harness.transport.sent.length;
    harness.clock.advance(125_000);
    await harness.drain();
    expect(harness.transport.sent.length).toBe(before);
    await reveal();
    expect(newest()).toEqual({ ...ERASED, operation: "failed", envelope: 0, attempt: "reverted" });
    expectNoPrivateChatCopy();
    expect(harness.transport.sent.length).toBe(before);
    expect(one("SELECT count(*) AS n FROM conversation_prompts WHERE state = 'open'")).toEqual({
      n: 0,
    });
  });

  it("purges a send its owner rejects in the wallet after DELETE", async () => {
    const { report } = await ownerSend();
    await harness.say(ADA, "DELETE");
    // The wallet may already have sent it, so the report waits to hear.
    expect(newest()).toMatchObject({ lifecycle: "open", purged: 0, attempt: "wallet_pending" });
    await report({ kind: "rejected_before_send", reason: "user_rejected" });
    await harness.drain();
    expect(newest()).toMatchObject({ ...ERASED, operation: "failed", envelope: 0 });
  });

  it.each([
    "pending",
    "retry_wait",
  ])("clears a %s report prompt and keeps the public receipt", async (state) => {
    await confirmLinkAndPublish(harness);
    const db = harness.core.db;
    setControl(harness.core, "outbound_messages", false, { actor: "operator", reason: "hold" });
    const row = one<{ id: string }>(
      "SELECT id FROM delivery_outbox WHERE reply_kind = 'prompt:confirm_report' AND payload_ciphertext IS NOT NULL ORDER BY rowid DESC LIMIT 1"
    );
    db.query("UPDATE delivery_outbox SET state=$state WHERE id=$id").run({ state, id: row.id });
    const receipt = one<{ id: string }>(
      "SELECT id FROM delivery_outbox WHERE participant_id IS NOT NULL AND payload_ciphertext IS NOT NULL AND reply_kind <> 'prompt:confirm_report' ORDER BY rowid DESC LIMIT 1"
    );
    db.query(
      "UPDATE delivery_outbox SET state='pending',reply_kind='publish.published' WHERE id=$id"
    ).run({ id: receipt.id });
    await harness.say(ADA, "DELETE");
    const snapshot = (id: string) =>
      db
        .query(
          "SELECT state, payload_ciphertext IS NOT NULL AS kept FROM delivery_outbox WHERE id=$id"
        )
        .get({ id });
    expect(snapshot(row.id)).toEqual({ state: "suppressed", kept: 0 });
    expect(snapshot(receipt.id)).toEqual({ state: "pending", kept: 1 });
  });

  it("suppresses progress already waiting for delivery at DELETE", async () => {
    const { send, report } = await ownerSend();
    await report({ kind: "broadcast", transactionHash: send(true) });
    await harness.drain();
    setControl(harness.core, "outbound_messages", false, { actor: "operator", reason: "hold" });
    harness.clock.advance(125_000);
    await harness.drain();
    const progress = () =>
      one(
        "SELECT state, payload_ciphertext IS NOT NULL AS kept FROM delivery_outbox WHERE reply_kind = 'publish.stillConfirming'"
      );
    expect(progress()).toEqual({ state: "pending", kept: 1 });
    await harness.say(ADA, "DELETE");
    setControl(harness.core, "outbound_messages", true, { actor: "operator", reason: "resume" });
    await harness.drain();
    expect(progress()).toEqual({ state: "suppressed", kept: 0 });
  });

  it.each([
    true,
    false,
  ])("settles a replay after purging the draft (reverted: %s)", async (reverted) => {
    const { send, report } = await ownerSend();
    const transactionHash = send(reverted);
    // A revert is conclusive only when the wallet supplied the transaction hash.
    if (reverted) await report({ kind: "broadcast", transactionHash });
    await harness.say(ADA, "DELETE");
    const afterDeletion = harness.transport.sent.length;
    harness.clock.advance(harness.core.settings.walletResponseWindowMs);
    await harness.drain();
    for (let pass = 0; pass < 40; pass += 1) {
      harness.clock.advance(30_000);
      await harness.drain();
    }
    expect(harness.transport.texts().slice(afterDeletion)).toEqual([]);
    // No outcome is known, so the operation and its envelope stay for a replay to settle.
    expect(newest()).toMatchObject({ ...ERASED, operation: "reconciling", envelope: 1 });

    harness.chain.hidden.clear();
    const { id } = one<{ id: string }>(
      "SELECT id FROM processing_jobs WHERE kind = 'reconcile_operation' AND state = 'failed'"
    );
    expect(replayFailedJob(harness.core, id)).toBe(true);
    await harness.drain();
    if (reverted) {
      expect(newest()).toMatchObject({ ...ERASED, operation: "failed", envelope: 0 });
      expect(harness.transport.texts().slice(afterDeletion)).toEqual([]);
      return;
    }
    expect(newest()).toMatchObject({ ...ERASED, operation: "published" });
    expect(harness.transport.texts().at(-1)).toMatch(PUBLISHED_LINK);
  });

  it("purges at once a send whose check had already stopped", async () => {
    const { send, report } = await ownerSend();
    await report({ kind: "broadcast", transactionHash: send() });
    for (let pass = 0; pass < 41; pass += 1) {
      await harness.drain();
      harness.clock.advance(30_000);
    }
    expect(newest()).toMatchObject({ lifecycle: "open", operation: "reconciling" });
    await harness.say(ADA, "DELETE");
    expect(newest()).toMatchObject({ ...ERASED, operation: "reconciling" });
  });
});
