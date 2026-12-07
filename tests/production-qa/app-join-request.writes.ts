// ADM-055 and PWA-054: a steward declines a garden membership request with a reason, and the
// applicant reads that reason in the App and asks again. One disposable request, labeled for this
// job, goes to the designated QA garden from the QA evaluator, the applicant, who is not a member
// and stays one throughout. The applicant asks from the App; a steward opens it in the Hub, where
// Decline waits for a reason; a second Hub page declines it first, so the first page's decline is
// reported as stale rather than sent twice. The applicant then reads the decline and its reason
// and asks again, which makes one new pending request, and withdraws it at the end so the next run
// starts clean. Every step is a signed request to the Agent's request service: nothing is broadcast
// and no role is assigned. Each step is its own test with its own identity, run in order in one
// job, and the writing steps run only after their read-only preview passed in the same job.
//
// A full run makes two creates from the applicant (its ask and its resubmission) against the
// Agent's 3 creates per account and garden in 24 hours (`join_request_create_account`,
// packages/agent/src/api/routes/garden-join-request-create.ts). That count includes the steward
// access requests ADM-203 makes from the same account, so a create past it stops Blocked with the
// time the window clears.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { getAddress, type Address } from "viem";
import type {
  GardenJoinRequestQueueItem,
  GardenJoinRequestSelfRecord,
} from "../../packages/shared/src/public-contracts/join-requests";
import { gatePreviewVerdict } from "../fixtures/qa-write-safety";
import {
  appGarden,
  exactRole,
  gardenAbi,
  hubMembers,
  membershipTarget,
  rpc,
} from "./qa-membership";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

const KIND = "garden_membership" as const;
const service = "https://agent.greengoods.app";
const collection = () =>
  `${service}/public/gardens/${membershipTarget().garden.toLowerCase()}/join-requests`;
const own = () => `${collection()}/me`;
const exactly = (url: string) => new RegExp(`^${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

type Purpose = "decline" | "resubmit";
/** A request's note or reason, labeled for this job so no other run's request can stand in. */
function labelFor(text: string) {
  const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
  return `${text} ${createHash("sha256").update(job).digest("hex").slice(0, 12)}`;
}
const noteFor = (purpose: Purpose) => labelFor(`ADM-055 QA ${purpose}`);
const reasonFor = () => labelFor("ADM-055 QA declined: not joining yet");

/** The request ids this job made, kept in the private evidence folder for the later steps. */
function receipt() {
  const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
  return join(
    profile.evidenceDir,
    `adm-055-${createHash("sha256").update(job).digest("hex").slice(0, 16)}.json`
  );
}
function saved(): Partial<Record<Purpose, string>> {
  return existsSync(receipt()) ? JSON.parse(readFileSync(receipt(), "utf8")) : {};
}
function remember(purpose: Purpose, id: string) {
  writeFileSync(receipt(), JSON.stringify({ ...saved(), [purpose]: id }), { mode: 0o600 });
}
function savedId(purpose: Purpose) {
  return saved()[purpose] ?? blocked(`Needs this job's saved ${purpose} request id.`);
}

/** A writing step runs only after its read-only preview passed in this job. */
function previewPassed(preview: "QA-JOIN-ASK-FORM" | "QA-JOIN-QUEUE") {
  const decision = gatePreviewVerdict(preview, profile.evidenceDir);
  if (!decision.passed) blocked(decision.reason ?? `${preview} did not pass in this job`);
}

/** The applicant is the QA evaluator, a separate account from the QA gardener. */
function applicant(): Address {
  const evaluator = identityAddress("evaluator");
  if (!evaluator || getAddress(evaluator) === membershipTarget().gardener)
    return blocked("Needs the QA evaluator, the applicant, separate from the QA gardener.");
  return getAddress(evaluator);
}

/** Whether the garden is open to joining, and whether the applicant is a member of it. */
async function standing() {
  const { garden } = membershipTarget();
  const account = applicant();
  const base = { address: garden, abi: gardenAbi } as const;
  const [open, gardener, role] = await Promise.all([
    rpc.readContract({ ...base, functionName: "openJoining" }),
    rpc.readContract({ ...base, functionName: "isGardener", args: [account] }),
    exactRole(account, "isGardenerOf"),
  ]);
  return { open, member: gardener || role };
}

