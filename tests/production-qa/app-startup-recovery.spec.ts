import type { Page, Route } from "@playwright/test";
import { blocked, expect, signInApp, skipTermsWhenAsked, test } from "./qa-test";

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

// A deployment operator switches the same QA origin from build A to B after
// opening the App. Pin B's pwa-shell-assets.json digest to opt in. This check
// never deploys, signs in, or substitutes an update message for a waiting worker.
test.describe("Installed App update", () => {
  test.use({ identity: "visitor" });
  test("PWA-041 Dismiss and recover an update, then restart into the new shell", async ({
    qa,
  }, info) => {
    const target = process.env.GREEN_GOODS_QA_NEXT_SHELL_DIGEST;
    if (!target)
      blocked("Needs two App builds on one origin and GREEN_GOODS_QA_NEXT_SHELL_DIGEST.");
    expect(target).toMatch(/^[a-f0-9]{16}$/);
    test.setTimeout(240_000);
    await qa.browser.context.clock.install();
    const app = await qa.openApp();
    const login = app
      .getByRole("button", { name: /^(other ways to sign in|sign in with a wallet)$/i })
      .first();
    await expect(login).toBeVisible({ timeout: 30_000 });
    const shell = () =>
      app.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration("/home/");
        const metadata = async (
          name: "active" | "candidate"
        ): Promise<{ digest: string; cacheName: string } | undefined> =>
          (await caches.match("/__gg_pwa_shell_" + name + "__"))?.json();
        const active = await metadata("active");
        const staged = await metadata("candidate");
        const entry = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src;
        return {
          active: active?.digest,
          activeCache: active?.cacheName,
          candidate: staged?.digest,
          controlled: !!reg?.active && reg.active === navigator.serviceWorker.controller,
          waiting: !!reg?.waiting,
          entry,
        };
      });
    // On first install, the worker waits for another navigation to take control.
    await expect
      .poll(shell, { timeout: 30_000 })
      .toMatchObject({ active: expect.stringMatching(/^[a-f0-9]{16}$/) });
    if (!(await shell()).controlled) await app.reload();
    await expect(login).toBeVisible({ timeout: 30_000 });
    await expect.poll(shell).toMatchObject({ controlled: true });
    const initial = await shell();
    if (initial.active === target)
      blocked("The target shell is already installed. Open the App before switching builds.");
    expect(initial.entry).toBeTruthy();

    // Only poll for the second build when the operator has named it.
    // The old worker can still answer /home clients from its own cache.
    const site = await qa.openSite("/pwa-shell-assets.json");
    await expect
      .poll(
        () =>
          site.evaluate(async () => {
            const result = await fetch("/pwa-shell-assets.json", { cache: "no-store" });
            return (await result.json()).digest;
          }),
        {
          timeout: 90_000,
          intervals: [3000],
          message: "The QA origin switched to the pinned shell",
        }
      )
      .toBe(target);
    await site.close();
    await app.bringToFront();
    await app.evaluate(async () => {
      await (await navigator.serviceWorker.ready).update();
    });
    const waiting = {
      active: initial.active,
      entry: initial.entry,
      controlled: true,
      waiting: true,
      candidate: target,
    };
    await expect.poll(shell, { timeout: 45_000 }).toMatchObject(waiting);

    // Advance the App's long-session prompt, leaving the worker's clock alone.
    const banner = app.getByTestId("toast-content").filter({ hasText: "Ready to restart" });
    const restart = banner.getByTestId("update-now-button");
    const reveal = async () => {
      await expect
        .poll(
          async () => {
            await app.clock.fastForward("31:00");
            return restart.isVisible();
          },
          { timeout: 12_000, intervals: [1000] }
        )
        .toBe(true);
      await expect(restart).toHaveText(/restart to update/i);
    };
    await reveal();
    await info.attach("update-banner", {
      body: await banner.screenshot(),
      contentType: "image/png",
    });
    await banner.getByRole("button", { name: "Dismiss notification" }).click();
    await expect(banner).toBeHidden();
    await expect.poll(shell).toMatchObject(waiting);
    await app.evaluate(() => window.dispatchEvent(new Event("focus")));
    await reveal();

    await Promise.all([app.waitForEvent("domcontentloaded"), restart.click()]);
    await expect(login).toBeVisible({ timeout: 30_000 });
    await expect.poll(shell).toMatchObject({ active: target, controlled: true, waiting: false });
    // A promoted worker with the previous page's JavaScript is a split state.
    const current = await shell();
    const expectedEntry = await app.evaluate(async (cacheName) => {
      if (!cacheName) throw new Error("Missing active shell cache");
      const cachedPage = await caches.match("/index.html", { cacheName });
      if (!cachedPage) throw new Error("Missing installed shell document");
      const cached = new DOMParser().parseFromString(await cachedPage.text(), "text/html");
      const path = cached.querySelector('script[type="module"][src]')?.getAttribute("src");
      if (!path) throw new Error("Missing installed shell entry script");
      return new URL(path, location.href).href;
    }, current.activeCache);
    expect(current.entry).toBe(expectedEntry);
    await expect(banner).toBeHidden();
    expect(qa.broadcasts).toEqual([]);
  });
});
