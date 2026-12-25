// PWA-149: the Home bell for two accounts in two gardens on one device. The QA gardener and the QA
// steward take turns in one browser (qa.switchWallet), so the device keeps one bell record per
// chain, account and garden (useGardenNotifications.ts). The case opens the bell, moves between its
// tabs, follows an event, clears the list and reloads; then it switches gardens and accounts and
// reads the bell offline and with a source that cannot be read.
//
// The QA accounts hold roles in one garden, and their events there fall out of the bell's week, so
// the case runs on injected state (qa-scenarios-app-pools.ts): a second real garden where both read
// as members, and Work and Promise events inside the week. Without GREEN_GOODS_QA_INJECT=1 it is
// Blocked. Each account's active garden is device state the App keeps per account, set here with
// rememberActiveGarden (tests/fixtures/qa-injection-device.ts) so Home opens in the QA garden.
import type { Locator, Page } from "@playwright/test";
import { rememberActiveGarden } from "../fixtures/qa-injection-device";
import { query } from "./qa-indexer";
import { MEMBER_GARDENS, memberGardens } from "./qa-scenarios-device";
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

/** Where the App keeps the bell's seen and cleared marks (useGardenNotificationsSeenStore). */
const SEEN_KEY = "green-goods:garden-notifications-seen";
const INDEXER = /\/v1\/graphql(?:\?|$)/;
const EAS = /easscan\.org\/graphql/;
const EMPTY_INBOX = "What happens in this garden shows up here.";
const PARTIAL = "Some events couldn't be read. Nothing was lost.";

type Marks = { seen: Record<string, number>; cleared?: Record<string, number> };

function settings() {
  const garden = profile.gardenAddress;
  const chainId = profile.chainId;
  const gardener = identityAddress("gardener");
  const steward = identityAddress("steward");
  if (!garden || !chainId || !gardener || !steward || !profile.gardenName)
    throw new Error("The private profile must name the QA gardener, steward, garden and chain.");
  return { garden, chainId, gardener, steward, gardenName: profile.gardenName };
}

const chip = (app: Page) => app.locator('[data-component="GardenChip"]').first();
const bell = (app: Page) => app.getByTestId("notifications-button");
const sheetOf = (app: Page) => app.getByRole("dialog", { name: "Notifications" });
const rows = (sheet: Locator, kind?: string) =>
  sheet.locator(
    kind
      ? `[data-component="NotificationRow"][data-kind="${kind}"]`
      : '[data-component="NotificationRow"]'
  );
const tab = (sheet: Locator, name: "All" | "Work" | "Promises") =>
  sheet.getByRole("tab", { name, exact: true });

/** The events the bell counts as new: its name is "Notifications, N new", or "Notifications". */
async function newCount(app: Page): Promise<number> {
  const label = (await bell(app).getAttribute("aria-label")) ?? "";
  const match = label.match(/(\d+) new/);
  return match ? Number(match[1]) : 0;
}

/** This device's bell marks, by scope `chainId:account:garden`. */
async function marks(app: Page): Promise<Record<string, Marks>> {
  return app.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? "null")?.state?.seenByScope ?? {},
    SEEN_KEY
  );
}

async function openBell(app: Page): Promise<Locator> {
  await bell(app).click();
  const sheet = sheetOf(app);
  await expect(sheet, "the bell opens its sheet").toBeVisible({ timeout: 15_000 });
  await expect(tab(sheet, "All"), "the sheet opens on All").toHaveAttribute(
    "aria-selected",
    "true"
  );
  return sheet;
}

async function closeBell(app: Page): Promise<void> {
  const sheet = sheetOf(app);
  await sheet
    .getByRole("button", { name: /^close/i })
    .first()
    .click();
  await expect(sheet).toBeHidden({ timeout: 15_000 });
}

async function homeIn(app: Page, home: string, gardenName: string): Promise<void> {
  await app.goto(home);
  await expect(chip(app), `Home opens in ${gardenName}`).toContainText(gardenName, {
    timeout: 45_000,
  });
}

