// Lane A Hub cases (QA catalog tab "Green Goods Hub"), read-only. Each title starts with its catalog Test ID;
// routes, steps and expected results are the catalog's. The steward's garden is the one the Hub selects for it
// (Aiyeloja Family Garden for the QA steward).
import type { Page } from "@playwright/test";
import { blocked, expect, signInHub, skipTermsNotice, test } from "./qa-test";

/** Opens a Hub path, signed in, and waits for it to settle. */
async function hubAt(hub: Page, path: string): Promise<void> {
  await hub.goto(new URL(path, hub.url()).toString());
  await hub.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  await skipTermsNotice(hub);
}

/** A clear page or an honest gate: never "Page not found", a blank sheet or an error screen. */
async function expectClearOrGated(hub: Page, path: string): Promise<void> {
  await expect(hub.getByText("Page not found"), `${path} exists on this build`).toHaveCount(0);
  await expect(
    hub.getByText(/something went wrong|unexpected error/i),
    `${path} shows no error screen`
  ).toHaveCount(0);
  const gated = await hub
    .getByTestId("unauthorized")
    .isVisible()
    .catch(() => false);
  if (!gated) {
    await expect(hub.getByTestId("main-sheet"), `${path} renders the canvas sheet`).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      hub.getByRole("heading", { level: 1 }).first(),
      `${path} has its heading`
    ).toBeVisible();
  }
}

test("ADM-001 Admin hub loads with canonical canvas shell", async ({ qa }) => {
  const hub = await qa.openHub("/");
  await signInHub(hub);
  await hubAt(hub, "/review");
  await hub.reload();
  await hub.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  await skipTermsNotice(hub);
  await expectClearOrGated(hub, "/review");
  await expect(
    hub.getByRole("navigation", { name: "Main navigation" }),
    "the shell's navigation is there"
  ).toBeVisible();
  // "AppBar root appears transparent": the bar has no painted background of its own.
  const bar = hub.getByRole("banner").first();
  const background = await bar.evaluate((el) => getComputedStyle(el).backgroundColor);
  test.info().annotations.push({ type: "app bar background", description: background });
  expect(background, "the app bar root is transparent").toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
});

test("ADM-002 Primary admin direct routes reload", async ({ qa }) => {
  const hub = await qa.openHub("/");
  await signInHub(hub);
  for (const path of [
    "/review/work",
    "/review/assess",
    "/review/certify",
    "/garden",
    "/community",
    "/actions",
    "/cookies",
  ]) {
    await hubAt(hub, path);
    await hub.reload();
    await hub.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
    await skipTermsNotice(hub);
    await expectClearOrGated(hub, path);
  }
});

test.describe("signed out", () => {
  test.use({ identity: "visitor" });

  test("ADM-003 Unauthenticated admin state is clear", async ({ qa }) => {
    const hub = await qa.openHub("/review");
    for (const path of ["/review", "/review/assess/create"]) {
      await hub.goto(new URL(path, hub.url()).toString());
      // Absence proves nothing until the page has rendered one way or the other.
      await expect(
        hub.getByText("Connect to continue").or(hub.getByText("Page not found")).first()
      ).toBeVisible({
        timeout: 30_000,
      });
      await expect(hub.getByText("Page not found"), `${path} exists on this build`).toHaveCount(0);
      await expect(
        hub.getByText("Connect to continue"),
        `${path} shows the connect gate`
      ).toBeVisible({
        timeout: 30_000,
      });
      await expect(
        hub.getByText(/something went wrong|unexpected error/i),
        `${path} has no broken chrome`
      ).toHaveCount(0);
    }
  });
});

test("ADM-004 Work queue/detail state is usable", async ({ qa }) => {
  const hub = await qa.openHub("/");
  await signInHub(hub);
  await hubAt(hub, "/review/work");
  await expectClearOrGated(hub, "/review/work");
  // The queue's results section lists the stage's items; each item opens its work at /review/work/<id>.
  const results = hub.locator("section.review-results-shell");
  await expect(results, "the work queue's results").toBeVisible({ timeout: 30_000 });
  const rows = results
    .locator("button, a")
    .filter({ hasText: /pending|approved|rejected|submitted/i });
  const count = await rows.count();
  test.info().annotations.push({ type: "work rows", description: String(count) });
  if (count === 0) {
    await expect(
      results.getByText(/^no |nothing|empty|caught up/i).first(),
      "the empty state is honest"
    ).toBeVisible();
    return;
  }
  await rows.first().click();
  await expect(hub, "a row opens its work detail").toHaveURL(/\/work\/[^/?#]+/, {
    timeout: 15_000,
  });
  await expect(hub.getByText("Page not found")).toHaveCount(0);
  await expect(hub.getByRole("heading").first(), "the work detail has a heading").toBeVisible({
    timeout: 30_000,
  });
});

