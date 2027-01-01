import type { Locator, Page } from "@playwright/test";
import { isAddress } from "viem";
import type { Address } from "../../packages/shared/src/types/domain";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInHub,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

async function openHub(qa: QaCase) {
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  return hub;
}

const chip = (hub: Page) =>
  hub.locator('[data-component="GardenChip"]:is([data-slot="root"],[data-slot="trigger"]):visible');
const nav = (hub: Page) => hub.getByRole("navigation", { name: "Main navigation" });
const heading = (surface: Page | Locator, name: string) =>
  surface.getByRole("heading", { name, exact: true });

async function visit(hub: Page, path: string) {
  await hub.goto(new URL(path, hub.url()).href);
  const missing = heading(hub, "Page not found");
  const ready = hub.getByTestId("main-sheet").or(hub.getByTestId("unauthorized")).or(missing);
  await expect(ready.first()).toBeVisible({ timeout: 30_000 });
  await expect(missing, path + " resolves on this release").toHaveCount(0);
}

async function selection(hub: Page) {
  await expect(chip(hub)).toBeVisible();
  await expect(hub).toHaveURL((url) => Boolean(url.searchParams.get("gardenId")));
  const id = new URL(hub.url()).searchParams.get("gardenId");
  if (!id || !isAddress(id, { strict: false }))
    throw new Error("The selected garden has no address in the URL.");
  const name = (await chip(hub).innerText()).trim();
  expect(name).not.toBe("");
  return { name, id };
}

async function sameGarden(hub: Page, garden: { id: Address; name: string }) {
  await expect(chip(hub)).toHaveText(garden.name);
  await expect(hub).toHaveURL(
    (url) => url.searchParams.get("gardenId")?.toLowerCase() === garden.id.toLowerCase()
  );
}

async function switchGarden(hub: Page) {
  const original = await selection(hub);
  if (!(await chip(hub).evaluate((el) => el.matches("button"))))
    blocked("The steward needs access to a second garden to test switching and history.");
  await chip(hub).click();
  const other = hub
    .locator('[data-component="GardenChip"][data-slot="option"][data-state="unselected"]')
    .first();
  await expect(other, "the multi-garden switcher offers another garden").toBeVisible();
  const name = (await other.innerText()).trim();
  await other.click();
  await expect(chip(hub)).toHaveText(name);
  await expect(hub).toHaveURL(
    (url) =>
      Boolean(url.searchParams.get("gardenId")) &&
      url.searchParams.get("gardenId")?.toLowerCase() !== original.id.toLowerCase()
  );
  return { original, selected: await selection(hub) };
}

test("ADM-011 Garden health, settings, members, and impact routes render", async ({ qa }) => {
  const hub = await openHub(qa);
  for (const [path, title] of [
    ["/garden/health", "What Needs You"],
    ["/garden/settings", "Edit Garden"],
    ["/community/members", "Member Directory"],
    ["/garden/impact", "Records"],
  ]) {
    await visit(hub, path);
    const gate = hub.getByTestId("unauthorized");
    const content = hub.getByRole("heading", { name: new RegExp("^" + title + "$", "i") });
    await expect(
      content.or(gate).first(),
      path + " explains access or renders the requested view"
    ).toBeVisible({ timeout: 30_000 });
    if (await gate.isVisible()) {
      await expect(gate).toContainText(/access|permission|role|authoriz/i);
    }
  }
});