async function switchGarden(app: Page, gardenName: string): Promise<void> {
  await chip(app).click();
  const switcher = app.getByRole("dialog").filter({ hasText: "Your Gardens" });
  await expect(switcher, "the chip opens the garden switcher").toBeVisible({ timeout: 15_000 });
  await switcher
    .locator('button[data-pressable="row"]')
    .filter({ hasText: gardenName })
    .first()
    .click();
  await expect(chip(app), `Home switches to ${gardenName}`).toContainText(gardenName, {
    timeout: 30_000,
  });
}

async function signOut(app: Page): Promise<void> {
  await app.goto(new URL("/home/profile", app.url()).href);
  await app.getByRole("button", { name: "Logout", exact: true }).click({ timeout: 30_000 });
  await expect(app.getByTestId("authenticated-nav"), "signed out").toHaveCount(0, {
    timeout: 30_000,
  });
}

test("PWA-149 Home's bell keeps what each account has seen and cleared per garden, offline and with a partial read", async ({
  qa,
}) => {
  test.setTimeout(540_000);
  const { garden, chainId, gardener, steward, gardenName } = settings();
  const scope = (account: string, gardenId: string) =>
    `${chainId}:${account.toLowerCase()}:${gardenId.toLowerCase()}`;
  const app = await qa.openApp();
  const indexers: string[] = [];
  app.on("request", (request) => {
    if (INDEXER.test(request.url())) indexers.push(request.url());
  });
  // The App's read of the account's promises is held from the start until the case releases it,
  // so no answer is cached before the bell opens and the Promise event arrives while the sheet shows
  // another tab, as a slow read would deliver it.
  let releasePromises: () => void = () => undefined;
  const promisesReleased = new Promise<void>((resolve) => {
    releasePromises = resolve;
  });
  await app.route(INDEXER, async (route) => {
    const body = route.request().postData() ?? "";
    if (body.includes("query Commitments(") && body.includes('"account"')) await promisesReleased;
    // The page may have given up on a held read; there is nothing left to answer then.
    await route.fallback().catch(() => undefined);
  });
  await skipTermsWhenAsked(app);
  await signInApp(app);
  const home = new URL("/home", app.url()).href;
  await expect
    .poll(() => indexers.length, { message: "the App's indexer", timeout: 30_000 })
    .toBeGreaterThan(0);

  // The second garden both accounts hold a role in, read as the page reads it.
  const { Garden } = await query<{ Garden: Parameters<typeof memberGardens>[0] }>(
    app,
    indexers[0],
    MEMBER_GARDENS,
    { chainId }
  );
  const other = memberGardens(Garden, gardener).find(
    (candidate) =>
      candidate.id.toLowerCase() !== garden.toLowerCase() &&
      memberGardens([candidate], steward).length === 1
  );
  if (!other)
    blocked(
      "Needs the QA gardener and steward in two gardens, with Work and Promise events in the bell's week; they hold roles in one garden (run with injected state)."
    );

  // ---- The gardener in the QA garden.
  await rememberActiveGarden(app, {
    chainId,
    account: gardener,
    garden,
    description: "the QA garden remembered as the gardener's active garden",
  });
  await homeIn(app, home, gardenName);
  await expect
    .poll(() => newCount(app), { message: "the bell counts the gardener's new Work events" })
    .toBeGreaterThan(0);
  let sheet = await openBell(app);
  await expect(rows(sheet, "workApproved").first(), "All lists the reviewed work").toBeVisible({
    timeout: 30_000,
  });
  await tab(sheet, "Work").click();
  await expect(tab(sheet, "Work")).toHaveAttribute("aria-selected", "true");
  // The promise read answers while Work is open: its event lands under Promises, unseen.
  releasePromises();
  await expect
    .poll(() => newCount(app), {
      message: "the Promise event that landed under another tab stays new",
      timeout: 30_000,
    })
    .toBe(1);
  await expect(rows(sheet, "promiseTakenUp"), "Work does not list the Promise event").toHaveCount(
    0
  );
  await test.info().attach("Gardener, QA garden, Work tab", {
    body: await app.screenshot(),
    contentType: "image/png",
  });
  await tab(sheet, "Promises").click();
  await expect(rows(sheet, "promiseTakenUp").first()).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => newCount(app), { message: "opening Promises marks its event seen" })
    .toBe(0);

  // Follow an event and come back.
  await tab(sheet, "Work").click();
  await rows(sheet, "workApproved").first().click();
  await expect(app, "the event opens its work").toHaveURL(/\/home\/0x[0-9a-fA-F]{40}\/work\//, {
    timeout: 30_000,
  });
  await expect(sheet, "the sheet closes before the work opens").toBeHidden();
  await app.getByRole("button", { name: "Go back" }).click();
  await expect(chip(app), "Back returns Home").toContainText(gardenName, { timeout: 30_000 });
  sheet = await openBell(app);
  const listed = await rows(sheet).count();
  expect(listed, "the followed event and the rest are still listed").toBeGreaterThan(1);

  // Clear All, then reload: the list stays clear for this account and garden.
  await sheet.getByRole("button", { name: "Clear All", exact: true }).click();
  await expect(rows(sheet), "Clear All empties the list").toHaveCount(0);
  await expect(sheet.getByText(EMPTY_INBOX, { exact: true })).toBeVisible();
  await test.info().attach("Gardener, QA garden, after Clear All", {
    body: await app.screenshot(),
    contentType: "image/png",
  });
  await app.reload();
  await expect(chip(app)).toContainText(gardenName, { timeout: 45_000 });
  sheet = await openBell(app);
  await expect(sheet.getByText(EMPTY_INBOX, { exact: true }), "cleared after a reload").toBeVisible(
    { timeout: 30_000 }
  );
  await expect(rows(sheet)).toHaveCount(0);
  await closeBell(app);
  const clearedHere = (await marks(app))[scope(gardener, garden)]?.cleared ?? {};
  expect(
    Object.keys(clearedHere).length,
    "the gardener's QA garden record holds every cleared event"
  ).toBe(listed);

  // ---- The gardener in the second garden: its events were not cleared.
  await switchGarden(app, other.name);
  await expect
    .poll(() => newCount(app), {
      message: `the bell counts the gardener's new events in ${other.name}`,
    })
    .toBeGreaterThan(0);
  sheet = await openBell(app);
  await expect(rows(sheet, "workApproved").first(), `${other.name} lists its event`).toBeVisible({
    timeout: 30_000,
  });
  await closeBell(app);
  const afterSecond = await marks(app);
  expect(
    afterSecond[scope(gardener, other.id)]?.cleared,
    "nothing is cleared there"
  ).toBeUndefined();
  expect(afterSecond[scope(gardener, garden)]?.cleared).toEqual(clearedHere);

  // ---- The steward on the same device, in the QA garden: the gardener's Clear All left its events.
  await signOut(app);
  await qa.switchWallet("steward");
  await signInApp(app);
  await rememberActiveGarden(app, {
    chainId,
    account: steward,
    garden,
    description: "the QA garden remembered as the steward's active garden",
  });
  await homeIn(app, home, gardenName);
  await expect
    .poll(() => newCount(app), { message: "the bell counts the steward's new events" })
    .toBeGreaterThan(0);
  sheet = await openBell(app);
  await expect(
    rows(sheet, "workSubmitted").first(),
    "a submission waits for the steward"
  ).toBeVisible({ timeout: 30_000 });
  await tab(sheet, "Promises").click();
  await expect(
    rows(sheet, "promiseTakenUp").first(),
    "the steward's promise was taken up"
  ).toBeVisible({ timeout: 30_000 });
  await test.info().attach("Steward, QA garden, Promises tab", {
    body: await app.screenshot(),
    contentType: "image/png",
  });
  await closeBell(app);
  await expect.poll(() => newCount(app), { message: "the steward has seen both tabs" }).toBe(0);
  const stewardHere = (await marks(app))[scope(steward, garden)];
  expect(stewardHere?.seen, "the steward's QA garden record is its own").toBeDefined();
  expect(stewardHere?.cleared, "the gardener's Clear All is not the steward's").toBeUndefined();

  // Offline: a tab with nothing this device has read is not an empty inbox, and the rows it has
  // read stay with a note that the list may be partial. The second garden has no pool for these
  // accounts, so its Promises tab has never had anything to read.
  await app.context().setOffline(true);
  await switchGarden(app, other.name);
  sheet = await openBell(app);
  await expect(sheet.getByText(EMPTY_INBOX, { exact: true })).toHaveCount(0);
  await tab(sheet, "Promises").click();
  const offlineState = sheet.getByText("You are offline", { exact: true });
  const partialNote = sheet.getByText(PARTIAL, { exact: true });
  await expect(
    offlineState.or(partialNote).first(),
    "the tab says its events could not be read or checked"
  ).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByText(EMPTY_INBOX, { exact: true })).toHaveCount(0);
  // Which of the two the App chose, for the report: its offline state, or its empty state with the
  // partial-read note when a read failed rather than paused.
  test.info().annotations.push({
    type: "offline, nothing read on this device",
    description: (await offlineState.isVisible())
      ? '"You are offline"'
      : `"${(await sheet.getByText("Nothing New", { exact: true }).isVisible()) ? "Nothing New" : "?"}" with "${PARTIAL}"`,
  });
  await test.info().attach("Steward, second garden, offline", {
    body: await app.screenshot(),
    contentType: "image/png",
  });
  await closeBell(app);
  await switchGarden(app, gardenName);
  sheet = await openBell(app);
  await expect(rows(sheet).first(), "the rows read before stay offline").toBeVisible({
    timeout: 15_000,
  });
  await expect(sheet.getByText(PARTIAL, { exact: true })).toBeVisible();
  await closeBell(app);
  await app.context().setOffline(false);

  // A partial read: EAS cannot be reached, so the second garden's Work events are unreadable.
  await app.route(EAS, (route) => route.abort("failed"));
  await switchGarden(app, other.name);
  sheet = await openBell(app);
  await expect(
    sheet.getByText(PARTIAL, { exact: true }),
    "the unread events are named"
  ).toBeVisible({ timeout: 60_000 });
  await expect(sheet.getByText(EMPTY_INBOX, { exact: true })).toHaveCount(0);
  await test.info().attach("Steward, second garden, EAS unreadable", {
    body: await app.screenshot(),
    contentType: "image/png",
  });
  await app.unroute(EAS);
  await sheet.getByRole("button", { name: /refresh/i }).click();
  await expect(
    rows(sheet, "workSubmitted").first(),
    "once EAS answers, the waiting submission is listed"
  ).toBeVisible({ timeout: 60_000 });
  await expect(sheet.getByText(PARTIAL, { exact: true })).toHaveCount(0);
  await closeBell(app);

  // ---- The gardener again: its Clear All held through the steward's turn.
  await signOut(app);
  await qa.switchWallet("gardener");
  await signInApp(app);
  // The gardener last chose the second garden, and Home remembers that for this account.
  await homeIn(app, home, other.name);
  await switchGarden(app, gardenName);
  sheet = await openBell(app);
  await expect(
    sheet.getByText(EMPTY_INBOX, { exact: true }),
    "the gardener's list stays clear"
  ).toBeVisible({ timeout: 30_000 });
  await closeBell(app);
  const final = await marks(app);
  expect(final[scope(gardener, garden)]?.cleared).toEqual(clearedHere);
  expect(final[scope(steward, garden)]?.cleared).toBeUndefined();
});
