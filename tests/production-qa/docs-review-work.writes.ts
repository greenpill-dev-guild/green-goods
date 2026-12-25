// DOCS-021's decisions, sent: the Review Work guide's dashboard approval, its dashboard rejection
// and its phone approval (docs/docs/community/steward-guide/reviewing-work.mdx), each by the QA
// steward on its own Work that the QA gardener sent in the same job. docs-review-work.spec.ts walks
// the same screens with nothing sent; this file sends what the guide says to send and reads what
// it says shows afterwards.
//
// A write case's approval names one origin for the steward, so the dashboard decisions and the
// phone decision run in two jobs:
// - dashboard (Hub origin): QA-FIXTURE-DOCS-021-PAIR below sends two Learning Reflections carrying
//   the job's marker; the first is approved, the second rejected;
// - phone (App origin): QA-FIXTURE-PENDING-WORK (hub-0-fixtures.writes.ts) sends one, which is
//   approved.
// Each Work is found through this job's receipts in the claim ledger. A Work that already carries a
// decision is left alone and its step is Blocked: decisions are permanent.
//
// The guide's chat steps run in the Telegram bot; docs-review-work.spec.ts names them Blocked.
import type { Locator, Page } from "@playwright/test";
import { getAddress, type Address, type Hex } from "viem";
import { appears } from "./qa-app-promise";
import { passUploadTerms, prepareLearningReflection, UPLOADS } from "./qa-learning-reflection";
import { eas, event, hashes } from "./qa-request-journey";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  type QaCase,
  signInApp,
  signInHub,
  skipTermsWhenAsked,
  test,
} from "./qa-test";
import { untilIndexed } from "../fixtures/qa-write-safety";

const GUIDE = "/community/steward-guide/reviewing-work";
/** The dashboard job's two Works, sent by the fixture step below. */
const PAIR = "QA-FIXTURE-DOCS-021-PAIR";
/** The phone job's one Work, sent by hub-0-fixtures.writes.ts. */
const SINGLE = "QA-FIXTURE-PENDING-WORK";
const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
/** The marker the fixture's Works carry in their notes. */
const MARKER = `SYNTHETIC QA ONLY: Jarvis automated QA, job ${job}`;
const note = (what: string) => `SYNTHETIC QA ONLY: DOCS-021 ${what}, job ${job}`;

/** Lists the drift on the test and fails the case when there is any. */
function judge(drift: string[]): void {
  if (drift.length) test.info().annotations.push({ type: "drift", description: drift.join("; ") });
  expect(drift, `drift on ${GUIDE}`).toEqual([]);
}

function garden(): Address {
  if (!profile.gardenAddress) blocked("Needs the designated QA garden.");
  return getAddress(profile.gardenAddress);
}

/** The UID of the nth Work this job's `fixture` step sent, from the gardener's receipts. */
async function fixtureWork(fixture: typeof PAIR | typeof SINGLE, index: 0 | 1): Promise<Hex> {
  const gardener = identityAddress("gardener");
  if (!gardener) blocked("Needs the QA gardener, who sends the Work the steward decides.");
  const sent = hashes(fixture, garden(), getAddress(gardener));
  if (sent.length <= index)
    blocked(`Needs this job's ${fixture} step first: the QA gardener's pending Work to decide.`);
  const attested = await event(sent[index], eas, getAddress(gardener), "Attested");
  return attested.uid as Hex;
}

/** What a write case may send: one decision attestation about this Work, nothing uploaded. */
const decisionScope = (work: Hex) => ({
  requests: [],
  contracts: [eas],
  calldata: [work.slice(2).toLowerCase()],
});

// The dashboard ------------------------------------------------------------------------------

const detail = (hub: Page) => hub.getByRole("dialog").filter({ hasText: "Steward Review" });
const summary = (hub: Page) => hub.getByRole("dialog").filter({ hasText: "Review Summary" });

