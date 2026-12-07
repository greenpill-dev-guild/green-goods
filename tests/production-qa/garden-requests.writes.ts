import { arbitrum } from "viem/chains";
import { canonicalReceipt } from "./qa-receipt";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { encodeFunctionData, getAddress, parseEventLogs, type Address } from "viem";
import type { Locator, Page } from "@playwright/test";
import type {
  GardenJoinRequestKind,
  GardenJoinRequestQueueItem,
} from "../../packages/shared/src/public-contracts/join-requests";
import { previewVerdict } from "../fixtures/qa-write-safety";
import {
  appGarden,
  approvedMembershipCycle,
  requireGardenerReset,
  exactRole,
  requireCurrentGrant,
  requireExistingProtocolHat,
  requireStewardSubroles,
  flags,
  gardenAbi,
  hats,
  hatsAbi,
  hubMembers,
  jobTxs,
  landed,
  membershipTarget,
  rpc,
} from "./qa-membership";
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

/**
 * Checks a role chip as a person does: the checkbox is visually hidden inside its chip label
 * (RoleCheckChip), which takes the click.
 */
async function checkChip(chip: Locator) {
  await chip.locator("xpath=ancestor::label[1]").click();
  await expect(chip).toBeChecked();
}

const service = "https://agent.greengoods.app";
function collection() {
  return service + "/public/gardens/" + membershipTarget().garden.toLowerCase() + "/join-requests";
}
function endpoint(url: string) {
  return new RegExp("^" + url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$");
}
function noteFor(purpose: string) {
  const job = process.env.GREEN_GOODS_QA_JOB;
  if (!job) blocked("Needs the private QA job identifier for these disposable requests.");
  return (
    "Release QA " + purpose + " " + createHash("sha256").update(job).digest("hex").slice(0, 16)
  );
}
async function serviceReady(page: Page, kind: GardenJoinRequestKind) {
  const response = await page.request.get(service + "/public/features/garden-join-requests");
  expect(response.ok()).toBe(true);
  const state = await response.json();
  expect(state.ok).toBe(true);
  if (!state.enabled || !(state.supportedKinds ?? ["garden_membership"]).includes(kind))
    blocked("Needs the deployed Agent request service enabled for " + kind + ".");
}
/**
 * A writing step runs only after its read-only preview passed in this job. The previews live in
 * the write files (`QA-JOIN-ASK-FORM` and `QA-JOIN-QUEUE` in app-join-request.writes.ts,
 * `QA-JOIN-APP-QUEUE` and `QA-STEWARD-ENTRY` here, `QA-STEWARD-QUEUE` in
 * hub-steward-requests.writes.ts and `QA-MEMBER-ROLES` in hub-membership.writes.ts), so run them
 * first in the same job.
 */
function previewPassed(preview: string) {
  const decision = previewVerdict(preview, profile.evidenceDir);
  if (!decision.passed) blocked(decision.reason ?? preview + " did not pass in this job");
}

/**
 * Asks to join the closed QA garden from the App with this purpose's job note, as `account`, the
 * signed-in identity. The request is created for a later step to welcome or decline. A create the
 * Agent refuses with 429 stops Blocked with the time its window clears: each account may create 3
 * requests per garden in 24 hours (`join_request_create_account`), across both request kinds.
 */
async function askToJoin(qa: QaCase, account: Address, purpose: string) {
  const { garden } = membershipTarget();
  if ((await flags()).open) blocked("Needs the designated QA garden closed to joining.");
  if (
    await rpc.readContract({
      address: garden,
      abi: gardenAbi,
      functionName: "isGardener",
      args: [account],
    })
  )
    blocked("Needs the QA " + qa.identity + " outside the garden, so it can ask to join.");
  const { app, header } = await appGarden(qa);
  await serviceReady(app, "garden_membership");
  await header.getByRole("button", { name: /^Ask to Join/i }).click({ timeout: 45000 });
  const dialog = app.getByRole("dialog", { name: /Ask to Join This Garden/i });
  await expect(dialog).toBeVisible();
  const prior = await readIntroduction(qa, app, dialog);
  if (prior && !prior.canAskAgain)
    blocked(
      "Needs the QA " +
        qa.identity +
        " without an outstanding request; withdraw it or reconcile it."
    );
  const note = noteFor(purpose);
  const nameField = dialog.getByRole("textbox", { name: "Display name", exact: true });
  const chosen = dialog.locator("p strong");
  await expect(nameField.or(chosen).first()).toBeVisible();
  let displayName: string;
  if (await nameField.isVisible()) {
    displayName = "QA release " + qa.identity;
    await nameField.fill(displayName);
  } else {
    displayName = (await chosen.first().innerText()).trim();
    expect(displayName.length).toBeGreaterThan(0);
  }
  await dialog.getByRole("textbox", { name: "Note (optional)" }).fill(note);
  await qa.authorizeWrite(app, garden, {
    contracts: [],
    requests: [endpoint(collection())],
    joinProof: {
      kind: "garden_membership",
      action: "create",
      input: { displayName, note, requestedVia: "garden_detail" },
    },
  });
  const created = app.waitForResponse(
    (r) => r.request().method() === "POST" && r.url() === collection()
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
        "The Agent refused this create with 429 " +
          code +
          "; its window clears at " +
          clears +
          ". Each account may create 3 requests per garden in 24 hours (join_request_create_account), across both request kinds."
      );
    }
    expect(response.ok(), "the create answered " + response.status() + " " + code).toBe(true);
  }
  const { request } = await response.json();
  expect(request).toMatchObject({ state: "pending", note, requestedVia: "garden_detail" });
  await expect(dialog.getByText("Waiting for a steward", { exact: true })).toBeVisible();
  expect(qa.broadcasts).toHaveLength(0);
}

