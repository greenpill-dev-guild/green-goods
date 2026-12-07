import type { Page } from "@playwright/test";
import {
  type Address,
  type Hex,
  encodeFunctionData,
  getAddress,
  parseEventLogs,
  parseAbi,
} from "viem";
import { arbitrum } from "viem/chains";
import { blocked, expect, profile, identityAddress, test, type QaCase } from "./qa-test";
import {
  approvedMembershipCycle,
  changeRoles,
  checkChip,
  exactRole,
  expectStartingRolesStep,
  gardenRole,
  hasCommitmentRole,
  previewPassed,
  readRoles,
  recordStartingRolesStep,
  requireCurrentGrant,
  requireExistingProtocolHat,
  requireSoleGardenerReset,
  restoreRoles,
  startingRoles,
  flags,
  hats,
  hatsAbi,
  hubMembers,
  jobTxs,
  landed,
  membershipTarget,
} from "./qa-membership";
import { canonicalReceipt } from "./qa-receipt";
import { untilIndexed, withRestore } from "../fixtures/qa-write-safety";

test("QA-MEMBER-PASTE Inspect multiline staging on the released Add Members dialog", async ({
  qa,
}) => {
  const { gardener, steward } = membershipTarget();
  if (!(await flags()).manager) blocked("Needs a steward who can manage the designated QA garden.");
  const hub = await hubMembers(qa, "add-member");
  const dialog = hub.getByRole("dialog", { name: "Add Members", exact: true });
  const field = dialog.getByLabel(/Ethereum Address or ENS Name/i);
  await expect(field).toBeVisible();
  await hub
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: profile.hubOrigin });
  await hub.evaluate((text) => navigator.clipboard.writeText(text), [gardener, steward].join("\n"));
  await dialog.getByRole("button", { name: "Paste from Clipboard" }).click();
  await expect(field).toHaveAttribute("aria-invalid", "true", { timeout: 45000 });
  await expect(dialog.getByRole("button", { name: /^(Add to list|Add)$/ })).toBeDisabled();
  await expect(
    dialog.getByRole("group", { name: "Members to add" }).getByRole("listitem")
  ).toHaveCount(0);
  expect(qa.broadcasts).toHaveLength(0);
});