/**
 * The Work's page in the dashboard, with Steward Review open on it. A Work the gardener sent
 * moments earlier can take minutes to reach Review, so the page is reloaded until it does. A Work
 * that already shows a Review Summary has been decided, so its step is Blocked.
 */
async function openInHub(qa: QaCase, work: Hex): Promise<{ hub: Page; open: Locator }> {
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  await hub.goto(new URL(`/review/work/${work}?gardenId=${garden()}`, profile.hubOrigin).href);
  await untilIndexed(
    hub,
    async (page) =>
      expect(detail(page).getByText(MARKER).or(summary(page)).first()).toBeVisible({
        timeout: 15_000,
      }),
    { label: "this job's Work in the dashboard's Review" }
  );
  if (await summary(hub).isVisible())
    blocked("This job's Work already carries a decision; decisions are permanent.");
  return { hub, open: detail(hub) };
}

/** Reopens the Work until its Review Summary shows the decision. */
async function decidedInHub(hub: Page, work: Hex, decision: "Approved" | "Rejected") {
  await hub.goto(new URL(`/review/work/${work}?gardenId=${garden()}`, profile.hubOrigin).href);
  await untilIndexed(hub, async (page) => expect(summary(page)).toBeVisible({ timeout: 15_000 }), {
    label: `the ${decision.toLowerCase()} Work's Review Summary`,
  });
  await expect(summary(hub)).toContainText(decision);
  return summary(hub);
}

// The phone ----------------------------------------------------------------------------------

/** The Work's page in the App, once it offers the steward Approve and Reject. */
async function openInApp(qa: QaCase, work: Hex) {
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  await app.goto(new URL(`/home/${garden()}/work/${work}`, app.url()).href);
  const bar = app.getByTestId("work-approval-action-bar");
  const approved = app.getByText(/^(Approved|Rejected)$/).first();
  await untilIndexed(
    app,
    async () =>
      expect(
        bar.getByRole("button", { name: "Approve", exact: true }).or(approved).first()
      ).toBeVisible({
        timeout: 15_000,
      }),
    { label: "this job's Work on the steward's phone" }
  );
  if (!(await bar.isVisible()))
    blocked("This job's Work already carries a decision; decisions are permanent.");
  return { app, bar };
}

test.describe("Review Work fixture", () => {
  test.use({ identity: "gardener", writes: true });

  test(`${PAIR} Submit two Learning Reflections with the job's marker for DOCS-021's dashboard decisions`, async ({
    qa,
  }) => {
    test.setTimeout(600_000);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    await qa.authorizeWrite(app, garden(), {
      requests: UPLOADS,
      contracts: [eas],
      calldata: [garden().slice(2).toLowerCase()],
    });
    const upload = app.getByRole("button", { name: /^upload work$/i });
    for (const n of [1, 2]) {
      // Work for no promise: with promises in progress, Start asks which one first.
      await prepareLearningReflection(app, `${MARKER} DOCS-021 ${n}`, {
        beforeAction: async () => {
          const own = app.getByRole("button", { name: /^Log Work on Its Own/ });
          if (await appears(own, 5_000)) await own.click();
        },
      });
      await upload.click();
      await passUploadTerms(app, qa);
      await expect.poll(() => qa.broadcasts.length, { timeout: 180_000 }).toBe(n);
      await expect(upload).toBeHidden({ timeout: 60_000 });
    }
    await qa.confirmBroadcasts();
  });
});

