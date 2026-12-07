// PWA-139: a member leaves the designated QA garden and every role they hold there goes with one
// signature (Hats `leaveGarden(garden)`, sent by the member; owners cannot leave). The QA gardener
// is the member. The read-only preview (QA-DEPARTURE-SHEET) opens the Leave Garden sheet, reads
// its warnings and cancels; the live case confirms the departure, checks on chain that no role is
// left and that the App stops listing the garden. Membership comes back through a later case in
// the same job (PWA-053 welcomes the gardener's request); if none did, the last step here grants
// the gardener's starting Gardener hat again as the steward. The roles held before the departure
// are kept in the private evidence folder, so the restore puts back only what this job removed.
//
// Not covered here, and named Blocked in the scopes: an owner's handover explanation (no QA
// identity owns the garden), saved work that stays blocked without membership (it needs real
// unsent work on the gardener's device), and a steward's departure with overlapping roles.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { encodeFunctionData, getAddress, parseAbi } from "viem";
import en from "../../packages/shared/src/i18n/en.json";
import { previewVerdict, untilIndexed } from "../fixtures/qa-write-safety";
import { exactRole, flags, hats, hubMembers, landed, membershipTarget } from "./qa-membership";
import {
  blocked,
  expect,
  profile,
  signInApp,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

/** The garden roles a member can hold, in the Hats module's GardenRole order (Gardener is 0). */
const ROLES = [
  { name: "Gardener", check: "isGardenerOf" },
  { name: "Evaluator", check: "isEvaluatorOf" },
  { name: "Steward", check: "isOperatorOf" },
  { name: "Owner", check: "isOwnerOf" },
  { name: "Funder", check: "isFunderOf" },
  { name: "Community", check: "isCommunityOf" },
] as const;
type RoleName = (typeof ROLES)[number]["name"];

const leaveAbi = parseAbi(["function leaveGarden(address garden)"]);
const grantAbi = parseAbi([
  "function grantRole(address garden,address account,uint8 role)",
  "function grantRoles(address garden,address[] accounts,uint8[] roles)",
]);

/** The roles the QA gardener holds in the garden now. */
async function heldRoles(): Promise<RoleName[]> {
  const { gardener } = membershipTarget();
  const held = await Promise.all(ROLES.map((role) => exactRole(gardener, role.check)));
  return ROLES.filter((_, i) => held[i]).map((role) => role.name);
}

/** The roles this job's departure removed, kept privately so the restore puts back only those. */
function receipt() {
  const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
  return join(
    profile.evidenceDir,
    `pwa-139-${createHash("sha256").update(job).digest("hex").slice(0, 16)}.json`
  );
}

/** A writing step runs only after its read-only preview passed in this job. */
function previewPassed(preview: string) {
  const decision = previewVerdict(preview, profile.evidenceDir);
  if (!decision.passed) blocked(decision.reason ?? `${preview} did not pass in this job`);
}

/** The gardener's card for the garden in Profile's My gardens, and its Leave Garden action. */
async function gardenCard(qa: QaCase) {
  const name = profile.gardenName;
  if (!name) return blocked("The environment needs the name of the designated QA garden.");
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  await app.getByRole("link", { name: "Profile", exact: true }).click();
  await expect(app.getByRole("heading", { name: "My gardens", exact: true })).toBeVisible();
  const card = app.getByRole("listitem").filter({ has: app.getByText(name, { exact: true }) });
  const none = app.getByText("No gardens yet", { exact: true });
  await expect(card.or(none).first()).toBeVisible({ timeout: 45_000 });
  if (!(await card.count()))
    blocked("Needs the QA gardener to be a member of the designated garden.");
  const leave = card.getByRole("button", { name: `Leave Garden: ${name}`, exact: true });
  await expect(leave, "the membership card offers Leave Garden").toBeVisible();
  return { app, card, leave, name };
}

/** Opens the Leave Garden sheet and reads its warnings; returns its confirm button. */
async function openSheet(app: Page, leave: Locator, name: string) {
  await leave.click();
  const sheet = app.getByRole("dialog", { name: `Leave ${name}?`, exact: true });
  await expect(sheet).toBeVisible();
  for (const key of ["effects", "queue", "obligations", "rejoin"] as const)
    await expect(sheet).toContainText(en[`app.garden.leave.${key}`]);
  await expect(sheet.getByRole("status")).toHaveCount(0, { timeout: 30_000 });
  const confirm = sheet.getByRole("button", { name: "Leave Garden", exact: true });
  if (await sheet.getByRole("alert").count())
    blocked(
      `The deployed Leave Garden is unavailable: ${await sheet.getByRole("alert").first().innerText()}`
    );
  await expect(confirm).toBeEnabled();
  return { sheet, confirm };
}

test.describe("Read the Leave Garden sheet without leaving", () => {
  test.use({ identity: "gardener" });
  test("QA-DEPARTURE-SHEET The member's Leave Garden sheet warns, then cancels without a send", async ({
    qa,
  }) => {
    const { app, card, leave, name } = await gardenCard(qa);
    const { sheet } = await openSheet(app, leave, name);
    await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(leave).toBeFocused();
    await expect(card).toBeVisible();
    expect(qa.writes).toHaveLength(0);
    expect(qa.broadcasts).toHaveLength(0);
  });
});

test.describe("PWA-139 the member leaves", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-139 A member confirms Leave Garden and every role in the garden goes", async ({
    qa,
  }) => {
    previewPassed("QA-DEPARTURE-SHEET");
    const { garden, gardener } = membershipTarget();
    const before = await heldRoles();
    if (!before.length) blocked("Needs the QA gardener to hold a role in the designated garden.");
    if (before.includes("Owner"))
      blocked("An owner hands over before leaving; the QA gardener owns it.");
    if (existsSync(receipt()))
      blocked("This job already recorded a departure; reconcile it first.");
    const { app, card, leave, name } = await gardenCard(qa);
    const { sheet, confirm } = await openSheet(app, leave, name);
    const call = encodeFunctionData({ abi: leaveAbi, functionName: "leaveGarden", args: [garden] });
    await qa.authorizeWrite(app, garden, {
      requests: [],
      contracts: [hats],
      acceptsCall: (data) => qa.broadcasts.length === 0 && data === call,
    });
    // Recorded before the send, so a restore knows what to put back even if a check fails later.
    writeFileSync(receipt(), JSON.stringify({ roles: before }), { flag: "wx", mode: 0o600 });
    await confirm.click();
    const landedReceipt = await landed(qa, 1);
    expect(getAddress(landedReceipt.from)).toBe(gardener);
    expect(getAddress(landedReceipt.to!)).toBe(hats);
    expect(await heldRoles(), "no role in the garden is left").toEqual([]);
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
      { label: "My gardens without the garden" }
    );
    await expect(card).toHaveCount(0);
  });
});

