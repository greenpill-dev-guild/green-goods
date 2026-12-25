import type { Page } from "@playwright/test";
import { activeInjection } from "../fixtures/qa-injection";
import {
  forgetQueueReading,
  gaveUpSubmit,
  onDevice,
  queuedWork,
  rememberActiveGarden,
  removeDevice,
  seedDevice,
} from "../fixtures/qa-injection-device";
import { query } from "./qa-indexer";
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

async function signedInHome(qa: QaCase): Promise<{ app: Page; home: string; indexer: string }> {
  const app = await qa.openApp();
  // The indexer endpoint the App queries, from its own requests.
  const indexers: string[] = [];
  app.on("request", (request) => {
    if (/\/v1\/graphql(?:\?|$)/.test(request.url())) indexers.push(request.url());
  });
  await signInApp(app);
  const home = new URL("/home", app.url()).href;
  await app.goto(home);
  await expect
    .poll(() => indexers.length, { message: "the App's indexer", timeout: 30_000 })
    .toBeGreaterThan(0);
  return { app, home, indexer: indexers[0] };
}

const chip = (page: Page) => page.locator('[data-component="GardenChip"]');

/**
 * Home as a fresh tab opens it. The arrival toast fires once per tab session, and a new tab shares
 * the device's storage but starts with empty sessionStorage, so this tab's session storage is
 * cleared before Home loads. (The installed App opens no second window for the same page.)
 */
async function freshHome(app: Page, home: string, gardenName: string): Promise<void> {
  await app.evaluate(() => sessionStorage.clear());
  await app.goto(home);
  await expect(chip(app), "Home opens in the QA garden").toContainText(gardenName, {
    timeout: 45_000,
  });
}

/** The toast shows 700 ms after Home settles; waiting well past that proves none is coming. */
async function noArrivalToast(tab: Page, reason: string): Promise<void> {
  await tab.waitForTimeout(3_000);
  await expect(tab.getByText("Work is waiting to sync", { exact: true }), reason).toHaveCount(0);
}

