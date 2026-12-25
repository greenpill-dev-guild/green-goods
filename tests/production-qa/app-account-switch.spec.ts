// PWA-132: two accounts take turns on one device. Account A, the QA gardener, leaves queued Work and
// a commitment act that gave up on this browser; account B, the QA steward, signs in after A signs
// out. B must start with default filters and reach none of A's items, and A must find them again.
// The QA wallet switches its account as its owner would in a wallet (qa.switchWallet), and the
// browser's storage stays, so both accounts use one device. The queued rows exist only on a device,
// so they are injected state (tests/fixtures/qa-injection-device.ts): without
// GREEN_GOODS_QA_INJECT=1 the case is Blocked.
import type { Locator, Page } from "@playwright/test";
import { activeInjection } from "../fixtures/qa-injection";
import {
  forgetQueueReading,
  gaveUpSubmit,
  onDevice,
  queuedWork,
  seedDevice,
} from "../fixtures/qa-injection-device";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInApp,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

test.use({ identity: "gardener", switchableWallet: true });

const WORK_TITLE = "SYNTHETIC QA ONLY - PWA-132 queued work";

function settings() {
  const garden = profile.gardenAddress;
  const chainId = profile.chainId;
  const gardener = identityAddress("gardener");
  if (!garden || !chainId || !gardener || !identityAddress("steward"))
    throw new Error("The private profile must name the QA gardener, steward, garden and chain.");
  return { garden, chainId, gardener };
}

const drawerRows = (app: Page) =>
  app.getByRole("dialog").locator('[data-component="CommitmentRow"]');
const failedRow = (app: Page) =>
  app.getByRole("dialog").locator('[data-component="CommitmentRow"][data-pending="sendFailed"]');
const gaveUp = (app: Page) => app.getByRole("alert").filter({ hasText: "The send gave up" });

/** Home as a new tab opens it: a fresh tab session, so an arrival toast may show once. */
async function freshHome(app: Page, home: string): Promise<void> {
  await app.evaluate(() => sessionStorage.clear());
  await app.goto(home);
  await expect(app.getByTestId("authenticated-nav")).toBeVisible({ timeout: 45_000 });
}

async function openDrawer(app: Page, home: string): Promise<void> {
  await app.goto(home);
  await app.getByRole("button", { name: /^(Open Promises|Promises, )/ }).click();
}

/** Your Work's Pending list, opened from Home once it has loaded: its rows, or the empty state. */
async function yourWork(app: Page, home: string): Promise<Locator> {
  const sheet = app.getByRole("dialog", { name: "Your Work" });
  await app.goto(home);
  const button = app.getByTestId("work-dashboard-button");
  await expect(button).toBeEnabled({ timeout: 30_000 });
  if (!(await sheet.isVisible())) await button.click();
  await expect(sheet, "Your Work opens").toBeVisible({ timeout: 30_000 });
  await expect(
    sheet.getByTestId("pending-list").or(sheet.getByText("Nothing pending", { exact: true }))
  ).toBeVisible({ timeout: 30_000 });
  return sheet;
}

