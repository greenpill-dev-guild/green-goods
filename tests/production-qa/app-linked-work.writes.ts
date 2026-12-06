// Lane A App cases about Work linked to a garden-work promise the QA gardener keeps in the test
// garden (QA catalog PWA-134 and PWA-119), each with a synthetic Learning Reflection.
// - PWA-134 submits the Work from the promise's Link Work while the App cannot confirm its
//   connection: the Work and its link wait on the device, and nothing is sent. Its read-only
//   preview (QA-LINKED-WORK-QUEUED) stops there. The catalog case then lets the connection through,
//   so the Work and its link send under Afo's approval (tests/production-qa/qa-test.ts): the Work's
//   uploads, one EAS attest of the work schema and one CommitmentPoolingModule.linkWork.
// - PWA-119 fills a requirement that needs two approved Works, one round at a time: the gardener
//   submits and links a Work, then the QA steward approves it in the Hub, and the promise's row reads
//   1 of 2, then 2 of 2 with the band waiting for its confirmer. Its read-only preview
//   (QA-REQUIREMENT-ROWS) reads the rows. Each round is two catalog steps under the approval.
// Both need a fixture first: an in-progress garden-work promise the QA gardener provides or helps
// with, whose requirement is the Learning Reflection action and is not yet met (two Works for
// PWA-119). Works and approvals are permanent EAS records.
import type { Page } from "@playwright/test";
import { decodeFunctionData, getAddress, type Hex } from "viem";
import {
  actButton,
  call,
  isContributor,
  memberContext,
  moduleAddress,
  openPromise,
  openWatchedApp,
  poolPromises,
  readPromise,
  STATE,
  type LocalContext,
} from "./qa-app-promise";
import { abi, rpc } from "./qa-local-commitment";
import { passUploadTerms, UPLOADS } from "./qa-learning-reflection";
import { attestationAbi, eas, event, hashes, schemas } from "./qa-request-journey";
import { blocked, expect, profile, signInHub, skipTermsNotice, test, type QaCase } from "./qa-test";

const job = process.env.GREEN_GOODS_QA_JOB;
const marker = (step: string) => `SYNTHETIC QA ONLY: ${step} Jarvis automated QA, job ${job}`;

interface Requirement {
  actionUID: bigint;
  requiredCount: number;
  approvedCount: number;
}

/**
 * The oldest garden-work promise in the test garden that the QA gardener provides or helps with,
 * with a requirement of exactly `needs` approved Works. By default it must still be in progress
 * and short of its count; `settled` also takes one the requirement already filled.
 */
async function keptGardenWork(app: Page, ctx: LocalContext, needs: number, settled = false) {
  const states = settled ? "_in:[ACCEPTED,READY_FOR_CONFIRMATION]" : "_eq:ACCEPTED";
  const ids = await poolPromises(app, ctx, `state:{${states}},commitmentType:{_eq:DOMAIN_IMPACT}`);
  for (const id of ids) {
    const row = (await rpc.readContract({
      address: moduleAddress,
      abi,
      functionName: "getCommitment",
      args: [id],
    })) as {
      state: number;
      leadProvider: string;
      contributorsFrozen: boolean;
      requirements: Requirement[];
    };
    if (row.state !== STATE.accepted && !(settled && row.state === STATE.ready)) continue;
    if (!settled && row.contributorsFrozen) continue;
    if (getAddress(row.leadProvider) !== ctx.gardener && !(await isContributor(id, ctx.gardener)))
      continue;
    // Exactly `needs`, so PWA-134's one-Work promise and PWA-119's two-Work one stay apart.
    const index = row.requirements.findIndex(
      (r) => r.requiredCount === needs && (settled || r.approvedCount < r.requiredCount)
    );
    if (index >= 0) return { id, index, requirement: row.requirements[index] };
  }
  return blocked(
    `Needs an in-progress garden-work promise in the test garden that the QA gardener keeps, with a Learning Reflection requirement of ${needs} not yet met (QA-FIXTURE-${needs === 1 ? "LINKED-WORK" : "TWO-WORKS"} makes one).`
  );
}

