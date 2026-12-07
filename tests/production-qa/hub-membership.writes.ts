import type { Locator } from "@playwright/test";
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
  exactRole,
  hasCommitmentRole,
  requireCurrentGrant,
  requireExistingProtocolHat,
  requireSoleGardenerReset,
  flags,
  hats,
  hatsAbi,
  hubMembers,
  jobTxs,
  landed,
  membershipTarget,
} from "./qa-membership";
import { canonicalReceipt } from "./qa-receipt";
import { previewVerdict } from "../fixtures/qa-write-safety";

/**
 * Checks a role chip as a person does: the checkbox is visually hidden inside its chip label
 * (RoleCheckChip), which takes the click.
 */
async function checkChip(chip: Locator) {
  await chip.locator("xpath=ancestor::label[1]").click();
  await expect(chip).toBeChecked();
}

/** A writing step runs only after its read-only preview passed in this job. */
function previewPassed(preview: string) {
  const decision = previewVerdict(preview, profile.evidenceDir);
  if (!decision.passed) blocked(decision.reason ?? preview + " did not pass in this job");
}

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

test.describe("QA garden role removal", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-053 Review, cancel and remove just the QA gardener's newly granted role", async ({
    qa,
  }) => removeGardener(qa, false));
  test("PWA-162 Restore the independently approved sole Gardener hat from the fresh join", async ({
    qa,
  }) => removeGardener(qa, true));
});

