// Lane A App cases (QA catalog tab "Green Goods App"), read-only, in the installed App window. Each title starts
// with its catalog Test ID; the steps and expected results are the catalog's. A case that needs two identities runs
// once per identity, under the same Test ID.
import { generateKeyPairSync } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { Locator, Page } from "@playwright/test";
import { getAddress } from "viem";
import { addQaPasskey } from "../fixtures/qa-passkey";
import { eas, schemas } from "./qa-scenarios-eas";
import {
  blocked,
  chooseQaGardenWhenAsked,
  expect,
  identityAddress,
  logWorkOnItsOwn,
  openWorkActions,
  profile,
  signInApp,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

/** The number in a label such as "To Review 1" or "1 submission to review", or 0. */
async function countIn(locator: Locator): Promise<number> {
  if (!(await locator.isVisible().catch(() => false))) return 0;
  return Number((await locator.innerText()).match(/\d+/)?.[0] ?? 0);
}

/** Opens Your Work from Home, or returns it when the App already brought you back to it. */
async function openYourWork(app: Page): Promise<Locator> {
  const sheet = app.getByRole("dialog").filter({ hasText: "Your Work" });
  const open = await sheet
    .waitFor({ state: "visible", timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
  if (!open) await app.getByTestId("work-dashboard-button").click();
  await expect(sheet, "Your Work opens").toBeVisible({ timeout: 30_000 });
  return sheet;
}

/** Pending's item count, as the sheet's list header states it ("0 items", "1 item"). */
async function listCount(sheet: Locator): Promise<number> {
  const header = sheet.getByText(/^\d+ items?$/).first();
  await expect(header, "the list states its count").toBeVisible({ timeout: 30_000 });
  return Number((await header.innerText()).match(/\d+/)?.[0] ?? 0);
}

/** Whether the QA garden has more works on record than the App reads at once (50). */
async function moreWorkThanOnePage(app: Page): Promise<boolean> {
  const { chainId, gardenAddress } = profile;
  if (!chainId || !gardenAddress) blocked("Needs the QA garden's chain and address.");
  const { attestations } = await eas<{ attestations: { id: string }[] }>(
    { chainId, json: async (url) => (await app.request.get(url)).json() },
    "query($where:AttestationWhereInput){attestations(where:$where,take:51){id}}",
    {
      where: {
        schemaId: { equals: schemas(chainId).work },
        revoked: { equals: false },
        recipient: { equals: getAddress(gardenAddress) },
      },
    }
  );
  return attestations.length > 50;
}

test("PWA-075 Your Work's Pending holds your own work, and To Review the queue you may review (steward)", async ({
  qa,
}) => {
  const app = await qa.openApp();
  await signInApp(app);
  await chooseQaGardenWhenAsked(app);
  const attention = app.locator('[data-component="HomeNeedsYourAttention"]');
  const needsAttention = attention.getByText(/\d+ submissions? to review/i).first();
  const homeBadge = app.getByTestId("work-dashboard-button").locator("text=/\\d+/").first();

  const sheet = await openYourWork(app);
  const toReviewTab = sheet.getByTestId("tab-toReview");
  await expect(toReviewTab, "a steward's Your Work has a To Review tab").toBeVisible({
    timeout: 30_000,
  });
  await toReviewTab.click();
  // The list's rows, not the tab bar (whose To Review tab also says "To review").
  const rows = sheet
    .locator('button:not([data-testid^="tab-"]):not([role="tab"])')
    .filter({ hasText: /to review/i });
  await expect(
    rows.first().or(sheet.getByText(/^Nothing to review/).first()),
    "To Review has read its queue"
  ).toBeVisible({ timeout: 45_000 });
  // The tab and Home name no number until the whole queue is read, so each is compared once it is.
  // A garden with more work than the App loads at once (50) never gets one: older work may wait
  // beyond the page, so the App lists what it read and names the queue without a count.
  const settle = { timeout: 45_000 };
  const nothing = sheet.getByText(/^Nothing to review/).first();
  const counted = await expect
    .poll(async () => (await countIn(toReviewTab)) > 0 || (await nothing.isVisible()), {
      timeout: 20_000,
    })
    .toBe(true)
    .then(
      () => true,
      () => false
    );
  let tabCount = 0;
  if (counted) {
    await expect
      .poll(
        async () => {
          tabCount = await countIn(toReviewTab);
          return (await rows.count()) - tabCount;
        },
        { message: "To Review lists each waiting item, marked To review", ...settle }
      )
      .toBe(0);
    await expect
      .poll(() => countIn(needsAttention), {
        message: "Needs Your Attention matches To Review's count",
        ...settle,
      })
      .toBe(tabCount);
  } else {
    // The App also withholds the number when it cannot read a work's status, which is a failure.
    expect(
      await moreWorkThanOnePage(app),
      "no count is given only because the garden has more than 50 works"
    ).toBe(true);
    await expect(
      attention.getByText("Submissions to review", { exact: true }),
      "Needs Your Attention names the queue without a count"
    ).toBeVisible(settle);
    await expect(needsAttention, "Needs Your Attention claims no count").toHaveCount(0);
    expect(await countIn(toReviewTab), "the To Review tab claims no count").toBe(0);
    expect(await rows.count(), "To Review lists the work it read").toBeGreaterThan(0);
  }
  const listed = await rows.count();

  await sheet.getByTestId("tab-pending").click();
  let pending = 0;
  await expect
    .poll(
      async () => {
        pending = await listCount(sheet);
        return pending - (await countIn(homeBadge));
      },
      { message: "Pending's count matches the Home badge", ...settle }
    )
    .toBe(0);
  await expect(
    sheet.getByText(/waiting for your review/i),
    "Pending never lists the queue waiting for your review"
  ).toHaveCount(0);
  test.info().annotations.push({
    type: "home counts",
    description: `To Review lists ${listed} (${counted ? "counted" : "more work than one page, so uncounted"}), Your Work badge ${pending}`,
  });
  if (pending === 0) {
    test.info().annotations.push({
      type: "precondition",
      description:
        "the steward has no own pending work in the garden, so Pending was checked empty",
    });
  }

  await toReviewTab.click();
  if (listed > 0) {
    await rows.first().click();
    await expect(app.getByRole("heading").first(), "a row opens its work detail").toBeVisible({
      timeout: 30_000,
    });
  }
});

test.describe("gardener", () => {
  test.use({ identity: "gardener" });

  test("PWA-075 Your Work's Pending holds your own work, and To Review the queue you may review (gardener)", async ({
    qa,
  }) => {
    const app = await qa.openApp();
    await signInApp(app);
    const sheet = await openYourWork(app);
    await expect(
      sheet.getByTestId("tab-pending"),
      "a gardener's Your Work has Pending"
    ).toBeVisible();
    await expect(
      sheet.getByTestId("tab-toReview"),
      "a gardener alone sees no To Review tab"
    ).toHaveCount(0);
  });
});

// ---------------------------------------------------------------- the active garden (PWA-147)

/** The chip at the top of Home, which names the active garden and opens the switcher. */
function gardenChip(app: Page): Locator {
  return app.locator('[data-component="GardenChip"]').first();
}

/** The garden Home keeps active for this account, as the App stores it, or null. */
async function storedActiveGarden(app: Page): Promise<string | null> {
  return app.evaluate(() => {
    const raw = localStorage.getItem("green-goods:active-garden");
    const ids = raw ? Object.values(JSON.parse(raw)?.state?.gardenIdsByScope ?? {}) : [];
    return ids.length ? String(ids[0]).toLowerCase() : null;
  });
}

/** Which of its garden states Home settles in: no garden, the chooser, or a garden's journal. */
async function homeState(app: Page): Promise<"none" | "choose" | "ready"> {
  const none = app.getByRole("heading", { name: "Gardens to Join", exact: true });
  const choose = app.getByRole("heading", { level: 1, name: "Choose a Garden" });
  const chip = gardenChip(app);
  await expect(none.or(choose).or(chip).first(), "Home settles in a garden state").toBeVisible({
    timeout: 45_000,
  });
  if (await chip.isVisible()) return "ready";
  return (await choose.isVisible()) ? "choose" : "none";
}

/** From Explore, visits a garden other than the active one, then comes back to Home. Returns its name. */
async function visitAnotherGarden(app: Page, active: string | null): Promise<string> {
  await expect(app, "Explore opens").toHaveURL(/\/home\/explore/, { timeout: 30_000 });
  await expect(app.getByRole("heading", { level: 1, name: "Explore Gardens" })).toBeVisible();
  // A card's text starts with its tag; skip the gardens this account is already in, and the active one.
  let cards = app.getByTestId("garden-card").filter({ hasNotText: /^\s*Member/ });
  if (active) cards = cards.filter({ hasNotText: active });
  await expect(cards.first(), "Explore lists a garden this account is not in").toBeVisible({
    timeout: 30_000,
  });
  await cards.first().click();
  await expect(app, "the card opens that garden's page").toHaveURL(/\/home\/0x[0-9a-fA-F]{40}/, {
    timeout: 30_000,
  });
  const visited = (
    await app.getByTestId("garden-header").getByRole("heading", { level: 1 }).innerText()
  ).trim();
  expect(visited, "the visited garden is another garden").not.toBe(active);
  test.info().annotations.push({ type: "visited", description: visited });
  await app.getByRole("button", { name: "Go back" }).click();
  await expect(app, "Back returns to Explore").toHaveURL(/\/home\/explore/, { timeout: 15_000 });
  await app.getByRole("button", { name: "Back", exact: true }).click();
  await expect(app, "Explore's Back returns Home").toHaveURL(/\/home\/?(\?|$)/, {
    timeout: 15_000,
  });
  return visited;
}

/** The switcher the chip opens, with one row per garden of the account and Explore Gardens last. */
async function openSwitcher(app: Page): Promise<{ sheet: Locator; gardens: Locator }> {
  await gardenChip(app).click();
  const sheet = app.getByRole("dialog").filter({ hasText: "Your Gardens" });
  await expect(sheet, "the chip opens the garden switcher").toBeVisible({ timeout: 15_000 });
  const rows = sheet.locator('button[data-pressable="row"]');
  return { sheet, gardens: rows.filter({ hasNotText: "Explore Gardens" }) };
}

test.describe("no garden", () => {
  test.use({ identity: "evaluator" });

  test("PWA-147 Choose and switch the active garden while keeping visits separate (no garden)", async ({
    qa,
  }) => {
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    expect(await homeState(app), "an account in no garden sees the no-garden state").toBe("none");
    await expect(
      app.getByRole("region", { name: "Gardens to Join" }).locator("button.gg-item-row").first(),
      "Home lists gardens to visit"
    ).toBeVisible();
    await app.getByRole("button", { name: "Explore Gardens" }).click();
    await visitAnotherGarden(app, null);
    expect(await homeState(app), "visiting a garden does not choose it").toBe("none");
    await app.reload();
    expect(await homeState(app), "after a reload Home still has no garden").toBe("none");
    expect(await storedActiveGarden(app), "no garden is remembered").toBeNull();
  });
});

test.describe("member", () => {
  test.use({ identity: "gardener" });

  test("PWA-147 Choose and switch the active garden while keeping visits separate (member)", async ({
    qa,
  }) => {
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    if ((await homeState(app)) === "choose") {
      // Several gardens and none remembered: Home offers them under Your Gardens, one row each.
      await app.getByRole("region", { name: "Your Gardens" }).getByRole("button").first().click();
      await expect(gardenChip(app), "choosing a garden opens its journal").toBeVisible({
        timeout: 30_000,
      });
    }
    const active = (await gardenChip(app).innerText()).trim();
    const stored = await storedActiveGarden(app);
    expect(stored, "the active garden is remembered").toMatch(/^0x[0-9a-f]{40}$/);
    await app.reload();
    expect(await homeState(app), "after a reload Home opens a garden").toBe("ready");
    await expect(gardenChip(app), "the reload keeps the active garden").toHaveText(active);
    expect(await storedActiveGarden(app)).toBe(stored);

    const { sheet, gardens } = await openSwitcher(app);
    const memberships = await gardens.count();
    await sheet.getByRole("button", { name: /explore gardens/i }).click();
    await visitAnotherGarden(app, active);
    await expect(gardenChip(app), "visiting does not switch the active garden").toHaveText(active, {
      timeout: 30_000,
    });
    expect(await storedActiveGarden(app), "the remembered garden is unchanged").toBe(stored);

    if (memberships < 2) {
      blocked(
        "this account belongs to one garden, so the chooser and an explicit switch could not be walked"
      );
    }
    const switcher = await openSwitcher(app);
    const next = switcher.gardens.and(app.locator(':not([aria-current="true"])')).first();
    const target = (await next.innerText()).split("\n")[0].trim();
    await next.click();
    await expect(switcher.sheet, "choosing a garden closes the switcher").toBeHidden();
    await expect(gardenChip(app), "the explicit switch changes the active garden").not.toHaveText(
      active
    );
    expect(await storedActiveGarden(app), "the new garden is remembered").not.toBe(stored);
    await app.getByTestId("work-dashboard-button").click();
    await expect(
      app.getByRole("dialog").filter({ hasText: "Your Work" }).getByText(`In ${target}`),
      "the journal now follows the chosen garden"
    ).toBeVisible({ timeout: 30_000 });
  });
});

// ---------------------------------------------------------------- saved work drafts (PWA-136, PWA-138)

/** A small green PNG, so a draft can hold a photo without any file from the repository. */
function testPhoto(): { name: string; mimeType: string; buffer: Buffer } {
  const crc32 = (bytes: Buffer) => {
    let c = ~0;
    for (const b of bytes) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, tail]);
  };
  const size = 48;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const rows = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) rows.set([40, 120 + x, 60], y * (size * 3 + 1) + 1 + x * 3);
  }
  const buffer = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return { name: "qa-draft.png", mimeType: "image/png", buffer };
}

