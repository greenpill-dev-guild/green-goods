// Lane B: the Hub's Work writes. A steward submits work for the garden from Review (ADM-030),
// rejects a submission with a reason (ADM-177), and stages several reviews to send under one
// signature (ADM-198). The existing synthetic beta Work stays Pending: a preview opens it only to
// read the reject dialog or to stage a review on this device, then backs out and removes what it
// staged. A write acts only on submissions this job made (PWA-077's marker), never on that item.
import type { Locator, Page } from "@playwright/test";
import { decodeFunctionData, formatEther, getAddress, parseAbi } from "viem";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { appears } from "./qa-app-promise";
import { holdSends, jobWork, rpc, UPLOAD_REQUESTS } from "./qa-hub-acts";
import { passUploadTerms } from "./qa-learning-reflection";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInApp,
  signInHub,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

const EAS = getAddress(deployment.eas.address);
const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
const MARKER = `SYNTHETIC QA ONLY: Jarvis automated QA, job ${job}`;
const easAbi = parseAbi([
  "function attest((bytes32 schema,(address recipient,uint64 expirationTime,bool revocable,bytes32 refUID,bytes data,uint256 value) data) request) payable returns (bytes32)",
  "function multiAttest((bytes32 schema,(address recipient,uint64 expirationTime,bool revocable,bytes32 refUID,bytes data,uint256 value)[] data)[] multiRequests) payable returns (bytes32[])",
]);

type Mode = "preview" | "write";

async function review(qa: QaCase) {
  if (!profile.gardenAddress) blocked("Needs the designated QA garden.");
  const garden = getAddress(profile.gardenAddress);
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  return { hub, garden };
}

const queueRows = (hub: Page) =>
  hub
    .locator("section.review-results-shell")
    .locator("button, a")
    .filter({ hasText: /pending/i });
const detail = (hub: Page) => hub.getByRole("dialog").filter({ hasText: "Steward Review" });

async function openQueue(hub: Page, garden: string) {
  await hub.goto(new URL(`/review/work?gardenId=${garden}`, profile.hubOrigin).href);
  await hub.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
}

/** Opens pending rows in turn until `wanted` says yes; returns the open detail or null. */
async function openPending(hub: Page, garden: string, wanted: (d: Locator) => Promise<boolean>) {
  await openQueue(hub, garden);
  const rows = queueRows(hub);
  await rows
    .first()
    .waitFor({ timeout: 30_000 })
    .catch(() => undefined);
  for (let i = 0; i < Math.min(await rows.count(), 8); i++) {
    await rows.nth(i).click();
    await expect(detail(hub)).toBeVisible({ timeout: 30_000 });
    if (await wanted(detail(hub))) return detail(hub);
    await hub.getByTestId("admin-dialog-close").click();
    await expect(detail(hub)).toBeHidden({ timeout: 10_000 });
  }
  return null;
}

/** Whether the open detail is this job's work: its notes carry the marker once they have drawn. */
const ours = (d: Locator) => appears(d.getByText(MARKER), 5_000);

