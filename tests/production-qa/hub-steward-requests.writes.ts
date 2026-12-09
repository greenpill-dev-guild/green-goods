// ADM-203: steward access requests that are declined, withdrawn and resubmitted keep their history
// and grant no role. Two disposable requests, labeled for this job, go to the designated QA garden:
// requester A (the QA evaluator) asks and a steward declines with a reason; requester B (the QA
// gardener) asks and withdraws. A reads the decline and asks again through the offered path, which
// makes one new pending request; the steward's queue then holds only that one, and A withdraws it
// at the end so both requesters are fresh for the next run. Every step is a signed request to the
// Agent's request service: nothing is broadcast and no role is assigned. Each step is its own test
// with its own identity, run in order in one job, as the suite's other multi-person cases are.
// A full run makes two creates from requester A (its ask and its resubmission) and one from B,
// against the Agent's 3 creates per account and garden in 24 hours (`join_request_create_account`,
// packages/agent/src/api/public-protection.ts). So a second full run within a day reaches that limit
// at A's resubmission, and the step stops Blocked with the time the window clears.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { getAddress, type Address } from "viem";
import type {
  GardenJoinRequestQueueItem,
  GardenJoinRequestSelfRecord,
} from "../../packages/shared/src/public-contracts/join-requests";
import { appears } from "./qa-app-promise";
import { exactRole, hubMembers, membershipTarget } from "./qa-membership";
import {
  blocked,
  connectHubWallet,
  expect,
  identityAddress,
  profile,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

const KIND = "steward_access" as const;
const service = "https://agent.greengoods.app";
const collection = () =>
  `${service}/public/gardens/${membershipTarget().garden.toLowerCase()}/join-requests`;
const own = () => `${collection()}/me?kind=${KIND}`;
const exactly = (url: string) => new RegExp(`^${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

type Purpose = "decline" | "withdraw" | "resubmit";
/** A request's note, labeled for this job so no other run's request can stand in for it. */
function noteFor(purpose: Purpose) {
  const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
  return `ADM-203 QA ${purpose} ${createHash("sha256").update(job).digest("hex").slice(0, 12)}`;
}

/**
 * The request ids this job made, kept in the private evidence folder: the requester's own record
 * carries no note, so later steps find each request by the id its step saved.
 */
function receipt() {
  const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
  return join(
    profile.evidenceDir,
    `adm-203-${createHash("sha256").update(job).digest("hex").slice(0, 16)}.json`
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

/** Requester A is the evaluator and B the gardener; neither may manage the garden. */
function requesters() {
  const { gardener } = membershipTarget();
  const evaluator = identityAddress("evaluator");
  if (!evaluator || getAddress(evaluator) === gardener)
    return blocked("Needs the QA evaluator and gardener as two separate requesters.");
  return { a: getAddress(evaluator), b: gardener };
}

async function serviceReady(page: Page) {
  const response = await page.request.get(`${service}/public/features/garden-join-requests`);
  expect(response.ok()).toBe(true);
  const state = await response.json();
  if (!state.enabled || !(state.supportedKinds ?? ["garden_membership"]).includes(KIND))
    blocked("Needs the deployed Agent request service enabled for steward access.");
}

/** The requester's Request Steward Access dialog, on its review of the designated garden. */
async function requesterDialog(qa: QaCase) {
  if (!qa.canSignInWithOpenfort)
    blocked(`This run holds no QA ${qa.identity} key, so it cannot sign in to the Hub.`);
  const { garden } = membershipTarget();
  const page = await qa.openHub("/");
  await skipTermsWhenAsked(page);
  await connectHubWallet(page);
  const noAccess = page.getByTestId("canvas-no-garden-access");
  await expect(page.getByTestId("main-sheet")).toBeVisible({ timeout: 45_000 });
  // The no-access state draws inside the main sheet, after it; isVisible() would not wait for it.
  if (!(await appears(noAccess, 30_000)))
    blocked("Needs a QA requester without access to any Hub workspace.");
  await serviceReady(page);
  await noAccess
    .getByRole("button", { name: /^(?:Request Steward Access|View Steward Request)$/ })
    .click();
  const dialog = page.getByRole("dialog", { name: /Steward (?:Access|Request)/ });
  const search = dialog.getByRole("textbox", { name: "Garden name or link" });
  const check = dialog.getByRole("button", { name: "Check Status", exact: true });
  // The dialog opens on its garden chooser, or straight on the garden when the Hub already knows
  // a request there: its review, or the request's status. Both of those offer Check Status.
  await expect(search.or(check).first()).toBeVisible({ timeout: 45_000 });
  if (await search.isVisible()) {
    await search.fill(garden);
    const option = dialog
      .getByRole("listitem")
      .filter({ has: page.getByText(profile.gardenName!, { exact: true }) })
      .getByRole("button");
    await expect(option).toBeVisible({ timeout: 45_000 });
    await option.click();
  }
  await expect(check).toBeVisible({ timeout: 45_000 });
  return { page, dialog };
}

/** The requester's own current request for the garden, or null, read with a signed proof. */
async function readOwn(qa: QaCase, page: Page, dialog: Locator) {
  await qa.authorizeWrite(page, membershipTarget().garden, {
    contracts: [],
    requests: [],
    joinProof: { kind: KIND, action: "read_self" },
  });
  const read = page.waitForResponse((r) => r.request().method() === "GET" && r.url() === own());
  await dialog.getByRole("button", { name: "Check Status", exact: true }).click();
  const response = await read;
  expect(response.ok()).toBe(true);
  return (await response.json()).request as GardenJoinRequestSelfRecord | null;
}

/** Sends a new request with this purpose's note and returns what the service saved. */
async function send(qa: QaCase, page: Page, dialog: Locator, account: Address, purpose: Purpose) {
  const note = noteFor(purpose);
  // The Hub names the account by its ENS name when it has one (useStewardAccessRequestController).
  const displayName =
    qa.identity === "gardener"
      ? (process.env.GREEN_GOODS_QA_REQUESTER_DISPLAY_NAME ?? account)
      : account;
  const input = { kind: KIND, displayName, requestedVia: "admin_access", note } as const;
  await dialog.getByRole("textbox", { name: "Note (optional)" }).fill(note);
  await qa.authorizeWrite(page, membershipTarget().garden, {
    contracts: [],
    requests: [exactly(collection())],
    joinProof: { kind: KIND, action: "create", input },
  });
  const created = page.waitForResponse(
    (r) => r.url() === collection() && r.request().method() === "POST"
  );
  await dialog.getByRole("button", { name: "Send Request", exact: true }).click();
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
        `The Agent refused this create with 429 ${code}; its window clears at ${clears}. A full ADM-203 run makes 2 creates from requester A against 3 per account and garden in 24 hours (join_request_create_account).`
      );
    }
    expect(response.ok(), `the create answered ${response.status()} ${code}`).toBe(true);
  }
  const request = (await response.json()).request as GardenJoinRequestSelfRecord;
  expect(request).toMatchObject({ state: "pending", kind: KIND });
  remember(purpose, request.id);
  await expect(dialog.getByText("Pending review", { exact: true })).toBeVisible();
  return request;
}

/**
 * Withdraws the requester's current request, then reads that the requester can ask again. A
 * withdraw removes the request, so what the service reads back is nothing or the requester's
 * latest earlier request: a decline, which still lets them ask again (`canAskAgain`, true for every
 * state but pending, packages/agent/src/services/garden-join-requests.ts).
 */
async function withdraw(
  qa: QaCase,
  page: Page,
  dialog: Locator,
  request: GardenJoinRequestSelfRecord
) {
  await qa.authorizeWrite(page, membershipTarget().garden, {
    contracts: [],
    requests: [exactly(own())],
    joinProof: { kind: KIND, action: "withdraw", id: request.id, revision: request.revision },
  });
  const removed = page.waitForResponse(
    (r) => r.request().method() === "DELETE" && r.url() === own()
  );
  await dialog.getByRole("button", { name: "Withdraw", exact: true }).click();
  expect((await removed).ok()).toBe(true);
  const left = await readOwn(qa, page, dialog);
  if (left) expect(left).toMatchObject({ state: "declined", canAskAgain: true });
  await expect(dialog.getByRole("button", { name: "Send Request", exact: true })).toBeVisible();
}

/** The steward's queue of pending steward requests, read with a signed proof. */
async function stewardQueue(qa: QaCase) {
  const page = await hubMembers(qa);
  const queue = page.getByTestId("community-steward-requests");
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
      new URL(r.url()).searchParams.get("kind") === KIND
  );
  await load.click();
  const response = await listed;
  expect(response.ok()).toBe(true);
  const items = ((await response.json()).items ?? []) as GardenJoinRequestQueueItem[];
  const mine = (account: Address, purpose: Purpose) =>
    items.filter(
      (r) =>
        r.state === "pending" &&
        getAddress(r.accountAddress) === account &&
        r.note === noteFor(purpose)
    );
  return { page, queue, mine };
}

/** Neither requester holds the steward role (an operator hat) in the garden. */
async function expectNoRole(...accounts: Address[]) {
  for (const account of accounts) expect(await exactRole(account, "isOperatorOf")).toBe(false);
}

test.describe("Read the steward request form without sending", () => {
  test.use({ identity: "evaluator" });
  test("QA-STEWARD-REQUEST-FORM Requester A reaches the steward request review and sends nothing", async ({
    qa,
  }) => {
    requesters();
    const { dialog } = await requesterDialog(qa);
    // A request left from an earlier run shows its status (with Withdraw) instead of the form.
    await expect(
      dialog
        .getByRole("button", { name: "Send Request", exact: true })
        .or(dialog.getByRole("button", { name: "Withdraw", exact: true }))
        .first()
    ).toBeEnabled();
  });
});

test.describe("Read the steward queue without listing it", () => {
  test.use({ identity: "steward" });
  test("QA-STEWARD-QUEUE The steward's request queue offers Check Who's Asking", async ({ qa }) => {
    const page = await hubMembers(qa);
    const queue = page.getByTestId("community-steward-requests");
    await expect(queue).toBeVisible({ timeout: 45_000 });
    await expect(queue.getByRole("button", { name: /Check Who.s Asking/i })).toBeVisible();
  });
});

test.describe("ADM-203 requester A asks", () => {
  test.use({ identity: "evaluator", writes: true });
  test("ADM-203 Requester A sends the steward request a steward will decline", async ({ qa }) => {
    const { a, b } = requesters();
    await expectNoRole(a, b);
    const { page, dialog } = await requesterDialog(qa);
    // A pending request left by an earlier run is withdrawn first, so this job starts clean.
    const current = await readOwn(qa, page, dialog);
    if (current?.state === "pending") await withdraw(qa, page, dialog, current);
    await send(qa, page, dialog, a, "decline");
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("ADM-203 requester B asks", () => {
  test.use({ identity: "gardener", writes: true });
  test("ADM-203 Requester B sends the steward request it will withdraw", async ({ qa }) => {
    const { b } = requesters();
    const { page, dialog } = await requesterDialog(qa);
    // A pending request left by an earlier run is withdrawn first, so this job starts clean.
    const current = await readOwn(qa, page, dialog);
    if (current?.state === "pending") await withdraw(qa, page, dialog, current);
    await send(qa, page, dialog, b, "withdraw");
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("ADM-203 the steward declines", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-203 A steward declines requester A's request with a reason", async ({ qa }) => {
    const { a, b } = requesters();
    const { page, queue, mine } = await stewardQueue(qa);
    const target = mine(a, "decline");
    if (target.length !== 1) blocked("Needs requester A's pending request from this job.");
    expect(mine(b, "withdraw")).toHaveLength(1);
    const [item] = target;
    expect(item.id).toBe(savedId("decline"));
    const reason = noteFor("decline").replace("decline", "declined: not stewarding yet");
    const row = queue.getByRole("article").filter({ hasText: item.note! });
    await row.getByRole("button", { name: "Decline", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Decline Steward Request" });
    const confirm = form.getByRole("button", { name: "Decline", exact: true });
    await expect(confirm).toBeDisabled();
    await form.getByRole("textbox", { name: "Reason for declining" }).fill(reason);
    await expect(confirm).toBeEnabled();
    const url = `${collection()}/${item.id}/resolve`;
    await qa.authorizeWrite(page, membershipTarget().garden, {
      contracts: [],
      requests: [exactly(url)],
      joinProof: { kind: KIND, action: "decline", id: item.id, revision: item.revision, reason },
    });
    const resolved = page.waitForResponse(
      (r) => r.url() === url && r.request().method() === "POST"
    );
    await confirm.click();
    const response = await resolved;
    expect(response.status()).toBe(200);
    expect((await response.json()).request).toMatchObject({
      id: item.id,
      state: "declined",
      reason,
    });
    await expect(queue.getByText("They were declined.", { exact: true })).toBeVisible();
    await expect(row).toHaveCount(0);
    await expectNoRole(a);
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("ADM-203 requester A reads the decline and asks again", () => {
  test.use({ identity: "evaluator", writes: true });
  test("ADM-203 Requester A reads the decline and its reason, then resubmits through the offered path", async ({
    qa,
  }) => {
    const { a } = requesters();
    const { page, dialog } = await requesterDialog(qa);
    const declined = await readOwn(qa, page, dialog);
    if (declined?.state !== "declined" || declined.id !== savedId("decline"))
      blocked("Needs requester A's request from this job, declined by the steward.");
    expect(declined.canAskAgain).toBe(true);
    // A decline that can be asked again keeps the review open: an info line carries the outcome
    // and the steward's reason, and Send Request stays the way to ask again
    // (packages/admin/src/components/Layout/StewardAccessRequest.tsx, the declined Alert).
    // An info Alert is a status region (packages/shared/src/components/Alert.tsx).
    const outcome = dialog.getByRole("status").filter({
      hasText: "This request was declined. You can ask again when the garden allows a new request.",
    });
    await expect(outcome).toBeVisible();
    await expect(outcome).toContainText(declined.reason!);
    await expect(dialog.getByRole("button", { name: "Send Request", exact: true })).toBeEnabled();
    await expectNoRole(a);
    const fresh = await send(qa, page, dialog, a, "resubmit");
    expect(fresh.id).not.toBe(declined.id);
    expect(await readOwn(qa, page, dialog)).toMatchObject({ id: fresh.id, state: "pending" });
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("ADM-203 requester B withdraws", () => {
  test.use({ identity: "gardener", writes: true });
  test("ADM-203 Requester B withdraws its request and can ask again", async ({ qa }) => {
    const { b } = requesters();
    const { page, dialog } = await requesterDialog(qa);
    const pending = await readOwn(qa, page, dialog);
    if (pending?.state !== "pending" || pending.id !== savedId("withdraw"))
      blocked("Needs requester B's pending request from this job.");
    await withdraw(qa, page, dialog, pending);
    await expectNoRole(b);
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("ADM-203 the steward reloads the queue", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-203 The steward's queue holds only the resubmitted request and neither requester gained a role", async ({
    qa,
  }) => {
    const { a, b } = requesters();
    const { mine } = await stewardQueue(qa);
    expect(mine(a, "decline"), "the declined request is not revived").toHaveLength(0);
    expect(mine(b, "withdraw"), "the withdrawn request is gone").toHaveLength(0);
    const resubmitted = mine(a, "resubmit");
    expect(resubmitted, "one current request from the resubmission").toHaveLength(1);
    expect(resubmitted[0].id).toBe(savedId("resubmit"));
    await expectNoRole(a, b);
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("ADM-203 requester A clears the resubmission", () => {
  test.use({ identity: "evaluator", writes: true });
  test("ADM-203 Requester A withdraws the resubmitted request so both requesters are fresh", async ({
    qa,
  }) => {
    const { page, dialog } = await requesterDialog(qa);
    const pending = await readOwn(qa, page, dialog);
    if (pending?.state !== "pending" || pending.id !== savedId("resubmit"))
      blocked("Needs requester A's resubmitted request from this job.");
    await withdraw(qa, page, dialog, pending);
    expect(qa.broadcasts).toHaveLength(0);
  });
});
