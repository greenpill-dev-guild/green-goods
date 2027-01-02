import type {
  PublicationEnvelope,
  ResourceView,
} from "@green-goods/shared/modules/agent-reporting";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setControl } from "../../services/reporting/controls";
import { confirmedKernelReport, KERNEL, prepareActivation } from "./support/activation";
import type { TestBrowser } from "./support/browser";
import {
  adaAccount,
  bolaAccount,
  confirmLinkAndPublish,
  openSigningPage,
  reportOutcome,
  reportUntilSummary,
  reserve,
} from "./support/flows";
import { TAS } from "./support/fixtures";
import { ADA, BOLA, Harness, summaryToken } from "./support/harness";

/**
 * The page asks to reserve its send and the answer is lost on the way back. The Agent has already
 * moved the report to `sending`, and the wallet was never asked. Asking again under the same key
 * must return that one reservation, and only while the send it allows is still allowed: the answer
 * opens a wallet. Everything here is synthetic; no wallet, chain or provider is reached.
 */
type Page = { browser: TestBrowser; view: ResourceView; envelope: PublicationEnvelope };
type Change = () => Promise<unknown> | unknown;

let harness: Harness;
let page: Page;

const KEY = "attempt-key-lost-answer";

beforeEach(() => {
  harness = new Harness();
});

afterEach(() => {
  harness.close();
});

const ask = (key = KEY, from: Page = page) => reserve(from.browser, from.view, from.envelope, key);

const run = (sql: string) => harness.core.db.exec(sql);

function rows<T = Record<string, unknown>>(sql: string): T[] {
  return harness.core.db.query(sql).all() as T[];
}

const attempts = () =>
  rows<{ id: string; state: string }>("SELECT id, state FROM execution_attempts ORDER BY rowid");

/** Everything a refused repeat must leave as it was: nothing is released, resent or extended. */
const ledger = () => ({
  attempts: rows("SELECT * FROM execution_attempts"),
  operations: rows("SELECT * FROM execution_operations"),
  reports: rows("SELECT id, revision, machine_snapshot FROM work_drafts"),
  keys: rows("SELECT * FROM command_idempotency"),
  watches: rows("SELECT * FROM processing_jobs WHERE kind = 'watch_owner_attempt'"),
});

function switchPublication(enabled: boolean): void {
  setControl(harness.core, "publication", enabled, { actor: "operator", reason: "test" });
}

function pauseAndResume(): void {
  switchPublication(false);
  switchPublication(true);
}

/** Runs the change once, while the next reservation is waiting on its chain reads. */
function duringChainRead(change: Change): void {
  const read = harness.chain.blockNumber.bind(harness.chain);
  harness.chain.blockNumber = async () => {
    harness.chain.blockNumber = read;
    const block = await read();
    await change();
    return block;
  };
}

/** The person signs out of the signing page, which ends its session. */
async function signOut(): Promise<void> {
  const [access] = rows<{ id: string }>("SELECT id FROM app_access_grants WHERE state = 'active'");
  const ended = await page.browser.request("DELETE", `/messaging/access/${access?.id}`);
  expect(ended.status).toBe(200);
}

/** Edits a stored row the schema would refuse, to stand in for a record that no longer matches. */
const corrupt = (sql: string) =>
  run(`PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON; ${sql};
    PRAGMA ignore_check_constraints = OFF; PRAGMA foreign_keys = ON`);

const unlinkAccount = () => run("UPDATE account_bindings SET status = 'revoked'");
const recoverAccount = () => run("UPDATE participants SET identity_epoch = identity_epoch + 1");

function publish(from: Page): `0x${string}` {
  const { to, data } = from.envelope.call;
  return harness.chain.submit({ attester: adaAccount.address, to, data });
}