test.describe("Read the role removal review without sending", () => {
  test.use({ identity: "steward" });
  test("QA-MEMBER-ROLES Review a Gardener removal in Manage Roles, go Back and send nothing", async ({
    qa,
  }) => {
    if (!(await flags()).manager)
      blocked("Needs a steward who can manage the designated QA garden.");
    const { gardener } = membershipTarget();
    const hub = await hubMembers(qa, "manage-members");
    const rows = hub.locator('[data-component="ManageRolesPersonRow"]');
    await expect(rows.first()).toBeVisible({ timeout: 45000 });
    // The QA gardener's row when it holds a role, otherwise any member who holds Gardener.
    const own = rows.filter({ has: hub.locator('[title$="' + gardener + '" i]') });
    const row = (await own.count())
      ? own
      : rows.filter({ has: hub.getByRole("checkbox", { name: /^Remove Gardener from / }) }).first();
    const chip = row.getByRole("checkbox", { name: /^Remove Gardener from / });
    await expect(chip, "a member holds a Gardener role to review").toBeVisible();
    await checkChip(chip);
    const review = hub.getByRole("button", { name: "Review Removal", exact: true });
    await review.click();
    const dialog = hub.getByRole("dialog");
    await expect(dialog).toContainText(profile.gardenName!);
    await expect(dialog.getByText("1 signature", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Remove 1 Role", exact: true })).toBeEnabled();
    await dialog.getByRole("button", { name: "Back", exact: true }).click();
    await expect(chip).toBeChecked();
    expect(qa.broadcasts).toHaveLength(0);
  });
});

recordStartingRolesStep("ADM-053");

test.describe("QA garden role removal", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-053 Review, cancel and remove the QA gardener's Gardener hat while a second hat stays", async ({
    qa,
  }) => {
    previewPassed("QA-MEMBER-ROLES");
    previewPassed("QA-MEMBER-PASTE");
    const { garden, gardener, steward } = membershipTarget();
    if (startingRoles("ADM-053").gardener.join() !== "Gardener")
      blocked("Needs the QA gardener to start ADM-053 holding the Gardener hat alone.");
    const state = await flags();
    if (!state.manager || state.ownAccess)
      blocked("Needs a steward and an independent QA gardener without management rights.");
    // Community in, Gardener out, then both back: 4 broadcasts.
    approvedMembershipCycle("ADM-053", 4);
    const kept = gardenRole("Community");
    let hub: Page | undefined;
    const rowOf = (page: Page) =>
      page
        .locator('[data-component="ManageRolesPersonRow"]')
        .filter({ has: page.locator('[title$="' + gardener + '" i]') });
    const chipOf = (page: Page, label: string) =>
      rowOf(page).getByRole("checkbox", { name: new RegExp("^Remove " + label + " from ") });
    await withRestore({
      name: "the QA accounts' roles",
      read: readRoles,
      change: async () => {
        // A second, non-management hat that the removal must keep.
        await changeRoles(qa, { grant: [{ account: "gardener", role: "Community" }] });
        const page = await hubMembers(qa, "manage-members");
        hub = page;
        const chip = chipOf(page, "Gardener");
        await untilIndexed(
          page,
          async () => await expect(chipOf(page, kept.label)).toBeVisible({ timeout: 5_000 }),
          { label: "the gardener's new Community hat in Manage Roles" }
        );
        await checkChip(chip);
        const review = page.getByRole("button", { name: "Review Removal", exact: true });
        await review.click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toContainText(profile.gardenName!);
        await expect(dialog).toContainText(new RegExp("Keeps .*" + kept.label));
        await expect(dialog.getByText("1 signature", { exact: true })).toBeVisible();
        const remove = dialog.getByRole("button", { name: "Remove 1 Role", exact: true });
        await expect(remove).toBeEnabled();
        await dialog.getByRole("button", { name: "Back", exact: true }).click();
        await expect(chip).toBeChecked();
        expect(qa.broadcasts).toHaveLength(1);
        await review.click();
        const data = encodeFunctionData({
          abi: hatsAbi,
          functionName: "revokeRole",
          args: [garden, gardener, 0],
        });
        await qa.authorizeWrite(page, garden, {
          requests: [],
          contracts: [hats],
          acceptsCall: (call) => qa.broadcasts.length === 1 && call === data,
        });
        await remove.click();
        const receipt = await landed(qa, 2);
        expect(getAddress(receipt.from)).toBe(steward);
        expect(getAddress(receipt.to!)).toBe(hats);
      },
      verify: async (changed) => {
        expect(changed.gardener, "only the Community hat is left").toEqual(["Community"]);
        await hub!.reload();
        await expect(chipOf(hub!, kept.label)).toBeVisible({ timeout: 90000 });
        await expect(chipOf(hub!, "Gardener")).toHaveCount(0);
      },
      restore: (original) => restoreRoles(qa, original, { gardener: ["Gardener", "Community"] }),
    });
  });
});

expectStartingRolesStep("ADM-053");

test.describe("PWA-162 restoration", () => {
  test.use({ identity: "steward", writes: true });
  test("PWA-162 Restore the independently approved sole Gardener hat from the fresh join", async ({
    qa,
  }) => removeFreshJoin(qa));
});