/** Whether a call is one EAS attest of the work schema to the test garden. */
const workAttest = (garden: string, data: Hex) => {
  const { functionName, args } = decodeFunctionData({ abi: attestationAbi, data });
  const request = args?.[0] as { schema: Hex; data: { recipient: string; value: bigint } };
  return (
    functionName === "attest" &&
    request.schema.toLowerCase() === schemas.workSchemaUID.toLowerCase() &&
    getAddress(request.data.recipient) === getAddress(garden) &&
    request.data.value === 0n
  );
};

/** Whether a call links this Work to this promise's requirement. */
const linksWork = (id: bigint, work: Hex, index: number, data: Hex) => {
  const { functionName, args } = decodeFunctionData({ abi, data });
  return (
    functionName === "linkWork" &&
    args?.[0] === id &&
    String(args[1]).toLowerCase() === work.toLowerCase() &&
    Number(args[2]) === index
  );
};

/**
 * A linked-Work case's calls, in order: one work attestation to the test garden, then one link of
 * that same Work, read from the attestation's receipt, to this promise's requirement.
 */
const linkedWorkCalls =
  (qa: QaCase, ctx: LocalContext, id: bigint, index: number) => async (data: Hex) => {
    if (qa.broadcasts.length === 0) return workAttest(ctx.garden, data);
    if (qa.broadcasts.length !== 1) return false;
    const { uid } = await event(qa.broadcasts[0] as Hex, eas, ctx.gardener, "Attested");
    return linksWork(id, uid as Hex, index, data);
  };

/**
 * From the promise's Link Work, starts a new Work for the requirement and fills its Learning
 * Reflection details, ending on the review with Upload Work.
 */
async function newLinkedWork(app: Page, ctx: LocalContext, id: bigint, notes: string) {
  await openPromise(app, ctx, id);
  await actButton(app, "linkWork").click({ timeout: 45_000 });
  const sheet = app.getByRole("dialog", { name: "Link Work to This Promise" });
  await expect(sheet).toBeVisible();
  await sheet
    .getByRole("button", { name: /^Submit work for requirement/ })
    .first()
    .click();
  await expect(app).toHaveURL(
    (url) => url.pathname === "/home/garden" && url.searchParams.has("linkCommitmentId")
  );
  await skipTermsNotice(app);
  // The requirement names the action; Learning Reflection asks for no photo.
  await app.getByRole("button", { name: /^details$/i }).click({ timeout: 45_000 });
  await app.getByLabel(/time spent/i).fill("1");
  await app.getByLabel(/key insights/i).click();
  await app.getByRole("option", { name: "1", exact: true }).click();
  await app.getByRole("button", { name: /^what worked well$/i }).click();
  await app.getByRole("button", { name: /^no change needed$/i }).click();
  await app.locator("textarea").last().fill(notes);
  await app.getByRole("button", { name: /^review work$/i }).click();
  await expect(app.getByText(notes)).toBeVisible();
  const upload = app.getByRole("button", { name: /^upload work$/i });
  await expect(upload).toBeEnabled();
  return upload;
}

/** The queued link above the promise's status band. */
const queuedLink = (app: Page) =>
  app.locator('[data-component="QueuedActRow"][data-kind="workLink"]');

/** Presses the queued link's own send, when the App offers it, so a wallet session sends it. */
async function sendQueuedLink(app: Page) {
  const notice = app.locator('[role="status"], [role="alert"]').filter({ has: queuedLink(app) });
  const send = notice.getByRole("button", { name: "Send work link", exact: true });
  if (await send.isVisible().catch(() => false)) await send.click();
}