test("ADM-015 A non-default garden survives history, refresh, and a new deep link", async ({
  qa,
}) => {
  const hub = await openHub(qa);
  await visit(hub, "/review/work");
  const { selected } = await switchGarden(hub);
  const review = hub.url();
  await nav(hub).getByRole("button", { name: "Garden", exact: true }).click();
  await expect(heading(hub, "What Needs You")).toBeVisible();
  await sameGarden(hub, selected);
  const health = hub.url();
  await hub.getByRole("button", { name: "Edit Garden", exact: true }).click();
  const dialog = hub.getByRole("dialog", { name: "Edit Garden" });
  await expect(dialog).toBeVisible();
  const detail = hub.url();
  expect(detail).not.toBe(health);
  await hub.reload();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(selected.name);
  await hub.goBack();
  await expect(hub).toHaveURL(health);
  await expect(dialog).toBeHidden();
  await sameGarden(hub, selected);
  await hub.goBack();
  await expect(hub).toHaveURL(review);
  await sameGarden(hub, selected);
  const deep = await qa.openHub(new URL(detail).pathname + new URL(detail).search);
  await expect(deep.getByRole("dialog", { name: "Edit Garden" })).toContainText(selected.name, {
    timeout: 30_000,
  });
  await sameGarden(deep, selected);
});

