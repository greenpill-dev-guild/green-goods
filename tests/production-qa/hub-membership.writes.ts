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
    if (
      !state.manager ||
      state.ownAccess ||
      !(await exactRole(gardener, "isEvaluatorOf")) ||
      !(await exactRole(gardener, "isGardenerOf"))
    )
      blocked(
        "Needs a steward and an independent QA gardener with both explicit Gardener and Evaluator hats and no management rights."
      );
    // Remove only the Gardener grant issued for this job. A long-standing fixture role stays held.
    const hashes = jobTxs("ADM-054", steward);
    const grantAbi = parseAbi([
      "event RoleGranted(address indexed garden,address indexed account,uint8 role)",
    ]);
    let granted = false;
    for (const hash of hashes) {
      const receipt = await canonicalReceipt(arbitrum, hash);
      if (getAddress(receipt.from) !== steward || !receipt.to || getAddress(receipt.to) !== hats)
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
        "Needs this job's confirmed ADM-054 Gardener grant to the QA gardener and a separate Evaluator hat that will stay held."
      );
    const hub = await hubMembers(qa, "manage-members");
    const row = hub
      .locator('[data-component="ManageRolesPersonRow"]')
      .filter({ has: hub.locator('[title$="' + gardener + '" i]') });
    const chip = row.getByRole("checkbox", { name: /^Remove Gardener from / });
    const review = hub.getByRole("button", { name: "Review Removal", exact: true });
    const dialog = hub.getByRole("dialog");
    await expect(row).toHaveCount(1);
    await expect(row.getByRole("checkbox", { name: /^Remove Evaluator from / })).toBeVisible();
    await chip.check();
    await review.click();
    await expect(dialog).toContainText(profile.gardenName!);
    await expect(dialog).toContainText(/Keeps .*Evaluator/);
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
    expect(await exactRole(gardener, "isEvaluatorOf")).toBe(true);
    await hub.reload();
    await expect(row.getByRole("checkbox", { name: /^Remove Evaluator from / })).toBeVisible({
      timeout: 90000,
    });
    await expect(chip).toHaveCount(0);
  });
});
