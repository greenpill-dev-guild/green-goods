// Lane A Hub cases (QA catalog tab "Green Goods Hub"), read-only. Each title starts with its catalog Test ID;
// routes, steps and expected results are the catalog's. The steward's garden is the one the Hub selects for it
// (Aiyeloja Family Garden for the QA steward).
import type { Page } from "@playwright/test";
import { expect, signInHub, skipTermsNotice, test } from "./qa-test";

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