async function openQueue(
  qa: QaCase,
  kind: GardenJoinRequestKind,
  surface: "app" | "hub",
  existingHub?: Page
) {
  if (!(await flags()).manager)
    blocked("Needs a steward with manage rights in the designated QA garden.");
  let page: Page, queue: Locator;
  if (surface === "app") {
    const { app, header } = await appGarden(qa);
    page = app;
    await header.getByTestId("tab-gardeners").click();
    queue = app.getByRole("region", { name: "Asking to Join" });
  } else {
    page = existingHub ?? (await hubMembers(qa));
    queue = page.getByTestId(
      kind === "steward_access" ? "community-steward-requests" : "community-join-requests"
    );
  }
  await serviceReady(page, kind);
  const load = queue.getByRole("button", { name: /Check Who.s Asking/i });
  await expect(load).toBeVisible({ timeout: 45000 });
  const { garden } = membershipTarget();
  await qa.authorizeWrite(page, garden, {
    contracts: [],
    requests: [],
    joinProof: { kind, action: "list" },
  });
  const listed = page.waitForResponse(
    (r) =>
      r.request().method() === "GET" &&
      r.url().split("?")[0] === collection() &&
      new URL(r.url()).searchParams.get("state") === "pending" &&
      (new URL(r.url()).searchParams.get("kind") ?? "garden_membership") === kind
  );
  await load.click();
  const response = await listed;
  expect(response.ok()).toBe(true);
  const data = (await response.json()) as {
    ok: boolean;
    items: GardenJoinRequestQueueItem[];
    nextCursor?: string;
  };
  expect(data.ok).toBe(true);
  return { page, queue, items: data.items, surface };
}
type Queue = Awaited<ReturnType<typeof openQueue>>;
function ownRequest(
  { items, queue }: Queue,
  kind: GardenJoinRequestKind,
  account: Address,
  purpose: string
) {
  const note = noteFor(purpose);
  const matches = items.filter(
    (r) =>
      (r.kind ?? "garden_membership") === kind &&
      r.state === "pending" &&
      getAddress(r.accountAddress) === account &&
      r.note === note
  );
  if (!matches.length)
    blocked(
      "Needs a pending " +
        kind +
        " request for the designated QA " +
        purpose +
        " account, labeled for this job, on the first queue page."
    );
  expect(matches).toHaveLength(1);
  const item = matches[0];
  expect(item.id).toMatch(/^[a-z0-9-]{1,128}$/i);
  expect(item.revision).toBeGreaterThanOrEqual(0);
  const row = queue
    .getByRole("article")
    .filter({ has: queue.page().getByText(note, { exact: true }) });
  return { item, row };
}
type Target = ReturnType<typeof ownRequest>;
async function welcome(qa: QaCase, q: Queue, target: Target, kind: GardenJoinRequestKind) {
  const { garden } = membershipTarget();
  const { item, row } = target;
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(item.note!);
  const person = getAddress(item.accountAddress);
  const role = kind === "steward_access" ? "isOperatorOf" : "isGardenerOf";
  if (await exactRole(person, role))
    blocked("Needs the QA requester's target hat unassigned at the start of this job.");
  if (kind === "garden_membership") await requireGardenerReset();
  const url = collection() + "/" + item.id + "/resolve";
  const grant = encodeFunctionData({
    abi: hatsAbi,
    functionName: "grantRole",
    args: [garden, person, kind === "steward_access" ? 2 : 0],
  });
  await qa.authorizeWrite(q.page, garden, {
    contracts: [hats],
    requests: [endpoint(url)],
    acceptsCall: (call) => call === grant,
    joinProof: { kind, action: "welcome", id: item.id, revision: item.revision },
  });
  const resolves = q.page.waitForResponse(
    (r) => r.url() === url && r.request().method() === "POST",
    { timeout: 160000 }
  );
  await row
    .getByRole("button", {
      name: kind === "steward_access" ? "Approve Steward Access" : "Welcome",
      exact: true,
    })
    .click();
  const response = await resolves;
  expect(response.ok()).toBe(true);
  const outcome = await response.json();
  const notice = q.queue.getByText(
    kind === "steward_access" ? "Steward access was confirmed." : "The gardener was welcomed.",
    { exact: true }
  );
  if (response.status() === 202) {
    expect(outcome.request).toMatchObject({ id: item.id, state: "pending" });
    await expect(notice).toHaveCount(0);
    blocked(
      "The Agent still reports the role grant pending. Reconcile its receipt and request before another attempt."
    );
  }
  expect(outcome.request).toMatchObject({ id: item.id, state: "welcomed" });
  await landed(qa, 1);
  expect(await exactRole(person, role)).toBe(true);
  await expect(notice).toBeVisible();
  await expect(row).toHaveCount(0);
}
async function prepareDecline(q: Queue, target: Target) {
  const { item, row } = target,
    reason = noteFor(q.surface === "hub" ? "hub decline reason" : "declined");
  await row.getByRole("button", { name: "Decline", exact: true }).click();
  const form =
    q.surface === "hub" ? q.page.getByRole("dialog", { name: "Decline Membership" }) : row;
  const confirm = form.getByRole("button", { name: "Decline", exact: true });
  await expect(confirm).toBeDisabled();
  await form.getByRole("textbox", { name: "Reason for declining" }).fill(reason);
  await expect(confirm).toBeEnabled();
  return { confirm, form, reason, item, row };
}
async function confirmDecline(
  qa: QaCase,
  q: Queue,
  target: Awaited<ReturnType<typeof prepareDecline>>,
  stale = false
) {
  const { garden } = membershipTarget();
  const { item, confirm, reason, row, form } = target;
  const url = collection() + "/" + item.id + "/resolve";
  await qa.authorizeWrite(q.page, garden, {
    contracts: [],
    requests: [endpoint(url)],
    joinProof: {
      kind: "garden_membership",
      action: "decline",
      id: item.id,
      revision: item.revision,
      reason,
    },
  });
  const resolved = q.page.waitForResponse(
    (r) => r.url() === url && r.request().method() === "POST"
  );
  await confirm.click();
  const response = await resolved;
  if (stale) {
    expect(response.status()).toBe(409);
    expect(await response.json()).toMatchObject({ errorCode: "resolution_conflict" });
    await expect(form.getByRole("alert")).toContainText(/changed|already/i);
    await expect(q.page.getByText("They were declined.", { exact: true })).toHaveCount(0);
    return;
  }
  expect(response.status()).toBe(200);
  expect((await response.json()).request).toMatchObject({ id: item.id, state: "declined", reason });
  await expect(q.queue.getByText("They were declined.", { exact: true })).toBeVisible();
  await expect(row).toHaveCount(0);
}