describe("a permission's first report", () => {
  it("is not reserved again under its key, which would skip the permission's own checks", async () => {
    harness.chain.kernels.add(KERNEL);
    harness.reportedBefore(KERNEL);
    harness.chain.grantRole(TAS.address, KERNEL, { gardener: true });
    harness.delegationModules.push({
      moduleRef: "kernel-0.3.1-permission-v0.0.4",
      chainId: 42161,
      validatorAddress: "0x0000000000000000000000000000000000007a11",
      validatorCodeHash: `0x${"ab".repeat(32)}`,
    });
    await confirmedKernelReport(harness);
    await harness.press(ADA, "Allow reporting in chat");
    const { browser, path, operation, signatureBody } = await prepareActivation(harness);

    const again = await browser.request("POST", `${path}/attempts`, {
      body: {
        expectedAttemptVersion: operation.attemptVersion,
        payloadDigest: signatureBody.payloadDigest,
        idempotencyKey: "activation-reservation",
      },
    });
    expect(again.status).toBe(409);
    expect(attempts()).toEqual([{ id: signatureBody.attemptId, state: "wallet_pending" }]);
    expect(rows("SELECT submissions_reserved FROM execution_grants")).toEqual([
      { submissions_reserved: 1 },
    ]);
    expect(ledger().keys).toEqual([]);
  });
});

describe("a first reservation", () => {
  beforeEach(async () => {
    await confirmLinkAndPublish(harness);
    page = await openSigningPage(harness);
  });

  it.each<[string, Change]>([
    ["the person signs out", signOut],
    ["the account is unlinked", unlinkAccount],
    ["the account is recovered", recoverAccount],
  ])("is refused when %s during its chain reads", async (_change, change) => {
    duringChainRead(change);
    expect(await ask()).toMatchObject({ status: 403, body: { errorCode: "forbidden" } });
    expect(attempts()).toEqual([]);
    expect(rows("SELECT state, attempt_version FROM execution_operations")).toEqual([
      { state: "prepared", attempt_version: 0 },
    ]);
    expect(ledger().keys).toEqual([]);
  });
});