test("ADM-007 Endowment and vault routes are role-gated and readable", async ({ qa }) => {
  const hub = await qa.openHub("/");
  await signInHub(hub);
  for (const path of ["/community/endowment", "/community/endowment/vault"]) {
    await hubAt(hub, path);
    await expectClearOrGated(hub, path);
    // Funding controls never act in one click: pressing one opens a step (a dialog or another page) and asks
    // the wallet for nothing. The QA wallet refuses any send and the guard refuses any write, so a one-click
    // action fails the case without sending anything.
    const funding = hub.getByRole("button", {
      name: /deposit|withdraw|harvest|distribute|endow|fund/i,
    });
    // Funding controls render once the vault has loaded: wait until nothing on the sheet is marked
    // busy, then until the set of controls stops changing. (Decorative skeletons, such as an image
    // placeholder, are not loading state.) A route with no vault legitimately shows none.
    await expect(
      hub.getByTestId("main-sheet").locator('[aria-busy="true"], [data-loading="true"]'),
      `${path} has finished loading`
    ).toHaveCount(0, { timeout: 30_000 });
    const readLabels = async () =>
      (await funding.allInnerTexts()).map((t) => t.trim()).filter(Boolean);
    let labels = await readLabels();
    await expect
      .poll(
        async () => {
          const now = await readLabels();
          const settled = now.join("|") === labels.join("|");
          labels = now;
          return settled;
        },
        { message: `${path}'s funding controls settle`, intervals: [2_000], timeout: 20_000 }
      )
      .toBe(true);
    test.info().annotations.push({
      type: `funding controls on ${path}`,
      description: labels.join(", ") || "none",
    });
    for (const label of labels) {
      const button = hub.getByRole("button", { name: label, exact: true }).first();
      if (!(await button.isVisible()) || (await button.isDisabled())) continue;
      const before = { url: hub.url(), writes: qa.writes.length };
      await button.click();
      await expect
        .poll(async () => hub.url() !== before.url || (await hub.getByRole("dialog").count()) > 0, {
          message: `"${label}" on ${path} opens a step before anything is sent`,
          timeout: 10_000,
        })
        .toBe(true);
      expect(qa.writes.length, `"${label}" on ${path} asked the wallet for nothing`).toBe(
        before.writes
      );
      if (hub.url() !== before.url) await hub.goto(before.url);
      else await hub.keyboard.press("Escape");
      await skipTermsNotice(hub);
    }
  }
});

test("ADM-005 Assessment create flow gates invalid input", async ({ qa }) => {
  const hub = await qa.openHub("/");
  await signInHub(hub);
  await hubAt(hub, "/review/assess/create");
  await expect(
    hub.getByText("Page not found"),
    "/review/assess/create exists on this build"
  ).toHaveCount(0);
  const dialog = hub.getByRole("dialog").filter({ hasText: "Create Assessment" });
  await expect(dialog, "the create-assessment form opens").toBeVisible({ timeout: 30_000 });
  // An incomplete submit: Next on the empty first step only validates; it sends nothing.
  await dialog.getByRole("button", { name: /^next$/i }).click();
  for (const message of [
    "Choose a domain",
    "Title is required",
    "Location is required",
    "Description is required",
  ]) {
    await expect(dialog.getByText(message), `the form says "${message}"`).toBeVisible();
  }
  await expect(
    dialog.getByRole("radio", { name: /solar/i }),
    "the form stays on its first step, with its domain choices"
  ).toBeVisible();
  await dialog.getByRole("button", { name: /^cancel$/i }).click();
  await expect(dialog, "Cancel closes the form").toBeHidden();
});

