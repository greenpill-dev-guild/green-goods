import type { Page } from "@playwright/test";
import { chooseQaGardenWhenAsked, expect, signInApp, skipTermsWhenAsked, test } from "./qa-test";

const websiteNav = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });

async function standalone(page: Page) {
  return page.evaluate(
    () =>
      matchMedia("(display-mode: standalone)").matches ||
      matchMedia("(display-mode: window-controls-overlay)").matches
  );
}

test.use({ identity: "steward" });

test("XPLAT-005 Website install guidance, installed start URL and return to the browser", async ({
  qa,
}) => {
  const site = await qa.openSite("/");
  await site.setViewportSize({ width: 1280, height: 900 });
  await expect(websiteNav(site)).toBeVisible();
  expect(await standalone(site)).toBe(false);
  await expect(site.getByTestId("authenticated-nav")).toHaveCount(0);
  await site
    .locator("header [data-install-action]:visible")
    .filter({ hasText: /install app/i })
    .click();
  const dialog = site.getByRole("dialog");
  await expect(dialog.getByRole("img", { name: /QR code for the Green Goods app/i })).toBeVisible();
  await expect(dialog.getByRole("listitem").last()).toContainText(
    /Add to Home Screen.*Install app/i
  );
  const manifestStart = await site.evaluate(async () => {
    const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!manifest) throw new Error("The public site did not offer an installation manifest.");
    const response = await fetch(manifest.href);
    if (!response.ok) throw new Error("The install manifest was unavailable.");
    const definition = await response.json();
    return new URL(definition.start_url, response.url).href;
  });
  expect(new URL(manifestStart).origin).toBe(new URL(site.url()).origin);
  expect(new URL(manifestStart).pathname).toMatch(/^\/home\/?$/);
  const app = await qa.openApp();
  expect(await standalone(app)).toBe(true);
  const navigation = await app.evaluate(() => performance.getEntriesByType("navigation")[0]?.name);
  expect(navigation).toBe(manifestStart);
  await expect(websiteNav(app)).toHaveCount(0);
  await skipTermsWhenAsked(app);
  await signInApp(app);
  // The App's own navigation stays out of reach until a garden is entered.
  await chooseQaGardenWhenAsked(app);
  const appNav = app.getByTestId("authenticated-nav");
  await expect(appNav).toBeVisible();
  await site.bringToFront();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await websiteNav(site).locator('a[href="/gardens"]:visible').first().click();
  await expect(site).toHaveURL(/\/gardens\/?$/);
  await expect(site.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(site.getByTestId("authenticated-nav")).toHaveCount(0);

  await app.bringToFront();
  await appNav.getByRole("link", { name: "Profile", exact: true }).click();
  await app.getByRole("button", { name: "Help", exact: true }).click();
  const guide = app
    .locator('a[href^="https://docs.greengoods.app/community/gardener-guide"]')
    .first();
  const [publicTab] = await Promise.all([app.waitForEvent("popup"), guide.click()]);
  await expect(publicTab).toHaveURL(
    /^https:\/\/docs\.greengoods\.app\/community\/gardener-guide\/?$/
  );
  await expect(publicTab.locator("article h1").first()).toBeVisible();
  expect(await standalone(publicTab)).toBe(false);
  await expect(publicTab.getByTestId("authenticated-nav")).toHaveCount(0);
  await expect(appNav).toBeVisible();
});
