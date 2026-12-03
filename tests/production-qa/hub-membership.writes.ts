import { encodeFunctionData, getAddress, parseEventLogs, parseAbi } from "viem";
import { arbitrum } from "viem/chains";
import { blocked, expect, profile, test } from "./qa-test";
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