async function requesterDialog(qa: QaCase) {
  const { garden } = membershipTarget();
  if ((await flags()).ownAccess)
    blocked("Needs a QA requester without stewardship of the selected garden.");
  const page = await qa.openHub("/");
  await skipTermsWhenAsked(page);
  await connectHubWallet(page);
  const noAccess = page.getByTestId("canvas-no-garden-access");
  await expect(noAccess.or(page.getByTestId("main-sheet")).first()).toBeVisible({ timeout: 45000 });
  if (!(await noAccess.isVisible()))
    blocked("Needs a QA requester without access to any Hub workspace.");
  await serviceReady(page, "steward_access");
  await noAccess.getByRole("button", { name: "Request Steward Access", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Request Steward Access", exact: true });
  await dialog.getByRole("textbox", { name: "Garden name or link" }).fill(garden);
  const option = dialog
    .getByRole("listitem")
    .filter({ has: page.getByText(profile.gardenName!, { exact: true }) })
    .getByRole("button");
  const unavailable = dialog.getByText(
    /No matching gardens|does not match a garden|already steward this garden/i
  );
  await expect(option.or(unavailable).first()).toBeVisible({ timeout: 45000 });
  if (!(await option.isVisible()))
    blocked("Needs an explicitly scoped QA garden available in the steward access chooser.");
  await option.click();
  await expect(dialog.getByRole("heading", { name: "Review Your Request" })).toBeVisible();
  return { page, dialog };
}
// The suite uses one worker and a fresh browser per title. Keep the reviewed ID in
// private evidence so the last requester cannot withdraw another pending record.
interface Introduction {
  id: string;
  revision: number;
  displayName: string;
  note: string;
}
function introductionReceipt(stage: "creating" | "submitted" | "reviewed") {
  const tag = createHash("sha256")
    .update(
      [
        noteFor("introduction"),
        profile.appOrigin,
        membershipTarget().garden,
        membershipTarget().gardener,
      ].join("|")
    )
    .digest("hex");
  return join(profile.evidenceDir, "pwa-161-" + tag + "-" + stage + ".json");
}
function saveIntroduction(stage: "submitted" | "reviewed", entry: Introduction) {
  const path = introductionReceipt(stage);
  if (existsSync(path)) {
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(entry);
    return;
  }
  writeFileSync(path, JSON.stringify(entry), { flag: "wx", mode: 0o600 });
}
function previousIntroduction(stage: "submitted" | "reviewed"): Introduction {
  const path = introductionReceipt(stage);
  if (!existsSync(path)) blocked("Needs this job's " + stage + " PWA-161 introduction.");
  return JSON.parse(readFileSync(path, "utf8"));
}
async function introductionDialog(qa: QaCase) {
  const state = await flags();
  if (state.open || state.member) blocked("Needs a closed QA garden and a nonmember QA gardener.");
  const { app, header } = await appGarden(qa);
  await serviceReady(app, "garden_membership");
  await header.getByRole("button", { name: "Ask to Join", exact: true }).click();
  const dialog = app.getByRole("dialog", { name: /Ask to Join This Garden/i });
  await expect(dialog).toBeVisible();
  return { app, dialog };
}
async function readIntroduction(qa: QaCase, app: Page, dialog: Locator) {
  await qa.authorizeWrite(app, membershipTarget().garden, {
    contracts: [],
    requests: [],
    joinProof: { kind: "garden_membership", action: "read_self" },
  });
  const result = app.waitForResponse(
    (r) => r.request().method() === "GET" && r.url() === collection() + "/me"
  );
  await dialog.getByRole("button", { name: "Check Status", exact: true }).click();
  const response = await result;
  expect(response.status()).toBe(200);
  return (await response.json()).request as {
    id: string;
    revision: number;
    state: string;
    canAskAgain: boolean;
    reason?: string;
  } | null;
}
test.describe("Submit the membership introduction", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-161 Request membership and check the applicant's pending status", async ({ qa }) => {
    previewPassed("QA-JOIN-ASK-FORM");
    if (
      (["creating", "submitted", "reviewed"] as const).some((stage) =>
        existsSync(introductionReceipt(stage))
      )
    )
      blocked(
        "Reconcile this job's earlier introduction attempt or resume its review and withdrawal using the saved ID."
      );
    const { app, dialog } = await introductionDialog(qa);
    const prior = await readIntroduction(qa, app, dialog);
    if (prior && !prior.canAskAgain)
      blocked("Needs a QA applicant without an outstanding request for the designated garden.");
    const note = noteFor("introduction");
    const nameField = dialog.getByRole("textbox", { name: "Display name", exact: true });
    const chosen = dialog.locator("p strong");
    await expect(nameField.or(chosen).first()).toBeVisible();
    let displayName: string;
    if (await nameField.isVisible()) {
      displayName = "QA release gardener";
      await nameField.fill(displayName);
    } else {
      displayName = (await chosen.innerText()).trim();
      expect(displayName.length).toBeGreaterThan(0);
    }
    await dialog.getByRole("textbox", { name: "Note (optional)" }).fill(note);
    await qa.authorizeWrite(app, membershipTarget().garden, {
      contracts: [],
      requests: [endpoint(collection())],
      joinProof: {
        kind: "garden_membership",
        action: "create",
        input: { displayName, note, requestedVia: "garden_detail" },
      },
    });
    // Reserve before the request. A lost response must not create a second introduction.
    writeFileSync(introductionReceipt("creating"), JSON.stringify({ note }), {
      flag: "wx",
      mode: 0o600,
    });
    const creating = app.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === collection()
    );
    await dialog.getByRole("button", { name: "Ask to Join", exact: true }).click();
    const reply = await creating;
    expect(reply.ok()).toBe(true);
    const { request } = await reply.json();
    expect(request).toMatchObject({ state: "pending", requestedVia: "garden_detail" });
    expect(request.id).toMatch(/^[a-z0-9-]{1,128}$/i);
    expect(request.revision).toBeGreaterThanOrEqual(0);
    saveIntroduction("submitted", {
      id: request.id,
      revision: request.revision,
      note,
      displayName,
    });
    await expect(dialog.getByText("Waiting for a steward", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Withdraw", exact: true })).toBeVisible();
  });
});
test.describe("Review the membership introduction", () => {
  test.use({ identity: "steward", writes: true });
  test("PWA-161 Review the same applicant's display name and note as steward", async ({ qa }) => {
    previewPassed("QA-JOIN-APP-QUEUE");
    const expected = previousIntroduction("submitted");
    const q = await openQueue(qa, "garden_membership", "app");
    const { item, row } = ownRequest(
      q,
      "garden_membership",
      membershipTarget().gardener,
      "introduction"
    );
    expect(item).toMatchObject({ ...expected });
    await expect(row).toContainText(expected.note);
    await expect(row).toContainText(expected.displayName.replace(/\.greengoods\.eth$/i, ""));
    saveIntroduction("reviewed", expected);
  });
});
test.describe("Withdraw the reviewed introduction", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-161 Withdraw only the reviewed introduction and verify the garden is requestable again", async ({
    qa,
  }) => {
    previewPassed("QA-JOIN-ASK-FORM");
    const reviewed = previousIntroduction("reviewed");
    const { app, dialog } = await introductionDialog(qa);
    expect(await readIntroduction(qa, app, dialog)).toMatchObject({
      id: reviewed.id,
      revision: reviewed.revision,
      state: "pending",
    });
    const url = collection() + "/me";
    await qa.authorizeWrite(app, membershipTarget().garden, {
      contracts: [],
      requests: [endpoint(url)],
      joinProof: {
        kind: "garden_membership",
        action: "withdraw",
        id: reviewed.id,
        revision: reviewed.revision,
      },
    });
    const withdrawing = app.waitForResponse(
      (r) => r.request().method() === "DELETE" && r.url() === url
    );
    await dialog.getByRole("button", { name: "Withdraw", exact: true }).click();
    expect((await withdrawing).ok()).toBe(true);
    await expect(dialog.getByText("Withdrawn", { exact: true })).toBeVisible();
    expect(await readIntroduction(qa, app, dialog)).toBeNull();
    await expect(dialog.getByRole("button", { name: "Ask to Join", exact: true })).toBeVisible();
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("Observe the access chooser before a request", () => {
  test.use({ identity: "gardener" });
  test("QA-STEWARD-ENTRY Read the real no-access chooser and inspect the protected route", async ({
    qa,
  }) => {
    const { page, dialog } = await requesterDialog(qa);
    await expect(dialog.getByRole("button", { name: "Send Request", exact: true })).toBeEnabled();
    await page.goto(
      new URL("/community/members?gardenId=" + membershipTarget().garden, profile.hubOrigin).href
    );
    await expect(page.getByTestId("canvas-no-garden-access")).toBeVisible({ timeout: 45000 });
    await expect(page.getByTestId("community-steward-requests")).toHaveCount(0);
  });
});
test.describe("Submit a QA steward access request", () => {
  test.use({ identity: "gardener", writes: true });
  test("ADM-201 Cancel, submit and verify a pending request confers no Hub access", async ({
    qa,
  }) => {
    previewPassed("QA-STEWARD-ENTRY");
    const { page, dialog } = await requesterDialog(qa);
    const { garden, gardener } = membershipTarget();
    const kind = "steward_access";
    const read = async () => {
      await qa.authorizeWrite(page, garden, {
        contracts: [],
        requests: [],
        joinProof: { kind, action: "read_self" },
      });
      const result = page.waitForResponse(
        (r) =>
          r.request().method() === "GET" && r.url() === collection() + "/me?kind=steward_access"
      );
      await dialog.getByRole("button", { name: "Check Status", exact: true }).click();
      const response = await result;
      expect(response.ok()).toBe(true);
      return (await response.json()).request;
    };
    if (await read())
      blocked(
        "Needs a fresh requester/garden pair. The Hub retains a welcomed request on Check Status until the Agent's normal retention sweep."
      );
    const note = noteFor("steward access");
    const input = {
      kind,
      displayName: process.env.GREEN_GOODS_QA_REQUESTER_DISPLAY_NAME ?? gardener,
      requestedVia: "admin_access",
      note,
    } as const;
    await dialog.getByRole("textbox", { name: "Note (optional)" }).fill(note);
    const send = dialog.getByRole("button", { name: "Send Request", exact: true });
    await qa.authorizeWrite(page, garden, {
      contracts: [],
      requests: [],
      joinProof: { kind, action: "create", input, cancel: true },
    });
    await send.click();
    await expect.poll(() => qa.cancelledJoinProofs()).toBe(1);
    await expect(send).toBeEnabled();
    expect(await read()).toBeNull();
    await qa.authorizeWrite(page, garden, {
      contracts: [],
      requests: [endpoint(collection())],
      joinProof: { kind, action: "create", input },
    });
    const created = page.waitForResponse(
      (r) => r.url() === collection() && r.request().method() === "POST"
    );
    await send.click();
    const result = await created;
    expect(result.ok()).toBe(true);
    expect((await result.json()).request).toMatchObject({
      state: "pending",
      kind,
      requestedVia: "admin_access",
    });
    await expect(dialog.getByText("Pending review", { exact: true })).toBeVisible();
    await page.reload();
    await page.goto(new URL("/community/members?gardenId=" + garden, profile.hubOrigin).href);
    await expect(page.getByTestId("canvas-no-garden-access")).toBeVisible({ timeout: 45000 });
    await expect(page.getByTestId("community-steward-requests")).toHaveCount(0);
    expect((await flags()).ownAccess).toBe(false);
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("Read the App's join-request queue without listing it", () => {
  test.use({ identity: "steward" });
  test("QA-JOIN-APP-QUEUE The steward's App queue offers Check Who's Asking on the Gardeners tab", async ({
    qa,
  }) => {
    if (!(await flags()).manager)
      blocked("Needs a steward with manage rights in the designated QA garden.");
    const { app, header } = await appGarden(qa);
    await header.getByTestId("tab-gardeners").click();
    const queue = app.getByRole("region", { name: "Asking to Join" });
    await expect(queue).toBeVisible({ timeout: 45000 });
    await expect(queue.getByRole("button", { name: /Check Who.s Asking/i })).toBeVisible();
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("PWA-053 the gardener asks", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-053 The gardener asks to join with this job's note, for the steward to welcome", async ({
    qa,
  }) => {
    previewPassed("QA-JOIN-ASK-FORM");
    await askToJoin(qa, membershipTarget().gardener, "app welcome");
  });
});

test.describe("PWA-053 the evaluator asks", () => {
  test.use({ identity: "evaluator", writes: true });
  test("PWA-053 The evaluator asks to join with this job's note, for the steward to decline", async ({
    qa,
  }) => {
    previewPassed("QA-JOIN-ASK-FORM");
    const evaluator = identityAddress("evaluator");
    if (!evaluator || getAddress(evaluator) === membershipTarget().gardener)
      blocked("Needs the QA evaluator separate from the QA gardener.");
    await askToJoin(qa, getAddress(evaluator), "app decline");
  });
});

test.describe("Resolve the current job's QA requests", () => {
  test.use({ identity: "steward", writes: true });
  test("PWA-053 Welcome and decline two distinct QA join requests from Gardeners", async ({
    qa,
  }) => {
    previewPassed("QA-JOIN-APP-QUEUE");
    const q = await openQueue(qa, "garden_membership", "app"),
      { gardener, garden } = membershipTarget();
    const second = identityAddress("evaluator");
    if (!second || getAddress(second) === gardener)
      blocked("Needs two distinct QA requesters, the gardener and evaluator.");
    const welcomed = ownRequest(q, "garden_membership", gardener, "app welcome");
    const declined = ownRequest(q, "garden_membership", getAddress(second), "app decline");
    await expect(declined.row).toBeVisible();
    if (
      await rpc.readContract({
        address: garden,
        abi: gardenAbi,
        functionName: "isGardener",
        args: [getAddress(second)],
      })
    )
      blocked("Needs a QA decline requester who is not already a garden member.");
    await welcome(qa, q, welcomed, "garden_membership");
    await confirmDecline(qa, q, await prepareDecline(q, declined));
    expect(qa.broadcasts).toHaveLength(1);
  });
});

test.describe("ADM-054 the gardener asks", () => {
  test.use({ identity: "gardener", writes: true });
  test("ADM-054 The gardener asks to join with this job's note, for the Hub to welcome", async ({
    qa,
  }) => {
    previewPassed("QA-JOIN-ASK-FORM");
    await askToJoin(qa, membershipTarget().gardener, "hub welcome");
  });
});

test.describe("ADM-054 the steward welcomes", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-054 Welcome the QA membership request and verify the directory", async ({ qa }) => {
    previewPassed("QA-JOIN-QUEUE");
    const q = await openQueue(qa, "garden_membership", "hub"),
      { gardener } = membershipTarget();
    const target = ownRequest(q, "garden_membership", gardener, "hub welcome");
    await expect(target.row.getByRole("heading")).toHaveText(
      target.item.displayName.replace(/\.greengoods\.eth$/i, "")
    );
    await welcome(qa, q, target, "garden_membership");
    await q.page.reload();
    await expect(
      q.page
        .getByRole("listitem")
        .filter({ has: q.page.locator('a[href*="member=' + gardener + '" i]') })
        .first()
    ).toBeVisible({ timeout: 90000 });
  });
});
test.describe("Verify the reviewed membership", () => {
  test.use({ identity: "gardener" });
  test("ADM-054 Verify the requester sees their confirmed QA membership in the App", async ({
    qa,
  }) => {
    const { steward, gardener } = membershipTarget();
    if (!jobTxs("ADM-054", steward).length)
      blocked("Needs this job's confirmed ADM-054 membership grant.");
    expect(await exactRole(gardener, "isGardenerOf")).toBe(true);
    const { header } = await appGarden(qa);
    await expect(header.getByRole("button", { name: /^Join Garden$|^Ask to Join/i })).toHaveCount(
      0
    );
  });
});
test.describe("Approve the linked stewardship", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-202 Approve the linked QA steward request and confirm the Steward hat", async ({
    qa,
  }) => {
    previewPassed("QA-STEWARD-QUEUE");
    const { gardener } = await requireStewardRoleCycle(2);
    await requireExistingProtocolHat(gardener);
    await requireStewardSubroles(gardener);
    if (await exactRole(gardener, "isOperatorOf"))
      blocked("Needs the disposable requester to start without a Steward hat.");
    const q = await openQueue(qa, "steward_access", "hub");
    await welcome(
      qa,
      q,
      ownRequest(q, "steward_access", membershipTarget().gardener, "steward access"),
      "steward_access"
    );
  });
});