/** How many work drafts this browser holds (IndexedDB green-goods-drafts), without creating the database. */
async function savedDrafts(app: Page): Promise<number> {
  return app.evaluate(async () => {
    const known = await indexedDB.databases();
    if (!known.some((db) => db.name === "green-goods-drafts")) return 0;
    return new Promise<number>((resolve, reject) => {
      const open = indexedDB.open("green-goods-drafts");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains("drafts")) {
          db.close();
          resolve(0);
          return;
        }
        const count = db.transaction("drafts").objectStore("drafts").count();
        count.onsuccess = () => {
          db.close();
          resolve(count.result);
        };
        count.onerror = () => reject(count.error);
      };
    });
  });
}

const ACTION = /learning reflection/i;
/** The saved photo count can run straight into the next label in the rendered card. */
const WITH_PHOTO = /\b1 (?:attachment|photo)(?!s)/;

/** In the open wizard: choose the action, optionally add the photo, write the note, then leave it. */
async function fillDraft(app: Page, note: string, withPhoto: boolean): Promise<string> {
  const currentGarden = app.getByTestId("submission-garden");
  const chooseGarden = app.getByText("Select Your Garden", { exact: true });
  await expect(currentGarden.or(chooseGarden)).toBeVisible({ timeout: 45_000 });
  let garden: string;
  if (await chooseGarden.isVisible()) {
    if (!profile.gardenName) throw new Error("The QA profile must name the draft garden");
    garden = profile.gardenName;
    const agro = app.getByRole("button", { name: /agroforestry|^agro$/i });
    if (await agro.isVisible()) await agro.click();
    const choices = app.locator('button[data-pressable="card"]');
    await choices.filter({ hasText: ACTION }).click();
    await choices.filter({ has: app.getByText(garden, { exact: true }) }).click();
    await app.getByRole("button", { name: "Start Gardening", exact: true }).click();
  } else {
    garden = (await currentGarden.innerText()).replace(/^Logging work in\s+/i, "").trim();
    await openWorkActions(app);
    await app.getByRole("option", { name: ACTION }).first().click();
  }
  if (withPhoto) {
    await app.locator("#work-media-upload").setInputFiles(testPhoto());
    await expect(
      app.getByText(/^1 (?:media item|photo) added$/i),
      "the photo is added"
    ).toBeVisible({
      timeout: 30_000,
    });
  }
  await app.getByRole("button", { name: /^details$/i }).click();
  await app.locator("textarea").last().fill(note);
  await leaveWizard(app);
  return garden;
}

