import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { preflight } from "../fixtures/production-qa-guard";
import { loadApproval, QA_APPROVAL_ENV } from "../fixtures/qa-signer";
import {
  type Address,
  type Hex,
  encodeFunctionData,
  getAddress,
  parseEventLogs,
  parseAbi,
} from "viem";
import { arbitrum } from "viem/chains";
import { blocked, expect, profile, identityAddress, test } from "./qa-test";
import {
  exactRole,
  flags,
  hats,
  hatsAbi,
  hubMembers,
  jobTxs,
  landed,
  membershipTarget,
} from "./qa-membership";
import { canonicalReceipt } from "./qa-receipt";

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

test.describe("QA garden role removal", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-053 Review, cancel and remove just the QA gardener's newly granted role", async ({
    qa,
  }) => {
    const { garden, gardener, steward } = membershipTarget();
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
      !retained.length ||
      !(await exactRole(gardener, "isGardenerOf"))
    )
      blocked(
        "Needs a steward and an independent QA gardener with a Gardener hat plus a second non-management hat to retain."
      );
    // Remove only the Gardener grant issued for this job. A long-standing fixture role stays held.
    const hashes = [
      ...jobTxs("ADM-054", steward).map((hash) => ({ hash, from: steward, to: hats })),
      ...jobTxs("PWA-051", gardener).map((hash) => ({ hash, from: gardener, to: garden })),
    ];
    const grantAbi = parseAbi([
      "event RoleGranted(address indexed garden,address indexed account,uint8 role)",
    ]);
    let granted = false;
    for (const { hash, from, to } of hashes) {
      const receipt = await canonicalReceipt(arbitrum, hash);
      if (getAddress(receipt.from) !== from || !receipt.to || getAddress(receipt.to) !== to)
        continue;
      const logs = parseEventLogs({
        abi: grantAbi,
        logs: receipt.logs.filter((log) => getAddress(log.address) === hats),
      });
      granted ||= logs.some(
        ({ args }) =>
          getAddress(args.garden) === garden &&
          getAddress(args.account) === gardener &&
          args.role === 0
      );
    }
    if (!granted)
      blocked(
        "Needs this job's Gardener grant from ADM-054 or PWA-051 and a separate role to retain. A Funder or Community hat permits the cycle to repeat."
      );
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
    await chip.check();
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
    await remove.click();
    const receipt = await landed(qa, 1);
    expect(getAddress(receipt.from)).toBe(steward);
    expect(getAddress(receipt.to!)).toBe(hats);
    expect(await exactRole(gardener, "isGardenerOf")).toBe(false);
    for (const role of retained) expect(await exactRole(gardener, role.check)).toBe(true);
    await hub.reload();
    for (const role of retained) await expect(keeps(role.name)).toBeVisible({ timeout: 90000 });
    await expect(chip).toHaveCount(0);
  });
});

const batchAbi = parseAbi([
  "function grantRoles(address garden,address[] accounts,uint8[] roles)",
  "event RoleGranted(address indexed garden,address indexed account,uint8 role)",
  "event RoleRevoked(address indexed garden,address indexed account,uint8 role)",
]);
function batchFixture() {
  const { garden, gardener, steward } = membershipTarget(),
    evaluator = identityAddress("evaluator");
  const approvalFile = process.env[QA_APPROVAL_ENV];
  if (!evaluator || !approvalFile)
    return blocked(
      "Needs the QA evaluator and private approval for the two-person batch and its reset."
    );
  const target = getAddress(evaluator);
  expect(new Set([target, gardener, steward]).size).toBe(3);
  const approval = loadApproval(approvalFile);
  const scoped = preflight(approval, {
    caseId: "ADM-215",
    machine: profile.machine,
    origin: profile.hubOrigin,
    chainId: 42161,
    gardenAddress: garden,
    signerAddress: steward,
    signerRole: "steward",
    feeWei: "0",
  });
  if (!scoped?.memberBatch || !scoped.memberBatch.restoreNewGardenerRoles)
    return blocked(
      "Needs an explicit ADM-215 batch and reset grant naming the two QA recipients and their ENS."
    );
  const fixture = scoped.memberBatch;
  expect(fixture.recipients.map((a) => getAddress(a))).toEqual([gardener, target]);
  expect(fixture.ens).toMatch(/^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.eth$/u);
  const ledger = process.env.GREEN_GOODS_QA_LEDGER;
  if (!ledger)
    return blocked("Needs the persistent ledger to reserve headroom for both reset transactions.");
  const dir = join(ledger, "ADM-215", ["42161", garden, steward].join("-").toLowerCase());
  const claims = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => /^claim-\d+\.json$/.test(f))
        .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")))
    : [];
  if (
    claims.some(
      (c) =>
        c.reconciled?.nothingSent !== true && !/^0x[a-f\d]{64}$/i.test(c.reconciled?.hash ?? "")
    )
  )
    blocked("Needs all earlier ADM-215 claims reconciled before beginning a new batch.");
  const used = claims.filter((c) => c.approvalId === approval.id && c.reconciled?.hash).length;
  if (scoped.maxBroadcasts - used < 3)
    blocked("Needs capacity for one batch and two per-recipient role resets.");
  return { garden, steward, gardener, evaluator: target, ens: fixture.ens };
}
test.describe("Add QA gardeners one entry at a time", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-215 Stage an address and ENS individually, verify both grants and reset only these new roles", async ({
    qa,
  }) => {
    const { garden, steward, gardener, evaluator, ens } = batchFixture();
    const recipients = [gardener, evaluator];
    if (!(await flags()).manager || !(await exactRole(steward, "isGardenerOf")))
      blocked(
        "Needs a managing steward holding an explicit Gardener hat as the existing-holder control."
      );
    for (const account of recipients) {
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
        await row.getByRole("checkbox", { name: /^Remove Gardener from / }).check();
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
      const allowed = new Set(resets.keys());
      await qa.authorizeWrite(hub, garden, {
        contracts: [hats],
        requests: [],
        acceptsCall: (data) => allowed.delete(data),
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
