// Lane A App cases about Work linked to a garden-work promise the QA gardener keeps in the test
// garden (QA catalog PWA-134 and PWA-119), each with a synthetic Learning Reflection.
// - PWA-134 submits the Work from the promise's Link Work while the App cannot confirm its
//   connection: the Work and its link wait on the device, and nothing is sent. QA-CONNECTION-
//   UNCONFIRMED shows that hold read-only, and QA-LINKED-WORK-QUEUED goes as far as the upload
//   rules. The catalog case then lets the connection through and sends the saved Work from Your
//   Work › Pending, and its link follows, under Afo's approval (tests/production-qa/qa-test.ts): the
//   Work's uploads, one EAS attest of the work schema and one CommitmentPoolingModule.linkWork.
// - PWA-119 fills a requirement that needs two approved Works, one round at a time: the gardener
//   submits and links a Work, then the QA steward approves it in the Hub, and the promise's row reads
//   1 of 2, then 2 of 2 with the band waiting for its confirmer. Its read-only preview
//   (QA-REQUIREMENT-ROWS) reads the rows. Each round is two catalog steps under the approval.
// Both need a fixture first: an in-progress garden-work promise the QA gardener provides or helps
// with, whose requirement is the Learning Reflection action and is not yet met (two Works for
// PWA-119), with room for another linked Work. The steward's steps take the round's Work from the
// chain, so a rerun in a later job approves only what is still waiting. Works and approvals are
// permanent EAS records.
import type { Locator, Page, Route } from "@playwright/test";
import { decodeFunctionData, getAddress, type Hex } from "viem";
import {
  actButton,
  appears,
  call,
  expectPrompts,
  isContributor,
  jobFixture,
  memberContext,
  moduleAddress,
  openPromise,
  openWatchedApp,
  poolPromises,
  readPromise,
  STATE,
  watchIndexer,
  type LocalContext,
} from "./qa-app-promise";
import { abi, rpc } from "./qa-local-commitment";
import { activeInjection } from "../fixtures/qa-injection";
import { queuedWork, seedDevice } from "../fixtures/qa-injection-device";
import { passUploadTerms, UPLOADS } from "./qa-learning-reflection";
import { attestationAbi, eas, event, hashes, schemas } from "./qa-request-journey";
import {
  blocked,
  expect,
  profile,
  signInApp,
  signInHub,
  skipTermsNotice,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";
import { releaseHeld, watchWalletPrompts } from "./qa-wallet-prompt";

const job = process.env.GREEN_GOODS_QA_JOB;
/** The App's own connection check (CONNECTIVITY_CHECK_PATH in packages/shared). */
const CONNECTIVITY_CHECK = "**/connectivity-check.txt*";
const marker = (step: string) => `SYNTHETIC QA ONLY: ${step} Jarvis automated QA, job ${job}`;

interface Requirement {
  actionUID: bigint;
  requiredCount: number;
  approvedCount: number;
}

/** The Works linked to a promise so far, approved or not, in the order they were linked. */
const linkedWorks = (id: bigint) =>
  rpc.readContract({
    address: moduleAddress,
    abi,
    functionName: "getLinkedWorkUIDs",
    args: [id],
  }) as Promise<Hex[]>;

/**
 * Which kept promise a step wants: "link" one whose requirement still has room for another linked
 * Work (a write that links one), "open" one still short of its approved count however many Works
 * wait on it (a read), or "settled", which also takes one the requirement already filled.
 */
type Kept = "link" | "open" | "settled";

/**
 * The oldest garden-work promise in the test garden that the QA gardener provides or helps with,
 * with a requirement of exactly `needs` approved Works, as `kept` says.
 */
async function keptGardenWork(app: Page, ctx: LocalContext, needs: number, kept: Kept = "link") {
  const settled = kept === "settled";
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
    if (index < 0) continue;
    // A Work already linked for every count, waiting for review, leaves no room for another.
    if (kept === "link" && (await linkedWorks(id)).length >= row.requirements[index].requiredCount)
      continue;
    return { id, index, requirement: row.requirements[index] };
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

/**
 * Makes the App unable to confirm its connection, as a connection that answers nothing does, until
 * the returned function lifts it. The App confirms by fetching its own /connectivity-check.txt,
 * which its service worker answers, so only the browser context's route sees that request: a
 * page's route never does (in Chromium, service worker requests reach context routes only). A
 * dropped and restored connection makes the App check at once; with its check refused, it reads the
 * connection as unstable and says so, and every send that needs a confirmed connection waits.
 */
async function holdConnectionUnconfirmed(app: Page) {
  const context = app.context();
  let refused = 0;
  const refuse = (route: Route) => {
    refused++;
    return route.abort();
  };
  await context.route(CONNECTIVITY_CHECK, refuse);
  await context.setOffline(true);
  await context.setOffline(false);
  await expect
    .poll(() => refused, { message: "the App checked its connection and the check was refused" })
    .toBeGreaterThan(0);
  await expect(
    app.getByText("Connection unstable", { exact: true }).first(),
    "the App reads its connection as unstable"
  ).toBeVisible({ timeout: 30_000 });
  return { refused: () => refused, lift: () => context.unroute(CONNECTIVITY_CHECK, refuse) };
}

/**
 * PWA-134 up to the queue: with the connection unconfirmed, Upload Work checks it, cannot confirm
 * it, and saves the Work and its link on the device. Returns how to lift the hold.
 */
async function queueWhileUnconfirmed(
  qa: QaCase,
  app: Page,
  ctx: LocalContext,
  notes: string,
  kept: Kept
) {
  const { id, index } = await keptGardenWork(app, ctx, 1, kept);
  const upload = await newLinkedWork(app, ctx, id, notes);
  const hold = await holdConnectionUnconfirmed(app);
  await expect(upload).toBeEnabled({ timeout: 30_000 });
  const before = hold.refused();
  await upload.click();
  const rules = app.getByRole("dialog").filter({ hasText: "Before You Share" });
  if (await appears(rules, 10_000)) {
    if (!qa.acceptsUploadTerms()) {
      await rules.getByRole("button", { name: /^cancel$/i }).click();
      await hold.lift();
      blocked(
        "The App asks for its upload rules before it queues the Work; this run may not accept them."
      );
    }
    await passUploadTerms(app, qa);
  }
  await expect
    .poll(() => hold.refused() > before, {
      message: "Upload Work checked the connection and could not confirm it",
      timeout: 30_000,
    })
    .toBe(true);
  await expect(
    app.getByText(/saved (in the upload queue|on this device)/i).first(),
    "the App says the Work is saved on this device, not submitted"
  ).toBeVisible({ timeout: 60_000 });
  await expect(app.getByText(/^Work submitted/)).toHaveCount(0);
  await openPromise(app, ctx, id);
  await expect(queuedLink(app)).toBeVisible({ timeout: 60_000 });
  await expect(app.getByText("Linking work to this promise", { exact: true })).toBeVisible();
  return { id, index, lift: hold.lift };
}

/**
 * Sends the Work saved on this device from Your Work › Pending, as a person does once the
 * connection is back: the App sends saved Work only when someone presses its send. The Work's page
 * holds one act in its footer (WorkUploadFooter.tsx). While the Work's uploads are prepared it
 * reads Preparing uploads… (work-prepare-now, Prepare now when nothing is preparing it); once
 * they are ready it reads Upload now (work-send-now), and only that press asks the wallet. Prepare
 * now and Try Again are pressed when offered, and the upload rules are accepted only when the
 * approval allows it; otherwise the press stops at them, with nothing uploaded or sent. Returns
 * the footer's acts in the order seen, and whether it stopped at the rules.
 */
async function sendSavedWork(qa: QaCase, app: Page, timeout = 6 * 60_000) {
  await app.goto(new URL("/home", profile.appOrigin).href);
  await app.getByTestId("work-dashboard-button").click({ timeout: 45_000 });
  const pending = app.getByRole("button", { name: /^pending/i });
  if (await appears(pending, 5_000)) await pending.click();
  // Work on this device lists before work already sent and in review.
  const card = app.getByTestId("pending-list").locator('[data-component="PendingCard"]').first();
  await expect(card, "the saved Work in Your Work › Pending").toBeVisible({ timeout: 60_000 });
  await card.click();
  const footer = app.getByTestId("work-upload-footer");
  await expect(footer, "the saved Work's page offers its acts").toBeVisible({ timeout: 60_000 });
  const send = footer.getByTestId("work-send-now");
  const prepare = footer.getByTestId("work-prepare-now");
  const again = footer.getByTestId("work-try-again");
  const rules = app.getByRole("dialog").filter({ hasText: "Before You Share" });
  const seen: string[] = [];
  const note = async (act: Locator) => {
    const label = (await act.innerText().catch(() => "")).trim();
    if (label && seen.at(-1) !== label) seen.push(label);
    return label;
  };
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await rules.isVisible()) {
      if (!qa.acceptsUploadTerms()) {
        await rules.getByRole("button", { name: /^cancel$/i }).click();
        await expect(rules).toBeHidden();
        return { seen, stoppedAtRules: true };
      }
      await passUploadTerms(app, qa);
    } else if (await send.isVisible()) {
      const label = await note(send);
      if (/^check again$/i.test(label))
        throw new Error("The saved Work already reads as sent, so there is nothing to upload");
      if (/^upload now$/i.test(label) && (await send.isEnabled())) {
        await send.click();
        return { seen, stoppedAtRules: false };
      }
    } else if (await prepare.isVisible()) {
      if (/^prepare now$/i.test(await note(prepare)) && (await prepare.isEnabled()))
        await prepare.click();
    } else if (await again.isVisible()) {
      await note(again);
      await again.click();
    }
    await app.waitForTimeout(5_000);
  }
  throw new Error(`The saved Work never offered Upload now; its footer read ${seen.join(" → ")}`);
}