/** PWA-134 up to the queue: the connection unconfirmed, Upload Work saves both on the device. */
async function queueWhileUnconfirmed(qa: QaCase, app: Page, ctx: LocalContext, notes: string) {
  const { id, index } = await keptGardenWork(app, ctx, 1);
  const upload = await newLinkedWork(app, ctx, id, notes);
  await app.route("**/connectivity-check.txt*", (route) => route.abort());
  await upload.click();
  const rules = app.getByRole("dialog").filter({ hasText: "Before You Share" });
  if (await rules.isVisible({ timeout: 10_000 }).catch(() => false)) {
    if (!qa.acceptsUploadTerms()) {
      await rules.getByRole("button", { name: /^cancel$/i }).click();
      blocked(
        "The App asks for its upload rules before it queues the Work; this run may not accept them."
      );
    }
    await passUploadTerms(app, qa);
  }
  await expect(
    app.getByText(/saved (in the upload queue|on this device)/i).first(),
    "the App says the Work is saved on this device, not submitted"
  ).toBeVisible({ timeout: 60_000 });
  await expect(app.getByText(/^Work submitted/)).toHaveCount(0);
  await openPromise(app, ctx, id);
  await expect(queuedLink(app)).toBeVisible({ timeout: 60_000 });
  await expect(app.getByText("Linking work to this promise", { exact: true })).toBeVisible();
  return { id, index };
}

/** Approves this job's Work in the Hub as the QA steward, under the approval, and returns its id. */
async function approveInHub(qa: QaCase, notes: string): Promise<string> {
  const hub = await qa.openHub("/");
  await signInHub(hub);
  const detail = hub.getByRole("dialog").filter({ hasText: "Steward Review" });
  let found = false;
  for (let attempt = 0; attempt < 6 && !found; attempt++) {
    await hub.goto(new URL("/review/work", profile.hubOrigin).href);
    await hub.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
    await skipTermsNotice(hub);
    const rows = hub
      .locator("section.review-results-shell")
      .locator("button, a")
      .filter({ hasText: /pending/i });
    await rows
      .first()
      .waitFor({ timeout: 30_000 })
      .catch(() => undefined);
    for (let i = 0; i < Math.min(await rows.count(), 8) && !found; i++) {
      await rows.nth(i).click();
      await expect(detail).toBeVisible({ timeout: 30_000 });
      found = await detail.getByText(notes).isVisible();
      if (!found) {
        await hub.getByTestId("admin-dialog-close").click();
        await expect(detail).toBeHidden({ timeout: 10_000 });
      }
    }
    if (!found) await hub.waitForTimeout(20_000);
  }
  if (!found) blocked("This job's Work is not waiting for review yet.");
  const workId = new URL(hub.url()).pathname.match(/\/review\/work\/(0x[0-9a-fA-F]{64})/)?.[1];
  if (!workId)
    throw new Error(`The work detail's address names no work: ${new URL(hub.url()).pathname}`);
  await detail.getByRole("radio", { name: /^medium confidence$/i }).click();
  await detail.locator("textarea").first().fill(`${notes}: approved`);
  const garden = profile.gardenAddress;
  if (!garden) blocked("Needs the designated QA garden.");
  await qa.authorizeWrite(hub, garden, {
    requests: [],
    contracts: [eas],
    calldata: [workId.slice(2).toLowerCase()],
  });
  await detail.getByRole("button", { name: /^approve$/i }).click();
  await expect.poll(() => qa.broadcasts.length, { timeout: 180_000 }).toBe(1);
  await qa.confirmBroadcasts();
  return workId;
}

/** The promise's progress row for a requirement, read until it shows `done` of its count. */
async function rowReads(app: Page, ctx: LocalContext, id: bigint, done: number, of: number) {
  await expect
    .poll(
      async () => {
        await openPromise(app, ctx, id);
        const progress = app.locator('[data-component="CommitmentProgress"]');
        return (await progress.textContent()) ?? "";
      },
      { message: `the row reads ${done} of ${of}`, intervals: [15_000], timeout: 300_000 }
    )
    .toContain(`${done} of ${of}`);
}

