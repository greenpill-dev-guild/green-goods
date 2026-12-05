// Lane B App case PWA-054 (QA catalog): an applicant whose request to join the test garden was
// declined with a reason reads that reason in the App and asks again with a new note. The QA
// applicant is the evaluator identity, which is not a member of the test garden; the QA gardener
// already is. Reading the request and sending it each need a signed proof for the Green Goods
// agent, so the read-only preview (QA-JOIN-ASK-FORM) stops at the dialog before Check Status. The
// catalog case signs those two proofs (read_self, then create) under Afo's approval
// (tests/production-qa/qa-test.ts) and sends one new request; it needs a declined request first
// (ADM-055 in tests/production-qa/garden-requests.writes.ts declines one in the same job).
import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import { getAddress } from "viem";
import { gardenAbi, membershipTarget, rpc } from "./qa-membership";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInApp,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

const service = "https://agent.greengoods.app";
const collection = () =>
  `${service}/public/gardens/${membershipTarget().garden.toLowerCase()}/join-requests`;
const exactly = (url: string) => new RegExp(`^${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);

/** The test garden takes requests (closed joining) and the QA applicant is not a member. */
async function applicantCanAsk(page: Page) {
  const { garden } = membershipTarget();
  const applicant = identityAddress("evaluator");
  if (!applicant) blocked("Needs the QA evaluator, the applicant, in the private settings.");
  const base = { address: garden, abi: gardenAbi } as const;
  const [open, member] = await Promise.all([
    rpc.readContract({ ...base, functionName: "openJoining" }),
    rpc.readContract({ ...base, functionName: "isGardener", args: [getAddress(applicant)] }),
  ]);
  if (open || member) blocked("Needs a closed test garden and a QA applicant who is not a member.");
  const features = await page.request.get(`${service}/public/features/garden-join-requests`);
  expect(features.ok()).toBe(true);
  const state = await features.json();
  if (
    !state.enabled ||
    !(state.supportedKinds ?? ["garden_membership"]).includes("garden_membership")
  )
    blocked("Needs the deployed agent's join requests enabled for garden membership.");
}

/** Opens the test garden in the App as the applicant and its Ask to Join dialog. */
async function askDialog(qa: QaCase) {
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  await applicantCanAsk(app);
  await app.goto(new URL(`/home/${membershipTarget().garden}`, profile.appOrigin).href);
  const header = app.getByTestId("garden-header").filter({ visible: true });
  await header.getByRole("button", { name: "Ask to Join", exact: true }).click({ timeout: 45_000 });
  const dialog = app.getByRole("dialog", { name: /Ask to Join This Garden/i });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Check Status", exact: true })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Note (optional)" })).toBeVisible();
  return { app, dialog };
}

test.describe("Join request preview", () => {
  test.use({ identity: "evaluator" });
  test("QA-JOIN-ASK-FORM Open the applicant's Ask to Join dialog without signing", async ({
    qa,
  }) => {
    await askDialog(qa);
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Asking again", () => {
  test.use({ identity: "evaluator", writes: true });
  test("PWA-054 A declined gardener resubmits a join request", async ({ qa }) => {
    const job = process.env.GREEN_GOODS_QA_JOB;
    if (!job) blocked("Needs the private QA job identifier for this disposable request.");
    const { app, dialog } = await askDialog(qa);
    const { garden } = membershipTarget();
    // Check Status signs a read of the applicant's own request.
    await qa.authorizeWrite(app, garden, {
      contracts: [],
      requests: [],
      joinProof: { kind: "garden_membership", action: "read_self" },
    });
    const read = app.waitForResponse(
      (r) => r.request().method() === "GET" && r.url() === `${collection()}/me`
    );
    await dialog.getByRole("button", { name: "Check Status", exact: true }).click();
    const response = await read;
    expect(response.status()).toBe(200);
    const prior = (await response.json()).request as {
      state: string;
      reason?: string;
      canAskAgain: boolean;
    } | null;
    if (prior?.state !== "declined" || !prior.reason)
      blocked(
        "Needs a join request declined with a reason for the QA applicant (ADM-055 makes one)."
      );
    await expect(dialog.getByText("A steward declined this", { exact: true })).toBeVisible();
    await expect(dialog.getByText(prior.reason, { exact: true })).toBeVisible();
    // Ask again with a new note.
    const note = `Release QA resubmission ${createHash("sha256").update(job).digest("hex").slice(0, 16)}`;
    const nameField = dialog.getByRole("textbox", { name: "Display name", exact: true });
    let displayName: string;
    if (await nameField.isVisible()) {
      displayName = "QA release applicant";
      await nameField.fill(displayName);
    } else {
      displayName = (await dialog.locator("p strong").first().innerText()).trim();
      expect(displayName.length).toBeGreaterThan(0);
    }
    await dialog.getByRole("textbox", { name: "Note (optional)" }).fill(note);
    await qa.authorizeWrite(app, garden, {
      contracts: [],
      requests: [exactly(collection())],
      joinProof: {
        kind: "garden_membership",
        action: "create",
        input: { displayName, note, requestedVia: "garden_detail" },
      },
    });
    const sent = app.waitForResponse(
      (r) => r.request().method() === "POST" && r.url() === collection()
    );
    await dialog.getByRole("button", { name: "Ask to Join", exact: true }).click();
    const reply = await sent;
    expect(reply.ok()).toBe(true);
    const { request } = await reply.json();
    expect(request).toMatchObject({ state: "pending", note, requestedVia: "garden_detail" });
    await expect(dialog.getByText("Waiting for a steward", { exact: true })).toBeVisible();
    expect(qa.broadcasts).toHaveLength(0);
  });
});