/** Removes the Gardener hat PWA-051's join gave a QA applicant who held no other role. */
async function removeFreshJoin(qa: QaCase) {
  previewPassed("QA-MEMBER-ROLES");
  const { garden, gardener } = membershipTarget();
  requireSoleGardenerReset();
  const state = await flags();
  const others = await Promise.all(
    (["isFunderOf", "isCommunityOf", "isEvaluatorOf"] as const).map((role) =>
      exactRole(gardener, role)
    )
  );
  if (
    !state.manager ||
    state.ownAccess ||
    others.some(Boolean) ||
    !(await exactRole(gardener, "isGardenerOf"))
  )
    blocked("Needs an independent steward and the QA applicant with only the new Gardener hat.");
  // Remove only the Gardener grant from this job's join.
  const grantAbi = parseAbi([
    "event RoleGranted(address indexed garden,address indexed account,uint8 role)",
  ]);
  let granted: { hash: Hex; blockNumber: bigint } | undefined;
  for (const hash of jobTxs("PWA-051", gardener)) {
    const receipt = await canonicalReceipt(arbitrum, hash);
    if (getAddress(receipt.from) !== gardener || !receipt.to || getAddress(receipt.to) !== garden)
      continue;
    const logs = parseEventLogs({
      abi: grantAbi,
      logs: receipt.logs.filter((log) => getAddress(log.address) === hats),
    });
    if (
      logs.some(
        ({ args }) =>
          getAddress(args.garden) === garden &&
          getAddress(args.account) === gardener &&
          args.role === 0
      ) &&
      (!granted || receipt.blockNumber >= granted.blockNumber)
    )
      granted = { hash, blockNumber: receipt.blockNumber };
  }
  if (!granted) blocked("Needs this job's PWA-051 join, the grant this step removes.");
  if (await hasCommitmentRole(gardener, granted.blockNumber - 1n))
    blocked("Needs the current job's PWA-051 receipt for a previously role-free applicant.");
  const hub = await hubMembers(qa, "manage-members");
  const row = hub
    .locator('[data-component="ManageRolesPersonRow"]')
    .filter({ has: hub.locator('[title$="' + gardener + '" i]') });
  const chip = row.getByRole("checkbox", { name: /^Remove Gardener from / });
  await expect(row).toHaveCount(1);
  await checkChip(chip);
  await hub.getByRole("button", { name: "Review Removal", exact: true }).click();
  const dialog = hub.getByRole("dialog");
  await expect(dialog).toContainText(profile.gardenName!);
  await expect(dialog.getByText("1 signature", { exact: true })).toBeVisible();
  const data = encodeFunctionData({
    abi: hatsAbi,
    functionName: "revokeRole",
    args: [garden, gardener, 0],
  });
  await qa.authorizeWrite(hub, garden, {
    requests: [],
    contracts: [hats],
    acceptsCall: (call) => call === data,
  });
  await requireCurrentGrant(gardener, 0, granted.hash, granted.blockNumber);
  await dialog.getByRole("button", { name: "Remove 1 Role", exact: true }).click();
  await landed(qa, 1);
  expect(await exactRole(gardener, "isGardenerOf")).toBe(false);
}

const batchAbi = parseAbi([
  "function grantRoles(address garden,address[] accounts,uint8[] roles)",
  "event RoleGranted(address indexed garden,address indexed account,uint8 role)",
  "event RoleRevoked(address indexed garden,address indexed account,uint8 role)",
]);
function batchFixture() {
  const { garden, gardener, steward } = membershipTarget(),
    evaluator = identityAddress("evaluator");
  if (!evaluator)
    return blocked(
      "Needs the QA evaluator and private approval for the two-person batch and its reset."
    );
  const target = getAddress(evaluator);
  expect(new Set([target, gardener, steward]).size).toBe(3);
  const scoped = approvedMembershipCycle("ADM-215", 3);
  if (!scoped?.memberBatch || !scoped.memberBatch.restoreNewGardenerRoles)
    return blocked(
      "Needs an explicit ADM-215 batch and reset grant naming the two QA recipients and their ENS."
    );
  const fixture = scoped.memberBatch;
  expect(fixture.recipients.map((a) => getAddress(a))).toEqual([gardener, target]);
  expect(fixture.ens).toMatch(/^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.eth$/u);
  return { garden, steward, gardener, evaluator: target, ens: fixture.ens };
}
recordStartingRolesStep("ADM-215");

