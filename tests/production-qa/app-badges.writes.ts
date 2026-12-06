// Lane B App case PWA-063 (QA catalog): claim a GreenWill badge from the App's profile as the QA
// gardener, and read the feedback for a failed and a successful claim. The read-only preview
// (QA-BADGE-FEEDBACK) opens a badge that is ready to claim, lets the wallet's send fail once and
// then rejects the next one, so it reads both messages and checks the unsigned claim call. The
// catalog case forces the same failure, then claims Genesis, the badge Afo's approval names
// (tests/production-qa/qa-test.ts): one zero-value GreenWill.claimBadge call. A badge is permanent,
// so once the QA gardener holds Genesis the claim is spent, and QA-BADGE-EARNED reads it instead.
import type { Locator, Page } from "@playwright/test";
import { createPublicClient, decodeFunctionData, getAddress, http, parseAbi } from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { expectPrompts, openWatchedApp } from "./qa-app-promise";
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
import { promptedSends, type PromptAnswer } from "./qa-wallet-prompt";

const greenWill = getAddress(deployment.greenWill);
const abi = parseAbi([
  "function claimBadge(bytes32 badgeId, bytes claimData) returns (uint256)",
  "function hasBadge(bytes32 badgeId, address account) view returns (bool)",
]);
const rpc = createPublicClient({ chain: arbitrum, transport: http() });
/** The badge ids the App claims with (packages/shared/src/types/greenwill.ts). */
const BADGES = {
  Genesis: "0x019f6193080fa2ce1eb4082321d3fc1563ca3ee6f96dc5b2092d4bd08cc1b2cb",
  "First Work": "0xcf9804d3da2c8f716a32449c2b67e5dfa650d9335bc0be6c8a48b9a99ad1efde",
  "First Support": "0x6fc67c6755ce3ed4ebb1672f2ee106e26f5ba6e37f0f76c2b2541991212dcdc4",
} as const;
type BadgeTitle = keyof typeof BADGES;
/** The badge the write approval names. */
const APPROVED: BadgeTitle = "Genesis";

/** Whether the QA gardener holds a badge on chain. */
async function holds(title: BadgeTitle): Promise<boolean> {
  const gardener = identityAddress("gardener");
  if (!gardener) throw new Error("The private QA settings name no gardener address");
  return rpc.readContract({
    address: greenWill,
    abi,
    functionName: "hasBadge",
    args: [BADGES[title], getAddress(gardener)],
  });
}

/** The profile's badge grid, and one badge's tile by its name ("View Genesis badge"). */
async function badgeTile(app: Page, title: BadgeTitle) {
  await app.goto(new URL("/home/profile?tab=badges", profile.appOrigin).href);
  const grid = app.getByTestId("profile-badge-grid");
  await expect(grid).toBeVisible({ timeout: 60_000 });
  return grid.getByRole("button", { name: `View ${title} badge`, exact: true });
}

/**
 * Waits until the badge's own tile reads Earned, reloading every 15 seconds for up to five minutes:
 * the badge list can trail the block.
 */
async function readsEarned(app: Page, title: BadgeTitle) {
  await expect
    .poll(
      async () => {
        const tile = await badgeTile(app, title);
        await expect(tile).toBeVisible({ timeout: 30_000 });
        return (await tile.innerText()).includes("Earned");
      },
      { message: `${title} reads Earned`, intervals: [15_000], timeout: 300_000 }
    )
    .toBe(true);
}

/** Opens the profile's badges and the first badge ready to claim, or reports that none is. */
async function openClaimable(app: Page) {
  await app.goto(new URL("/home/profile?tab=badges", profile.appOrigin).href);
  const grid = app.getByTestId("profile-badge-grid");
  await expect(grid).toBeVisible({ timeout: 60_000 });
  const tile = grid
    .locator('button[data-pressable="card"]')
    .filter({ hasText: "Ready to claim" })
    .first();
  if (!(await tile.isVisible({ timeout: 15_000 }).catch(() => false)))
    blocked(
      "Needs a GreenWill badge the QA gardener can claim (Genesis, First Work or First Support)."
    );
  const name = (await tile.getAttribute("aria-label")) ?? (await tile.innerText());
  const title = (Object.keys(BADGES) as BadgeTitle[]).find((badge) => name.includes(badge));
  if (!title) throw new Error(`The claimable tile names no known badge: ${name}`);
  test.info().annotations.push({ type: "badge", description: `${title} (${BADGES[title]})` });
  await tile.click();
  const dialog = app.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  const claim = dialog.getByRole("button", { name: `Claim ${title}`, exact: true });
  await expect(claim).toBeEnabled();
  return { title, dialog, claim, tile };
}