test("ADM-096 Switching the header garden re-scopes Review, Garden and Community", async ({
  qa,
}) => {
  const hub = await openHub(qa);
  await visit(hub, "/review/work");
  const { original, selected } = await switchGarden(hub);
  await hub.goBack();
  await sameGarden(hub, original);
  await hub.goForward();
  await sameGarden(hub, selected);
  for (const [workspace, title, operation] of [
    ["Review", "Work", "WorkListPage"],
    ["Garden", "Health", "GardenActivity"],
    ["Community", "Members", "GardenMemberHistory"],
  ]) {
    await nav(hub).getByRole("button", { name: workspace, exact: true }).click();
    await expect(hub.getByRole("tab", { name: new RegExp("^" + title + "\\b") })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await sameGarden(hub, selected);
    // A reload removes the workspace's in-memory cache. Verify that its own
    // data request uses the garden selected with the chip.
    const [reply] = await Promise.all([
      hub.waitForResponse((response) => {
        const request = response.request();
        if (
          request.method() !== "POST" ||
          !request.postData()?.includes("query " + operation + "(")
        )
          return false;
        const variables = request.postDataJSON()?.variables;
        const garden =
          operation === "GardenMemberHistory"
            ? variables?.where?.garden?._eq
            : operation === "GardenActivity"
              ? variables?.works?.recipient?.equals
              : variables?.where?.recipient?.equals;
        return typeof garden === "string" && garden.toLowerCase() === selected.id.toLowerCase();
      }),
      hub.reload(),
    ]);
    expect(reply.ok(), workspace + " loaded the selected garden").toBe(true);
    const payload = await reply.json();
    expect(payload.errors ?? []).toEqual([]);
    const records =
      operation === "GardenMemberHistory"
        ? payload.data?.GardenRoleEvent
        : operation === "GardenActivity"
          ? payload.data?.works
          : payload.data?.attestations;
    expect(Array.isArray(records), workspace + " returned its records").toBe(true);
    for (const record of records) {
      expect((record.garden ?? record.recipient)?.toLowerCase(), workspace + " record scope").toBe(
        selected.id.toLowerCase()
      );
    }
    await expect(hub.getByRole("tab", { name: new RegExp("^" + title + "\\b") })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await sameGarden(hub, selected);
  }
});

async function checkIdentity(surface: Locator, garden: string) {
  await expect(heading(surface, "Wallet")).toBeVisible();
  const wallet = identityAddress("steward")!;
  const explorer = surface.getByRole("link", { name: "View on Explorer" });
  await expect(explorer, "the explorer link identifies this QA wallet").toHaveAttribute(
    "href",
    new RegExp("/address/" + wallet + "(?:[/?#]|$)", "i")
  );
  await expect(surface.getByRole("radiogroup", { name: "Your Gardens" })).toContainText(garden);
  await expect(surface.getByRole("button", { name: "Disconnect", exact: true })).toBeVisible();
}

test("ADM-019 The account sheet and mobile Profile show the signed-in identity and disconnect", async ({
  qa,
}) => {
  const hub = await openHub(qa);
  const garden = await selection(hub);
  await hub.getByRole("button", { name: "Profile", exact: true }).click();
  const panel = hub.getByRole("dialog");
  await checkIdentity(panel, garden.name);
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(hub.locator('[data-component="AdminSideSheet"][data-slot="surface"]')).toHaveCount(
    0
  );
  await hub.locator('[data-slot="settings-button"]').click();
  await expect(panel.getByRole("radiogroup", { name: "Theme" })).toBeVisible();
  await expect(panel.getByRole("radiogroup", { name: "Language" })).toBeVisible();
  await visit(hub, "/profile");
  await expect(panel).toBeVisible();
  await expect(hub.getByRole("tablist", { name: "User profile" })).toHaveCount(0);
  await hub.setViewportSize({ width: 375, height: 800 });
  await visit(hub, "/profile");
  await expect(heading(hub, "Profile").first()).toBeVisible();
  await expect(hub.getByRole("tab", { name: "Profile", exact: true })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await checkIdentity(hub.getByRole("tabpanel"), garden.name);
  await hub.getByRole("button", { name: "Disconnect", exact: true }).click();
  const connect = hub
    .getByTestId(/^(connect-shell|admin-sign-in-shell)$/)
    .or(hub.getByText("Connect to continue", { exact: true }))
    .first();
  await expect(connect).toBeVisible({ timeout: 30_000 });
  await hub.reload();
  await expect(connect).toBeVisible({ timeout: 30_000 });
});

test("ADM-099 View Public opens the selected garden in the website shell", async ({ qa }) => {
  const hub = await openHub(qa);
  await visit(hub, "/garden/health");
  const garden = await selection(hub);
  const opened = hub.context().waitForEvent("page");
  await hub.getByRole("button", { name: "View Public", exact: true }).click();
  const site = await opened;
  await expect(site).toHaveURL(
    (url) =>
      url.origin === new URL(profile.appOrigin).origin &&
      decodeURIComponent(url.pathname).toLowerCase() === "/gardens/" + garden.id.toLowerCase(),
    { timeout: 30_000 }
  );
  await expect(
    site.getByRole("banner").getByRole("link", { name: "Green Goods", exact: true })
  ).toHaveAttribute("href", "/");
  await expect(site.getByRole("navigation", { name: "Footer links" })).toBeAttached();
  await expect(site.getByTestId("authenticated-nav")).toHaveCount(0);
  await expect(heading(site, garden.name)).toBeVisible({ timeout: 30_000 });
});

async function reachByTab(hub: Page, target: Locator) {
  await expect(target).toBeVisible();
  const limit = await hub.locator("a,button,input,select,textarea,[tabindex]").count();
  for (let step = 0; step <= limit; step++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await hub.keyboard.press("Tab");
  }
  await expect(target, "the control can be reached by Tab").toBeFocused();
}

async function checkTrap(hub: Page, dialog: Locator) {
  const focusIndex = () =>
    dialog.evaluate((el) => Array.from(el.querySelectorAll("*")).indexOf(document.activeElement!));
  await expect.poll(focusIndex).toBeGreaterThanOrEqual(0);
  for (const key of ["Tab", "Shift+Tab"]) {
    const seen = new Set<number>();
    const limit = await dialog.locator("*").count();
    for (let step = 0; step <= limit; step++) {
      await hub.keyboard.press(key);
      const active = await focusIndex();
      expect(active, key + " stays inside the open dialog").toBeGreaterThanOrEqual(0);
      if (seen.has(active)) break;
      seen.add(active);
    }
  }
}

test("ADM-097 Search groups pages, gardens and permitted actions and restores focus after a quick action", async ({
  qa,
}) => {
  const hub = await openHub(qa);
  const original = await selection(hub);
  const search = hub.getByRole("button", { name: "Open Search", exact: true });
  const palette = hub.getByRole("dialog", { name: "Command palette" });
  const query = palette.getByRole("combobox", { name: "Search" });
  const options = (name: string) =>
    palette.getByRole("group", { name, exact: true }).getByRole("option");
  async function openSearch() {
    await search.focus();
    await hub.keyboard.press("Control+k");
    await expect(query).toBeFocused();
  }

  const canReadActions = await nav(hub)
    .getByRole("button", { name: "Actions", exact: true })
    .isVisible();
  await openSearch();
  await query.fill("Review");
  await expect(options("Pages")).toHaveText(["Review"]);
  await query.fill("");
  await expect(options("Pages").getByText("Garden", { exact: true })).toBeVisible();
  if (canReadActions) {
    const action = options("Actions").first().locator("span").first();
    await expect(action).toBeVisible({ timeout: 30_000 });
    const title = await action.innerText();
    await query.fill(title);
    await expect(options("Pages")).toHaveCount(0);
    await expect(options("Actions").first()).toContainText(title);
    await query.fill("");
  } else {
    await expect(options("Actions")).toHaveCount(0);
  }
  await expect(options("Gardens").getByText(original.name, { exact: true })).toBeVisible();
  const names = await options("Gardens").evaluateAll((items) =>
    items.map((item) => item.querySelector("span")?.textContent?.trim())
  );
  const other = names.find((name) => name && name !== original.name);
  await query.fill(other ?? original.name);
  await expect(options("Pages").getByText("Review", { exact: true })).toHaveCount(0);
  const destination = options("Gardens").getByText(other ?? original.name, { exact: true });
  await destination.click();
  await expect(palette).toBeHidden();
  await expect(chip(hub)).toHaveText(other ?? original.name);
  await expect(hub).toHaveURL(
    (url) =>
      url.pathname.startsWith("/garden") &&
      Boolean(url.searchParams.get("gardenId")) &&
      (!other || url.searchParams.get("gardenId")?.toLowerCase() !== original.id.toLowerCase())
  );
  await openSearch();
  await query.fill("Pending Reviews");
  await options("Quick Actions").getByText("Go to Pending Reviews", { exact: true }).click();
  await expect(palette).toBeHidden();
  await expect(hub).toHaveURL((url) => url.pathname === "/review/work");
  await expect(search).toBeFocused();
  if (!other || !canReadActions)
    blocked(
      "Full palette coverage needs a steward with two gardens and permission to read Actions."
    );
});

test("ADM-102 Create and Edit name a missing title and a dirty edit asks before closing", async ({
  qa,
}) => {
  const hub = await openHub(qa);
  await hub.setViewportSize({ width: 1280, height: 900 });
  await visit(hub, "/actions");
  const gate = hub.getByTestId("unauthorized");
  const workspace = hub.locator('[data-component="ActionsWorkspace"]');
  await expect(gate.or(workspace).first()).toBeVisible({ timeout: 45_000 });
  if (await gate.isVisible()) {
    await expect(gate).toContainText("You don't have permission to access this area.");
    blocked("Needs the protocol team's Actions permission on the QA identity.");
  }
  const first = workspace.locator('div[aria-label="Actions"] button').first();
  const empty = workspace.getByText("No actions yet", { exact: true });
  await expect(first.or(empty).first()).toBeVisible({ timeout: 30_000 });
  if (await empty.isVisible()) blocked("Needs an existing action to open in the editor.");
  const create = workspace.locator('[data-action-id="create-action"]');
  if (!(await create.isVisible()))
    blocked("Needs protocol-team management access, not just read access.");

  await create.click();
  const wizard = hub.getByRole("dialog", { name: "Create Action" });
  const title = wizard.locator("#create-action-title");
  await expect(title).toHaveValue("");
  await wizard.getByRole("button", { name: "Next", exact: true }).click();
  await expect(title).toHaveAttribute("aria-invalid", "true");
  await expect(wizard.getByText("Title is required", { exact: true })).toBeVisible();
  await wizard.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(wizard).toBeHidden();

  await first.click();
  await hub.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = hub.getByRole("dialog").filter({ has: hub.locator("#action-title") });
  const name = edit.locator("#action-title");
  await expect(name).toHaveValue(/\S/);
  await name.clear();
  await expect(name).toHaveValue("");
  await edit.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(edit.getByText("Title is required", { exact: true })).toBeVisible();
  await hub.keyboard.press("Escape");
  await expect(heading(hub, "Discard Changes?")).toBeVisible();
  await hub.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(edit).toBeHidden();
  expect(qa.writes).toHaveLength(0);
});

test("ADM-034 The command palette, profile dialog and assessment wizard trap and return keyboard focus", async ({
  qa,
}) => {
  const hub = await openHub(qa);
  await expect(hub.getByRole("tab", { name: /^Work\b/ })).toBeVisible({ timeout: 30_000 });
  for (const [opener, shortcut, name] of [
    ["Open Search", "Control+k", "Command palette"],
    ["Profile", "Enter", "Profile"],
    ["Create Assessment", "Enter", "Create Assessment"],
  ]) {
    const trigger = hub.getByRole("button", { name: opener, exact: true });
    await reachByTab(hub, trigger);
    await hub.keyboard.press(shortcut);
    const dialog = hub.getByRole("dialog", { name, exact: true });
    await expect(dialog).toBeVisible();
    if (opener === "Create Assessment") {
      await expect(
        dialog.getByRole("button", { name: /next|continue/i }).first(),
        "the assessment wizard opened"
      ).toBeVisible();
    }
    await checkTrap(hub, dialog);
    await hub.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger, name + " restores the opener's keyboard focus").toBeFocused();
  }
});

async function checkNavBounds(hub: Page, expectedLabels: string[]) {
  const items = hub.locator('nav[data-slot="mobile"] button');
  for (const label of expectedLabels)
    await expect(items.filter({ has: hub.getByText(label, { exact: true }) })).toBeVisible();
  for (const item of await items.all()) {
    const fits = await item.evaluate((button) => {
      const label = button.querySelector('[data-slot="label"]');
      if (!label?.textContent?.trim()) return false;
      const text = document.createRange();
      text.selectNodeContents(label);
      const bounds = button.getBoundingClientRect();
      return (
        bounds.left >= -1 &&
        bounds.right <= innerWidth + 1 &&
        [...text.getClientRects()].every(
          (rect) =>
            rect.left >= bounds.left - 1 &&
            rect.right <= bounds.right + 1 &&
            rect.top >= bounds.top - 1 &&
            rect.bottom <= bounds.bottom + 1
        )
      );
    });
    expect(fits, "the full translated label fits within its own navigation button").toBe(true);
  }
}

async function checkStageRail(rail: Locator) {
  await expect(rail.getByRole("tab").first()).toBeVisible();
  const width = await rail.evaluate((el) => el.scrollWidth - el.clientWidth);
  if (width <= 1) return false;
  await expect(rail).toHaveCSS("scroll-snap-type", /x (proximity|mandatory)|^x$/);
  for (const tab of await rail.getByRole("tab").all())
    await expect(tab).toHaveCSS("scroll-snap-align", "start");
  for (const end of [false, true]) {
    await rail.evaluate(
      (el, end) => el.scrollTo({ left: end ? el.scrollWidth : 0, behavior: "instant" }),
      end
    );
    await expect
      .poll(() =>
        rail.evaluate(
          (el, end) => Math.abs(el.scrollLeft - (end ? el.scrollWidth - el.clientWidth : 0)),
          end
        )
      )
      .toBeLessThanOrEqual(1);
    await expect(rail).toHaveAttribute("data-overflow", end ? "start" : "end");
    await expect(rail).toHaveCSS("mask-image", /linear-gradient/);
  }
  return true;
}

test("ADM-183 Phone navigation labels, garden chip and scrolling tabs fit in three languages", async ({
  qa,
}) => {
  const hub = await openHub(qa);
  await hub.setViewportSize({ width: 375, height: 800 });
  await expect(hub.getByRole("tab", { name: /^Work\b/ })).toBeVisible({ timeout: 30_000 });
  const gardenChip = chip(hub);
  await expect(gardenChip).toBeVisible();
  if (await gardenChip.evaluate((el) => el.matches("button"))) {
    await gardenChip.click();
    const options = hub.locator('[data-component="GardenChip"][data-slot="option"]');
    await expect(options.first()).toBeVisible();
    const names = (await options.allInnerTexts())
      .map((s) => s.trim())
      .sort((a, b) => b.length - a.length);
    await options.getByText(names[0], { exact: true }).click();
    await expect(gardenChip).toHaveText(names[0]);
  }
  const review = new URL(hub.url());
  let truncated = false;
  let overflow = false;
  for (const [language, labels] of [
    ["English", ["Garden", "Community", "Profile"]],
    ["Español", ["Jardín", "Comunidad", "Perfil"]],
    ["Português", ["Jardim", "Comunidade", "Perfil"]],
  ] as const) {
    if (language !== "English") {
      await visit(hub, "/profile?tab=settings");
      await hub.getByRole("radio", { name: language, exact: true }).click();
      await expect(hub.getByRole("radio", { name: language, exact: true })).toHaveAttribute(
        "aria-checked",
        "true"
      );
      await visit(hub, review.pathname + review.search);
    }
    for (const width of [375, 360]) {
      await hub.setViewportSize({ width, height: 800 });
      await expect(hub.locator('nav[data-slot="mobile"] [aria-current="page"]')).toBeVisible();
      await checkNavBounds(hub, [...labels]);
      if (width === 375) {
        const label = gardenChip.locator("span[title]").last();
        const left = await gardenChip.boundingBox();
        expect(left).toBeTruthy();
        for (const slot of ["refresh-button", "notifications-button"]) {
          const button = hub.locator('[data-slot="' + slot + '"]');
          await expect(button).toBeVisible();
          const right = await button.boundingBox();
          expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x + 1);
        }
        if (await label.evaluate((el) => el.scrollWidth > el.clientWidth + 1)) {
          await expect(label).toHaveCSS("text-overflow", "ellipsis");
          await expect(label).toHaveCSS("overflow-x", "hidden");
          truncated = true;
        }
      }
      overflow = (await checkStageRail(hub.getByRole("tablist").first())) || overflow;
    }
  }
  if (!truncated)
    blocked(
      "The steward needs an accessible garden with a name long enough to truncate at 375 px."
    );
  if (!overflow)
    blocked("The Review stage tabs need enough content to overflow at one of the catalog widths.");
});

test("ADM-210 The bell keeps waiting work and clears changes already shown on this browser", async ({
  qa,
}) => {
  const hub = await openHub(qa);
  await visit(hub, "/garden/health");
  const garden = await selection(hub);
  const start = hub.url();
  const bell = hub.getByRole("button", { name: "Notifications", exact: true });
  const panel = hub.getByRole("dialog", { name: "Notifications", exact: true });
  const scope = panel.getByText("Updates for " + garden.name, { exact: true });
  const empty = panel.getByText("No notifications", { exact: true });
  const needs = panel.locator("section").filter({ has: heading(hub, "Needs attention") });
  const changes = panel.locator("section").filter({ has: heading(hub, "Since your last visit") });
  async function openBell() {
    await bell.click();
    await expect(scope.or(empty)).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByText("Some changes could not be read", { exact: true })).toHaveCount(0);
    await expect(
      panel.getByRole("button", { name: /mark .*read|mark as read|clear all/i })
    ).toHaveCount(0);
    await expect(
      panel.getByRole("heading", { name: /^recent activity$/i }),
      "the bell tracks unseen changes on this browser"
    ).toHaveCount(0);
  }
  await openBell();
  const waiting = needs
    .getByRole("button", { name: /works? (?:has|have) waited (?:1 to 2 weeks|over 2 weeks)/i })
    .first();
  if (!(await waiting.count()))
    blocked("The selected garden needs a pending work submission at least one week old.");
  if (!(await changes.count()))
    blocked("The garden needs a recent membership or review change this browser has not seen.");
  const seen = changes.locator('button[data-unread="true"]');
  await expect(seen.first()).toBeVisible();
  const titles = await seen.evaluateAll((items) =>
    items.map((item) => (item as HTMLElement).innerText.split("\n")[0].trim())
  );
  expect(titles.every(Boolean)).toBe(true);
  // The count reads "14+" until the whole queue has loaded, then "14": the same item either way.
  const label = (await waiting.innerText()).trim().replace(/^(\d+)\+?/, "$1");
  const band = label.includes("1 to 2 weeks") ? "weeks1to2" : "over2w";
  await waiting.click();
  await expect(panel).toBeHidden();
  await expect(hub).toHaveURL(
    (url) => url.pathname === "/review/work" && url.searchParams.get("waiting") === band
  );
  await sameGarden(hub, garden);
  await expect(hub.getByRole("tab", { name: /^Work\b/ })).toHaveAttribute("aria-selected", "true");
  await hub.goBack();
  await expect(hub).toHaveURL(start);
  await openBell();
  await expect
    .poll(
      async () =>
        (await needs.getByRole("button").allInnerTexts()).map((text) =>
          text.trim().replace(/^(\d+)\+?/, "$1")
        ),
      { message: "the bell still lists the waiting work", timeout: 30_000 }
    )
    .toContain(label);
  for (const title of new Set(titles)) {
    await expect(
      changes.getByText(title, { exact: true }),
      "a change already shown stays cleared on this device"
    ).toHaveCount(0);
  }
});

