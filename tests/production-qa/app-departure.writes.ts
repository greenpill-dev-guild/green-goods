// PWA-139: a member leaves the designated QA garden and every role they hold there goes with one
// signature (Hats `leaveGarden(garden)`, sent by the member; owners cannot leave). The QA gardener
// is the member. The read-only preview (QA-DEPARTURE-SHEET) opens the Leave Garden sheet, reads
// its warnings and cancels; the live case confirms the departure, checks on chain that no role is
// left and that the App stops listing the garden. Its role-fixture steps (QA-ROLES-PWA-139) record
// each QA account's roles first, have the steward grant the gardener's starting Gardener hat back
// afterwards, and end by checking every QA account holds exactly the roles it started with.
//
// Not covered here, and named Blocked in the scopes: an owner's handover explanation (no QA
// identity owns the garden), saved work that stays blocked without membership (it needs real
// unsent work on the gardener's device), and a steward's departure with overlapping roles.
import { untilIndexed } from "../fixtures/qa-write-safety";
import {
  approvedMembershipCycle,
  confirmLeave,
  expectStartingRolesStep,
  myGardenCard,
  openLeaveSheet,
  previewPassed,
  recordStartingRolesStep,
  restoreStartingRolesStep,
  rolesStepId,
  startingRoles,
} from "./qa-membership";
import { blocked, expect, test } from "./qa-test";

test.describe("Read the Leave Garden sheet without leaving", () => {
  test.use({ identity: "gardener" });
  test("QA-DEPARTURE-SHEET The member's Leave Garden sheet warns, then cancels without a send", async ({
    qa,
  }) => {
    const { app, card, leave, name } = await myGardenCard(qa);
    const { sheet } = await openLeaveSheet(app, leave, name);
    await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(leave).toBeFocused();
    await expect(card).toBeVisible();
    expect(qa.writes).toHaveLength(0);
    expect(qa.broadcasts).toHaveLength(0);
  });
});

recordStartingRolesStep("PWA-139", { gardener: ["Gardener"] });

test.describe("PWA-139 the member leaves", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-139 A member confirms Leave Garden and every role in the garden goes", async ({
    qa,
  }) => {
    // Run 20261207-013907 spent all of the suite's 300 s here: the departure landed, then My
    // gardens kept listing the garden. The case gets its own budget, and the indexed wait its own
    // bound inside it, so a slow index fails with its own message and the restore step still runs.
    test.setTimeout(15 * 60_000);
    previewPassed("QA-DEPARTURE-SHEET");
    // The restoration grants back the Gardener hat alone, so that must be all the gardener holds.
    if (startingRoles("PWA-139").gardener.join() !== "Gardener")
      blocked("Needs the QA gardener to start PWA-139 holding the Gardener hat alone.");
    approvedMembershipCycle(rolesStepId("PWA-139"), 1);
    const { app, card, leave, name } = await myGardenCard(qa);
    const { sheet, confirm } = await openLeaveSheet(app, leave, name);
    await confirmLeave(qa, app, confirm);
    await expect(sheet).toBeHidden({ timeout: 45_000 });
    // My gardens follows the indexer, which may lag the departure.
    await untilIndexed(
      app,
      async (page) => {
        await page.getByRole("link", { name: "Profile", exact: true }).click();
        await expect(
          page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) })
        ).toHaveCount(0, { timeout: 5_000 });
      },
      { label: "My gardens without the garden", timeoutMs: 10 * 60_000 }
    );
    await expect(card).toHaveCount(0);
  });
});

restoreStartingRolesStep("PWA-139", { gardener: ["Gardener"] });
expectStartingRolesStep("PWA-139");