/** Steps back out of Submit Work; leaving saves the draft on this device. */
async function leaveWizard(app: Page): Promise<void> {
  for (let step = 0; step < 5 && new URL(app.url()).pathname.startsWith("/home/garden"); step++) {
    await app.getByRole("button", { name: "Go back" }).first().click();
    await app.waitForTimeout(500);
  }
  await expect(app, "the wizard is left").not.toHaveURL(/\/home\/garden/, { timeout: 15_000 });
}

/**
 * A resumed draft that holds a photo and a note opens at Review: its garden, action and note are listed, and its
 * photo shows from this device (a blob: image, never an upload).
 */
async function expectRestored(app: Page, garden: string, note: string): Promise<void> {
  // The wizard consumes draftId when it restores the saved Work. The assertions below identify the draft.
  await expect(app, "the draft opens in the Work wizard").toHaveURL(
    (url) => url.pathname === "/home/garden",
    { timeout: 30_000 }
  );
  await expect(app.getByText(note), "its note is restored").toBeVisible({ timeout: 30_000 });
  await expect(app.getByText(garden).first(), "its garden is restored").toBeVisible();
  await expect(app.getByText(ACTION).first(), "its action is restored").toBeVisible();
  await expect(app.locator('img[src^="blob:"]').first(), "its photo is restored").toBeVisible();
}