test("ADM-006 Certification flow does not overpromise transaction state", async ({ qa }) => {
  const hub = await qa.openHub("/");
  await signInHub(hub);
  await hubAt(hub, "/review/certify/create");
  await expect(
    hub.getByText("Page not found"),
    "/review/certify/create exists on this build"
  ).toHaveCount(0);
  const dialog = hub.getByRole("dialog").filter({ hasText: "Create Hypercert" });
  await expect(dialog, "the create-hypercert form opens").toBeVisible({ timeout: 30_000 });
  // While the approved work loads, Next is disabled. Once it has loaded, Next with nothing selected
  // only explains what is missing and stays on the first step; nothing can be minted by accident.
  await expect(
    dialog.getByText(/\d+ available/).first(),
    "the approved work has loaded"
  ).toBeVisible({
    timeout: 30_000,
  });
  await dialog.getByRole("button", { name: /^next$/i }).click();
  await expect(
    dialog.getByText(/select at least one attestation/i),
    "Next without a selection says what is missing"
  ).toBeVisible();
  await expect(
    dialog.locator('[aria-current="step"]').filter({ hasText: /attestations/i }),
    "the form stays on its first step"
  ).toHaveCount(1);
  await expect(
    dialog.getByRole("button", { name: /^(mint|create hypercert|confirm|submit)/i }),
    "no mint action is offered before the review step"
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: /^cancel$/i }).click();
  await expect(dialog, "Cancel closes the form").toBeHidden();
});

/** What Review → Confirm shows for the garden in the header: its tab's count, its rows, and their kinds. */
async function readConfirm(hub: Page): Promise<{ count: number; rows: number; protocol: number }> {
  const queue = hub.locator('[data-component="ReviewConfirmQueue"]');
  const rows = queue.locator(
    '[data-testid^="review-confirm-"]:not([data-testid="review-confirm-queue"])'
  );
  const empty = queue.getByRole("heading", { name: "Nothing to confirm" });
  // Loading is a busy skeleton and an unreadable queue is an alert; neither is the empty state.
  await expect(
    rows.first().or(empty).or(queue.getByRole("alert")).first(),
    "the stage settles"
  ).toBeVisible({
    timeout: 45_000,
  });
  await expect(queue.getByRole("alert"), "the confirmation queue could be read").toHaveCount(0);
  const tab = hub.getByRole("tablist", { name: "Review pipeline stages" }).getByRole("tab", {
    name: /^Confirm\b/,
  });
  await expect(tab, "the Confirm tab is shown to a steward").toBeVisible();
  const badge = tab.locator(".gg-count-badge");
  const count = (await badge.count())
    ? Number((await badge.innerText()).match(/\d+/)?.[0] ?? 0)
    : 0;
  const shown = await rows.count();
  if (shown === 0) {
    await expect(empty, "an empty stage reads Nothing to confirm").toBeVisible();
  }
  return {
    count,
    rows: shown,
    protocol: await queue.getByText("Needs the Green Goods team", { exact: true }).count(),
  };
}

test("ADM-144 Review → Confirm lists only what the garden in the header confirms, or what waits on you in its pool", async ({
  qa,
}) => {
  const hub = await qa.openHub("/");
  await signInHub(hub);
  await hubAt(hub, "/review/confirm");
  // With several gardens the header chip is a menu; with one it is a plain label.
  const trigger = hub.locator('[data-component="GardenChip"][data-slot="trigger"]');
  const gardens: string[] = [];
  if (await trigger.isVisible().catch(() => false)) {
    await trigger.click();
    const menu = hub.locator('[data-component="GardenChip"][data-slot="menu"]');
    await expect(menu, "the chip lists the steward's gardens").toBeVisible({ timeout: 15_000 });
    for (const option of await menu.locator('[data-slot="option"]').all()) {
      gardens.push((await option.innerText()).trim());
    }
    await hub.keyboard.press("Escape");
  } else {
    gardens.push((await hub.locator('[data-component="GardenChip"]').first().innerText()).trim());
  }
  const seen: { garden: string; count: number; rows: number }[] = [];
  for (const [index, garden] of gardens.slice(0, 2).entries()) {
    if (index > 0) {
      await trigger.click();
      await hub
        .locator('[data-component="GardenChip"][data-slot="menu"] [data-slot="option"]')
        .filter({ hasText: garden })
        .first()
        .click();
      await expect(trigger, `the header now names ${garden}`).toContainText(garden, {
        timeout: 15_000,
      });
      await hub.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
    }
    const stage = await readConfirm(hub);
    seen.push({ garden, count: stage.count, rows: stage.rows });
    expect(stage.count, `the Confirm tab's count matches its rows for ${garden}`).toBe(stage.rows);
    expect(stage.protocol, `no Needs the Green Goods team row for ${garden}`).toBe(0);
  }
  test.info().annotations.push({
    type: "confirm stages",
    description: seen.map((s) => `${s.garden}: ${s.rows} waiting`).join("; "),
  });
  if (seen.length < 2) {
    blocked("the steward manages one garden, so a second garden's stage could not be read");
  }
  if (!seen.some((s) => s.rows > 0) || !seen.some((s) => s.rows === 0)) {
    blocked(
      "the case needs one garden with a commitment waiting for confirmation and one with none; the live gardens did not give both"
    );
  }
});