/** Closes the work detail; it can redraw itself once a review is staged, so retry until it is gone. */
async function closeDetail(hub: Page) {
  await expect(async () => {
    if (await detail(hub).isVisible()) await hub.keyboard.press("Escape");
    await expect(detail(hub)).toBeHidden({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
}
const staged = (hub: Page, chip: string) =>
  hub.locator("section.review-results-shell").locator("button, a").filter({ hasText: chip });

/**
 * Opens the Work this job's QA-FIXTURE-PENDING-WORK submitted, found through its receipt, once the
 * Hub's index shows it pending: a Work submitted moments earlier can take minutes to reach Review.
 * The existing synthetic Work is never opened here.
 */
async function openJobWork(hub: Page, garden: string) {
  const gardener = identityAddress("gardener");
  if (!gardener) return blocked("Needs the QA gardener, who submitted this job's Work.");
  const work = await jobWork("QA-FIXTURE-PENDING-WORK", getAddress(gardener));
  await expect(async () => {
    await hub.goto(new URL(`/review/work/${work}?gardenId=${garden}`, profile.hubOrigin).href);
    await expect(detail(hub).getByText(MARKER)).toBeVisible({ timeout: 20_000 });
  }).toPass({ timeout: 240_000, intervals: [10_000] });
  return detail(hub);
}

/**
 * Reopens a rejected Work and reads its Review Summary: the decision and the reason the gardener
 * reads (ReviewSummary in packages/hub/src/views/Garden/WorkDetail/helpers.tsx). The Hub closes a
 * Work's detail once a review is sent, and the summary shows once the indexer has the decision, so
 * the Work is opened again until it does.
 */
async function expectRejected(hub: Page, garden: string, workId: string, reason: string) {
  const summary = hub.getByRole("dialog").filter({ hasText: "Review Summary" });
  await expect(async () => {
    await hub.goto(new URL(`/review/work/${workId}?gardenId=${garden}`, profile.hubOrigin).href);
    await expect(summary).toBeVisible({ timeout: 20_000 });
  }).toPass({ timeout: 180_000, intervals: [5_000] });
  await expect(summary).toContainText("Rejected");
  await expect(summary).toContainText("Feedback to the gardener");
  await expect(summary).toContainText(reason);
}

// ADM-030 ----------------------------------------------------------------------------------

async function submitWork(qa: QaCase, mode: Mode) {
  const { hub, garden } = await review(qa);
  await hub.goto(
    new URL(`/review/work?gardenId=${garden}&item=submit-work`, profile.hubOrigin).href
  );
  const dialog = hub.getByRole("dialog", { name: "Submit Work" });
  await expect(dialog).toBeVisible({ timeout: 45_000 });
  const next = () => dialog.getByRole("button", { name: "Next", exact: true }).click();
  const actions = dialog.getByRole("listbox", { name: "Action" });
  await expect(actions).toBeVisible({ timeout: 30_000 });
  const reflection = actions.getByRole("option", { name: /Learning Reflection/ });
  await ((await reflection.count())
    ? reflection.first()
    : actions.getByRole("option").first()
  ).click();
  await next();
  await next();
  const hours = dialog
    .getByRole("spinbutton", { name: "Time Spent (hours)" })
    .or(dialog.getByRole("textbox", { name: "Time Spent (hours)" }));
  await expect(hours.first()).toBeVisible();
  await hours.first().fill("1");
  // The Learning Reflection's own questions, answered as PWA-077 answers them in the App.
  const insights = dialog.getByRole("combobox", { name: "Key Insights" });
  if (await insights.count()) {
    await insights.selectOption("1");
    await dialog.getByRole("button", { name: "What worked well", exact: true }).click();
    await dialog.getByRole("button", { name: "No change needed", exact: true }).click();
  }
  await dialog.getByRole("textbox", { name: "Feedback" }).fill(MARKER);
  for (const field of await dialog
    .locator("textarea:visible, input[type=text]:not([inputmode=decimal]):visible")
    .all())
    if (!(await field.inputValue())) await field.fill(MARKER);
  await next();
  const reviewStep = dialog.getByRole("button", { name: "Edit Media" });
  await expect(reviewStep).toBeVisible({ timeout: 15_000 });
  // Each section's Edit returns to its own step.
  const jumps: [string, Locator][] = [
    ["Edit Action", actions],
    ["Edit Media", dialog.getByText("Media", { exact: true }).first()],
    ["Edit Time & notes", hours.first()],
  ];
  for (const [name, shown] of jumps) {
    await dialog.getByRole("button", { name, exact: true }).click();
    await expect(shown).toBeVisible();
    for (let i = 0; i < 3 && !(await reviewStep.isVisible()); i++) await next();
    await expect(reviewStep).toBeVisible();
  }
  const submit = dialog.getByRole("button", { name: "Submit Work", exact: true });
  // Offline, the Hub sends nothing and says so; it does not queue a Hub submission.
  await hub.context().setOffline(true);
  await submit.click();
  await expect(hub.getByText("You're offline", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(
    hub.getByText("Reconnect to the internet before submitting work.", { exact: true })
  ).toBeVisible();
  await hub.context().setOffline(false);
  if (mode === "preview") return;
  await qa.authorizeWrite(hub, garden, {
    contracts: [EAS],
    requests: UPLOAD_REQUESTS,
    calldata: [garden.slice(2).toLowerCase()],
  });
  await submit.click();
  await passUploadTerms(hub, qa);
  await expect(dialog.getByText("Work submitted successfully")).toBeVisible({ timeout: 180_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  return blocked(
    "Four steps, Edit jumps and the online submission verified. Catalog decision: it expects an offline submission to queue, and the Hub refuses offline submission by design (useSubmitWorkController allowOfflineQueue: false) with a reconnect toast."
  );
}

// ADM-177 ----------------------------------------------------------------------------------

async function rejectWork(qa: QaCase, mode: Mode) {
  const { hub, garden } = await review(qa);
  const open =
    mode === "write"
      ? await openJobWork(hub, garden)
      : await openPending(hub, garden, async () => true);
  if (!open)
    return blocked(
      "Needs a pending submission in the designated garden to read the Reject Work dialog."
    );
  const note = "QA reject note " + job.slice(-8);
  await open.locator("#feedback").fill(note);
  await open.locator('[data-action="reject"]').click();
  const dialog = hub.getByRole("dialog", { name: "Reject Work" });
  await expect(dialog).toContainText("The gardener sees your reason.");
  const reason = dialog.getByRole("textbox", { name: /Why are you rejecting this\?/ });
  await expect(reason).toHaveValue(note);
  const confirm = dialog.getByRole("button", { name: "Reject Work", exact: true });
  await reason.fill("");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Details are missing", exact: true }).click();
  await expect(confirm).toBeEnabled();
  if (mode === "preview") {
    // Never sent: the existing synthetic Work stays Pending.
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
    return;
  }
  const workId = new URL(hub.url()).pathname.match(/\/review\/work\/(0x[0-9a-fA-F]{64})/)?.[1];
  if (!workId) throw new Error("The work detail's address names no work");
  await qa.authorizeWrite(hub, garden, {
    contracts: [EAS],
    requests: [],
    calldata: [workId.slice(2).toLowerCase()],
  });
  await confirm.click();
  await expect(dialog).toBeHidden({ timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  await expectRejected(hub, garden, workId, "Details are missing");
  // The gardener's side, the reason as Review feedback in the App, is ADM-177's next step.
}

/**
 * ADM-177's second step: the gardener reads the steward's reason as Review feedback on the
 * rejected Work's page in the App (WorkViewSection), once the App's reads show the decision. The
 * Work is this job's QA-FIXTURE-PENDING-WORK, found through its receipt. Nothing is signed.
 */
async function readRejection(qa: QaCase) {
  if (!profile.gardenAddress) blocked("Needs the designated QA garden.");
  const garden = getAddress(profile.gardenAddress);
  const gardener = identityAddress("gardener");
  if (!gardener) return blocked("Needs the QA gardener, who submitted this job's Work.");
  const work = await jobWork("QA-FIXTURE-PENDING-WORK", getAddress(gardener));
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  const feedback = app.getByText("Review feedback", { exact: true });
  await expect(async () => {
    await app.goto(new URL(`/home/${garden}/work/${work}`, profile.appOrigin).href);
    await expect(feedback).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 240_000, intervals: [10_000] });
  // The App's words for a rejected Work to the gardener who sent it (app.home.work.notApproved).
  await expect(app.getByText("Not yet approved", { exact: true }).first()).toBeVisible();
  await expect(app.getByText("Details are missing", { exact: true }).first()).toBeVisible();
}

// ADM-198 ----------------------------------------------------------------------------------

const STAGED_NOTE = "It goes out when you send your batch from Review.";

/**
 * What a send's failure says when its account cannot pay the gas: the node's words, or viem's
 * (InsufficientFundsError), as the QA wallet passes them on.
 */
const CANNOT_PAY_GAS = /insufficient funds|exceeds the balance of the account/i;

/**
 * Stages an approval. The detail can close itself once the review is staged; then the staged
 * row is opened again to read its note.
 */
async function stageApproval(hub: Page, open: Locator) {
  await open.getByRole("radio", { name: /^medium confidence$/i }).click();
  await open.getByRole("button", { name: "Add to Batch", exact: true }).click();
  const note = detail(hub).getByText(STAGED_NOTE);
  const shown = await note
    .waitFor({ timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (shown) return;
  await closeDetail(hub);
  await staged(hub, "To approve").first().click();
  await expect(note).toBeVisible({ timeout: 15_000 });
}

async function batchReviews(qa: QaCase, mode: Mode) {
  const { hub, garden } = await review(qa);
  const bar = hub.getByRole("region", { name: "Reviews waiting to send" });
  if (mode === "preview") {
    const open = await openPending(hub, garden, async () => true);
    if (!open) return blocked("Needs a pending submission in the designated garden.");
    const add = open.getByRole("button", { name: "Add to Batch", exact: true });
    if (!(await add.count()))
      return blocked("Add to Batch is not offered on this release for the QA wallet's rail.");
    await stageApproval(hub, open);
    await closeDetail(hub);
    await expect(staged(hub, "To approve").first()).toBeVisible({ timeout: 15_000 });
    await expect(bar).toContainText("1 approval");
    await expect(bar).toContainText(/1 signature/);
    await expect(bar.getByRole("button", { name: "Send 1", exact: true })).toBeVisible();
    await hub.reload();
    await expect(bar, "staged reviews survive a reload").toContainText("1 approval", {
      timeout: 30_000,
    });
    // Remove what this preview staged; nothing was sent.
    await staged(hub, "To approve").first().click();
    await detail(hub).getByRole("button", { name: "Remove from Batch", exact: true }).click();
    await closeDetail(hub);
    await expect(bar).toHaveCount(0, { timeout: 15_000 });
    return blocked(
      "Staging verified on one pending submission. Sending three needs three pending submissions from this job (PWA-077 three times) and Afo's scope for one EAS multiAttest."
    );
  }
  const stagedPaths: string[] = [];
  for (const decision of ["approve", "approve", "reject"] as const) {
    const open = await openPending(
      hub,
      garden,
      async (d) => (await ours(d)) && !stagedPaths.includes(new URL(hub.url()).pathname)
    );
    if (!open)
      return blocked("Needs three pending submissions from this job (PWA-077 three times).");
    stagedPaths.push(new URL(hub.url()).pathname);
    if (decision === "approve") await stageApproval(hub, open);
    else {
      await open.locator('[data-action="reject"]').click();
      const dialog = hub.getByRole("dialog", { name: "Reject Work" });
      await dialog.getByRole("button", { name: "Details are missing", exact: true }).click();
      await dialog.getByRole("button", { name: "Add to Batch", exact: true }).click();
    }
    await closeDetail(hub);
  }
  await openQueue(hub, garden);
  await expect(bar).toContainText("2 approvals");
  await expect(bar).toContainText("1 rejection");
  await hub.reload();
  await expect(bar).toContainText("2 approvals", { timeout: 30_000 });
  const works = stagedPaths.map((path) => path.split("/").pop()!.slice(2).toLowerCase());
  await qa.authorizeWrite(hub, garden, {
    contracts: [EAS],
    requests: [],
    acceptsCall: (data) => {
      const call = decodeFunctionData({ abi: easAbi, data });
      return (
        qa.broadcasts.length === 0 &&
        call.functionName === "multiAttest" &&
        works.every((w) => data.toLowerCase().includes(w))
      );
    },
  });
  // Held in the page and then released, so what the QA wallet answers a failed send can be read.
  const sends = await holdSends(hub);
  await bar.getByRole("button", { name: "Send 3", exact: true }).click();
  await sends.waitForAsk();
  await sends.release();
  const sent = hub.getByText("3 reviews sent");
  // A send whose outcome the Hub cannot read holds the reviews instead (app.work.batch.hold.title),
  // as it does when the wallet fails without saying whether anything went out.
  const unconfirmed = hub.getByText("We couldn’t confirm your last reviews.");
  await expect(sent.or(unconfirmed).first()).toBeVisible({ timeout: 180_000 });
  if (await unconfirmed.isVisible()) {
    const answers = await sends.failures();
    if (qa.broadcasts.length === 0 && answers.some((answer) => CANNOT_PAY_GAS.test(answer))) {
      const steward = getAddress(identityAddress("steward")!);
      const balance = formatEther(await rpc.getBalance({ address: steward }));
      return blocked(
        `The steward's QA wallet holds ${balance} ETH, too little for the batch's gas: the QA signer could not pay it and sent nothing. Top the wallet up, then rerun with a fresh QA-FIXTURE-PENDING-WORKS.`
      );
    }
    throw new Error(
      `The Hub could not confirm the batch. The QA signer broadcast ${qa.broadcasts.length} transaction(s), and the wallet answered: ${answers.map((answer) => answer.replace(/0x[0-9a-fA-F]{40}/g, "<address>")).join(" | ") || "nothing"}.`
    );
  }
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
}

test.use({ identity: "steward" });

test.describe("Hub Work previews", () => {
  test("QA-SUBMIT-WORK Walk the four steps, use each Edit jump and read the offline answer", async ({
    qa,
  }) => submitWork(qa, "preview"));
  test("QA-REJECT-WORK Read the Reject Work dialog and back out without sending", async ({ qa }) =>
    rejectWork(qa, "preview"));
  test("QA-REVIEW-BATCH Stage one review, read the batch bar across a reload, then remove it", async ({
    qa,
  }) => batchReviews(qa, "preview"));
});

test.describe("Hub Work writes", () => {
  test.use({ writes: true });
  test("ADM-030 Admin submit-work wizard with review-step edit jumps and offline queueing", async ({
    qa,
  }) => submitWork(qa, "write"));
  test("ADM-177 Rejecting work asks for a reason and sends it as the gardener's feedback", async ({
    qa,
  }) => rejectWork(qa, "write"));
  test("ADM-198 Stage several reviews with Add to Batch and send them from Review under one signature", async ({
    qa,
  }) => batchReviews(qa, "write"));
});

test.describe("ADM-177 the gardener reads the reason", () => {
  test.use({ identity: "gardener" });
  test("ADM-177 The gardener reads the rejection's reason as Review feedback in the App", async ({
    qa,
  }) => readRejection(qa));
});