async function removeGardener(qa: QaCase, sole: boolean) {
  previewPassed("QA-MEMBER-ROLES");
  const { garden, gardener, steward } = membershipTarget();
  if (sole) requireSoleGardenerReset();
  const state = await flags();
  const roleChecks = [
    { name: "Funder", check: "isFunderOf" },
    { name: "Community", check: "isCommunityOf" },
    { name: "Evaluator", check: "isEvaluatorOf" },
  ] as const;
  const retained = (
    await Promise.all(
      roleChecks.map(async (role) => ((await exactRole(gardener, role.check)) ? role : null))
    )
  ).filter((role) => role !== null);
  if (
    !state.manager ||
    state.ownAccess ||
    (sole ? retained.length !== 0 : !retained.length) ||
    !(await exactRole(gardener, "isGardenerOf"))
  )
    blocked(
      sole
        ? "Needs an independent steward and the QA applicant with only the new Gardener hat."
        : "Needs a steward and an independent QA gardener with a Gardener hat plus a second non-management hat to retain."
    );
  // Remove only the Gardener grant issued for this job. A long-standing fixture role stays held.
  const hashes = [
    ...jobTxs("PWA-053", steward).map((hash) => ({ hash, from: steward, to: hats })),
    ...jobTxs("ADM-055", steward).map((hash) => ({ hash, from: steward, to: hats })),
    ...jobTxs("ADM-054", steward).map((hash) => ({ hash, from: steward, to: hats })),
    ...jobTxs("PWA-051", gardener).map((hash) => ({ hash, from: gardener, to: garden })),
  ];
  const grantAbi = parseAbi([
    "event RoleGranted(address indexed garden,address indexed account,uint8 role)",
  ]);
  let granted: { hash: Hex; blockNumber: bigint } | undefined;
  for (const { hash, from, to } of hashes) {
    const receipt = await canonicalReceipt(arbitrum, hash);
    if (getAddress(receipt.from) !== from || !receipt.to || getAddress(receipt.to) !== to) continue;
    const logs = parseEventLogs({
      abi: grantAbi,
      logs: receipt.logs.filter((log) => getAddress(log.address) === hats),
    });
    if (sole && (from !== gardener || to !== garden)) continue;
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
  if (!granted)
    blocked(
      "Needs this job's Gardener grant from PWA-053, ADM-054, ADM-055 or PWA-051 and a separate role to retain. A Funder or Community hat permits the cycle to repeat."
    );
  if (sole && (await hasCommitmentRole(gardener, granted.blockNumber - 1n)))
    blocked("Needs the current job's PWA-051 receipt for a previously role-free applicant.");
  const hub = await hubMembers(qa, "manage-members");
  const row = hub
    .locator('[data-component="ManageRolesPersonRow"]')
    .filter({ has: hub.locator('[title$="' + gardener + '" i]') });
  const chip = row.getByRole("checkbox", { name: /^Remove Gardener from / });
  const review = hub.getByRole("button", { name: "Review Removal", exact: true });
  const dialog = hub.getByRole("dialog");
  await expect(row).toHaveCount(1);
  const keeps = (name: string) =>
    row.getByRole("checkbox", { name: new RegExp("^Remove " + name + " from ") });
  for (const role of retained) await expect(keeps(role.name)).toBeVisible();
  await checkChip(chip);
  await review.click();
  await expect(dialog).toContainText(profile.gardenName!);
  for (const role of retained)
    await expect(dialog).toContainText(new RegExp("Keeps .*" + role.name));
  await expect(dialog.getByText("1 signature", { exact: true })).toBeVisible();
  const remove = dialog.getByRole("button", { name: "Remove 1 Role", exact: true });
  await expect(remove).toBeEnabled();
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await expect(chip).toBeChecked();
  expect(qa.broadcasts).toHaveLength(0);
  await review.click();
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
  await remove.click();
  const receipt = await landed(qa, 1);
  expect(getAddress(receipt.from)).toBe(steward);
  expect(getAddress(receipt.to!)).toBe(hats);
  expect(await exactRole(gardener, "isGardenerOf")).toBe(false);
  for (const role of retained) expect(await exactRole(gardener, role.check)).toBe(true);
  await hub.reload();
  for (const role of retained) await expect(keeps(role.name)).toBeVisible({ timeout: 90000 });
  await expect(chip).toHaveCount(0);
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
test.describe("Add QA gardeners one entry at a time", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-215 Stage an address and ENS individually, verify both grants and reset only these new roles", async ({
    qa,
  }) => {
    previewPassed("QA-MEMBER-PASTE");
    const { garden, steward, gardener, evaluator, ens } = batchFixture();
    const recipients = [gardener, evaluator];
    if (!(await flags()).manager || !(await exactRole(steward, "isGardenerOf")))
      blocked(
        "Needs a managing steward holding an explicit Gardener hat as the existing-holder control."
      );
    for (const account of recipients) {
      await requireExistingProtocolHat(account);
      if (
        (await exactRole(account, "isGardenerOf")) ||
        (await exactRole(account, "isOwnerOf")) ||
        (await exactRole(account, "isOperatorOf"))
      )
        blocked("Needs two QA accounts without Gardener, Steward or Owner hats for this batch.");
    }
    const hub = await hubMembers(qa, "add-member"),
      dialog = hub.getByRole("dialog", { name: "Add Members", exact: true });
    const coverage = hub
      .locator('aside [data-component="FactRow"]')
      .filter({ has: hub.getByText("Gardeners", { exact: true }) })
      .locator("dd");
    await expect(coverage).toHaveText(/^\d+$/);
    const initial = Number((await coverage.textContent())?.trim());
    expect(Number.isSafeInteger(initial)).toBe(true);
    await dialog.getByLabel("Role", { exact: true }).selectOption("gardener");
    const field = dialog.getByLabel(/Ethereum Address or ENS Name/i),
      stage = dialog.getByRole("button", { name: /^(Add to list|Add)$/ });
    const list = dialog.getByRole("group", { name: "Members to add" });
    const staged = (address: Address) =>
      list.getByRole("listitem").filter({ has: hub.locator('[title$="' + address + '" i]') });
    await field.fill(steward);
    await expect(dialog).toContainText(/already a gardener/i);
    await expect(stage).toBeDisabled();
    await field.fill("not a valid address");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(stage).toBeDisabled();
    await hub
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"], { origin: profile.hubOrigin });
    await hub.evaluate((a) => navigator.clipboard.writeText(a), gardener);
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
    await qa.authorizeWrite(hub, garden, {
      contracts: [hats],
      requests: [],
      acceptsCall: (data) => data === grant,
    });
    await dialog.getByRole("button", { name: "Add 2 Gardeners", exact: true }).click();
    const receipt = await landed(qa, 1);
    expect(getAddress(receipt.from)).toBe(steward);
    expect(getAddress(receipt.to!)).toBe(hats);
    const grants = parseEventLogs({
      abi: batchAbi,
      eventName: "RoleGranted",
      logs: receipt.logs.filter((l) => getAddress(l.address) === hats),
    }).filter((l) => getAddress(l.args.garden) === garden && l.args.role === 0);
    expect(grants.map((l) => getAddress(l.args.account)).sort()).toEqual([...recipients].sort());
    try {
      await expect(dialog).toBeHidden();
      await expect(coverage).toHaveText(String(initial + 2), { timeout: 90000 });
      for (const address of recipients) {
        expect(await exactRole(address, "isGardenerOf")).toBe(true);
        await expect(
          hub
            .getByRole("listitem")
            .filter({ has: hub.locator('a[href*="member=' + address + '" i]') })
            .first()
        ).toBeVisible();
      }
    } finally {
      // These exact recipients lacked the hat before Add and each grant is in this case's receipt.
      await hub.goto(
        new URL("/community/members?gardenId=" + garden + "&item=manage-members", profile.hubOrigin)
          .href
      );
      const manage = hub.getByRole("dialog", { name: "Manage Roles" });
      for (const address of recipients) {
        const row = manage
          .locator('[data-component="ManageRolesPersonRow"]')
          .filter({ has: hub.locator('[title$="' + address + '" i]') });
        await checkChip(row.getByRole("checkbox", { name: /^Remove Gardener from / }));
      }
      await manage.getByRole("button", { name: "Review Removal", exact: true }).click();
      const resets = new Map(
        recipients.map((address) => [
          encodeFunctionData({
            abi: hatsAbi,
            functionName: "revokeRole",
            args: [garden, address, 0],
          }),
          address,
        ])
      );
      await qa.authorizeWrite(hub, garden, {
        contracts: [hats],
        requests: [],
        acceptsCall: async (data) => {
          const account = resets.get(data);
          if (!account) return false;
          resets.delete(data);
          await requireCurrentGrant(account, 0, receipt.transactionHash, receipt.blockNumber);
          return true;
        },
      });
      await hub.getByRole("button", { name: "Remove 2 Roles", exact: true }).click();
      await landed(qa, 3);
      const revoked: Address[] = [];
      for (const hash of qa.broadcasts.slice(1)) {
        const done = await canonicalReceipt(arbitrum, hash as Hex);
        expect(getAddress(done.from)).toBe(steward);
        expect(getAddress(done.to!)).toBe(hats);
        const revokes = parseEventLogs({
          abi: batchAbi,
          eventName: "RoleRevoked",
          logs: done.logs.filter((l) => getAddress(l.address) === hats),
        }).filter((l) => getAddress(l.args.garden) === garden && l.args.role === 0);
        expect(revokes).toHaveLength(1);
        revoked.push(getAddress(revokes[0].args.account));
      }
      expect(revoked.sort()).toEqual([...recipients].sort());
      for (const address of recipients)
        expect(await exactRole(address, "isGardenerOf")).toBe(false);
    }
  });
});