/** Opens Your Work's Pending tab, filtered to Editing. */
async function openEditing(app: Page): Promise<Locator> {
  const sheet = await openYourWork(app);
  await sheet.getByTestId("tab-pending").click();
  await sheet.getByRole("combobox", { name: "Pending work filter" }).selectOption("editing");
  return sheet;
}

function draftRows(sheet: Locator): Locator {
  return sheet.locator('[data-component="PendingCard"][data-kind="draft"]');
}

/** Records what each draft row says, as evidence for the run. */
async function noteDraftRows(sheet: Locator): Promise<void> {
  const texts = (await draftRows(sheet).allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  test.info().annotations.push({ type: "draft rows", description: texts.join(" | ") });
}

/** The count line above Pending's list ("2 drafts", "3 items"). */
async function headerCount(sheet: Locator): Promise<number> {
  const header = sheet.getByText(/^\d+ (?:drafts?|items?)$/i);
  await expect(header, "the list states its count").toBeVisible({ timeout: 30_000 });
  return Number((await header.innerText()).match(/\d+/)?.[0] ?? 0);
}

/** Submit Work after a reload: the App offers the saved draft before anything else. */
async function openSubmitWorkCold(app: Page): Promise<Locator> {
  await app.goto(new URL("/home/garden", app.url()).toString());
  const sheet = app.getByTestId("draft-sheet");
  await expect(sheet, "Submit Work offers the saved draft").toBeVisible({ timeout: 45_000 });
  return sheet;
}

test.describe("drafts", () => {
  test.use({ identity: "gardener" });

  test("PWA-138 Start Fresh on a saved work draft keeps the draft in Your Work", async ({ qa }) => {
    test.setTimeout(300_000);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    // The precondition: one saved draft with a photo, a garden and an action.
    await app.goto(new URL("/home/garden", app.url()).toString());
    const garden = await fillDraft(app, "SYNTHETIC QA ONLY: first draft (PWA-138)", true);
    await expect.poll(() => savedDrafts(app), { message: "the first draft is saved" }).toBe(1);

    await app.reload();
    const offer = await openSubmitWorkCold(app);
    await expect(offer.getByText("Continue Previous Work?")).toBeVisible();
    await expect(
      offer.getByText(/This draft stays in Your Work\./),
      "the sheet says the draft stays in Your Work"
    ).toBeVisible();
    await expect(offer.getByRole("button", { name: "Continue Draft" })).toBeVisible();
    await offer.getByRole("button", { name: "Start Fresh" }).click();
    await expect(offer, "Start Fresh closes the sheet").toBeHidden();
    await expect(app.getByRole("alertdialog"), "Start Fresh asks to discard nothing").toHaveCount(
      0
    );
    await expect(
      app
        .getByRole("option", { name: ACTION })
        .first()
        .or(logWorkOnItsOwn(app))
        .or(app.getByRole("button", { name: "Start Gardening", exact: true, disabled: true })),
      "Start Fresh opens an empty wizard at its first step"
    ).toBeVisible({ timeout: 30_000 });
    await expect(app.getByText(/(?:media items?|photos?) added/i)).toHaveCount(0);
    await fillDraft(app, "SYNTHETIC QA ONLY: second draft (PWA-138)", false);
    await expect.poll(() => savedDrafts(app), { message: "both drafts are saved" }).toBe(2);

    const sheet = await openEditing(app);
    expect(await headerCount(sheet), "Editing counts both drafts").toBe(2);
    const rows = draftRows(sheet);
    await expect(rows, "Editing lists both drafts").toHaveCount(2);
    await noteDraftRows(sheet);
    const first = rows.filter({ hasText: WITH_PHOTO });
    await expect(first, "the first draft keeps its photo").toHaveCount(1);
    await expect(rows.filter({ hasNotText: WITH_PHOTO }), "the new draft has no media").toHaveCount(
      1
    );
    await first.locator('button[data-pressable="row"], button[data-pressable="card"]').click();
    await expectRestored(app, garden, "SYNTHETIC QA ONLY: first draft (PWA-138)");
  });

  test("PWA-136 Resume and discard saved work drafts from Your Work Pending and its Editing filter", async ({
    qa,
  }) => {
    test.setTimeout(300_000);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    const noteA = "SYNTHETIC QA ONLY: draft with a photo (PWA-136)";
    const noteB = "SYNTHETIC QA ONLY: draft without a photo (PWA-136)";
    await app.goto(new URL("/home/garden", app.url()).toString());
    const garden = await fillDraft(app, noteA, true);
    await expect.poll(() => savedDrafts(app), { message: "the first draft is saved" }).toBe(1);
    await app.reload();
    await (await openSubmitWorkCold(app)).getByRole("button", { name: "Start Fresh" }).click();
    await fillDraft(app, noteB, false);
    await expect.poll(() => savedDrafts(app), { message: "both drafts are saved" }).toBe(2);

    const sheet = await openYourWork(app);
    await sheet.getByTestId("tab-pending").click();
    const otherRows = sheet.locator('[data-component="PendingCard"]:not([data-kind="draft"])');
    // Local drafts render before the account's indexed Work arrives.
    await expect(draftRows(sheet)).toHaveCount(2);
    try {
      await otherRows.first().waitFor({ state: "visible", timeout: 45_000 });
    } catch (error) {
      if (!(error instanceof Error && error.name === "TimeoutError")) throw error;
      if ((await headerCount(sheet)) !== 2) throw error;
      blocked(
        "Pending showed only the two local drafts. An existing non-draft Pending item is required."
      );
    }
    const others = await otherRows.count();
    const all = 2 + others;
    await expect.poll(() => headerCount(sheet)).toBe(all);
    test
      .info()
      .annotations.push({ type: "pending", description: `${all} items, ${others} not drafts` });
    await sheet.getByRole("combobox", { name: "Pending work filter" }).selectOption("editing");
    expect(await headerCount(sheet), "Editing counts only the two drafts").toBe(2);
    await expect(draftRows(sheet), "Editing lists the two drafts").toHaveCount(2);
    await noteDraftRows(sheet);
    await expect(
      sheet.locator('[data-component="PendingCard"]:not([data-kind="draft"])'),
      "Editing lists nothing but drafts"
    ).toHaveCount(0);
    for (const row of await draftRows(sheet).all()) {
      await expect(
        row.getByText("Draft", { exact: true }),
        "each draft is marked Draft"
      ).toBeVisible();
    }

    // Resume the draft with the photo: it opens at Review, with its garden, action, photo and note.
    await draftRows(sheet)
      .filter({ hasText: WITH_PHOTO })
      .locator('button[data-pressable="row"], button[data-pressable="card"]')
      .click();
    await expectRestored(app, garden, noteA);
    await leaveWizard(app);

    // Discard the other draft: Cancel keeps it, Delete removes it and nothing else.
    const editing = await openEditing(app);
    const other = draftRows(editing).filter({ hasNotText: WITH_PHOTO });
    await other.getByRole("button", { name: "Delete Draft" }).click();
    const confirm = app.getByTestId("confirm-dialog");
    await expect(confirm.getByText("Delete Draft?"), "Discard asks first").toBeVisible();
    await expect(
      confirm.getByText(
        /permanently deletes your draft and its attachments from this device|permanently delete your draft and all associated images/i
      )
    ).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm, "Cancel closes the question").toBeHidden();
    await expect(draftRows(editing), "Cancel keeps the draft").toHaveCount(2);
    await other.getByRole("button", { name: "Delete Draft" }).click();
    await confirm.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(draftRows(editing), "Delete removes that draft").toHaveCount(1);
    expect(await headerCount(editing), "the count follows").toBe(1);
    await expect(
      draftRows(editing).filter({ hasText: WITH_PHOTO }),
      "the other draft is untouched"
    ).toHaveCount(1);
    expect(await savedDrafts(app), "one draft remains on this device").toBe(1);
    await editing.getByRole("combobox", { name: "Pending work filter" }).selectOption("all");
    await expect(otherRows, "the submitted items are still in Pending").toHaveCount(others, {
      timeout: 45_000,
    });
    await expect
      .poll(() => headerCount(editing), { message: "the other pending items are untouched" })
      .toBe(1 + others);
  });
});