test.describe("Requester access", () => {
  test.use({ identity: "gardener" });
  test("ADM-202 Verify the requester enters the Hub only with the confirmed Steward role", async ({
    qa,
  }) => {
    const { steward, gardener } = membershipTarget();
    if (!jobTxs("ADM-202", steward).length)
      blocked("Needs this job's confirmed ADM-202 grant and the separate requester account.");
    expect(await exactRole(gardener, "isOperatorOf")).toBe(true);
    const page = await hubMembers(qa);
    await expect(page.getByRole("link", { name: "Manage Roles", exact: true }).first()).toBeVisible(
      { timeout: 60000 }
    );
    await expect(page.getByTestId("canvas-no-garden-access")).toHaveCount(0);
  });
});

async function requireStewardRoleCycle(needed: number) {
  const { garden, gardener, steward } = membershipTarget();
  const grant = approvedMembershipCycle("ADM-202", needed);
  const cycle = grant.stewardRoleCycle;
  if (!cycle?.restoreNewStewardRole || getAddress(cycle.recipient) !== gardener)
    blocked(
      "Needs an ADM-202 grant explicitly allowing restoration of the named QA requester's new Steward hat."
    );
  if (await exactRole(gardener, "isOwnerOf"))
    blocked("The ADM-202 QA requester must not own the garden.");
  const canReset =
    (await exactRole(steward, "isOwnerOf")) ||
    (await rpc.readContract({
      abi: hatsAbi,
      address: hats,
      functionName: "isProtocolTeam",
      args: [steward],
    }));
  if (!canReset || !(await flags()).manager)
    blocked(
      "Needs an independent garden manager with the Hub's Owner or protocol-team permission to remove Steward hats."
    );
  return { garden, gardener, steward };
}
test.describe("Restore the steward access fixture", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-202 Restore only this job's new Steward hat after the independent requester check", async ({
    qa,
  }) => {
    previewPassed("QA-MEMBER-ROLES");
    const { garden, gardener, steward } = await requireStewardRoleCycle(1);
    const hashes = jobTxs("ADM-202", steward);
    if (hashes.length !== 1)
      blocked("Needs exactly one confirmed ADM-202 grant in this job and no previous removal.");
    const grant = await canonicalReceipt(arbitrum, hashes[0]);
    expect(getAddress(grant.from)).toBe(steward);
    expect(getAddress(grant.to!)).toBe(hats);
    const transaction = await rpc.getTransaction({ hash: hashes[0] });
    expect(transaction.input).toBe(
      encodeFunctionData({ abi: hatsAbi, functionName: "grantRole", args: [garden, gardener, 2] })
    );
    expect(transaction.value).toBe(0n);
    const expected = { garden, account: gardener, role: 2 };
    const events = parseEventLogs({
      abi: hatsAbi,
      eventName: "RoleGranted",
      logs: grant.logs.filter((l) => getAddress(l.address) === hats),
    });
    expect(events).toHaveLength(1);
    expect(events[0].args).toMatchObject(expected);
    for (const role of ["isOperatorOf", "isOwnerOf"] as const) {
      const held = await rpc.readContract({
        abi: hatsAbi,
        address: hats,
        functionName: role,
        args: [garden, gardener],
        blockNumber: grant.blockNumber - 1n,
      });
      expect(held).toBe(false);
    }
    expect(await exactRole(gardener, "isOperatorOf")).toBe(true);
    const hub = await hubMembers(qa, "manage-members");
    const row = hub
      .locator('[data-component="ManageRolesPersonRow"]')
      .filter({ has: hub.locator('[title$="' + gardener + '" i]') });
    const chip = row.getByRole("checkbox", { name: /^Remove Steward from / });
    await expect(chip).toBeEnabled({ timeout: 90000 });
    await checkChip(chip);
    await hub.getByRole("button", { name: "Review Removal", exact: true }).click();
    const call = encodeFunctionData({
      abi: hatsAbi,
      functionName: "revokeRole",
      args: [garden, gardener, 2],
    });
    await qa.authorizeWrite(hub, garden, {
      requests: [],
      contracts: [hats],
      acceptsCall: (data) => data === call,
    });
    await requireCurrentGrant(gardener, 2, hashes[0], grant.blockNumber);
    await hub.getByRole("button", { name: "Remove 1 Role", exact: true }).click();
    const receipt = await landed(qa, 1);
    expect(getAddress(receipt.from)).toBe(steward);
    expect(getAddress(receipt.to!)).toBe(hats);
    const removals = parseEventLogs({
      abi: hatsAbi,
      eventName: "RoleRevoked",
      logs: receipt.logs.filter((l) => getAddress(l.address) === hats),
    });
    expect(removals).toHaveLength(1);
    expect(removals[0].args).toMatchObject(expected);
    expect(await exactRole(gardener, "isEvaluatorOf")).toBe(true);
    expect(await exactRole(gardener, "isGardenerOf")).toBe(true);
    expect(await exactRole(gardener, "isOperatorOf")).toBe(false);
    expect((await flags()).manager).toBe(true);
  });
});
test.describe("Requester access after role restoration", () => {
  test.use({ identity: "gardener" });
  test("ADM-202 Confirm the restored requester again lacks access to the QA workspace", async ({
    qa,
  }) => {
    const { steward, gardener } = membershipTarget();
    if (jobTxs("ADM-202", steward).length !== 2)
      blocked("Needs the confirmed grant and restoration for this job's QA requester.");
    expect(await exactRole(gardener, "isOperatorOf")).toBe(false);
    const page = await hubMembers(qa);
    await expect(page.getByTestId("canvas-no-garden-access")).toBeVisible({ timeout: 60000 });
    await expect(page.getByTestId("community-steward-requests")).toHaveCount(0);
    expect(new URL(page.url()).origin).toBe(profile.hubOrigin);
  });
});