/** Before a step: the garden takes requests (closed joining) and the applicant is outside it. */
async function requireClosedToApplicant() {
  const { open, member } = await standing();
  if (open) blocked("Needs the designated QA garden closed to joining, so it takes requests.");
  if (member)
    blocked(
      "Needs the QA evaluator outside the garden; run this sequence before PWA-123 makes it a member."
    );
}

/** After a step: nothing in it made the applicant a member. */
async function expectStillOutside() {
  expect((await standing()).member, "the applicant is still not a member").toBe(false);
}

async function serviceReady(page: Page) {
  const response = await page.request.get(`${service}/public/features/garden-join-requests`);
  expect(response.ok()).toBe(true);
  const state = await response.json();
  if (!state.enabled || !(state.supportedKinds ?? [KIND]).includes(KIND))
    blocked("Needs the deployed Agent request service enabled for garden membership.");
}

/** The applicant's Ask to Join dialog for the designated garden, in the App. */
async function applicantDialog(qa: QaCase) {
  applicant();
  await requireClosedToApplicant();
  const { app, header } = await appGarden(qa);
  await serviceReady(app);
  // A pending request names itself on the button; both open the same dialog.
  await header.getByRole("button", { name: /^Ask to Join/i }).click({ timeout: 45_000 });
  const dialog = app.getByRole("dialog", { name: /Ask to Join This Garden/i });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Check Status", exact: true })).toBeVisible();
  return { app, dialog };
}

/** The applicant's own current request for the garden, or null, read with a signed proof. */
async function readOwn(qa: QaCase, app: Page, dialog: Locator) {
  await qa.authorizeWrite(app, membershipTarget().garden, {
    contracts: [],
    requests: [],
    joinProof: { kind: KIND, action: "read_self" },
  });
  const read = app.waitForResponse((r) => r.request().method() === "GET" && r.url() === own());
  await dialog.getByRole("button", { name: "Check Status", exact: true }).click();
  const response = await read;
  expect(response.ok()).toBe(true);
  return (await response.json()).request as GardenJoinRequestSelfRecord | null;
}

/** Sends a new request with this purpose's note and returns what the service saved. */
async function send(qa: QaCase, app: Page, dialog: Locator, purpose: Purpose) {
  const note = noteFor(purpose);
  const nameField = dialog.getByRole("textbox", { name: "Display name", exact: true });
  const chosen = dialog.locator("p strong");
  await expect(nameField.or(chosen).first()).toBeVisible();
  let displayName: string;
  if (await nameField.isVisible()) {
    displayName = "QA release applicant";
    await nameField.fill(displayName);
  } else {
    displayName = (await chosen.first().innerText()).trim();
    expect(displayName.length).toBeGreaterThan(0);
  }
  await dialog.getByRole("textbox", { name: "Note (optional)" }).fill(note);
  await qa.authorizeWrite(app, membershipTarget().garden, {
    contracts: [],
    requests: [exactly(collection())],
    joinProof: {
      kind: KIND,
      action: "create",
      input: { displayName, note, requestedVia: "garden_detail" },
    },
  });
  const created = app.waitForResponse(
    (r) => r.url() === collection() && r.request().method() === "POST"
  );
  await dialog.getByRole("button", { name: "Ask to Join", exact: true }).click();
  const response = await created;
  if (!response.ok()) {
    // The Agent answers a refusal with { errorCode, params } (packages/agent/src/api/http/public.ts).
    const refusal = (await response.json().catch(() => ({}))) as {
      errorCode?: string;
      params?: { retryAfterSeconds?: number };
    };
    const code = refusal.errorCode ?? "no error code";
    if (response.status() === 429) {
      const wait = refusal.params?.retryAfterSeconds;
      const clears = wait ? new Date(Date.now() + wait * 1000).toISOString() : "an unknown time";
      blocked(
        `The Agent refused this create with 429 ${code}; its window clears at ${clears}. A full run makes 2 creates from the applicant against 3 per account and garden in 24 hours (join_request_create_account), shared with ADM-203's steward requests.`
      );
    }
    expect(response.ok(), `the create answered ${response.status()} ${code}`).toBe(true);
  }
  const request = (await response.json()).request as GardenJoinRequestSelfRecord;
  // The applicant's own record carries no note (GardenJoinRequestSelfRecord); the steward's queue
  // item does, and the queue step finds this request by it.
  expect(request).toMatchObject({ state: "pending", requestedVia: "garden_detail" });
  remember(purpose, request.id);
  await expect(dialog.getByText("Waiting for a steward", { exact: true })).toBeVisible();
  return request;
}