// ---------------------------------------------------------------- account recovery (PWA-146)

/** The passkey directory the App looks accounts up in (JSON-RPC over POST). */
const DIRECTORY = /\/public\/passkeys\/rpc(\?|$)/;

/** The identity this browser remembers: its username, account address and credential. Compared, never printed. */
async function rememberedIdentity(app: Page): Promise<string> {
  return app.evaluate(() =>
    JSON.stringify(
      ["greengoods_username", "greengoods_smart_account_address", "greengoods_credential"].map(
        (key) => localStorage.getItem(key)
      )
    )
  );
}

/** Another P-256 public key in the directory's form (0x04 || x || y): a key that is not this passkey's. */
function anotherPublicKey(): string {
  const jwk = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey.export({
    format: "jwk",
  });
  const hex = (b64url?: string) => Buffer.from(b64url ?? "", "base64url").toString("hex");
  return `0x04${hex(jwk.x)}${hex(jwk.y)}`;
}

test.describe("passkey account", () => {
  test.use({ identity: "visitor" });

  test("PWA-146 Recover from a directory outage or mismatched account without overwriting the saved account", async ({
    qa,
    qaPasskey,
  }) => {
    test.setTimeout(300_000);
    if (!qaPasskey.passkey) throw new Error(qaPasskey.problem);
    const name = qaPasskey.passkey.userName;
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await addQaPasskey(app, qaPasskey.passkey);
    const signedIn = app.getByTestId("authenticated-nav");
    const continueAs = app.getByTestId("login-button");

    // The remembered account, with unsent local work: sign in through the directory, save a draft, sign out.
    const accountEntry = app.getByRole("button", {
      name: /^(continue with passkey|already have an account\?)$/i,
    });
    await accountEntry.click({ timeout: 45_000 });
    const host = new URL(app.url()).hostname;
    const rp = qaPasskey.passkey.rpId;
    if (host !== rp && !host.endsWith("." + rp)) {
      blocked("Needs a QA recovery passkey registered for this App origin and its directory.");
    }
    const submitName = app.getByRole("button", { name: /^(continue|sign in with passkey)$/i });
    await app.getByLabel(/username or ens handle/i).fill(name);
    await submitName.click();
    const signInError = app
      .getByRole("alert")
      .filter({ hasText: /passkey|sign in was canceled|something went wrong/i });
    await expect(
      signedIn.or(signInError).first(),
      "the directory sign-in returns a result"
    ).toBeVisible({ timeout: 60_000 });
    if (await signInError.isVisible()) {
      if (/no passkey found for that username/i.test(await signInError.innerText())) {
        blocked(
          "The configured QA identity needs an existing passkey registration in this deployment's directory."
        );
      }
      await expect(signInError, "the directory accepts the configured QA passkey").toBeHidden({
        timeout: 5000,
      });
    }
    await expect(signedIn, "the QA passkey signs in").toBeVisible();
    await app.goto(new URL("/home/garden", app.url()).toString());
    await fillDraft(app, "SYNTHETIC QA ONLY: unsent work (PWA-146)", false);
    await expect.poll(() => savedDrafts(app), { message: "the unsent work is saved" }).toBe(1);
    const remembered = await rememberedIdentity(app);
    await app.getByRole("link", { name: "Profile", exact: true }).click();
    await app.getByRole("button", { name: "Logout", exact: true }).click();
    await expect(continueAs, "signed out, the App offers the remembered account").toHaveText(
      `Continue as ${name}`,
      { timeout: 30_000 }
    );

    /** After a failure: the message, then a reload that still offers the same account and keeps the work. */
    const expectUntouched = async (fixture: string, message: RegExp) => {
      await expect(
        app.getByRole("alert").filter({ hasText: message }),
        `${fixture}: the App says what went wrong`
      ).toBeVisible({ timeout: 60_000 });
      await expect(signedIn, `${fixture}: nobody is signed in`).toHaveCount(0);
      await expect(continueAs, `${fixture}: the button stays ready to try again`).toBeEnabled();
      await app.reload();
      await expect(continueAs, `${fixture}: after a reload the same account is offered`).toHaveText(
        `Continue as ${name}`,
        { timeout: 45_000 }
      );
      expect(await rememberedIdentity(app), `${fixture}: the remembered account is unchanged`).toBe(
        remembered
      );
      expect(await savedDrafts(app), `${fixture}: the unsent work is still on this device`).toBe(1);
    };

    // 1. The directory is down, and another name is tried.
    await app.route(DIRECTORY, (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32603, message: "Passkey service is unavailable right now." },
        }),
      })
    );
    await app
      .getByRole("button", { name: /^(use different username|recover with username)$/i })
      .click();
    await app.getByLabel(/username or ens handle/i).fill(`qa-absent-${Date.now()}`);
    await submitName.click();
    await expectUntouched("directory outage", /passkey recovery is temporarily unavailable/i);
    await app.unroute(DIRECTORY);

    // 2. The directory answers the remembered name with another account's key: verification is rejected.
    await app.evaluate((key) => {
      const original = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await original(input, init);
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const body = typeof init?.body === "string" ? init.body : "";
        if (!/\/public\/passkeys\/rpc/.test(url) || !body.includes("pks_getCredentials"))
          return response;
        const swap = (reply: { result?: unknown }) =>
          Array.isArray(reply?.result)
            ? { ...reply, result: reply.result.map((entry) => ({ ...entry, publicKey: key })) }
            : reply;
        const json = await response.clone().json();
        return new Response(JSON.stringify(Array.isArray(json) ? json.map(swap) : swap(json)), {
          status: response.status,
          headers: response.headers,
        });
      };
    }, anotherPublicKey());
    await continueAs.click();
    await expectUntouched("mismatched account", /couldn.t verify your passkey/i);

    // 3. The device prompt is cancelled once.
    await app.evaluate(() => {
      const original = navigator.credentials.get.bind(navigator.credentials);
      let refuse = true;
      navigator.credentials.get = (options) => {
        if (!refuse) return original(options);
        refuse = false;
        return Promise.reject(
          new DOMException("The operation was not allowed.", "NotAllowedError")
        );
      };
    });
    await continueAs.click();
    await expectUntouched("cancelled prompt", /sign in was canceled/i);

    // The directory is back: the retry signs in as the remembered account, and its work is still there.
    await continueAs.click();
    await expect(signedIn, "the retry signs in").toBeVisible({ timeout: 60_000 });
    expect(await rememberedIdentity(app), "the retry restores the intended account").toBe(
      remembered
    );
    expect(await savedDrafts(app), "the unsent work survived every attempt").toBe(1);
  });
});