test.describe("Linked Work previews", () => {
  test.use({ identity: "gardener" });

  test("QA-LINKED-WORK-QUEUED Submit linked Work while the connection is unconfirmed and read that it waits", async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    const app = await openWatchedApp(qa);
    await queueWhileUnconfirmed(qa, app, ctx, "SYNTHETIC QA ONLY: read-only linked Work preview");
    expect(qa.broadcasts).toEqual([]);
  });

  test("QA-REQUIREMENT-ROWS Read a two-Work requirement's row and the rows note", async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    const app = await openWatchedApp(qa);
    const { id, requirement } = await keptGardenWork(app, ctx, 2);
    await openPromise(app, ctx, id);
    const progress = app.locator('[data-component="CommitmentProgress"]');
    await expect(progress).toContainText(
      `${requirement.approvedCount} of ${requirement.requiredCount}`
    );
    await expect(progress).toContainText(
      "Each row counts on its own. Rows are never added together, because they count different things."
    );
    expect(qa.broadcasts).toEqual([]);
  });
});

/** This job's fixture request, from the steward's creation receipt in the claim ledger. */
async function jobFixture(caseId: string, ctx: LocalContext): Promise<bigint> {
  const [hash] = hashes(caseId, ctx.garden, ctx.creator);
  if (!hash) blocked(`Needs this job's ${caseId} request, placed by the steward first.`);
  const created = await event(hash, moduleAddress, ctx.creator, "CommitmentCreated");
  return created.commitmentId as bigint;
}

/** PWA-119, as the gardener: submit and link round `round`'s Work toward the two-Work requirement. */
async function submitRound(qa: QaCase, round: 1 | 2) {
  if (!job) blocked("Needs the private QA job identifier for this Work's marker.");
  const ctx = await memberContext({ seat: false });
  const app = await openWatchedApp(qa, ["pass", "pass"]);
  const { id, index, requirement } = await keptGardenWork(app, ctx, 2);
  if (requirement.approvedCount !== round - 1)
    blocked(
      `Needs the requirement at ${round - 1} of ${requirement.requiredCount} for round ${round}.`
    );
  await qa.authorizeWrite(app, ctx.garden, {
    requests: UPLOADS,
    contracts: [eas, moduleAddress],
    acceptsCall: linkedWorkCalls(qa, ctx, id, index),
  });
  const upload = await newLinkedWork(app, ctx, id, marker(`PWA-119 Work ${round}`));
  await upload.click();
  await passUploadTerms(app, qa);
  await expect
    .poll(
      async () => {
        if (qa.broadcasts.length < 1) return qa.broadcasts.length;
        await openPromise(app, ctx, id);
        await sendQueuedLink(app);
        return qa.broadcasts.length;
      },
      { message: "the Work and its link were sent", intervals: [20_000], timeout: 15 * 60_000 }
    )
    .toBe(2);
  await qa.confirmBroadcasts();
  await expect(app.getByText("Linked · waiting for approval", { exact: true }).first()).toBeVisible(
    {
      timeout: 120_000,
    }
  );
  await rowReads(app, ctx, id, round - 1, requirement.requiredCount);
}

/** PWA-119, as the steward: approve round `round`'s Work in the Hub and read the promise's row. */
async function approveRound(qa: QaCase, round: 1 | 2) {
  if (!job) blocked("Needs the private QA job identifier for this Work's marker.");
  const ctx = await memberContext({ seat: false });
  await approveInHub(qa, marker(`PWA-119 Work ${round}`));
  // The promise as the App shows it: the row counts each approved Work on its own.
  const app = await openWatchedApp(qa);
  const { id, requirement } = await keptGardenWork(app, ctx, 2, true);
  await rowReads(app, ctx, id, round, requirement.requiredCount);
  if (round === 1) {
    expect((await readPromise(id)).state, "still in progress").toBe(STATE.accepted);
  } else {
    expect((await readPromise(id)).state, "ready for its confirmer").toBe(STATE.ready);
    await expect(app.getByText("Counted toward this promise", { exact: true })).toHaveCount(2);
  }
}