test("PWA-069 Arrival toast names the uploads still on this phone and its action lands", async ({
  qa,
}) => {
  const { garden, chainId, gardener, gardenName } = settings();
  const { app, home, indexer } = await signedInHome(qa);
  if (!activeInjection())
    blocked(
      "Needs work queued on this device, in the active garden and in another of the gardener's gardens; a fresh browser holds none (run with injected state)."
    );

  // The second garden, read as the page reads it (the scenario may add the gardener to one).
  const { Garden } = await query<{ Garden: Parameters<typeof memberGardens>[0] }>(
    app,
    indexer,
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
  await freshHome(app, home, gardenName);
  await expect(app.getByText("Work is waiting to sync", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    app.getByText("Some of your work hasn't uploaded yet.", { exact: true })
  ).toBeVisible();
  await app.getByRole("button", { name: "Review", exact: true }).click();
  const yourWork = app.getByRole("dialog", { name: "Your Work" });
  await expect(yourWork, "Review opens Your Work").toBeVisible();
  await expect(
    yourWork.getByRole("group", { name: "Work sections" }).getByRole("button", { name: "Pending" }),
    "Your Work opens on Pending"
  ).toHaveAttribute("aria-current", "true");
  await app.goto(home);
  await expect(chip(app)).toContainText(gardenName, { timeout: 45_000 });
  await noArrivalToast(app, "a reload in the same tab shows no second toast");
  await removeDevice(app, [here]);

  // 2. Work queued only in another of the gardener's gardens: the toast names it, and See Your
  // Gardens opens the switcher without switching.
  const there = queuedWork({
    account: gardener,
    chainId,
    garden: other.id,
    title: "QA queued work (other garden)",
  });
  await seedDevice(app, [there], `work queued only in ${other.name}`);
  await freshHome(app, home, gardenName);
  await expect(app.getByText("Work is waiting to sync", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    app.getByText(`Some of your work in ${other.name} hasn't uploaded yet.`, { exact: true })
  ).toBeVisible();
  await app.getByRole("button", { name: "See Your Gardens", exact: true }).click();
  await expect(
    app.getByRole("dialog", { name: "Your Gardens" }),
    "See Your Gardens opens the switcher"
  ).toBeVisible();
  await expect(chip(app), "nothing switched").toContainText(gardenName);
  await removeDevice(app, [there]);

  // 3. Nothing queued: no toast, and none after a reload.
  await freshHome(app, home, gardenName);
  await noArrivalToast(app, "nothing queued shows no toast");
  await app.reload();
  await expect(chip(app)).toContainText(gardenName, { timeout: 45_000 });
  await noArrivalToast(app, "nothing queued shows no toast after a reload");
});

test("PWA-113 Discard removes a commitment act that gave up", async ({ qa }) => {
  const { chainId, gardener } = settings();
  const { app, home } = await signedInHome(qa);
  if (!activeInjection())
    blocked(
      "Needs a commitment act that gave up on this device; a fresh browser holds none (run with injected state)."
    );

  // A live promise on the gardener's own list, as the drawer shows it. The scenario supplies one,
  // so an empty drawer here is a failure, not a missing fixture.
  const openDrawer = async () => {
    await app.goto(home);
    await app.getByRole("button", { name: /^(Open Promises|Promises, )/ }).click();
  };
  await openDrawer();
  // The drawer's own rows; Home lists promises of its own underneath.
  const rows = app.getByRole("dialog").locator('[data-component="CommitmentRow"]');
  await expect(rows.first(), "the drawer lists the gardener's live promise").toBeVisible({
    timeout: 30_000,
  });
  await rows.first().click();
  await expect(app).toHaveURL(/\/home\/0x[0-9a-f]{40}\/commitments\/\d+$/i);
  const [, garden, commitmentId] =
    new URL(app.url()).pathname.match(/^\/home\/(0x[0-9a-fA-F]{40})\/commitments\/(\d+)$/) ?? [];

  const act = gaveUpSubmit({
    account: gardener,
    chainId,
    garden,
    commitmentId: BigInt(commitmentId),
  });
  await seedDevice(app, [act], `a Submit for Confirmation on promise ${commitmentId} that gave up`);
  await forgetQueueReading(app);

  // The drawer marks exactly one promise, and it opens the promise the act belongs to: the row is
  // found by its mark and checked by its id, not by its title, which loads after its units.
  await openDrawer();
  await expect(rows.first(), "the drawer has loaded").toBeVisible({ timeout: 30_000 });
  const marked = app
    .getByRole("dialog")
    .locator('[data-component="CommitmentRow"][data-pending="sendFailed"]');
  await expect(marked, "the drawer marks the promise whose act gave up").toHaveCount(1, {
    timeout: 30_000,
  });
  // Its place in the list, which the mark does not change: the drawer orders by what needs the
  // gardener, then by promise id.
  const place = await rows.evaluateAll((all) =>
    all.findIndex((row) => row.getAttribute("data-pending") === "sendFailed")
  );
  await marked.click();
  await expect(app, "the marked row is that promise").toHaveURL(
    new RegExp(`/commitments/${commitmentId}$`)
  );

  const alert = app.getByRole("alert").filter({ hasText: "The send gave up" });
  await expect(alert, "the promise shows the act that gave up").toBeVisible({ timeout: 30_000 });
  await expect(
    alert.getByText("It stopped after several tries. Nothing else is affected.", { exact: true })
  ).toBeVisible();
  await alert.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(alert, "Discard removes the alert").toHaveCount(0);
  expect(await onDevice(app, act), "the queue no longer holds the act").toBe(false);

  // The same promise stays listed, in the same place, without its mark.
  await openDrawer();
  const same = rows.nth(place);
  await expect(same, "the promise is still listed").toBeVisible({ timeout: 30_000 });
  await expect(same, "its failure mark clears").not.toHaveAttribute("data-pending", "sendFailed");
  await expect(marked, "no promise is marked").toHaveCount(0);
  await same.click();
  await expect(app, "it is the same promise").toHaveURL(
    new RegExp(`/commitments/${commitmentId}$`)
  );
});
