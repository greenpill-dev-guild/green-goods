import { decodeFunctionData, encodeFunctionData, getAddress } from "viem";
import { abi, actors, event, hashes, pooling, read, steward } from "./qa-request-journey";
import {
  appPage,
  currentRow,
  detail,
  exact,
  fixture,
  hubPage,
  metadata,
  oneEvent,
} from "./qa-promise-transition";
import { UPLOADS } from "./qa-learning-reflection";
import { blocked, expect, test, type QaCase } from "./qa-test";

const need =
  "Needs a dedicated untaken, approval-gated local Request in this job, with a pending individual claim from the QA gardener.";
const verdictReason = "Synthetic QA decline for job " + process.env.GREEN_GOODS_QA_JOB;
async function candidate(caseId: "ADM-065" | "PWA-086") {
  const f = await fixture(caseId, need);
  if (f.row.state !== 2 || f.row.claimMode !== 1 || f.row.claimType !== 1) blocked(need);
  const { b, garden } = actors(),
    claim = await read("getPendingClaim", f.id, b);
  if (!claim.active) blocked(need);
  expect(claim).toMatchObject({ claimant: b, requestedBy: b, gardenContext: garden, kind: 1 });
  return f;
}
test.describe("Claim before steward approval", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-086 The pending claimant cannot accept their own request", async ({ qa }) => {
    const f = await candidate("PWA-086");
    if (await steward(f.garden, actors().b))
      blocked("Needs a requesting gardener without steward rights.");
    const app = await appPage(qa);
    await detail(app, f);
    await expect(
      app
        .getByText(/waiting for (a )?steward|asked to take|request sent|waiting for approval/i)
        .first()
    ).toBeVisible();
    await expect(app.getByRole("button", { name: "Accept", exact: true })).toHaveCount(0);
  });
});
test.describe("Individual claim decisions", () => {
  test.use({ identity: "steward", writes: true });
  test("PWA-086 Accept one QA gardener's local claim in the App", async ({ qa }) => {
    const f = await candidate("PWA-086"),
      { a, b } = actors();
    if (!(await steward(f.garden, a)))
      blocked("Needs the pool garden's steward to accept the request.");
    const app = await appPage(qa);
    await detail(app, f);
    const panel = app.getByRole("region", { name: "Waiting on you" });
    const buttons = panel.getByRole("button", { name: "Accept", exact: true });
    if ((await panel.getByRole("listitem").count()) > 1)
      blocked("Needs an isolated claim fixture with just the QA gardener's request.");
    await expect(buttons).toHaveCount(1, { timeout: 45000 });
    await exact(qa, app, f, "acceptClaim", [b]);
    await buttons.click();
    await oneEvent(qa, "CommitmentAccepted", { commitmentId: f.id, claimant: b, leadProvider: b });
    expect(await currentRow(f.id)).toMatchObject({ state: 3, leadProvider: b });
    expect((await read("getPendingClaim", f.id, b)).active).toBe(false);
  });
  test("ADM-065 Decline the QA gardener's local claim with a required reason", async ({ qa }) => {
    const f = await candidate("ADM-065"),
      { a, b } = actors();
    if (!(await steward(f.garden, a)))
      blocked("Needs the pool garden's steward to decline the request.");
    const page = await hubPage(qa, "/garden/pool?gardenId=" + f.garden),
      queue = page.getByTestId("pool-claims");
    const waiting = queue.locator(":scope > ul > li");
    await expect(waiting.first()).toBeVisible({ timeout: 45000 });
    const remaining = (await waiting.count()) - 1;
    const row = queue.getByTestId("pool-claim-" + f.id);
    await expect(row).toContainText(f.title);
    await row.getByRole("button", { name: /^Decline/ }).click();
    const dialog = page
      .getByRole("dialog", { name: /Decline This Take-Up/i })
      .or(page.getByRole("alertdialog", { name: /Decline This Take-Up/i }));
    const send = dialog.getByRole("button", { name: "Decline", exact: true });
    await expect(send).toBeDisabled();
    await dialog.getByRole("textbox").fill(verdictReason);
    await qa.authorizeWrite(page, f.garden, {
      contracts: [pooling],
      requests: UPLOADS,
      acceptsCall: async (call) => {
        const { functionName, args } = decodeFunctionData({ abi, data: call });
        if (
          functionName !== "declineClaim" ||
          args?.[0] !== f.id ||
          getAddress(String(args[1])) !== b ||
          typeof args[2] !== "string"
        )
          return false;
        if (encodeFunctionData({ abi, functionName, args: [f.id, b, args[2]] }) !== call)
          return false;
        const doc = await metadata(page, args[2]);
        return doc.version === 1 && doc.reason === verdictReason;
      },
    });
    await send.click();
    await oneEvent(qa, "ClaimDeclined", { commitmentId: f.id, claimant: b });
    expect((await read("getPendingClaim", f.id, b)).active).toBe(false);
    await expect(dialog).toBeHidden();
    await expect(queue).toContainText(
      remaining === 0 ? "Nothing waiting now." : remaining + " waiting."
    );
  });
});
async function observe(qa: QaCase, caseId: "ADM-065" | "PWA-086") {
  const f = await fixture(caseId, need),
    { a, b } = actors(),
    accepted = caseId === "PWA-086";
  const history = hashes(caseId, f.garden, a);
  if (!history.length) blocked("Needs the steward's decision on this case's claim from this job.");
  expect(history).toHaveLength(1);
  expect(
    await event(history[0], pooling, a, accepted ? "CommitmentAccepted" : "ClaimDeclined")
  ).toMatchObject({ commitmentId: f.id, claimant: b });
  const app = await appPage(qa);
  await detail(app, f);
  if (accepted) {
    if (await steward(f.garden, b))
      blocked("Needs a requesting gardener without steward rights to check the role boundary.");
    expect(f.row).toMatchObject({ state: 3, leadProvider: b });
    await expect(app.locator('[data-component="CommitmentStatusBand"]')).toContainText(
      /add proof|accepted/i
    );
    await expect(app.getByRole("region", { name: "Waiting on you" })).toHaveCount(0);
  } else {
    await expect(app.getByText(verdictReason, { exact: false }).first()).toBeVisible({
      timeout: 90000,
    });
    await expect(app.getByRole("button", { name: /ask again|request it again/i })).toBeVisible();
  }
}
test.describe("Requester reads the steward's decision", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-086 The requesting gardener sees their accepted claim and provider state", async ({
    qa,
  }) => observe(qa, "PWA-086"));
  test("ADM-065 The requesting gardener reads the declined state and exact reason", async ({
    qa,
  }) => observe(qa, "ADM-065"));
});