test.describe("Add QA gardeners one entry at a time", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-215 Stage an address and ENS individually, verify both grants, then restore each recipient's starting roles", async ({
    qa,
  }) => {
    previewPassed("QA-MEMBER-PASTE");
    previewPassed("QA-MEMBER-ROLES");
    const { garden, steward, gardener, evaluator, ens } = batchFixture();
    const recipients = [gardener, evaluator];
    const start = startingRoles("ADM-215");
    // The gardener gives up its one hat for the batch and gets it back from it; the evaluator,
    // outside the garden, gains a Gardener hat that the restoration removes.
    if (start.gardener.join() !== "Gardener" || start.evaluator.length)
      blocked(
        "Needs the QA gardener holding the Gardener hat alone and the QA evaluator holding no role."
      );
    if (!(await flags()).manager || !(await exactRole(steward, "isGardenerOf")))
      blocked(
        "Needs a managing steward holding an explicit Gardener hat as the existing-holder control."
      );
    for (const account of recipients) await requireExistingProtocolHat(account);
    const coverageOf = (page: Page) =>
      page
        .locator('aside [data-component="FactRow"]')
        .filter({ has: page.getByText("Gardeners", { exact: true }) })
        .locator("dd");
    const count = async (page: Page) => {
      await expect(coverageOf(page)).toHaveText(/^\d+$/);
      const value = Number((await coverageOf(page).textContent())?.trim());
      expect(Number.isSafeInteger(value)).toBe(true);
      return value;
    };
    const before = await count(await hubMembers(qa));
    let hub: Page | undefined;
    await withRestore({
      name: "the QA accounts' roles",
      read: readRoles,
      change: async () => {
        await changeRoles(qa, { revoke: [{ account: "gardener", role: "Gardener" }] });
        const page = await hubMembers(qa, "add-member");
        hub = page;
        // The coverage follows the indexer: wait until it counts the gardener out.
        await untilIndexed(
          page,
          async () =>
            await expect(coverageOf(page)).toHaveText(String(before - 1), { timeout: 5_000 }),
          { label: "the Gardeners coverage without the QA gardener" }
        );
        const dialog = page.getByRole("dialog", { name: "Add Members", exact: true });
        await dialog.getByLabel("Role", { exact: true }).selectOption("gardener");
        const field = dialog.getByLabel(/Ethereum Address or ENS Name/i),
          stage = dialog.getByRole("button", { name: /^(Add to list|Add)$/ });
        const list = dialog.getByRole("group", { name: "Members to add" });
        const staged = (address: Address) =>
          list.getByRole("listitem").filter({ has: page.locator('[title$="' + address + '" i]') });
        await field.fill(steward);
        await expect(dialog).toContainText(/already a gardener/i);
        await expect(stage).toBeDisabled();
        await field.fill("not a valid address");
        await expect(field).toHaveAttribute("aria-invalid", "true");
        await expect(stage).toBeDisabled();
        await page
          .context()
          .grantPermissions(["clipboard-read", "clipboard-write"], { origin: profile.hubOrigin });
        await page.evaluate((a) => navigator.clipboard.writeText(a), gardener);
        await dialog.getByRole("button", { name: "Paste from Clipboard" }).click();
        await expect(field).toHaveValue(gardener);
        await stage.click();
        await expect(staged(gardener)).toBeVisible();
        await field.fill(gardener);
        await expect(dialog).toContainText(/already in the list/i);
        await expect(stage).toBeDisabled();
        await field.fill(ens);
        await expect(stage).toBeEnabled({ timeout: 45000 });
        await stage.click();
        await expect(staged(evaluator)).toBeVisible();
        await expect(list.getByRole("listitem")).toHaveCount(2);
        await expect(dialog.getByText("1 signature", { exact: true })).toBeVisible();
        const grant = encodeFunctionData({
          abi: batchAbi,
          functionName: "grantRoles",
          args: [garden, recipients, [0, 0]],
        });
        const sent = qa.broadcasts.length;
        await qa.authorizeWrite(page, garden, {
          contracts: [hats],
          requests: [],
          acceptsCall: (data) => qa.broadcasts.length === sent && data === grant,
        });
        await dialog.getByRole("button", { name: "Add 2 Gardeners", exact: true }).click();
        const receipt = await landed(qa, sent + 1);
        expect(getAddress(receipt.from)).toBe(steward);
        expect(getAddress(receipt.to!)).toBe(hats);
        const grants = parseEventLogs({
          abi: batchAbi,
          eventName: "RoleGranted",
          logs: receipt.logs.filter((l) => getAddress(l.address) === hats),
        }).filter((l) => getAddress(l.args.garden) === garden && l.args.role === 0);
        expect(grants.map((l) => getAddress(l.args.account)).sort()).toEqual(
          [...recipients].sort()
        );
        await expect(dialog).toBeHidden();
      },
      verify: async (changed) => {
        expect(changed.gardener).toEqual(["Gardener"]);
        expect(changed.evaluator).toEqual(["Gardener"]);
        await expect(coverageOf(hub!)).toHaveText(String(before + 1), { timeout: 90000 });
        for (const address of recipients)
          await expect(
            hub!
              .getByRole("listitem")
              .filter({ has: hub!.locator('a[href*="member=' + address + '" i]') })
              .first()
          ).toBeVisible();
      },
      // The gardener's new hat is its starting one, so only the evaluator's is removed.
      restore: (original) =>
        restoreRoles(qa, original, { gardener: ["Gardener"], evaluator: ["Gardener"] }),
    });
  });
});

expectStartingRolesStep("ADM-215");