/**
 * Withdraws the applicant's pending request, then reads that they can ask again. A withdraw removes
 * the request, so what the service reads back is nothing or the applicant's latest earlier request:
 * a decline, which still lets them ask again (`canAskAgain`, true for every state but pending).
 */
async function withdraw(
  qa: QaCase,
  app: Page,
  dialog: Locator,
  request: GardenJoinRequestSelfRecord
) {
  await qa.authorizeWrite(app, membershipTarget().garden, {
    contracts: [],
    requests: [exactly(own())],
    joinProof: { kind: KIND, action: "withdraw", id: request.id, revision: request.revision },
  });
  const removed = app.waitForResponse(
    (r) => r.request().method() === "DELETE" && r.url() === own()
  );
  await dialog.getByRole("button", { name: "Withdraw", exact: true }).click();
  expect((await removed).ok()).toBe(true);
  await expect(dialog.getByText("Withdrawn", { exact: true })).toBeVisible();
  const left = await readOwn(qa, app, dialog);
  if (left) expect(left).toMatchObject({ state: "declined", canAskAgain: true });
  await expect(dialog.getByRole("button", { name: "Ask to Join", exact: true })).toBeVisible();
}

/** The steward's queue of pending membership requests on a Hub page, read with a signed proof. */
async function stewardQueue(qa: QaCase, page: Page) {
  const queue = page.getByTestId("community-join-requests");
  await serviceReady(page);
  const load = queue.getByRole("button", { name: /Check Who.s Asking/i });
  await expect(load).toBeVisible({ timeout: 45_000 });
  await qa.authorizeWrite(page, membershipTarget().garden, {
    contracts: [],
    requests: [],
    joinProof: { kind: KIND, action: "list" },
  });
  const listed = page.waitForResponse(
    (r) =>
      r.request().method() === "GET" &&
      r.url().split("?")[0] === collection() &&
      new URL(r.url()).searchParams.get("state") === "pending" &&
      (new URL(r.url()).searchParams.get("kind") ?? KIND) === KIND
  );
  await load.click();
  const response = await listed;
  expect(response.ok()).toBe(true);
  const items = ((await response.json()).items ?? []) as GardenJoinRequestQueueItem[];
  const target = items.filter(
    (r) =>
      (r.kind ?? KIND) === KIND &&
      r.state === "pending" &&
      getAddress(r.accountAddress) === applicant() &&
      r.note === noteFor("decline")
  );
  if (target.length !== 1) blocked("Needs the applicant's pending request from this job.");
  const [item] = target;
  expect(item.id).toBe(savedId("decline"));
  const row = queue.getByRole("article").filter({ hasText: item.note! });
  await expect(row).toHaveCount(1);
  return { queue, item, row };
}