for (const identity of ["gardener", "steward"] as const) {
  test.describe(identity + " reads Completed work", () => {
    test.use({ identity });
    test(`PWA-076 Completed filters the account's submissions and reviews by date (${identity})`, async ({
      qa,
    }) => {
      test.setTimeout(180000);
      const app = await qa.openApp();
      let endpoint: string | undefined;
      app.on("request", (r) => {
        if (
          /query\s+(?:Attestations|WorkListPage|WorkApprovalsForWorks)\b/.test(r.postData() ?? "")
        )
          endpoint = r.url();
      });
      await skipTermsWhenAsked(app);
      await signInApp(app);
      const actor = identityAddress(identity);
      if (!actor) throw new Error("The QA role must identify its wallet.");
      await chooseQaGardenWhenAsked(app);
      await app.getByTestId("work-dashboard-button").click();
      const sheet = app.getByRole("dialog");
      await sheet.getByTestId("tab-completed").click();
      const scope = sheet.getByRole("combobox", { name: "Completed work filter" });
      const period = sheet.getByRole("combobox", { name: "Time period" });
      const cards = sheet.locator('button[data-component="WorkCard"],button.cv-work-card');
      const empty = sheet.getByText("Approved and rejected work will appear here", { exact: true });
      const needs: string[] = [];
      let sawEmpty = false;
      for (const kind of identity === "steward"
        ? ["myWorkReviewed", "reviewedByYou"]
        : ["myWorkReviewed"]) {
        await scope.selectOption(kind);
        await period.selectOption("day");
        await expect(cards.first().or(empty)).toBeVisible({ timeout: 45000 });
        // The App leaves cards out of view undrawn, so their text is read from the page, not the screen.
        const day = await cards.allTextContents();
        sawEmpty ||= await empty.isVisible();
        await period.selectOption("year");
        await expect(cards.first().or(empty)).toBeVisible({ timeout: 45000 });
        const year = await cards.allTextContents();
        expect(day.every((t) => year.includes(t))).toBe(true);
        if (await empty.isVisible()) {
          sawEmpty = true;
          needs.push(
            kind === "myWorkReviewed"
              ? "the account's own reviewed work within the last year"
              : "work reviewed by this steward within the last year"
          );
          continue;
        }
        const dates = await cards
          .locator("time[datetime]")
          .evaluateAll((nodes) => nodes.map((n) => Date.parse(n.getAttribute("datetime")!)));
        const now = Date.now();
        expect(dates.every((t) => t >= now - 365 * 86400000 && t <= now)).toBe(true);
        const contextLabel =
          kind === "myWorkReviewed" ? "Your work was reviewed" : "Reviewed by you";
        const decisionLabel = new RegExp("(Approved|Rejected)\\s*" + contextLabel);
        for (const card of await cards.all()) {
          await card.scrollIntoViewIfNeeded();
          await expect(card).toContainText(decisionLabel, { useInnerText: true });
        }
        const isApproved = decisionLabel.exec(await cards.first().innerText())?.[1] === "Approved";
        await cards.first().click();
        await expect(app).toHaveURL(/\/work\/0x[\da-f]{64}$/i);
        const uid = new URL(app.url()).pathname.split("/").pop()!;
        if (!endpoint) throw new Error("The app did not read its work attestations.");
        const evidence = await app.evaluate(
          async ({ endpoint, uid }) => {
            const response = await fetch(endpoint, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                query:
                  "query QaCompleted($uid:String!){work:attestations(where:{id:{equals:$uid},revoked:{equals:false}}){attester} decisions:attestations(where:{decodedDataJson:{contains:$uid},revoked:{equals:false}},orderBy:{timeCreated:desc}){attester timeCreated decodedDataJson}}",
                variables: { uid },
              }),
            });
            const body = await response.json();
            if (!response.ok || body.errors?.length)
              throw new Error("The work and its decisions could not be read.");
            return body.data as {
              work: { attester: string }[];
              decisions: { attester: string; timeCreated: number; decodedDataJson: string }[];
            };
          },
          { endpoint, uid }
        );
        expect(evidence.work).toHaveLength(1);
        if (kind === "myWorkReviewed")
          expect(evidence.work[0].attester.toLowerCase() === actor.toLowerCase()).toBe(true);
        const decision = evidence.decisions.find((d) => {
          const fields = JSON.parse(d.decodedDataJson) as {
            name: string;
            value: { value: unknown };
          }[];
          const get = (key: string) => fields.find((f) => f.name === key)?.value.value;
          return (
            String(get("workUID")).toLowerCase() === uid.toLowerCase() &&
            typeof get("approved") === "boolean" &&
            (kind === "myWorkReviewed" || d.attester.toLowerCase() === actor.toLowerCase())
          );
        });
        expect(decision, "the selected submission has the expected review").toBeDefined();
        const answer = (
          JSON.parse(decision!.decodedDataJson) as { name: string; value: { value: unknown } }[]
        ).find((f) => f.name === "approved")!;
        expect(answer.value.value).toBe(isApproved);
        expect(Number(decision!.timeCreated) * 1000).toBeGreaterThanOrEqual(now - 365 * 86400000);
        await app.getByRole("button", { name: "Go back" }).click();
        await expect(sheet).toBeVisible();
        await expect(scope).toHaveValue(kind);
        await expect(period).toHaveValue("year");
      }
      if (!sawEmpty)
        needs.push("a time period containing no completed items for an exercised filter");
      if (needs.length) blocked("Needs " + needs.join(" and ") + ".");
    });
  });
}