test.describe("Review Work decisions, sent", () => {
  test.use({ identity: "steward", writes: true });

  test("DOCS-021 Review Work guide step sent: Approve in the dashboard with a confidence level and feedback, then Approval submitted and an Approved summary", async ({
    qa,
  }) => {
    test.setTimeout(600_000);
    const work = await fixtureWork(PAIR, 0);
    const { hub, open } = await openInHub(qa, work);
    const approve = open.locator('[data-action="approve"]');
    await expect(approve, "Approve waits for a confidence level").toBeDisabled();
    await open
      .getByRole("radiogroup", { name: "Confidence level" })
      .getByRole("radio", { name: "Medium confidence" })
      .click();
    await open.getByLabel(/^Feedback/).fill(note("approval"));
    await expect(approve).toBeEnabled();
    await qa.authorizeWrite(hub, garden(), decisionScope(work));
    await approve.click();
    await expect(hub.getByText("Approval submitted", { exact: true })).toBeVisible({
      timeout: 180_000,
    });
    expect(qa.broadcasts).toHaveLength(1);
    await qa.confirmBroadcasts();
    const decided = await decidedInHub(hub, work, "Approved");
    await expect(decided).toContainText(note("approval"));
  });

  test("DOCS-021 Review Work guide step sent: Reject Work in the dashboard with a reason, then Decision submitted and a Rejected summary", async ({
    qa,
  }) => {
    test.setTimeout(600_000);
    const work = await fixtureWork(PAIR, 1);
    const { hub, open } = await openInHub(qa, work);
    await open.getByRole("button", { name: "Reject", exact: true }).click();
    const dialog = hub.getByRole("dialog", { name: "Reject Work" });
    await expect(dialog).toBeVisible();
    const reason = dialog.getByLabel(/^Why are you rejecting this\?/);
    await reason.fill(note("rejection: details are missing"));
    const send = dialog.getByRole("button", { name: "Reject Work", exact: true });
    await expect(send).toBeEnabled();
    await qa.authorizeWrite(hub, garden(), decisionScope(work));
    await send.click();
    await expect(hub.getByText("Decision submitted", { exact: true })).toBeVisible({
      timeout: 180_000,
    });
    expect(qa.broadcasts).toHaveLength(1);
    await qa.confirmBroadcasts();
    const decided = await decidedInHub(hub, work, "Rejected");
    await expect(decided).toContainText(note("rejection: details are missing"));
  });

  test("DOCS-021 Review Work guide step sent: Approve on the phone, Submit from Add Feedback on Medium, then the work shows Approved with no buttons", async ({
    qa,
  }) => {
    test.setTimeout(600_000);
    const drift: string[] = [];
    const work = await fixtureWork(SINGLE, 0);
    const { app, bar } = await openInApp(qa, work);
    await bar.getByRole("button", { name: "Approve", exact: true }).click();
    const feedback = app.getByTestId("work-feedback-sheet");
    await expect(feedback.getByRole("heading", { name: "Add Feedback" })).toBeInViewport();
    await expect(
      feedback.getByRole("radio", { name: "Medium confidence" }),
      "Confidence starts on Medium"
    ).toHaveAttribute("aria-checked", "true");
    await feedback.locator("#approval-feedback-input").fill(note("phone approval"));
    await qa.authorizeWrite(app, garden(), decisionScope(work));
    await bar.getByRole("button", { name: "Submit", exact: true }).click();
    // The guide says the phone shows Work approved; the App's decision toasts are shared with the
    // dashboard (Approval submitted), so the words seen are recorded and compared.
    const message = app.getByText(/^(Work approved|Approval submitted)$/).first();
    await expect(message).toBeVisible({ timeout: 180_000 });
    const said = (await message.innerText()).trim();
    test.info().annotations.push({ type: "phone message", description: said });
    if (said !== "Work approved")
      drift.push(`${GUIDE}: after Submit the phone says "${said}", not "Work approved"`);
    expect(qa.broadcasts).toHaveLength(1);
    await qa.confirmBroadcasts();
    await untilIndexed(
      app,
      async (page) => {
        await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible({
          timeout: 15_000,
        });
        await expect(page.getByTestId("work-approval-action-bar")).toHaveCount(0);
      },
      { label: "the phone showing the Work Approved with no buttons" }
    );
    judge(drift);
  });
});
