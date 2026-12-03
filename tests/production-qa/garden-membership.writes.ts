import { encodeFunctionData, getAddress } from "viem";
import { blocked, expect, profile, test, type QaCase } from "./qa-test";
import { appGarden, flags, gardenAbi, exactRole, landed, membershipTarget } from "./qa-membership";
test.describe("Membership fixtures", () => {
  test.use({ identity: "gardener" });
  test("QA-MEMBER-STATE Read the designated garden and test member", async ({ qa }) => {
    const state = await flags();
    const { header } = await appGarden(qa);
    const join = header.getByRole("button", { name: /^join garden$/i }),
      ask = header.getByRole("button", { name: /^(ask|request) to join/i });
    if (state.member) {
      await expect(join.or(ask)).toHaveCount(0);
    } else if (state.open && !state.full) await expect(join).toBeEnabled();
    else if (!state.open) await expect(ask).toBeEnabled();
    else blocked("The designated open garden is full.");
    test.info().annotations.push({
      type: "fixture",
      description: [
        state.open ? "open joining" : "closed joining",
        state.member ? "gardener already a member" : "gardener is a nonmember",
        state.manager ? "steward can manage" : "steward lacks manage rights",
        state.ownAccess ? "gardener also manages" : "gardener has no management rights",
      ].join(", "),
    });
  });
});

async function join(qa: QaCase) {
  const state = await flags();
  if (!state.open || state.member || state.full)
    blocked(
      "Needs open joining, space and a QA gardener who is not already a member of the designated garden."
    );
  const { garden, gardener } = membershipTarget();
  const { app, header } = await appGarden(qa);
  const button = header.getByRole("button", { name: "Join Garden", exact: true });
  const expected = encodeFunctionData({ abi: gardenAbi, functionName: "joinGarden" });
  await qa.authorizeWrite(app, garden, {
    requests: [],
    contracts: [garden],
    acceptsCall: (data) => qa.broadcasts.length === 0 && data === expected,
  });
  await button.click();
  const dialog = app.getByRole("dialog", { name: "Join Garden", exact: true });
  await expect
    .poll(async () => (await dialog.isVisible()) || qa.broadcasts.length === 1)
    .toBe(true);
  if (await dialog.isVisible()) {
    await expect(dialog).toContainText(profile.gardenName!);
    await dialog.getByRole("button", { name: "Join", exact: true }).click();
  }
  await expect(app.getByText("Successfully joined garden", { exact: true }).first()).toBeVisible({
    timeout: 45000,
  });
  await expect(header.getByRole("button", { name: "Join Garden", exact: true })).toHaveCount(0);
  const receipt = await landed(qa, 1);
  expect(getAddress(receipt.to!)).toBe(garden);
  expect(getAddress(receipt.from)).toBe(gardener);
  expect(await exactRole(gardener, "isGardenerOf")).toBe(true);
  return app;
}

test.describe("Open-garden joining", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-051 Join the designated open garden and retain membership after reload", async ({
    qa,
  }) => {
    const app = await join(qa);
    await app.goto(new URL("/home/" + membershipTarget().garden, profile.appOrigin).href);
    const header = app.getByTestId("garden-header").filter({ visible: true });
    for (const reload of [false, true]) {
      if (reload) await app.reload();
      await expect(
        header.getByRole("heading", { name: profile.gardenName, exact: true })
      ).toBeVisible({ timeout: 45000 });
      await expect(header.getByRole("button", { name: /^join garden$/i })).toHaveCount(0);
    }
  });
});
