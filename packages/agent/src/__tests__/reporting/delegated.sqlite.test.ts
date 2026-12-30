import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setControl } from "../../services/reporting/controls";
import { loadDraft } from "../../services/reporting/drafts";
import { liveGrant } from "../../services/reporting/grants-store";
import { operationById } from "../../services/reporting/operations";
import {
  grantInBrowser as activateGrant,
  confirmedKernelReport as confirmKernel,
} from "./support/activation";
import { TestBrowser } from "./support/browser";
import { reportUntilSummary } from "./support/flows";
import { AIYELOJA, planting, snapshot, TAS } from "./support/fixtures";
import { ADA, Harness, summaryToken } from "./support/harness";

/**
 * Delegated reporting with a Kernel permission, enabled only through test composition: a fixture
 * module entry, a fake signer and a fake chain that records installed permissions. It proves the
 * grant lifecycle and executor orchestration; module compatibility, custody and independent owner
 * revocation remain live gates, and production keeps delegation disabled.
 */
let harness: Harness;
const KERNEL = "0x00000000000000000000000000000000000000ca" as const;
const STILL_CONFIRMING =
  "Sent. Confirming is taking longer than usual. You can leave, and you don't need to send it again. I'll message you when your report is published.";

beforeEach(() => {
  harness = new Harness();
  harness.chain.kernels.add(KERNEL);
  harness.reportedBefore(KERNEL);
  harness.chain.grantRole(TAS.address, KERNEL, { gardener: true });
  harness.delegationModules.push({
    moduleRef: "kernel-0.3.1-permission-v0.0.4",
    chainId: 42161,
    validatorAddress: "0x0000000000000000000000000000000000007a11",
    validatorCodeHash: `0x${"ab".repeat(32)}`,
  });
});

afterEach(() => {
  harness.close();
});

function one<T>(sql: string, params: Record<string, string> = {}): T {
  return harness.core.db.query(sql).get(params) as T;
}

/** Confirms a report, links the Kernel account and consents to publish. */
async function confirmedKernelReport(): Promise<string[]> {
  return confirmKernel(harness);
}

async function grantInBrowser(): Promise<TestBrowser> {
  return activateGrant(harness);
}

async function establishGrant() {
  await confirmedKernelReport();
  await harness.press(ADA, "Allow reporting in chat");
  await grantInBrowser();
}

async function nextReport() {
  const summary = await reportUntilSummary(harness);
  await harness.say(ADA, `CONFIRM ${summaryToken(summary)}`);
}