/** Explore's Filters button: its text counts the filters in force, empty at the defaults. */
async function exploreFilters(app: Page): Promise<Locator> {
  await app.goto(new URL("/home/explore", app.url()).href);
  await expect(app.getByRole("heading", { name: "Explore Gardens", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  return app.getByRole("button", { name: "Filters", exact: true });
}

async function sortByName(app: Page): Promise<void> {
  const filters = await exploreFilters(app);
  await filters.click();
  const sheet = app.getByRole("dialog", { name: "Filter Gardens" });
  await sheet.getByRole("button", { name: "Name (A-Z)", exact: true }).click();
  await sheet.getByRole("button", { name: /close/i }).click();
  await expect(sheet).toBeHidden();
  await expect(filters).toHaveText("1");
}

async function signOut(app: Page): Promise<void> {
  // From Profile itself: a promise page keeps the tab bar inert behind it.
  await app.goto(new URL("/home/profile", app.url()).href);
  await app.getByRole("button", { name: "Logout", exact: true }).click({ timeout: 30_000 });
  await expect(app.getByTestId("authenticated-nav"), "signed out").toHaveCount(0, {
    timeout: 30_000,
  });
}

test("PWA-132 Another account on this device starts fresh and cannot reach the first account's queued work and acts", async ({
  qa,
}) => {
  test.setTimeout(360_000);
  const { garden, chainId, gardener } = settings();
  const app = await qa.openApp();
  // The terms sheet can cover Home after either account signs in; it is skipped, never accepted.
  await skipTermsWhenAsked(app);
  await signInApp(app);
  const home = new URL("/home", app.url()).href;
  if (!activeInjection())
    blocked(
      "Needs queued Work and a commitment act for one account on this device; a fresh browser holds none (run with injected state)."
    );

  // A's live promise, from its own drawer (the scenario supplies one), to carry its act.
  await openDrawer(app, home);
  await expect(drawerRows(app).first(), "the drawer lists A's live promise").toBeVisible({
    timeout: 30_000,
  });
  await drawerRows(app).first().click();
  await expect(app).toHaveURL(/\/home\/0x[0-9a-f]{40}\/commitments\/\d+$/i);
  const promise = new URL(app.url()).pathname;
  const [, promiseGarden, commitmentId] =
    promise.match(/^\/home\/(0x[0-9a-fA-F]{40})\/commitments\/(\d+)$/) ?? [];

  // A's device state: a filter, queued Work and an act that gave up.
  await sortByName(app);
  const work = queuedWork({ account: gardener, chainId, garden, title: WORK_TITLE });
  const act = gaveUpSubmit({
    account: gardener,
    chainId,
    garden: promiseGarden,
    commitmentId: BigInt(commitmentId),
  });
  await seedDevice(
    app,
    [work, act],
    `account A's queued work in the QA garden and its Submit for Confirmation on promise ${commitmentId} that gave up`
  );
  await forgetQueueReading(app);

  /** What account A must find, here and after it comes back. */
  const expectAsOwnState = async (when: string) => {
    await expect(
      (await yourWork(app, home)).getByText(WORK_TITLE, { exact: true }),
      `${when}: A's queued work is in A's Pending`
    ).toBeVisible({ timeout: 30_000 });
    await openDrawer(app, home);
    await expect(drawerRows(app).first()).toBeVisible({ timeout: 30_000 });
    await expect(failedRow(app), `${when}: A's drawer marks the act that gave up`).toHaveCount(1, {
      timeout: 30_000,
    });
    await app.goto(new URL(promise, app.url()).href);
    await expect(gaveUp(app), `${when}: A's promise shows the act`).toBeVisible({
      timeout: 30_000,
    });
    await expect(gaveUp(app).getByRole("button", { name: "Discard", exact: true })).toBeVisible();
  };

  /** What account B must not reach, after A leaves and after B reloads. */
  const expectNothingOfA = async (when: string) => {
    await expect(
      (await yourWork(app, home)).getByText(WORK_TITLE, { exact: true }),
      `${when}: B's Pending has none of A's work`
    ).toHaveCount(0);
    await openDrawer(app, home);
    const drawer = app.getByRole("dialog");
    await expect(
      drawer
        .getByRole("group", { name: "Filter by kind" })
        .or(drawer.getByText("Nothing moving right now", { exact: true }))
        .first(),
      "B's drawer has loaded"
    ).toBeVisible({ timeout: 30_000 });
    await expect(failedRow(app), `${when}: B's drawer marks none of A's acts`).toHaveCount(0);
    await expect(
      drawer.getByText(/could not be sent\. Nothing else is affected\./),
      `${when}: B's drawer counts none of A's failures`
    ).toHaveCount(0);
    await app.goto(new URL(promise, app.url()).href);
    await expect(
      app.locator('[data-component="CommitmentStatusBand"]'),
      `${when}: B reads the promise itself`
    ).toBeVisible({ timeout: 30_000 });
    await expect(gaveUp(app), `${when}: B sees no act of A's to send or discard`).toHaveCount(0);
  };

  // A sees its own state, before and after reloading.
  await freshHome(app, home);
  await expect(
    app.getByText("Work is waiting to sync", { exact: true }),
    "A is told its work waits"
  ).toBeVisible({ timeout: 15_000 });
  await expectAsOwnState("A");
  await app.reload();
  await expect(await exploreFilters(app), "A's reload keeps A's filter").toHaveText("1");
  await expectAsOwnState("A after a reload");

  // B signs in on the same device.
  await signOut(app);
  await qa.switchWallet("steward");
  await signInApp(app);
  await expect(await exploreFilters(app), "B starts with the default filters").toHaveText("");
  await freshHome(app, home);
  await app.waitForTimeout(3_000);
  await expect(
    app.getByText("Work is waiting to sync", { exact: true }),
    "B is not told of A's work"
  ).toHaveCount(0);
  await expectNothingOfA("B");
  await sortByName(app);
  await app.reload();
  await expect(await exploreFilters(app), "B's reload keeps B's filter").toHaveText("1");
  await expectNothingOfA("B after a reload");

  // A comes back to find its items, and none of B's filters.
  await signOut(app);
  await qa.switchWallet("gardener");
  await signInApp(app);
  await expect(await exploreFilters(app), "A does not inherit B's filter").toHaveText("");
  await expectAsOwnState("A again");
  await app.reload();
  await expectAsOwnState("A again after a reload");
  expect(await onDevice(app, work), "A's queued work is still on this device").toBe(true);
  expect(await onDevice(app, act), "A's act is still on this device").toBe(true);
});