/** The Hub's review dialog for one Work. */
const reviewDetail = (hub: Page) => hub.getByRole("dialog").filter({ hasText: "Steward Review" });

/**
 * Opens one Work's review in the Hub by its id, reloading until the Hub shows it with its notes,
 * as it does once the indexer has caught up with the Work.
 */
async function openReviewDetail(hub: Page, workId: Hex, notes: RegExp) {
  const detail = reviewDetail(hub);
  for (let look = 0; look < 10; look++) {
    await hub.goto(new URL(`/review/work/${workId}`, profile.hubOrigin).href);
    await skipTermsNotice(hub);
    if (await appears(detail.getByText(notes).first(), 30_000)) return detail;
    await hub.waitForTimeout(15_000);
  }
  return blocked("The Hub has not shown this Work for review yet.");
}

/**
 * Approves one linked Work in the Hub as the QA steward, under the approval. The Work is opened by
 * its id, so a rerun finds an earlier job's Work, and its page is reloaded until the Hub shows it
 * with its notes: once, round 2's Approve was pressed before the Hub had caught up, and nothing was
 * sent. The case sends at most once; a press that sends nothing is tried again after a reload,
 * unless the chain already shows the Work approved, and the Hub's own error is kept.
 */
async function approveInHub(
  qa: QaCase,
  workId: Hex,
  notes: RegExp,
  approved: () => Promise<boolean>
): Promise<void> {
  const garden = profile.gardenAddress;
  if (!garden) blocked("Needs the designated QA garden.");
  const hub = await qa.openHub("/");
  await signInHub(hub);
  const errors: string[] = [];
  hub.on("console", (message) => {
    if (message.type() === "error" && /approval/i.test(message.text()))
      errors.push(message.text().slice(0, 600));
  });
  const detail = reviewDetail(hub);
  await qa.authorizeWrite(hub, garden, {
    requests: [],
    contracts: [eas],
    calldata: [workId.slice(2).toLowerCase()],
    acceptsCall: () => qa.broadcasts.length === 0,
  });
  for (let press = 1; press <= 3; press++) {
    await openReviewDetail(hub, workId, notes);
    await detail.getByRole("radio", { name: /^medium confidence$/i }).click();
    await detail.locator("textarea").first().fill("SYNTHETIC QA ONLY: approved by the QA steward");
    await detail.getByRole("button", { name: /^approve$/i }).click();
    const sent = await expect
      .poll(() => qa.broadcasts.length, { timeout: 90_000 })
      .toBe(1)
      .then(
        () => true,
        () => false
      );
    if (sent) {
      await qa.confirmBroadcasts();
      return;
    }
    test.info().annotations.push({
      type: "approve sent nothing",
      description: `press ${press}: ${errors.at(-1) ?? "the Hub logged no approval error"}`,
    });
    if (qa.broadcasts.length || (await approved())) break;
  }
  if (qa.broadcasts.length) return qa.confirmBroadcasts();
  throw new Error(
    `The Hub sent no approval after three presses: ${errors.at(-1) ?? "it logged no approval error"}`
  );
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
    await queueWhileUnconfirmed(
      qa,
      app,
      ctx,
      "SYNTHETIC QA ONLY: read-only linked Work preview",
      "open"
    );
    expect(qa.broadcasts).toEqual([]);
  });

  test("QA-CONNECTION-UNCONFIRMED Hold the App's connection check, read Connection unstable, then let it recover", async ({
    qa,
  }) => {
    await memberContext({ seat: false });
    const app = await openWatchedApp(qa);
    await app.goto(new URL("/home", profile.appOrigin).href);
    const hold = await holdConnectionUnconfirmed(app);
    await hold.lift();
    // The App checks an unstable connection again on its own (every 30 seconds) and recovers.
    await expect(app.getByText("Connection unstable", { exact: true })).toHaveCount(0, {
      timeout: 90_000,
    });
    expect(qa.broadcasts).toEqual([]);
  });

  test("QA-SAVED-WORK-SEND Open a Work saved on this device from Your Work › Pending and press its send, as far as the upload rules", async ({
    qa,
  }) => {
    // A Work saved on this device exists only in a browser that saved it, so this reads one written
    // as the App stores it, with no upload consent; its send stops at the upload rules.
    if (!activeInjection())
      blocked(
        "Needs a Work saved on this device, written as injected state (GREEN_GOODS_QA_INJECT=1)."
      );
    const ctx = await memberContext({ seat: false });
    const app = await openWatchedApp(qa);
    await app.goto(new URL("/home", profile.appOrigin).href);
    if (!profile.chainId) blocked("Needs the run's chain.");
    await seedDevice(
      app,
      [
        queuedWork({
          account: ctx.gardener,
          chainId: profile.chainId,
          garden: ctx.garden,
          title: "SYNTHETIC QA ONLY: saved Work preview",
        }),
      ],
      "a Work saved on this device"
    );
    const sent = await sendSavedWork(qa, app, 3 * 60_000);
    test
      .info()
      .annotations.push({ type: "saved Work's footer", description: sent.seen.join(" → ") });
    expect(sent.stoppedAtRules, "the send asked for the upload rules before uploading").toBe(true);
    expect(qa.broadcasts).toEqual([]);
  });

  test("QA-REQUIREMENT-ROWS Read a two-Work requirement's row and the rows note", async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    const app = await openWatchedApp(qa);
    const { id, requirement } = await keptGardenWork(app, ctx, 2, "open");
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

/** PWA-119, as the gardener: submit and link round `round`'s Work toward the two-Work requirement. */
async function submitRound(qa: QaCase, round: 1 | 2) {
  if (!job) blocked("Needs the private QA job identifier for this Work's marker.");
  const ctx = await memberContext({ seat: false });
  const app = await openWatchedApp(qa, ["pass", "pass"]);
  const { id, index, requirement } = await twoWorkPromise(app, ctx, round, "link");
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

/**
 * The App signed in as the case's identity, for reading only. Unlike openWatchedApp it installs no
 * wallet-prompt answers: those cover the whole browser, and their empty plan declined the Hub's
 * approval in a later tab before it reached the QA wallet.
 */
async function signedInApp(qa: QaCase): Promise<Page> {
  watchIndexer(qa.browser.context);
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  return app;
}

/** This job's own QA-FIXTURE-TWO-WORKS promise, when the run keeps a ledger and placed one. */
async function ownTwoWorkPromise(ctx: LocalContext): Promise<bigint | undefined> {
  if (!job || !process.env.GREEN_GOODS_QA_LEDGER) return undefined;
  const [hash] = hashes("QA-FIXTURE-TWO-WORKS", ctx.garden, ctx.creator);
  if (!hash) return undefined;
  const created = await event(hash, moduleAddress, ctx.creator, "CommitmentCreated");
  return created.commitmentId as bigint;
}

type TwoWorkStep = "link" | "approve";

/**
 * The two-Work promise ready for `step` of round `round`, or undefined: the gardener links Work
 * `round` once exactly the rounds before it are linked and approved, and the steward approves Work
 * `round` once it is linked. This job's own QA-FIXTURE-TWO-WORKS promise is the only candidate when
 * there is one; otherwise (a rerun in a later job) the newest the QA gardener keeps comes first.
 */
async function findTwoWorkPromise(app: Page, ctx: LocalContext, round: 1 | 2, step: TwoWorkStep) {
  const own = await ownTwoWorkPromise(ctx);
  const candidates =
    own !== undefined
      ? [own]
      : (
          await poolPromises(app, ctx, "state:{_eq:ACCEPTED},commitmentType:{_eq:DOMAIN_IMPACT}")
        ).reverse();
  for (const id of candidates) {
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
    if (row.state !== STATE.accepted || (step === "link" && row.contributorsFrozen)) continue;
    if (getAddress(row.leadProvider) !== ctx.gardener && !(await isContributor(id, ctx.gardener)))
      continue;
    const index = row.requirements.findIndex((r) => r.requiredCount === 2);
    if (index < 0 || row.requirements[index].approvedCount !== round - 1) continue;
    const linked = await linkedWorks(id);
    if (step === "link" ? linked.length !== round - 1 : linked.length < round) continue;
    return { id, index, requirement: row.requirements[index], linked };
  }
  return undefined;
}

async function twoWorkPromise(app: Page, ctx: LocalContext, round: 1 | 2, step: TwoWorkStep) {
  return (
    (await findTwoWorkPromise(app, ctx, round, step)) ??
    blocked(
      step === "link"
        ? `Needs a two-Work promise the QA gardener keeps, ready for Work ${round} to be linked.`
        : `Needs a two-Work promise the QA gardener keeps whose Work ${round} is linked and waiting for approval.`
    )
  );
}

/** PWA-119, as the steward: approve round `round`'s Work in the Hub and read the promise's row. */
async function approveRound(qa: QaCase, round: 1 | 2) {
  const ctx = await memberContext({ seat: false });
  const app = await signedInApp(qa);
  const { id, requirement, linked } = await twoWorkPromise(app, ctx, round, "approve");
  const work = linked[round - 1];
  const approvedNow = async () =>
    (
      (await rpc.readContract({
        address: moduleAddress,
        abi,
        functionName: "getCommitment",
        args: [id],
      })) as { requirements: Requirement[] }
    ).requirements.some((r) => r.requiredCount === 2 && r.approvedCount >= round);
  await approveInHub(
    qa,
    work,
    new RegExp(`PWA-119 Work ${round} Jarvis automated QA`),
    approvedNow
  );
  // The promise as the App shows it: the row counts each approved Work on its own.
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
    // PWA-158's and PWA-160's own garden-work requests (CASE_FIXTURES in qa-app-promise.ts).
    ["QA-FIXTURE-WORK-REQUEST", 1],
    ["QA-FIXTURE-PENDING-LINK", 1],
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

test.describe("Linked Work review preview", () => {
  test.use({ identity: "steward" });

  test("QA-REVIEW-LINKED-WORK Press Approve on a two-Work promise's waiting Work, read the wallet ask for exactly that Work, and decline it", async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    const app = await signedInApp(qa);
    const round1 = await findTwoWorkPromise(app, ctx, 1, "approve");
    const round = round1 ? 1 : 2;
    const { linked } = round1 ?? (await twoWorkPromise(app, ctx, 2, "approve"));
    const work = linked[round - 1];
    // The ask is held at the wallet and then declined, so nothing is signed or sent.
    await watchWalletPrompts(qa.browser.context, ["hold"]);
    const hub = await qa.openHub("/");
    await signInHub(hub);
    const notes = new RegExp(`PWA-119 Work ${round} Jarvis automated QA`);
    const detail = await openReviewDetail(hub, work, notes);
    await detail.getByRole("radio", { name: /^medium confidence$/i }).click();
    await detail.locator("textarea").first().fill("SYNTHETIC QA ONLY: read-only approval preview");
    await detail.getByRole("button", { name: /^approve$/i }).click();
    const [ask] = await expectPrompts(hub, 1);
    expect(ask, "the Hub asks the wallet to attest at EAS, with no value").toMatchObject({
      to: eas,
      value: 0n,
      answer: "hold",
    });
    expect(ask.data.toLowerCase(), "the approval names this Work").toContain(
      work.slice(2).toLowerCase()
    );
    await releaseHeld(hub, "reject");
    expect(qa.broadcasts).toEqual([]);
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
    const { id, index } = await keptGardenWork(app, ctx, 1, "link");
    await qa.authorizeWrite(app, ctx.garden, {
      requests: UPLOADS,
      contracts: [eas, moduleAddress],
      acceptsCall: linkedWorkCalls(qa, ctx, id, index),
    });
    const { lift } = await queueWhileUnconfirmed(qa, app, ctx, notes, "link");
    expect(qa.broadcasts, "nothing sent while the connection is unconfirmed").toEqual([]);
    // The connection confirms; the saved Work sends when pressed, then its link once it is indexed.
    await lift();
    await expect(app.getByText("Connection unstable", { exact: true })).toHaveCount(0, {
      timeout: 90_000,
    });
    const sent = await sendSavedWork(qa, app);
    test
      .info()
      .annotations.push({ type: "saved Work's footer", description: sent.seen.join(" → ") });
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
