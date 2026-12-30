import type { Page, Route } from "@playwright/test";
import { expect, signInApp, skipTermsWhenAsked, test } from "./qa-test";

test.use({ identity: "gardener" });

async function findShellModule(app: Page) {
  const asset = await app.evaluate(async () => {
    const urls = performance
      .getEntriesByType("resource")
      .map((resource) => resource.name)
      .filter(
        (url) =>
          url.startsWith(location.origin + "/assets/") && new URL(url).pathname.endsWith(".js")
      );
    for (const batch of Array.from({ length: Math.ceil(urls.length / 10) }, (_, n) =>
      urls.slice(n * 10, (n + 1) * 10)
    )) {
      const code = await Promise.all(
        batch.map(async (url) => {
          const response = await fetch(url);
          return response.ok ? await response.text() : "";
        })
      );
      const shell = code.findIndex((source) =>
        source.includes("[AppShell] Offline content preparation did not load")
      );
      if (shell >= 0) return batch[shell];
    }
    return null;
  });
  expect(asset, "the signed-in App loaded a discoverable AppShell module").toBeTruthy();
  return asset!;
}

test("PWA-106 App startup distinguishes offline and stale chunks and retries only once", async ({
  qa,
}) => {
  test.setTimeout(240_000);
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  const nav = app.getByTestId("authenticated-nav");
  const profile = nav.getByRole("link", { name: "Profile", exact: true });
  await profile.click();
  const theme = app
    .getByText("Theme", { exact: true })
    .locator("xpath=../..")
    .getByRole("combobox");
  await theme.click();
  await app.getByRole("option", { name: "Dark", exact: true }).click();
  await expect(app.locator("html")).toHaveAttribute("data-theme", "dark");
  await nav.getByRole("link", { name: "Home", exact: true }).click();
  const module = await findShellModule(app);
  await app.addInitScript(() => {
    if (window.top !== window) return;
    const key = "qa-startup-navigations";
    sessionStorage.setItem(key, String(Number(sessionStorage.getItem(key) ?? 0) + 1));
  });
  const count = () =>
    app.evaluate(() => Number(sessionStorage.getItem("qa-startup-navigations") ?? 0));
  const reset = () => app.evaluate(() => sessionStorage.removeItem("gg-chunk-reload"));
  const cdp = await app.context().newCDPSession(app);
  await cdp.send("Network.enable");
  await cdp.send("Network.setBypassServiceWorker", { bypass: true });
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  const shell = new URL(module);
  const shellRequest = (url: URL) => url.origin === shell.origin && url.pathname === shell.pathname;
  const reload = async () => {
    const loaded = app.waitForEvent("domcontentloaded");
    await cdp.send("Page.reload", { ignoreCache: true });
    await loaded;
  };
  let mode: "offline" | "keep-broken" | "stale" | "broken-first-page" = "offline";
  let requests = 0;
  let pages = 0;
  app.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === app.mainFrame()) pages++;
  });
  const replace = async (route: Route) => {
    requests++;
    if (mode === "offline") {
      await app.context().setOffline(true);
      return route.abort("internetdisconnected");
    }
    if (
      mode === "keep-broken" ||
      (mode === "stale" && requests === 1) ||
      (mode === "broken-first-page" && pages <= 1)
    )
      return route.fulfill({
        status: 404,
        contentType: "text/plain",
        body: "QA module unavailable",
      });
    await route.fallback();
  };
  const offline = app.getByRole("heading", { name: "You're offline.", exact: true });
  const update = app.getByText("Updating Green Goods…", { exact: true });
  const failed = app.getByRole("heading", { name: "Green Goods couldn't open.", exact: true });
  const recovered = async () => {
    await expect(nav).toBeVisible({ timeout: 45_000 });
    await expect(app.locator("html")).toHaveAttribute("data-theme", "dark");
  };
  await app.route(shellRequest, replace);
  try {
    // First, lose the network only at the AppShell request and let it recover by itself.
    await reset();
    const first = await count();
    await reload();
    await expect
      .poll(() => requests, { message: "the AppShell import reached the browser route" })
      .toBeGreaterThan(0);
    await expect(offline).toBeVisible({ timeout: 45_000 });
    await expect(update).toBeHidden();
    mode = "stale";
    requests = 1; // The recovery reload may fetch the original module.
    await app.context().setOffline(false);
    await recovered();
    expect(await count()).toBe(first + 2);

    // A reconnect already tried to reload. A still missing module should stop at Reload.
    await reset();
    const second = await count();
    mode = "offline";
    await reload();
    await expect(offline).toBeVisible({ timeout: 45_000 });
    mode = "keep-broken";
    await app.context().setOffline(false);
    await expect(failed).toBeVisible({ timeout: 45_000 });
    await expect(app.getByRole("button", { name: "Reload", exact: true })).toBeVisible();
    expect(await count()).toBe(second + 2);
    await app.context().setOffline(true);
    await app.context().setOffline(false);
    await expect(failed).toBeVisible();
    expect(await count()).toBe(second + 2);
    mode = "stale";
    requests = 1;
    await app.getByRole("button", { name: "Reload", exact: true }).click();
    await recovered();

    // A missing module while the browser is online exercises the stale-version path. It stays
    // missing for the whole page, so only the App's own reload can recover it.
    await reset();
    const third = await count();
    mode = "broken-first-page";
    requests = 0;
    pages = 0;
    await reload();
    await recovered();
    expect(requests).toBeGreaterThanOrEqual(2);
    expect(await count()).toBe(third + 2);
    await expect(offline).toBeHidden();
  } finally {
    await app.context().setOffline(false);
    await app.unroute(shellRequest, replace);
    await cdp.detach();
  }
});
