import type { Page } from "@playwright/test";
import { activeInjection } from "../fixtures/qa-injection";
import {
  gaveUpSubmit,
  onDevice,
  queuedWork,
  rememberActiveGarden,
  removeDevice,
  seedDevice,
} from "../fixtures/qa-injection-device";
import { deployedIndexer, query } from "./qa-indexer";
import { MEMBER_GARDENS, memberGardens } from "./qa-scenarios-device";
import { blocked, expect, identityAddress, profile, type QaCase, signInApp, test } from "./qa-test";

test.use({ identity: "gardener" });

// Device-local state: queued work and acts that gave up exist only in this browser's job queue, so
// a live run in a fresh browser has none and is Blocked. With GREEN_GOODS_QA_INJECT=1 each case
// writes the rows the App would have stored (qa-injection-device.ts). QA signs in to the App with
// the browser's wallet, not a passkey; neither the arrival toast nor Discard depends on which.

function settings() {
  const garden = profile.gardenAddress;
  const chainId = profile.chainId;
  const gardener = identityAddress("gardener");
  if (!garden || !chainId || !gardener || !profile.gardenName)
    throw new Error("The private profile must name the QA gardener, garden and chain.");
  return { garden, chainId, gardener, gardenName: profile.gardenName };
}

async function signedInHome(qa: QaCase): Promise<{ app: Page; home: string }> {
  const app = await qa.openApp();
  await signInApp(app);
  const home = new URL("/home", app.url()).href;
  await app.goto(home);
  return { app, home };
}

const chip = (page: Page) => page.locator('[data-component="GardenChip"]');

/**
 * Home in a new tab: the arrival toast fires once per tab, and the sign-in tab already had its turn.
 * The tab is ready once the header names the active garden.
 */
async function freshHome(qa: QaCase, home: string, gardenName: string): Promise<Page> {
  const tab = await qa.openApp();
  await tab.goto(home);
  await expect(chip(tab), "Home opens in the QA garden").toContainText(gardenName, {
    timeout: 45_000,
  });
  return tab;
}

/** The toast shows 700 ms after Home settles; waiting well past that proves none is coming. */
async function noArrivalToast(tab: Page, reason: string): Promise<void> {
  await tab.waitForTimeout(3_000);
  await expect(tab.getByText("Work is waiting to sync", { exact: true }), reason).toHaveCount(0);
}

/**
 * The App re-reads its queue on a queue event or when the tab regains focus, and a reload restores
 * its last reading first. Rows written outside the App raise no event, so if the change has not
 * shown, the tab regains focus once, as when the person comes back to it, and the receipt says so.
 */
async function shows(page: Page, check: () => Promise<void>): Promise<void> {
  try {
    await check();
  } catch {
    test.info().annotations.push({
      type: "note",
      description: "the App showed the seeded queue only after the tab regained focus",
    });
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await check();
  }
}