describe("a reservation whose answer was lost", () => {
  beforeEach(async () => {
    await confirmLinkAndPublish(harness);
    page = await openSigningPage(harness);
  });

  it("is returned again under its key, across a restart, and publishes once", async () => {
    const first = await ask();
    expect(first.status).toBe(200);
    const reserved = ledger();
    harness.restart();

    const again = await ask();
    expect(again).toMatchObject({ status: 200, body: first.body });
    expect(ledger()).toEqual(reserved);

    await reportOutcome(page.browser, page.view, page.envelope, again.body.attemptId, {
      kind: "broadcast",
      transactionHash: publish(page),
    });
    await harness.drain();
    expect(attempts()).toEqual([{ id: first.body.attemptId, state: "confirmed" }]);
    expect(rows("SELECT state FROM execution_operations")).toEqual([{ state: "published" }]);
  });

  it("makes one attempt of two requests that reach the Agent together", async () => {
    const [one, other] = await Promise.all([ask(), ask()]);
    expect([one.status, other.status]).toEqual([200, 200]);
    expect(other.body).toEqual(one.body);
    expect(attempts()).toEqual([{ id: one.body.attemptId, state: "wallet_pending" }]);
  });

  it("is not handed to another key", async () => {
    await ask();
    const reserved = ledger();
    expect((await ask("attempt-key-another-tab")).status).toBe(409);
    expect(ledger()).toEqual(reserved);
  });

  it.each([
    ["payload", { payloadDigest: `0x${"cd".repeat(32)}` }],
    ["attempt version", { expectedAttemptVersion: 1 }],
  ])("conflicts when its key comes back with another %s", async (_field, changed) => {
    await ask();
    const reserved = ledger();
    const answer = await page.browser.request(
      "POST",
      `/messaging/operations/${page.view.operation?.operationId}/attempts`,
      {
        body: {
          expectedAttemptVersion: 0,
          payloadDigest: page.envelope.payloadDigest,
          idempotencyKey: KEY,
          ...changed,
        },
      }
    );
    expect(answer).toMatchObject({ status: 409, body: { errorCode: "conflict" } });
    expect(ledger()).toEqual(reserved);
  });

  it("conflicts when its key comes back for the account's next report", async () => {
    const first = await ask();
    await reportOutcome(page.browser, page.view, page.envelope, first.body.attemptId, {
      kind: "broadcast",
      transactionHash: publish(page),
    });
    await harness.drain();
    await harness.say(ADA, "NEW");
    const summary = await reportUntilSummary(harness);
    const consent = await harness.say(ADA, `CONFIRM ${summaryToken(summary)}`);
    const token = /PUBLISH (\d{4})/.exec(consent.join("\n"))?.[1];
    if (token) await harness.say(ADA, `PUBLISH ${token}`);
    const next = await openSigningPage(harness);
    expect(next.view.operation?.operationId).not.toBe(page.view.operation?.operationId);

    expect(await ask(KEY, next)).toMatchObject({ status: 409, body: { errorCode: "conflict" } });
    expect(attempts()).toEqual([{ id: first.body.attemptId, state: "confirmed" }]);
    expect((await ask("attempt-key-next-report", next)).status).toBe(200);
  });

  it("keeps each account's keys apart", async () => {
    const first = await ask();
    await confirmLinkAndPublish(harness, BOLA, bolaAccount);
    const bola = await openSigningPage(harness, bolaAccount);

    // Her session under Ada's key reaches neither Ada's report nor Ada's reservation.
    const foreign = await ask(KEY, { ...page, browser: bola.browser });
    expect(foreign).toMatchObject({ status: 404, body: { errorCode: "unavailable" } });
    const own = await ask(KEY, bola);
    expect(own.status).toBe(200);
    expect(own.body.attemptId).not.toBe(first.body.attemptId);
  });

  it("is returned until its wait for the wallet ends, and not from that moment", async () => {
    const first = await ask();
    const reserved = ledger();
    harness.clock.advance(harness.core.settings.walletResponseWindowMs - 1);
    expect(await ask()).toMatchObject({ status: 200, body: first.body });
    // No watcher has run: the deadline kept with the reservation refuses it on its own.
    harness.clock.advance(1);
    expect(await ask()).toMatchObject({ status: 409, body: { errorCode: "conflict" } });
    expect(ledger()).toEqual(reserved);
  });

  it("keeps the deadline it was given when a restart lengthens the wait", async () => {
    await ask();
    const window = harness.core.settings.walletResponseWindowMs;
    harness.restart();
    harness.core.settings.walletResponseWindowMs = window * 2;
    harness.clock.advance(window);
    expect(await ask()).toMatchObject({ status: 409, body: { errorCode: "conflict" } });
  });

  it("stays uncertain once the watcher has run, and is never released by asking", async () => {
    const first = await ask();
    harness.clock.advance(harness.core.settings.walletResponseWindowMs);
    await harness.drain();
    const watched = ledger();
    expect(attempts()).toEqual([{ id: first.body.attemptId, state: "uncertain" }]);
    expect(await ask()).toMatchObject({ status: 409, body: { errorCode: "conflict" } });
    expect(ledger()).toEqual(watched);
  });

  it.each([
    ["was sent", { kind: "broadcast", transactionHash: `0x${"12".repeat(32)}` }],
    ["was declined in the wallet", { kind: "rejected_before_send", reason: "user_rejected" }],
    ["may have been sent", { kind: "uncertain", reason: "wallet_timeout" }],
  ])("is not returned after the page said it %s", async (_outcome, outcome) => {
    const first = await ask();
    await reportOutcome(page.browser, page.view, page.envelope, first.body.attemptId, outcome);
    const settled = ledger();
    expect(await ask()).toMatchObject({ status: 409, body: { errorCode: "conflict" } });
    expect(ledger()).toEqual(settled);
  });

  const changes: Array<[string, number, string, Change]> = [
    ["publication is paused", 423, "paused", () => switchPublication(false)],
    // The switch is open again, but the permit this answer carries was given before the pause.
    ["publication was paused and resumed", 423, "paused", pauseAndResume],
    ["the person says STOP", 403, "forbidden", () => harness.say(ADA, "STOP")],
    ["the person says DELETE", 403, "forbidden", () => harness.say(ADA, "DELETE")],
    [
      "its operation has moved on",
      409,
      "conflict",
      () => run("UPDATE execution_operations SET state = 'reconciling'"),
    ],
    [
      "another attempt version is current",
      409,
      "conflict",
      () => run("UPDATE execution_operations SET attempt_version = attempt_version + 1"),
    ],
    [
      "its operation is for another revision",
      409,
      "stale_revision",
      () => run("UPDATE execution_operations SET resource_revision = resource_revision + 1"),
    ],
    [
      "its operation is no longer signed by its owner",
      404,
      "unavailable",
      () => run("UPDATE execution_operations SET authorization_mode = 'delegated'"),
    ],
    [
      "its confirmation no longer stands",
      403,
      "forbidden",
      () => run("UPDATE confirmations SET invalidated_at = confirmed_at"),
    ],
  ];

  it.each([
    ["the operation is for another payload", "execution_operations SET payload_digest = '0xcd'"],
    ["the attempt is for another payload", "execution_attempts SET payload_digest = '0xcd'"],
    ["the attempt is another account's", "execution_attempts SET expected_account = '0xcd'"],
    ["the attempt was not the owner's", "execution_attempts SET authorization_mode = 'delegated'"],
    ["the attempt is no longer waiting", "execution_attempts SET state = 'uncertain'"],
  ])("is refused when %s", async (_mismatch, edit) => {
    await ask();
    corrupt(`UPDATE ${edit}`);
    const changed = ledger();
    expect(await ask()).toMatchObject({ status: 409, body: { errorCode: "conflict" } });
    expect(ledger()).toEqual(changed);
  });

  it.each([
    ...changes,
    [
      "the garden role is removed",
      403,
      "forbidden",
      () => harness.chain.grantRole(TAS.address, adaAccount.address, { gardener: false }),
    ],
    [
      "publication was paused and resumed around a restart",
      423,
      "paused",
      () => {
        switchPublication(false);
        harness.restart();
        switchPublication(true);
      },
    ],
    [
      "another confirmation has replaced its own",
      403,
      "forbidden",
      () => corrupt("UPDATE confirmations SET id = id || '-next'"),
    ],
    [
      "the account was recovered, even from a session opened since",
      403,
      "forbidden",
      () => {
        recoverAccount();
        run("UPDATE app_access_grants SET identity_epoch = identity_epoch + 1");
      },
    ],
  ] as typeof changes)("is refused once %s", async (_change, status, errorCode, change) => {
    await ask();
    await change();
    const changed = ledger();
    expect(await ask()).toMatchObject({ status, body: { ok: false, errorCode } });
    expect(ledger()).toEqual(changed);
    // Nothing is released: a lost answer never proves that nothing was sent.
    expect(attempts()).toMatchObject([{ state: "wallet_pending" }]);
  });

  it.each([
    ...changes,
    ["the person signs out", 403, "forbidden", signOut],
    ["the account is unlinked", 403, "forbidden", unlinkAccount],
    ["the account is recovered", 403, "forbidden", recoverAccount],
    [
      "its wait for the wallet ends",
      409,
      "conflict",
      () => harness.clock.advance(harness.core.settings.walletResponseWindowMs),
    ],
  ] as typeof changes)("is refused when %s during the repeat's chain reads", async (_change, status, errorCode, change) => {
    await ask();
    let changed: ReturnType<typeof ledger> | undefined;
    duringChainRead(async () => {
      await change();
      changed = ledger();
    });
    expect(await ask()).toMatchObject({ status, body: { ok: false, errorCode } });
    expect(ledger()).toEqual(changed);
    expect(attempts()).toMatchObject([{ state: "wallet_pending" }]);
  });
});