/**
 * A claim whose send fails at the wallet shows a clear failure, not silence. A claim the badge
 * contract turns down fails before the wallet is asked; that is a failure message too, but then the
 * badge cannot be claimed, so the case stops there.
 */
async function failedClaim(app: Page, title: BadgeTitle, dialog: Locator, claim: Locator) {
  await claim.click();
  const failure = dialog.getByText(`Couldn't claim ${title}`, { exact: true });
  await expect(failure, "the failed claim says so").toBeVisible({ timeout: 60_000 });
  const sends = await promptedSends(app);
  if (!sends.length)
    blocked(
      `The badge contract turns down the QA gardener's ${title} claim before the wallet: ${await dialog.innerText()}`
    );
  expect(sends).toHaveLength(1);
  const [send] = sends;
  const { functionName, args } = decodeFunctionData({ abi, data: send.data });
  expect({ to: send.to, value: send.value, functionName, badgeId: args[0] }).toEqual({
    to: greenWill,
    value: 0n,
    functionName: "claimBadge",
    badgeId: BADGES[title],
  });
  expect(send.answer).toBe("fail");
  return send.data;
}

async function preview(qa: QaCase) {
  const plan: PromptAnswer[] = ["fail"];
  const app = await openWatchedApp(qa, plan);
  const { title, dialog, claim } = await openClaimable(app);
  const data = await failedClaim(app, title, dialog, claim);
  // Claiming again asks the wallet again; rejected, it says nothing was sent.
  await claim.click();
  await expect(dialog.getByText("Claim canceled", { exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await expect(
    dialog.getByText("Nothing was sent. You can claim it whenever you're ready.", { exact: true })
  ).toBeVisible();
  const sends = await expectPrompts(app, 2);
  expect(sends[1]).toMatchObject({ to: greenWill, data, value: 0n, answer: "reject" });
  expect(qa.broadcasts).toEqual([]);
}

async function claimBadge(qa: QaCase) {
  if (!profile.gardenAddress) blocked("Needs the designated QA garden for the write approval.");
  if (await holds(APPROVED))
    blocked(
      `The QA gardener already holds ${APPROVED}, so this job's one claim is spent; QA-BADGE-EARNED reads it.`
    );
  const app = await openWatchedApp(qa, ["fail", "pass"]);
  const tile = await badgeTile(app, APPROVED);
  await expect(tile).toContainText("Ready to claim", { timeout: 30_000 });
  await tile.click();
  const dialog = app.getByRole("dialog", { name: APPROVED });
  await expect(dialog).toBeVisible();
  const claim = dialog.getByRole("button", { name: `Claim ${APPROVED}`, exact: true });
  await expect(claim).toBeEnabled();
  const data = await failedClaim(app, APPROVED, dialog, claim);
  await qa.authorizeWrite(app, profile.gardenAddress, {
    requests: [],
    contracts: [greenWill],
    acceptsCall: (call) => call === data,
  });
  await claim.click();
  await expect
    .poll(() => qa.broadcasts.length, { message: "the claim was sent", timeout: 180_000 })
    .toBe(1);
  await qa.confirmBroadcasts();
  await expect(dialog.getByText(`${APPROVED} badge claimed`, { exact: true })).toBeVisible({
    timeout: 90_000,
  });
  await expect(dialog.getByText("It's in your badges now.", { exact: true })).toBeVisible();
  expect(await holds(APPROVED)).toBe(true);
  await app.keyboard.press("Escape");
  await readsEarned(app, APPROVED);
  expect(qa.broadcasts).toHaveLength(1);
}

test.describe("Badge previews", () => {
  test.use({ identity: "gardener" });
  test("QA-BADGE-FEEDBACK Read a failed and a canceled badge claim without claiming", async ({
    qa,
  }) => preview(qa));
  test("QA-BADGE-EARNED Read the QA gardener's Genesis badge as Earned", async ({ qa }) => {
    if (!(await holds(APPROVED)))
      blocked(`The QA gardener does not hold ${APPROVED} on chain yet.`);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    await readsEarned(app, APPROVED);
    const tile = await badgeTile(app, APPROVED);
    await tile.click();
    const dialog = app.getByRole("dialog", { name: APPROVED });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Earned");
    await expect(
      dialog.getByRole("button", { name: `Claim ${APPROVED}`, exact: true })
    ).toHaveCount(0);
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Badge claims", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-063 Claim a badge and read the feedback on success and failure", async ({ qa }) =>
    claimBadge(qa));
});