test.describe("Fixture take-ups", () => {
  test.use({ identity: "gardener", writes: true });

  for (const [caseId, needs] of [
    ["QA-FIXTURE-LINKED-WORK", 1],
    ["QA-FIXTURE-TWO-WORKS", 2],
  ] as const)
    test(`${caseId} Take up this job's request as the gardener`, async ({ qa }) => {
      const ctx = await memberContext();
      const id = await jobFixture(caseId, ctx);
      const row = (await rpc.readContract({
        address: moduleAddress,
        abi,
        functionName: "getCommitment",
        args: [id],
      })) as { state: number; claimMode: number; requirements: Requirement[] };
      expect(row).toMatchObject({ state: STATE.requested, claimMode: 0 });
      expect(row.requirements.map((r) => r.requiredCount)).toEqual([needs]);
      const app = await openWatchedApp(qa, ["pass"]);
      const expected = call("claimCommitment", [id, 1, ctx.garden]);
      await qa.authorizeWrite(app, ctx.garden, {
        requests: [],
        contracts: [moduleAddress],
        acceptsCall: (data) => data === expected,
      });
      await openPromise(app, ctx, id);
      await actButton(app, "takeUp").click({ timeout: 45_000 });
      const review = app.getByRole("dialog", { name: "Review This Promise" });
      await review.getByRole("button", { name: "Confirm", exact: true }).click({ timeout: 30_000 });
      await expect
        .poll(() => qa.broadcasts.length, { message: "the take-up was sent", timeout: 180_000 })
        .toBe(1);
      await qa.confirmBroadcasts();
      expect(await readPromise(id)).toMatchObject({
        state: STATE.accepted,
        leadProvider: ctx.gardener,
      });
    });
});

test.describe("Linked Work, gardener", () => {
  test.use({ identity: "gardener", writes: true });

  test("PWA-134 A locally queued linked Work is described as saved until it is sent", async ({
    qa,
  }) => {
    if (!job) blocked("Needs the private QA job identifier for this Work's marker.");
    const ctx = await memberContext({ seat: false });
    const app = await openWatchedApp(qa, ["pass", "pass"]);
    const notes = marker("PWA-134");
    const { id, index } = await keptGardenWork(app, ctx, 1);
    await qa.authorizeWrite(app, ctx.garden, {
      requests: UPLOADS,
      contracts: [eas, moduleAddress],
      acceptsCall: linkedWorkCalls(qa, ctx, id, index),
    });
    await queueWhileUnconfirmed(qa, app, ctx, notes);
    expect(qa.broadcasts, "nothing sent while the connection is unconfirmed").toEqual([]);
    // The connection confirms: the Work sends, then its link once the Work is indexed.
    await app.unroute("**/connectivity-check.txt*");
    await expect
      .poll(
        async () => {
          await openPromise(app, ctx, id);
          await sendQueuedLink(app);
          return qa.broadcasts.length;
        },
        { message: "the Work and its link were sent", intervals: [20_000], timeout: 15 * 60_000 }
      )
      .toBe(2);
    await qa.confirmBroadcasts();
    await expect(queuedLink(app)).toHaveCount(0, { timeout: 120_000 });
    await expect(
      app.getByText("Linked · waiting for approval", { exact: true }).first()
    ).toBeVisible({
      timeout: 120_000,
    });
    expect((await readPromise(id)).state).toBe(STATE.accepted);
  });
});

// PWA-119 alternates between the gardener and the steward, one round of Work at a time.
for (const round of [1, 2] as const) {
  test.describe(`PWA-119 round ${round}, gardener`, () => {
    test.use({ identity: "gardener", writes: true });
    test(`PWA-119 Submit and link Work ${round} of 2 toward the requirement`, async ({ qa }) =>
      submitRound(qa, round));
  });
  test.describe(`PWA-119 round ${round}, steward`, () => {
    test.use({ identity: "steward", writes: true });
    test(`PWA-119 Approve linked Work ${round} of 2 and read the row`, async ({ qa }) =>
      approveRound(qa, round));
  });
}