test("PWA-069 Arrival toast names the uploads still on this phone and its action lands", async ({
  qa,
}) => {
  const { garden, chainId, gardener, gardenName } = settings();
  const { app, home } = await signedInHome(qa);
  if (!activeInjection())
    blocked(
      "Needs work queued on this device, in the active garden and in another of the gardener's gardens; a fresh browser holds none (run with injected state)."
    );

  // The second garden, read as the page reads it (the scenario may add the gardener to one).
  const endpoint = await deployedIndexer(app);
  const { Garden } = await query<{ Garden: Parameters<typeof memberGardens>[0] }>(
    app,
    endpoint,
    MEMBER_GARDENS,
    { chainId }
  );
  const other = memberGardens(Garden, gardener).find(
    (candidate) => candidate.id.toLowerCase() !== garden.toLowerCase()
  );
  if (!other) throw new Error("The scenario left the QA gardener with only the QA garden.");

  // With two gardens and none chosen, everything counts as in scope; the QA garden is the one this
  // device last chose.
  await rememberActiveGarden(app, {
    chainId,
    account: gardener,
    garden,
    description: "the QA garden remembered as the active garden",
  });

  // 1. Work queued in the active garden: Review opens Your Work on Pending, once per tab.
  const here = queuedWork({ account: gardener, chainId, garden, title: "QA queued work (active)" });
  await seedDevice(app, [here], "work queued in the QA garden");
  const first = await freshHome(qa, home, gardenName);
  await expect(first.getByText("Work is waiting to sync", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    first.getByText("Some of your work hasn't uploaded yet.", { exact: true })
  ).toBeVisible();
  await first.getByRole("button", { name: "Review", exact: true }).click();
  const yourWork = first.getByRole("dialog", { name: "Your Work" });
  await expect(yourWork, "Review opens Your Work").toBeVisible();
  await expect(
    yourWork.getByRole("group", { name: "Work sections" }).getByRole("button", { name: "Pending" }),
    "Your Work opens on Pending"
  ).toHaveAttribute("aria-current", "true");
  await first.goto(home);
  await expect(chip(first)).toContainText(gardenName, { timeout: 45_000 });
  await noArrivalToast(first, "a reload in the same tab shows no second toast");
  await removeDevice(app, [here]);
  await first.close();

  // 2. Work queued only in another of the gardener's gardens: the toast names it, and See Your
  // Gardens opens the switcher without switching.
  const there = queuedWork({
    account: gardener,
    chainId,
    garden: other.id,
    title: "QA queued work (other garden)",
  });
  await seedDevice(app, [there], `work queued only in ${other.name}`);
  const second = await freshHome(qa, home, gardenName);
  await expect(second.getByText("Work is waiting to sync", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    second.getByText(`Some of your work in ${other.name} hasn't uploaded yet.`, { exact: true })
  ).toBeVisible();
  await second.getByRole("button", { name: "See Your Gardens", exact: true }).click();
  await expect(
    second.getByRole("dialog", { name: "Your Gardens" }),
    "See Your Gardens opens the switcher"
  ).toBeVisible();
  await expect(chip(second), "nothing switched").toContainText(gardenName);
  await removeDevice(app, [there]);
  await second.close();

  // 3. Nothing queued: no toast, and none after a reload.
  const third = await freshHome(qa, home, gardenName);
  await noArrivalToast(third, "nothing queued shows no toast");
  await third.reload();
  await expect(chip(third)).toContainText(gardenName, { timeout: 45_000 });
  await noArrivalToast(third, "nothing queued shows no toast after a reload");
});

test("PWA-113 Discard removes a commitment act that gave up", async ({ qa }) => {
  const { chainId, gardener } = settings();
  const { app, home } = await signedInHome(qa);
  if (!activeInjection())
    blocked(
      "Needs a commitment act that gave up on this device; a fresh browser holds none (run with injected state)."
    );

  // A live promise on the gardener's own list, as the drawer shows it.
  const openDrawer = async () => {
    await app.goto(home);
    await app.getByRole("button", { name: /^(Open Promises|Promises, )/ }).click();
  };
  await openDrawer();
  const rows = app.locator('[data-component="CommitmentRow"]');
  const listed = await rows
    .first()
    .waitFor({ state: "visible", timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  if (!listed) blocked("Needs a live promise on the QA gardener's list to carry the act.");
  // A row names its promise once the promise's words have loaded; until then it shows its units.
  await app.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  const title = (await rows.first().innerText()).split("\n")[0].trim();
  await rows.first().click();
  await expect(app).toHaveURL(/\/home\/0x[0-9a-f]{40}\/commitments\/\d+$/i);
  const [, garden, commitmentId] =
    new URL(app.url()).pathname.match(/^\/home\/(0x[0-9a-fA-F]{40})\/commitments\/(\d+)$/) ?? [];
  const detail = app.url();

  const act = gaveUpSubmit({
    account: gardener,
    chainId,
    garden,
    commitmentId: BigInt(commitmentId),
  });
  await seedDevice(app, [act], `a Submit for Confirmation on promise ${commitmentId} that gave up`);

  // The drawer marks the promise's row before the act is discarded.
  await openDrawer();
  const row = rows.filter({ hasText: title }).first();
  await shows(app, () =>
    expect(row, "the drawer marks the promise whose act gave up").toHaveAttribute(
      "data-pending",
      "sendFailed",
      { timeout: 15_000 }
    )
  );

  await app.goto(detail);
  const alert = app.getByRole("alert").filter({ hasText: "The send gave up" });
  await shows(app, () =>
    expect(alert, "the promise shows the act that gave up").toBeVisible({ timeout: 15_000 })
  );
  await expect(
    alert.getByText("It stopped after several tries. Nothing else is affected.", { exact: true })
  ).toBeVisible();
  await alert.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(alert, "Discard removes the alert").toHaveCount(0);
  expect(await onDevice(app, act), "the queue no longer holds the act").toBe(false);

  await openDrawer();
  await expect(row, "the promise is listed again").toBeVisible({ timeout: 30_000 });
  await expect(row, "the drawer's failure mark clears").not.toHaveAttribute(
    "data-pending",
    "sendFailed"
  );
});