test.describe("gardener navigating the installed app", () => {
  test.use({ identity: "gardener" });
  test("PWA-096 Home counts pending work and gives drawers and work flows the whole screen", async ({
    qa,
  }) => {
    test.setTimeout(180000);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    const nav = app.getByTestId("authenticated-nav");
    const bar = async (visible: boolean) => {
      await expect
        .poll(() =>
          nav.evaluate((n) => {
            const r = n.getBoundingClientRect();
            return r.height > 0 && r.top < window.innerHeight - 1 && r.bottom > 0;
          })
        )
        .toBe(visible);
    };
    const home = new URL("/home", app.url()).href;
    await app.goto(new URL("/home/garden", home).href);
    await bar(false);
    await expect(app.getByTestId("submission-garden")).toBeVisible({ timeout: 30000 });
    await fillDraft(app, "QA navigation draft", false);
    await expect.poll(() => savedDrafts(app)).toBe(1);
    await app.goto(home);
    await bar(true);
    const draftCount = await savedDrafts(app);
    const homeLink = nav.getByRole("link", { name: /Home/ });
    await expect(homeLink).toContainText(draftCount > 9 ? "9+" : String(draftCount));
    for (const opener of [
      app.getByRole("button", { name: "Your Wallet", exact: true }),
      app.getByTestId("commitments-sheet-button"),
      app.getByTestId("work-dashboard-button"),
    ]) {
      await opener.click();
      await expect(app.getByRole("dialog")).toBeVisible();
      await bar(false);
      await app.keyboard.press("Escape");
      await expect(app.getByRole("dialog")).toBeHidden();
      await bar(true);
    }
    await nav.getByRole("link", { name: "Profile", exact: true }).click();
    await bar(true);
    if (!profile.gardenAddress) throw new Error("The QA garden must be configured.");
    const gardenUrl = new URL("/home/" + profile.gardenAddress, home).href;
    await app.goto(gardenUrl);
    const header = app.getByTestId("garden-header").filter({ visible: true });
    await header.getByTestId("tab-work").click();
    const work = app.locator('button[data-component="WorkCard"]:visible').first();
    const noWork = app.getByText("No work yet, get started by submitting new work.", {
      exact: true,
    });
    await expect(work.or(noWork)).toBeVisible({ timeout: 30000 });
    if (await noWork.isVisible()) blocked("Needs a work submission in the QA garden.");
    await work.click();
    await expect(app).toHaveURL(/\/work\/0x[\da-f]{64}$/i);
    await bar(false);
    await app.getByRole("button", { name: "Go back" }).click();
    const tab = header.getByTestId("tab-pool");
    await expect(header).toBeVisible();
    if (!(await tab.count()))
      blocked("Needs the member's garden to have a registered pool with a commitment.");
    await tab.click();
    await app.getByLabel("Status", { exact: true }).selectOption("all");
    const promise = app.locator('button[data-component="CommitmentRow"]:visible').first();
    const empty = app.getByText("Nothing of this kind is live right now.", { exact: true });
    await expect(promise.or(empty)).toBeVisible({ timeout: 30000 });
    if (await empty.isVisible()) blocked("Needs an existing commitment in the gardener's pool.");
    await promise.click();
    await expect(app).toHaveURL(/\/commitments\/\d+$/);
    await bar(false);
    await app.goto(home);
    await bar(true);
  });
});

