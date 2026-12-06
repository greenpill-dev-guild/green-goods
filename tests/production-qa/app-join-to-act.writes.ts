// Lane A App case PWA-123 (QA catalog): a signed-in reader who is not a member of the test garden
// opens one of its open Requests by link. The QA applicant is the evaluator identity, which is not a
// member there. The read-only preview (QA-JOIN-TO-ACT) checks that the promise reads in full, that
// no act bar is drawn, and that the card under the status band offers the garden's own door: Join
// Garden when it is open to join, Ask to Join otherwise. The catalog case's last step presses Join
// Garden, which joins the garden with one GardenAccount.joinGarden call under Afo's approval
// (tests/production-qa/qa-test.ts), and then Take This Up appears without a reload. Joining gives
// the applicant a Gardener role in the test garden.
import type { Page } from "@playwright/test";
import { encodeFunctionData, getAddress } from "viem";
import { gardenAbi, rpc } from "./qa-membership";
import { actButton, openPromise, openRequestBeforeDue, watchIndexer } from "./qa-app-promise";
import { context } from "./qa-local-commitment";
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

/** The test garden's joining rule, and that the applicant is not yet a member. */
async function applicant() {
  const ctx = await context();
  const who = identityAddress("evaluator");
  if (!who) blocked("Needs the QA evaluator, the applicant, in the private settings.");
  const base = { address: ctx.garden, abi: gardenAbi } as const;
  const [open, member] = await Promise.all([
    rpc.readContract({ ...base, functionName: "openJoining" }),
    rpc.readContract({ ...base, functionName: "isGardener", args: [getAddress(who)] }),
  ]);
  if (member) blocked("Needs a QA applicant who is not a member of the test garden.");
  return { ctx, open };
}

/** Opens an open Request by link as the applicant and checks the join card in place of an act. */
async function readAsNonMember(
  qa: QaCase,
  open: boolean,
  ctx: Awaited<ReturnType<typeof context>>
) {
  watchIndexer(qa.browser.context);
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  const id = await openRequestBeforeDue(app, ctx);
  await openPromise(app, ctx, id);
  // The promise reads in full: its title, its status band and its people.
  await expect(app.getByRole("heading").first()).toBeVisible();
  await expect(app.locator('[data-component="CommitmentActionBar"]'), "no act bar").toHaveCount(0);
  const card = app.locator('[data-component="JoinToAct"]');
  await expect(card).toBeVisible({ timeout: 45_000 });
  await expect(card).toHaveAttribute("data-mode", open ? "join" : "request");
  await expect(card).toContainText(`Join ${profile.gardenName} to take this up.`);
  const door = card.getByRole("button", {
    name: open ? "Join Garden" : "Ask to Join",
    exact: true,
  });
  await expect(door).toBeEnabled();
  return { app, id, door };
}

test.describe("Join card preview", () => {
  test.use({ identity: "evaluator" });
  test("QA-JOIN-TO-ACT Open a promise by link as a non-member and read the join card instead of an act", async ({
    qa,
  }) => {
    const { ctx, open } = await applicant();
    await readAsNonMember(qa, open, ctx);
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Joining from a promise", () => {
  test.use({ identity: "evaluator", writes: true });
  test("PWA-123 A signed-in visitor reads a commitment and is shown how to join, not an act", async ({
    qa,
  }) => {
    const { ctx, open } = await applicant();
    if (!open)
      blocked(
        "The test garden is closed to joining, so its card offers Ask to Join; the final step presses Join Garden, which needs a garden open to joining."
      );
    const { app, door } = await readAsNonMember(qa, open, ctx);
    const expected = encodeFunctionData({ abi: gardenAbi, functionName: "joinGarden" });
    await qa.authorizeWrite(app, ctx.garden, {
      requests: [],
      contracts: [ctx.garden],
      acceptsCall: (data) => qa.broadcasts.length === 0 && data === expected,
    });
    await door.click();
    await confirmJoin(app);
    await expect
      .poll(() => qa.broadcasts.length, { message: "the join was sent", timeout: 180_000 })
      .toBe(1);
    await qa.confirmBroadcasts();
    // Without a reload, the card gives way to the act.
    await expect(app.locator('[data-component="JoinToAct"]')).toHaveCount(0, { timeout: 90_000 });
    await expect(actButton(app, "takeUp").or(actButton(app, "askToTakeUp"))).toBeVisible({
      timeout: 90_000,
    });
    expect(qa.broadcasts).toHaveLength(1);
  });
});

/** The App may ask to confirm the join in a dialog before it sends. */
async function confirmJoin(app: Page) {
  const dialog = app.getByRole("dialog", { name: "Join Garden", exact: true });
  if (await dialog.isVisible({ timeout: 10_000 }).catch(() => false)) {
    await expect(dialog).toContainText(profile.gardenName ?? "");
    await dialog.getByRole("button", { name: "Join", exact: true }).click();
  }
}