describe("Kernel reporting grant", () => {
  it("keeps signed bytes reserved across a paused restart and submits them only after resuming", async () => {
    await establishGrant();
    const sign = harness.sender.sign.bind(harness.sender);
    harness.sender.sign = async (...args) => {
      const signed = await sign(...args);
      setControl(harness.core, "publication", false, {
        actor: "operator",
        reason: "pause after signing",
      });
      return signed;
    };
    await nextReport();
    await harness.drain();
    expect(harness.sender.signed).toBe(2);
    expect(harness.sender.submitted).toBe(1);
    expect(one("SELECT state FROM execution_attempts ORDER BY rowid DESC LIMIT 1")).toEqual({
      state: "signed",
    });
    harness.restart();
    harness.clock.advance(5 * 60_000);
    await harness.drain();
    expect(harness.sender.submitted).toBe(1);
    setControl(harness.core, "publication", true, {
      actor: "operator",
      reason: "resume signed attempt",
    });
    harness.clock.advance(5 * 60_000);
    await harness.drain();
    expect(harness.sender.signed).toBe(2);
    expect(harness.sender.submitted).toBe(2);
  });

  it("rechecks publication after awaited role reads immediately before submitting signed bytes", async () => {
    await establishGrant();
    const roles = harness.chain.gardenRoles.bind(harness.chain);
    harness.chain.gardenRoles = async (...args) => {
      const value = await roles(...args);
      if (harness.sender.signed > 1)
        setControl(harness.core, "publication", false, {
          actor: "operator",
          reason: "pause during send preflight",
        });
      return value;
    };
    await nextReport();
    await harness.drain();
    expect(harness.sender.signed).toBe(2);
    expect(harness.sender.submitted).toBe(1);
    expect(one("SELECT submissions_reserved, submissions_consumed FROM execution_grants")).toEqual({
      submissions_reserved: 1,
      submissions_consumed: 1,
    });
  });
  it("blocks a signed operation when account recovery advances identity during awaited preflight", async () => {
    await establishGrant();
    const roles = harness.chain.gardenRoles.bind(harness.chain);
    harness.chain.gardenRoles = async (...args) => {
      const value = await roles(...args);
      if (harness.sender.signed > 1)
        harness.core.db.query("UPDATE participants SET identity_epoch = identity_epoch + 1").run();
      return value;
    };
    await nextReport();
    await harness.drain();
    expect(harness.sender.signed).toBe(2);
    expect(harness.sender.submitted).toBe(1);
    expect(one("SELECT submissions_reserved, submissions_consumed FROM execution_grants")).toEqual({
      submissions_reserved: 1,
      submissions_consumed: 1,
    });
  });
  it("expires setup during a permission read instead of announcing an active grant", async () => {
    await confirmedKernelReport();
    await harness.press(ADA, "Allow reporting in chat");
    const permission = harness.chain.permissionInstalled.bind(harness.chain);
    harness.chain.permissionInstalled = async (...args) => {
      const installed = await permission(...args);
      harness.clock.advance(24 * 60 * 60_000);
      return installed;
    };
    const browser = await grantInBrowser();
    await harness.drain();
    const grant = one<{ id: string; state: string }>("SELECT id, state FROM execution_grants");
    expect(grant.state).toBe("expired");
    // Session lifetime has also elapsed; the persisted lifecycle remains inspectable independently.
    expect((await browser.request("GET", `/messaging/execution-grants/${grant.id}`)).status).toBe(
      401
    );
    expect(harness.sender.signed).toBe(1);
    expect(
      harness.transport.sent.some((sent) => sent.message.text.startsWith("Reporting in chat is on"))
    ).toBe(false);
  });

  it("publishes the first owner-approved report and activates its bounded grant without resubmitting it", async () => {
    const offer = await confirmedKernelReport();
    expect(offer[0]).toContain("up to 5 reports in 24 hours, reports only, revocable any time");
    await harness.press(ADA, "Allow reporting in chat");
    await grantInBrowser();
    await harness.drain();

    const texts = harness.transport.sent.map((sent) => sent.message.text);
    expect(texts.some((text) => text.startsWith("Reporting in chat is on for TAS"))).toBe(true);
    expect(texts.some((text) => /^Your report is published ✅/.test(text))).toBe(true);
    expect(one("SELECT authorization_mode, state FROM execution_operations")).toEqual({
      authorization_mode: "owner",
      state: "published",
    });
    expect(one("SELECT submissions_reserved, submissions_consumed FROM execution_grants")).toEqual({
      submissions_reserved: 0,
      submissions_consumed: 1,
    });
    expect(one("SELECT attester FROM work_records")).toEqual({ attester: KERNEL });
  });

  it("publishes the next confirmed report from chat alone while the grant is usable", async () => {
    await confirmedKernelReport();
    await harness.press(ADA, "Allow reporting in chat");
    await grantInBrowser();
    await harness.drain();
    const sentBefore = harness.transport.sent.length;

    const summary = await reportUntilSummary(harness);
    const replies = await harness.say(ADA, `CONFIRM ${summaryToken(summary)}`);
    expect(replies.some((text) => text.includes("Open this page"))).toBe(false);
    expect(harness.transport.sent.slice(sentBefore).at(-1)?.message.text).toMatch(
      /^Your report is published ✅/
    );
    expect(one("SELECT submissions_consumed FROM execution_grants")).toEqual({
      submissions_consumed: 2,
    });
  });

  it("stops delegated execution once the owner pauses the grant", async () => {
    await confirmedKernelReport();
    await harness.press(ADA, "Allow reporting in chat");
    const browser = await grantInBrowser();
    await harness.drain();
    const grant = one<{ id: string }>("SELECT id FROM execution_grants");
    expect(
      (await browser.request("POST", `/messaging/execution-grants/${grant.id}/pause`)).status
    ).toBe(200);

    const summary = await reportUntilSummary(harness);
    const replies = (await harness.say(ADA, `CONFIRM ${summaryToken(summary)}`)).join("\n");
    // A paused grant is not used and nothing is signed for the owner. It stays the garden's one
    // live grant, so a new one is not offered: the owner is sent to sign.
    expect(replies).toContain("Reporting permission is paused");
    expect(replies).not.toContain("Allow reporting in chat");
    expect(harness.sender.signed).toBe(1);
  });

  // Either budget ends the permission's use: its count of reports, or the gas they may reserve.
  it.each([
    ["reports", "submissions_reserved = 0, submissions_consumed = max_submissions"],
    ["gas", "gas_reserved = 0, gas_consumed = gas_cap"],
  ])("sends the owner to sign once the grant's %s are used up", async (_budget, used) => {
    Object.assign(harness.delegationModules[0], { measuredGasUnitsPerSubmission: 1 });
    await establishGrant();
    await harness.drain();
    harness.core.db.exec(`UPDATE execution_grants SET ${used}`);
    const summary = await reportUntilSummary(harness);
    const replies = (await harness.say(ADA, `CONFIRM ${summaryToken(summary)}`)).join("\n");
    expect(replies).toContain("used up for now");
    expect(replies).not.toContain("Allow reporting in chat");
    await harness.drain();
    expect(harness.transport.texts().join("\n")).toContain(
      "Open this page to review and sign the exact publication with your passkey."
    );
    expect(harness.sender.signed).toBe(1);
  });

  it("releases the reservation and returns the report when signing fails before anything is sent", async () => {
    await establishGrant();
    harness.sender.failSigning = true;
    await nextReport();
    await harness.drain();
    expect(one("SELECT submissions_reserved, submissions_consumed FROM execution_grants")).toEqual({
      submissions_reserved: 0,
      submissions_consumed: 1,
    });
    expect(harness.transport.sent.at(-1)?.message.text).toContain("CONFIRM");
  });

  it("reconciles a lost bundler response without signing again", async () => {
    await confirmedKernelReport();
    await harness.press(ADA, "Allow reporting in chat");
    harness.sender.loseSubmitResponse = true;
    await grantInBrowser();
    await harness.drain();
    expect(harness.sender.signed).toBe(1);
    expect(one("SELECT state FROM execution_operations")).toEqual({ state: "published" });
  });

  it("says a send the bundler did not accept is still confirming, two minutes into its check", async () => {
    await establishGrant();
    await harness.drain();
    harness.sender.refuseSubmit = true;
    const sentBefore = harness.transport.sent.length;
    await nextReport();
    await harness.drain();
    expect(
      one("SELECT state, reason_code FROM execution_attempts ORDER BY rowid DESC LIMIT 1")
    ).toEqual({ state: "uncertain", reason_code: "bundler_refused" });
    const said = () => harness.transport.texts().slice(sentBefore);
    const pass = async () => {
      harness.clock.advance(30_000);
      await harness.drain();
    };
    for (let n = 0; n < 3; n += 1) await pass();
    expect(said()).not.toContain(STILL_CONFIRMING);
    await pass();
    expect(said().at(-1)).toBe(STILL_CONFIRMING);
    for (let n = 0; n < 4; n += 1) await pass();
    expect(said().filter((text) => text === STILL_CONFIRMING)).toHaveLength(1);
    expect(harness.sender.signed).toBe(2);
  });

  it("never lets a reporting grant stand in for a review or another garden", async () => {
    await confirmedKernelReport();
    await harness.press(ADA, "Allow reporting in chat");
    await grantInBrowser();
    await harness.drain();
    const { account_binding_id: accountBindingId } = one<{ account_binding_id: string }>(
      "SELECT account_binding_id FROM execution_grants"
    );
    const scope = { accountBindingId, chainId: 42161 };
    expect(
      liveGrant(harness.core, { ...scope, purpose: "reporting", gardenAddress: TAS.address })
    ).not.toBeNull();
    expect(
      liveGrant(harness.core, { ...scope, purpose: "review", gardenAddress: TAS.address })
    ).toBeNull();
    expect(
      liveGrant(harness.core, { ...scope, purpose: "reporting", gardenAddress: AIYELOJA.address })
    ).toBeNull();
  });

  /** Runs `between` when the executor checks roles, after preparation and before any signature. */
  function betweenPreparationAndSending(between: () => void): void {
    const roles = harness.chain.gardenRoles.bind(harness.chain);
    harness.chain.gardenRoles = async (...args: Parameters<typeof roles>) => {
      const latest = one<{ state: string }>(
        "SELECT state FROM execution_operations ORDER BY rowid DESC LIMIT 1"
      );
      if (latest.state === "prepared") {
        harness.chain.gardenRoles = roles;
        between();
      }
      return roles(...args);
    };
  }

  it("holds a prepared delegated report while publishing is paused, then sends it", async () => {
    await confirmedKernelReport();
    await harness.press(ADA, "Allow reporting in chat");
    await grantInBrowser();
    await harness.drain();
    const signedBefore = harness.sender.signed;

    const summary = await reportUntilSummary(harness);
    betweenPreparationAndSending(() =>
      setControl(harness.core, "publication", false, { actor: "operator", reason: "test pause" })
    );
    await harness.say(ADA, `CONFIRM ${summaryToken(summary)}`);
    expect(harness.sender.signed).toBe(signedBefore);
    expect(one("SELECT state FROM execution_operations ORDER BY rowid DESC LIMIT 1")).toEqual({
      state: "prepared",
    });
    expect(
      one(
        "SELECT state, last_error_code FROM processing_jobs WHERE kind = 'execute_delegated' ORDER BY rowid DESC LIMIT 1"
      )
    ).toEqual({ state: "pending", last_error_code: "publication_paused" });

    setControl(harness.core, "publication", true, { actor: "operator", reason: "resume" });
    harness.clock.advance(5 * 60_000);
    await harness.drain();
    expect(harness.sender.signed).toBe(signedBefore + 1);
    expect(harness.transport.sent.at(-1)?.message.text).toMatch(/^Your report is published ✅/);
  });

  it("sends the confirmed Action snapshot when instructions change before sending", async () => {
    await confirmedKernelReport();
    await harness.press(ADA, "Allow reporting in chat");
    await grantInBrowser();
    await harness.drain();

    const summary = await reportUntilSummary(harness);
    let confirmed: string | undefined;
    // The registry publishes new instructions after preparation, before the executor signs.
    betweenPreparationAndSending(() => {
      const { draft_id: draftId } = one<{ draft_id: string }>(
        "SELECT draft_id FROM execution_operations ORDER BY rowid DESC LIMIT 1"
      );
      confirmed = loadDraft(harness.core, draftId)?.snapshot?.digest;
      harness.catalog.actions.set(TAS.key, [
        snapshot(planting({ title: "Tree planting v2" }), "bafy-v2", 200n),
      ]);
    });
    await harness.say(ADA, `CONFIRM ${summaryToken(summary)}`);
    const operation = one<{ id: string; state: string }>(
      "SELECT id, state FROM execution_operations ORDER BY rowid DESC LIMIT 1"
    );
    expect(operation.state).toBe("published");
    expect(confirmed).toBeDefined();
    const envelope = operationById(harness.core, operation.id)?.envelope;
    expect(envelope?.kind === "work" ? envelope.actionDefinitionDigest : null).toBe(confirmed);
    expect(
      one("SELECT count(*) AS n FROM execution_attempts WHERE operation_id = $id", {
        id: operation.id,
      })
    ).toEqual({ n: 1 });
  });

  it("returns the report to its owner when the grant expires before it is sent", async () => {
    await confirmedKernelReport();
    await harness.press(ADA, "Allow reporting in chat");
    await grantInBrowser();
    await harness.drain();
    const signedBefore = harness.sender.signed;

    const summary = await reportUntilSummary(harness);
    betweenPreparationAndSending(() => harness.clock.advance(25 * 60 * 60 * 1000));
    const replies = await harness.say(ADA, `CONFIRM ${summaryToken(summary)}`);
    expect(harness.sender.signed).toBe(signedBefore);
    expect(
      one("SELECT state, failure_code FROM execution_operations ORDER BY rowid DESC LIMIT 1")
    ).toEqual({ state: "failed", failure_code: "delegated_expired" });
    const text = replies.join("\n");
    expect(text).toContain("I can't publish this one from chat");
    expect(text).toMatch(/CONFIRM \d{4}/);
  });

  it("refuses grant proposals when no verified module is configured", async () => {
    harness.delegationModules.length = 0;
    const offer = await confirmedKernelReport();
    // Without delegation the Kernel owner signs this report once, as an EOA would.
    expect(offer[0]).toContain(
      "Open this page to review and sign the exact publication with your passkey."
    );
  });

  /** The process dies inside the signer or the bundler call; the next one starts on the same rows. */
  async function crashDuring(method: "sign" | "submit"): Promise<void> {
    const real = harness.sender[method].bind(harness.sender) as (input: never) => Promise<unknown>;
    const summary = await reportUntilSummary(harness);
    const died = new Promise<void>((resolve) => {
      Object.assign(harness.sender, {
        [method]: async (input: never) => {
          // A crash in the signer leaves no signature; one in the bundler call leaves a sent one.
          if (method === "submit") await real(input);
          Object.assign(harness.sender, { [method]: real });
          resolve();
          return new Promise(() => undefined);
        },
      });
    });
    await harness.post(harness.message(ADA, { text: `CONFIRM ${summaryToken(summary)}` }));
    void harness.drain();
    await died;
    harness.restart();
    harness.clock.advance(5 * 60_000 + 1);
  }

  /** Signs the next report, then holds it before it is sent, as a pause during signing does. */
  async function signedAndHeld(): Promise<void> {
    const sign = harness.sender.sign.bind(harness.sender);
    harness.sender.sign = async (...args) => {
      const signed = await sign(...args);
      setControl(harness.core, "publication", false, { actor: "operator", reason: "hold" });
      return signed;
    };
    await nextReport();
    harness.restart();
    harness.clock.advance(5 * 60_000 + 1);
    setControl(harness.core, "publication", true, { actor: "operator", reason: "resume" });
  }

  const latest = () => ({
    attempt: one<{ state: string; reason_code: string | null }>(
      "SELECT state, reason_code FROM execution_attempts ORDER BY rowid DESC LIMIT 1"
    ),
    operation: one<{ state: string; failure_code: string | null }>(
      "SELECT state, failure_code FROM execution_operations ORDER BY rowid DESC LIMIT 1"
    ),
  });
  const budget = () =>
    one<Record<string, number>>(
      "SELECT submissions_reserved, submissions_consumed, gas_reserved FROM execution_grants"
    );
  const run = (sql: string) => () => {
    harness.core.db.exec(sql);
  };

  // The permission's checks, each failing in one way while an attempt waits for its restart.
  const LOST_PERMISSION: Array<[string, string, () => void]> = [
    [
      "lost the garden role",
      "role_missing",
      () => harness.chain.grantRole(TAS.address, KERNEL, {}),
    ],
    ["is paused", "not_active", run("UPDATE execution_grants SET state = 'paused'")],
    ["has expired", "expired", () => harness.clock.advance(25 * 60 * 60_000)],
    [
      "has not started",
      "expired",
      () => {
        const from = harness.clock.now() + 60_000;
        harness.core.db.exec(`UPDATE execution_grants SET valid_after = ${from}`);
      },
    ],
    [
      "belongs to an earlier identity",
      "epoch_changed",
      run("UPDATE participants SET identity_epoch = identity_epoch + 1"),
    ],
    [
      "came from another chat",
      "channel_changed",
      run("UPDATE channel_bindings SET status = 'suspended'"),
    ],
  ];

  it.each(
    LOST_PERMISSION
  )("releases a reserved report after a restart when its permission %s", async (_case, refusal, lose) => {
    await establishGrant();
    await crashDuring("sign");
    expect(latest().attempt.state).toBe("reserved");
    const held = budget();
    expect(held.submissions_reserved).toBe(1);
    expect(held.gas_reserved).toBeGreaterThan(0);

    const before = harness.transport.sent.length;
    lose();
    await harness.drain();

    expect(latest()).toEqual({
      attempt: { state: "preparation_failed", reason_code: `delegated_${refusal}` },
      operation: { state: "failed", failure_code: `delegated_${refusal}` },
    });
    expect(budget()).toEqual({
      submissions_reserved: 0,
      submissions_consumed: 1,
      gas_reserved: 0,
    });
    const { draft_id: draftId } = one<{ draft_id: string }>(
      "SELECT draft_id FROM execution_operations ORDER BY rowid DESC LIMIT 1"
    );
    expect(loadDraft(harness.core, draftId)?.lifecycle.value).toBe("review");
    if (refusal === "channel_changed" || refusal === "epoch_changed")
      expect(harness.transport.texts().slice(before).join("\n")).not.toMatch(/CONFIRM \d{4}/);
    expect(harness.sender.signed).toBe(1);
    expect(harness.sender.submitted).toBe(1);
  });

  it.each([
    "pause",
    "roles",
    "block",
  ])("releases an unsigned reservation on the final retry after a %s interruption", async (cause) => {
    await establishGrant();
    await crashDuring("sign");
    harness.core.db.exec(
      "UPDATE processing_jobs SET max_attempts = attempts + 1 WHERE kind = 'execute_delegated'"
    );
    if (cause === "pause")
      setControl(harness.core, "publication", false, { actor: "operator", reason: "hold" });
    const offline = async (): Promise<never> => {
      throw new Error("RPC unavailable");
    };
    if (cause === "roles") harness.chain.gardenRoles = offline;
    if (cause === "block") harness.chain.blockNumber = offline;
    await harness.drain();
    expect(latest()).toMatchObject({
      attempt: { state: "preparation_failed" },
      operation: { state: "failed" },
    });
    expect(budget()).toMatchObject({ submissions_reserved: 0, gas_reserved: 0 });
    expect(harness.sender.signed).toBe(1);
    expect(harness.sender.submitted).toBe(1);
  });

  it("retains a signed attempt even when the pause exhausts its retries", async () => {
    await establishGrant();
    await signedAndHeld();
    harness.core.db.exec(
      "UPDATE processing_jobs SET max_attempts = attempts + 1 WHERE kind = 'execute_delegated'"
    );
    setControl(harness.core, "publication", false, { actor: "operator", reason: "hold" });
    await harness.drain();
    expect(latest().attempt.state).toBe("signed");
    expect(budget().submissions_reserved).toBe(1);
    expect(harness.sender.submitted).toBe(1);
  });

  it("asks the owner to confirm again after releasing a reserved report", async () => {
    await establishGrant();
    await crashDuring("sign");
    const sentBefore = harness.transport.sent.length;
    harness.core.db.exec("UPDATE execution_grants SET state = 'paused'");
    await harness.drain();
    const said = harness.transport.texts().slice(sentBefore).join("\n");
    expect(said).toContain("I can't publish this one from chat");
    expect(said).toMatch(/CONFIRM \d{4}/);
  });

  it("gives back the gas the attempt reserved when the configured amount changed", async () => {
    await establishGrant();
    await crashDuring("sign");
    // The attempt was reserved by a process configured with another gas figure.
    harness.core.db.exec(
      `UPDATE execution_attempts SET gas_reserved = 150000 WHERE state = 'reserved';
       UPDATE execution_grants SET gas_reserved = 150000, state = 'paused'`
    );
    await harness.drain();
    expect(budget()).toMatchObject({ submissions_reserved: 0, gas_reserved: 0 });
  });

  it("keeps the reservation retryable when the reconciliation block is unavailable", async () => {
    await establishGrant();
    const blockNumber = harness.chain.blockNumber.bind(harness.chain);
    harness.chain.blockNumber = async () => {
      if (latest().attempt.state === "reserved" || latest().attempt.state === "signed")
        throw new Error("Block number unavailable");
      return blockNumber();
    };
    await nextReport();
    expect(latest().attempt.state).toBe("reserved");
    expect(harness.sender.submitted).toBe(1);
    harness.chain.blockNumber = blockNumber;
    harness.clock.advance(30_001);
    await harness.drain();
    expect(latest().operation.state).toBe("published");
    expect(
      one<{ from_block: number | null }>(
        "SELECT from_block FROM execution_attempts ORDER BY rowid DESC LIMIT 1"
      ).from_block
    ).not.toBeNull();
  });

  it("leaves signing to the worker that reclaimed the lease", async () => {
    await establishGrant();
    const sign = harness.sender.sign.bind(harness.sender);
    harness.sender.sign = async (...args) => {
      const signed = await sign(...args);
      harness.sender.sign = sign;
      harness.core.db.exec(
        "UPDATE processing_jobs SET fence = fence + 1, lease_holder = 'replacement' WHERE kind = 'execute_delegated' AND state = 'leased'"
      );
      return signed;
    };
    await nextReport();
    expect(latest().attempt.state).toBe("reserved");
    expect(harness.sender.submitted).toBe(1);
    harness.clock.advance(60_001);
    await harness.drain();
    expect(harness.sender.submitted).toBe(2);
    expect(latest().operation.state).toBe("published");
  });

  it("does not undo chain confirmation when a late bundler reply arrives", async () => {
    await establishGrant();
    harness.sender.submit = async () => {
      harness.core.db.exec(
        "UPDATE execution_attempts SET state = 'confirmed' WHERE state = 'signed'; UPDATE execution_operations SET state = 'published' WHERE state = 'sending'"
      );
      return { accepted: true, retryable: false };
    };
    await nextReport();
    expect(latest()).toMatchObject({
      attempt: { state: "confirmed" },
      operation: { state: "published" },
    });
  });

  it("discards a signature that returns after its reservation was released", async () => {
    await establishGrant();
    const sign = harness.sender.sign.bind(harness.sender);
    harness.sender.sign = async (...args) => {
      const signed = await sign(...args);
      // Another worker took the expired lease over and released the reservation meanwhile.
      harness.core.db.exec(
        `UPDATE execution_attempts SET state = 'preparation_failed' WHERE state = 'reserved';
         UPDATE execution_operations SET state = 'failed' WHERE state = 'sending'`
      );
      return signed;
    };
    await nextReport();
    await harness.drain();
    expect(latest()).toMatchObject({
      attempt: { state: "preparation_failed" },
      operation: { state: "failed" },
    });
    expect(harness.sender.submitted).toBe(1);
  });

  // Reasons a signed attempt can no longer be sent: read from the chain, then from the database.
  const LOST_AUTHORITY: Array<[string, () => void]> = [
    ["the permission was revoked on chain", () => harness.chain.permissions.clear()],
    [
      "consent was withdrawn",
      run("UPDATE consent_records SET withdrawn_at = 1, withdrawal_source = 'test'"),
    ],
    ["the garden role is gone", () => harness.chain.grantRole(TAS.address, KERNEL, {})],
    ["the permission is paused", run("UPDATE execution_grants SET state = 'paused'")],
  ];

  it.each(
    LOST_AUTHORITY
  )("checks the chain for a signed report and keeps its budget when %s", async (_case, lose) => {
    await establishGrant();
    await signedAndHeld();
    expect(latest().attempt.state).toBe("signed");
    const held = budget();
    expect(held.submissions_reserved).toBe(1);

    lose();
    await harness.drain();

    expect(latest()).toEqual({
      attempt: { state: "uncertain", reason_code: "authority_lost" },
      operation: { state: "reconciling", failure_code: null },
    });
    expect(budget()).toEqual(held);
    // The check found nothing yet and stays queued; an early exit would have completed it.
    expect(
      one(
        "SELECT state, last_error_code FROM processing_jobs WHERE kind = 'reconcile_operation' ORDER BY rowid DESC LIMIT 1"
      )
    ).toEqual({ state: "pending", last_error_code: "receipt_pending" });
    expect(harness.sender.submitted).toBe(1);
  });

  it.each(
    LOST_AUTHORITY
  )("finds a report sent before a crash, without sending again, when %s", async (_case, lose) => {
    await establishGrant();
    await crashDuring("submit");
    expect(latest().attempt.state).toBe("signed");
    lose();
    await harness.drain();
    expect(latest()).toMatchObject({
      attempt: { state: "confirmed" },
      operation: { state: "published" },
    });
    expect(budget()).toEqual({
      submissions_reserved: 0,
      submissions_consumed: 2,
      gas_reserved: 0,
    });
    expect(harness.sender.signed).toBe(2);
    expect(harness.sender.submitted).toBe(2);
  });

  it("checks the chain when authority is lost during the reads just before sending", async () => {
    await establishGrant();
    const roles = harness.chain.gardenRoles.bind(harness.chain);
    harness.chain.gardenRoles = async (...args) => {
      const value = await roles(...args);
      if (harness.sender.signed > 1)
        harness.core.db.exec("UPDATE execution_grants SET state = 'paused'");
      return value;
    };
    await nextReport();
    await harness.drain();
    expect(latest()).toMatchObject({
      attempt: { state: "uncertain", reason_code: "authority_lost" },
      operation: { state: "reconciling" },
    });
    expect(budget()).toMatchObject({ submissions_reserved: 1, submissions_consumed: 1 });
    expect(harness.sender.submitted).toBe(1);
    const before = harness.transport.sent.length;
    harness.clock.advance(120_001);
    await harness.drain();
    const notices = harness.transport.texts().slice(before);
    expect(notices).not.toContain(STILL_CONFIRMING);
    expect(notices.join(" ")).toContain("whether it was sent");
  });
});