test.describe("PWA-139 the steward restores the departed member", () => {
  test.use({ identity: "steward", writes: true });
  test("PWA-139 Restore the gardener's starting Gardener hat if no later case welcomed them back", async ({
    qa,
  }) => {
    previewPassed("QA-MEMBER-PASTE");
    if (!existsSync(receipt())) blocked("Needs this job's recorded PWA-139 departure.");
    const { roles } = JSON.parse(readFileSync(receipt(), "utf8")) as { roles: RoleName[] };
    const now = await heldRoles();
    const missing = roles.filter((role) => !now.includes(role));
    if (!missing.length) return; // A later case (PWA-053's welcome) already restored them.
    if (missing.some((role) => role !== "Gardener"))
      blocked(
        `The departure also removed ${missing.filter((r) => r !== "Gardener").join(", ")}; restore those by hand under their own scope.`
      );
    if (!(await flags()).manager)
      blocked("Needs a steward who can manage the designated QA garden.");
    const { garden, gardener } = membershipTarget();
    const hub = await hubMembers(qa, "add-member");
    const dialog = hub.getByRole("dialog", { name: "Add Members", exact: true });
    await dialog.getByLabel("Role", { exact: true }).selectOption("gardener");
    await dialog.getByLabel(/Ethereum Address or ENS Name/i).fill(gardener);
    await dialog.getByRole("button", { name: /^(Add to list|Add)$/ }).click();
    await expect(dialog.getByText("1 signature", { exact: true })).toBeVisible();
    const single = encodeFunctionData({
      abi: grantAbi,
      functionName: "grantRole",
      args: [garden, gardener, 0],
    });
    const batch = encodeFunctionData({
      abi: grantAbi,
      functionName: "grantRoles",
      args: [garden, [gardener], [0]],
    });
    await qa.authorizeWrite(hub, garden, {
      requests: [],
      contracts: [hats],
      acceptsCall: (data) => qa.broadcasts.length === 0 && (data === single || data === batch),
    });
    await dialog.getByRole("button", { name: "Add 1 Gardener", exact: true }).click();
    await landed(qa, 1);
    expect(await exactRole(gardener, "isGardenerOf"), "the Gardener hat is back").toBe(true);
  });
});