test("ADM-211 Mobile Review actions match desktop and the Profile page separates identity and settings", async ({
  qa,
}) => {
  const hub = await openHub(qa);
  const garden = await selection(hub);
  const actions = ["Submit Work", "Create Assessment", "Create Hypercert"];
  const header = hub.locator('[data-component="AdminViewActions"]');
  const enabled = new Map<string, boolean>();
  for (const name of actions) {
    const button = header.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    enabled.set(name, await button.isEnabled());
  }
  await hub.setViewportSize({ width: 375, height: 800 });
  const fab = hub.locator('[data-slot="fab-button"]:visible');
  await fab.click();
  const menu = hub.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveCount(actions.length);
  for (const name of actions) {
    const item = menu.getByRole("menuitem", { name, exact: true });
    await expect(item).toBeVisible();
    expect(await item.isEnabled(), name + " keeps its desktop availability").toBe(
      enabled.get(name)
    );
  }
  await hub.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  const phone = hub.locator('nav[data-slot="mobile"]');
  for (const workspace of ["Garden", "Community", "Profile"]) {
    const button = phone.getByRole("button", { name: workspace, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-current", "page");
    await expect(
      hub.getByTestId("main-sheet").getByRole("heading", { level: 1, name: workspace, exact: true })
    ).toBeVisible();
  }
  const identity = hub.getByRole("tab", { name: "Profile", exact: true });
  const settings = hub.getByRole("tab", { name: "Settings", exact: true });
  const active = hub.getByRole("tabpanel");
  await expect(identity).toHaveAttribute("aria-selected", "true");
  await checkIdentity(active, garden.name);
  await expect(active.getByRole("radiogroup", { name: /^(Theme|Language)$/ })).toHaveCount(0);
  await settings.click();
  await expect(settings).toHaveAttribute("aria-selected", "true");
  await expect(active.getByRole("radiogroup", { name: "Theme" })).toBeVisible();
  await expect(active.getByRole("radiogroup", { name: "Language" })).toBeVisible();
  await expect(active.getByRole("button", { name: "Disconnect", exact: true })).toHaveCount(0);
  await identity.click();
  await expect(identity).toHaveAttribute("aria-selected", "true");
  await checkIdentity(active, garden.name);
});