async function tabTo(app: Page, target: Locator) {
  await expect(target.first()).toBeVisible({ timeout: 30000 });
  const seen = new Set<string>();
  for (let i = 0; i < 160; i++) {
    if (await target.evaluateAll((nodes) => nodes.some((node) => node === document.activeElement)))
      return;
    await app.keyboard.press("Tab");
    // Traversal can pass through browser chrome before it wraps into the document.
    const token = await app.evaluate(() =>
      document.activeElement && document.activeElement !== document.body
        ? String(Array.from(document.querySelectorAll("*")).indexOf(document.activeElement))
        : ""
    );
    if (token && seen.has(token)) break;
    if (token) seen.add(token);
  }
  await expect(target.first(), "the keyboard can reach the control").toBeFocused();
}

test.describe("desktop keyboard", () => {
  test.use({ identity: "gardener" });
  test("PWA-042 Tab reaches each work step and nested sheets restore focus in order", async ({
    qa,
  }) => {
    test.setTimeout(180000);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    const home = new URL("/home", app.url()).href;
    await app.goto(new URL("/home/garden", home).href);
    const chooser = app
      .getByRole("listbox")
      .filter({ has: app.getByRole("option", { name: ACTION }) });
    await openWorkActions(app);
    if (!(await chooser.count()))
      blocked(
        "Needs the Learning Reflection action open to the gardener for a keyboard-only submission draft."
      );
    const options = chooser.getByRole("option");
    await tabTo(app, options);
    const desired = chooser.getByRole("option", { name: ACTION }).first();
    for (let i = 0; i < (await options.count()); i++) {
      if (await desired.evaluate((el) => el === document.activeElement)) break;
      await app.keyboard.press("ArrowDown");
    }
    await expect(desired).toBeFocused();
    await app.keyboard.press("Enter");
    await tabTo(app, app.getByRole("button", { name: "Details", exact: true }));
    await app.keyboard.press("Enter");
    await tabTo(app, app.locator("#timeSpentMinutes"));
    await app.keyboard.press("ControlOrMeta+a");
    await app.keyboard.type("1");
    await tabTo(app, app.getByRole("combobox", { name: /Key Insights/i }));
    await app.keyboard.press("ArrowDown");
    await app.keyboard.press("Enter");
    await tabTo(app, app.getByRole("button", { name: "What worked well", exact: true }));
    await app.keyboard.press("Space");
    await tabTo(app, app.locator("textarea").last());
    await app.keyboard.type("QA keyboard navigation draft");
    await tabTo(app, app.getByRole("button", { name: "Review Work", exact: true }));
    await app.keyboard.press("Enter");
    await expect(app.getByText("QA keyboard navigation draft", { exact: true })).toBeVisible();
    // Reaching the final control completes the navigation. Enter here would upload the work.
    await tabTo(app, app.getByRole("button", { name: "Upload Work", exact: true }));
    await app.goto(home);
    const open = app.getByTestId("commitments-sheet-button");
    await tabTo(app, open);
    await app.keyboard.press("Enter");
    const sheet = app.getByRole("dialog").filter({ has: app.getByTestId("tab-live") });
    await expect(sheet).toBeVisible();
    const trap = async (dialog: Locator) => {
      const controls = await dialog
        .locator(
          "button:visible,select:visible,a[href]:visible,input:visible,[tabindex='0']:visible"
        )
        .count();
      expect(controls).toBeGreaterThan(0);
      for (const key of ["Tab", "Shift+Tab"]) {
        for (let i = 0; i <= controls; i++) {
          await app.keyboard.press(key);
          await expect
            .poll(() => dialog.evaluate((el) => el.contains(document.activeElement)))
            .toBe(true);
        }
      }
    };
    await trap(sheet);
    const about = sheet.getByRole("button", { name: /^About / }).first();
    const content = sheet.locator('[data-component="CommitmentRow"]').first();
    const empty = sheet.getByText("Nothing moving right now", { exact: true });
    await expect(about.or(content).or(empty).first()).toBeVisible({ timeout: 30000 });
    if (!(await about.isVisible()))
      blocked(
        "Needs a cycle in the active garden so the Promises drawer can open its nested details."
      );
    await tabTo(app, about);
    await app.keyboard.press("Enter");
    const details = app
      .getByRole("dialog")
      .filter({ hasNot: app.getByTestId("tab-live") })
      .last();
    await expect(details).toBeVisible();
    await trap(details);
    await app.keyboard.press("Escape");
    await expect(details).toBeHidden();
    await expect(sheet).toBeVisible();
    await expect(about).toBeFocused();
    await app.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(open).toBeFocused();
  });
});