/** Opens Decline for the request and fills a reason; Decline waits for it. */
async function prepareDecline(page: Page, row: Locator) {
  await row.getByRole("button", { name: "Decline", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Decline Membership" });
  const confirm = form.getByRole("button", { name: "Decline", exact: true });
  await expect(confirm, "Decline waits for a reason").toBeDisabled();
  await form.getByRole("textbox", { name: "Reason for declining" }).fill(reasonFor());
  await expect(confirm).toBeEnabled();
  return { form, confirm };
}

/** Confirms a prepared decline and returns the service's answer. */
async function confirmDecline(
  qa: QaCase,
  page: Page,
  item: GardenJoinRequestQueueItem,
  confirm: Locator
) {
  const url = `${collection()}/${item.id}/resolve`;
  await qa.authorizeWrite(page, membershipTarget().garden, {
    contracts: [],
    requests: [exactly(url)],
    joinProof: {
      kind: KIND,
      action: "decline",
      id: item.id,
      revision: item.revision,
      reason: reasonFor(),
    },
  });
  const resolved = page.waitForResponse((r) => r.url() === url && r.request().method() === "POST");
  await confirm.click();
  return resolved;
}

test.describe("Read the Ask to Join form without signing", () => {
  test.use({ identity: "evaluator" });
  test("QA-JOIN-ASK-FORM The applicant opens the Ask to Join dialog and signs nothing", async ({
    qa,
  }) => {
    const { dialog } = await applicantDialog(qa);
    await expect(dialog.getByRole("textbox", { name: "Note (optional)" })).toBeVisible();
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Read the join-request queue without listing it", () => {
  test.use({ identity: "steward" });
  test("QA-JOIN-QUEUE The steward's join-request queue offers Check Who's Asking", async ({
    qa,
  }) => {
    const page = await hubMembers(qa);
    const queue = page.getByTestId("community-join-requests");
    await expect(queue).toBeVisible({ timeout: 45_000 });
    await expect(queue.getByRole("button", { name: /Check Who.s Asking/i })).toBeVisible();
  });
});

test.describe("ADM-055 the applicant asks", () => {
  test.use({ identity: "evaluator", writes: true });
  test("ADM-055 The applicant asks to join with this job's note, for a steward to decline", async ({
    qa,
  }) => {
    previewPassed("QA-JOIN-ASK-FORM");
    const { app, dialog } = await applicantDialog(qa);
    // A pending request left by an earlier run is withdrawn first, so this job starts clean.
    const current = await readOwn(qa, app, dialog);
    if (current?.state === "pending") await withdraw(qa, app, dialog, current);
    await send(qa, app, dialog, "decline");
    await expectStillOutside();
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("ADM-055 the steward declines", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-055 Decline waits for a reason, and a decline already made on another Hub page is reported as stale", async ({
    qa,
  }) => {
    previewPassed("QA-JOIN-QUEUE");
    // The first page opens the request and fills a reason, but does not confirm yet.
    const first = await hubMembers(qa);
    const listed = await stewardQueue(qa, first);
    const prepared = await prepareDecline(first, listed.row);
    // A second Hub page, the second session, declines the same request first.
    const second = await qa.browser.context.newPage();
    await skipTermsWhenAsked(second);
    await second.goto(first.url());
    const other = await stewardQueue(qa, second);
    expect([other.item.id, other.item.revision]).toEqual([listed.item.id, listed.item.revision]);
    const { confirm } = await prepareDecline(second, other.row);
    const declined = await confirmDecline(qa, second, other.item, confirm);
    expect(declined.status()).toBe(200);
    expect((await declined.json()).request).toMatchObject({
      id: listed.item.id,
      state: "declined",
      reason: reasonFor(),
    });
    await expect(other.queue.getByText("They were declined.", { exact: true })).toBeVisible();
    await expect(other.row).toHaveCount(0);
    // The first page's decline is now stale: the service refuses it and the page says so.
    const stale = await confirmDecline(qa, first, listed.item, prepared.confirm);
    expect(stale.status()).toBe(409);
    expect(await stale.json()).toMatchObject({ errorCode: "resolution_conflict" });
    await expect(prepared.form.getByRole("alert")).toContainText(/changed|already/i);
    await expect(first.getByText("They were declined.", { exact: true })).toHaveCount(0);
    await expectStillOutside();
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("PWA-054 the declined applicant asks again", () => {
  test.use({ identity: "evaluator", writes: true });
  test("PWA-054 A declined gardener reads the reason and resubmits a join request", async ({
    qa,
  }) => {
    previewPassed("QA-JOIN-ASK-FORM");
    const { app, dialog } = await applicantDialog(qa);
    const declined = await readOwn(qa, app, dialog);
    if (declined?.state !== "declined" || declined.id !== savedId("decline"))
      blocked("Needs the applicant's request from this job, declined by the steward.");
    expect(declined).toMatchObject({ reason: reasonFor(), canAskAgain: true });
    await expect(dialog.getByText("A steward declined this", { exact: true })).toBeVisible();
    await expect(dialog.getByText(reasonFor(), { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Ask to Join", exact: true })).toBeVisible();
    const fresh = await send(qa, app, dialog, "resubmit");
    expect(fresh.id).not.toBe(declined.id);
    expect(await readOwn(qa, app, dialog)).toMatchObject({ id: fresh.id, state: "pending" });
    await expectStillOutside();
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("PWA-054 the applicant clears the resubmission", () => {
  test.use({ identity: "evaluator", writes: true });
  test("PWA-054 The applicant withdraws the resubmitted request so the next run starts clean", async ({
    qa,
  }) => {
    previewPassed("QA-JOIN-ASK-FORM");
    const { app, dialog } = await applicantDialog(qa);
    const pending = await readOwn(qa, app, dialog);
    if (pending?.state !== "pending" || pending.id !== savedId("resubmit"))
      blocked("Needs the applicant's resubmitted request from this job.");
    await withdraw(qa, app, dialog, pending);
    await expectStillOutside();
    expect(qa.broadcasts).toHaveLength(0);
  });
});
