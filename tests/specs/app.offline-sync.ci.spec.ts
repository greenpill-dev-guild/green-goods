/**
 * Offline detection and sync UI without real auth or a chain. The `app-full` project covers
 * the full infrastructure.
 */

import { expect, test } from "@playwright/test";
import { setupAuthenticatedClient, TEST_URLS } from "../helpers/test-utils";

const CLIENT_URL = TEST_URLS.app;
const PWA_DEV_SERVICE_WORKER_SCRIPT = "/dev-sw.js?dev-sw";
const PWA_APP_SCOPE = "/home";

async function setupMockedEnvironment(page: import("@playwright/test").Page) {
  return setupAuthenticatedClient(page);
}

/**
 * Wait until the PWA app shell (AppBar and its lazily imported route module)
 * is actually mounted. The boot fallback clears before the router resolves
 * the authed shell, so going offline any earlier turns the pending dynamic
 * import of AppShell.tsx into a chunk-load error and the update-recovery
 * screen — instead of the offline indicator these tests assert on.
 */
async function waitForAppShell(page: import("@playwright/test").Page) {
  await page.getByTestId("authenticated-nav").waitFor({ timeout: 30000 });
}

async function waitForActiveServiceWorker(page: import("@playwright/test").Page) {
  const prerequisites = await page.evaluate(() => ({
    secureContext: window.isSecureContext,
    supported: "serviceWorker" in navigator,
  }));

  expect(
    prerequisites,
    "Offline reload requires service-worker support on a secure localhost or HTTPS origin."
  ).toEqual({ secureContext: true, supported: true });

  // The app normally registers the dev worker during boot. If that has not
  // started yet, register once, then observe that worker's lifecycle instead
  // of racing repeated register/update calls against the app.
  await page.evaluate(
    async ({ scriptUrl, scope, timeoutMs }) => {
      let registration = await navigator.serviceWorker.getRegistration(scope);
      let registrationError: unknown;

      if (!registration) {
        try {
          registration = await navigator.serviceWorker.register(scriptUrl, {
            scope,
            updateViaCache: "none",
          });
        } catch (error) {
          registrationError = error;
          registration = await navigator.serviceWorker.getRegistration(scope);
        }
      }

      if (!registration) {
        const detail = registrationError instanceof Error ? `: ${registrationError.message}` : "";
        throw new Error(`Service worker registration failed${detail}`);
      }
      if (registration.active?.state === "activated") return;

      const worker = registration.installing ?? registration.waiting ?? registration.active;
      if (!worker) {
        throw new Error("Service worker registration has no installing, waiting, or active worker");
      }

      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          window.clearTimeout(timeout);
          worker.removeEventListener("statechange", onStateChange);
        };
        const onStateChange = () => {
          if (worker.state === "activated" || registration.active?.state === "activated") {
            cleanup();
            resolve();
          } else if (worker.state === "redundant") {
            cleanup();
            reject(new Error("Service worker became redundant before activation"));
          }
        };
        const timeout = window.setTimeout(() => {
          cleanup();
          reject(new Error(`Service worker remained ${worker.state} after ${timeoutMs}ms`));
        }, timeoutMs);

        worker.addEventListener("statechange", onStateChange);
        onStateChange();
      });
    },
    {
      scriptUrl: PWA_DEV_SERVICE_WORKER_SCRIPT,
      scope: PWA_APP_SCOPE,
      timeoutMs: 20000,
    }
  );

  await expect
    .poll(
      () =>
        page.evaluate(async (scope) => {
          const registration = await navigator.serviceWorker.getRegistration(scope);
          return registration?.active?.state ?? null;
        }, PWA_APP_SCOPE),
      {
        message:
          "Expected vite-plugin-pwa's development service worker to activate for the /home app scope.",
        timeout: 15000,
      }
    )
    .toBe("activated");
}

test.describe("Offline Sync CI Tests", () => {
  test.use({ baseURL: CLIENT_URL });

  test.describe("Offline Detection", () => {
    test("shows offline indicator when network is disconnected", async ({ page, context }) => {
      const helper = await setupMockedEnvironment(page);
      await page.goto("/home?presentation=pwa", { waitUntil: "domcontentloaded" });
      await helper.waitForPageLoad();
      await waitForAppShell(page);

      await context.setOffline(true);
      await expect(page.getByRole("status", { name: "App is in offline mode" })).toBeVisible({
        timeout: 10000,
      });

      await context.setOffline(false);
    });

    test("hides offline indicator when network reconnects", async ({ page, context }) => {
      const helper = await setupMockedEnvironment(page);
      await page.goto("/home?presentation=pwa", { waitUntil: "domcontentloaded" });
      await helper.waitForPageLoad();
      await waitForAppShell(page);

      await context.setOffline(true);
      const offlineStatus = page.getByRole("status", { name: "App is in offline mode" });
      await expect(offlineStatus).toBeVisible({ timeout: 10000 });

      await context.setOffline(false);
      await expect(page.getByRole("status", { name: "App is back online" })).toBeVisible({
        timeout: 10000,
      });
      await expect(offlineStatus).toHaveCount(0);
    });

    test("replaces the offline indicator while a reconnect is unstable, then clears it", async ({
      page,
      context,
    }) => {
      // Fail the App's own connectivity probe inside the page: WebKit does not route requests
      // that pass through a service worker, so page.route could miss it.
      await page.addInitScript(() => {
        const realFetch = window.fetch.bind(window);
        window.fetch = (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          return document.documentElement.dataset.probe === "down" &&
            url.includes("/connectivity-check.txt")
            ? Promise.reject(new TypeError("Load failed"))
            : realFetch(input, init);
        };
      });
      const helper = await setupMockedEnvironment(page);
      await page.goto("/home?presentation=pwa", { waitUntil: "domcontentloaded" });
      await helper.waitForPageLoad();
      await waitForAppShell(page);

      const offlineStatus = page.getByRole("status", { name: "App is in offline mode" });
      const unstableStatus = page.getByRole("status").filter({ hasText: "Connection unstable" });

      await context.setOffline(true);
      await expect(offlineStatus).toBeVisible({ timeout: 10000 });

      await page.evaluate(() => {
        document.documentElement.dataset.probe = "down";
      });
      await context.setOffline(false);
      await expect(unstableStatus).toBeVisible({ timeout: 10000 });
      await expect(offlineStatus).toHaveCount(0);

      // A network change probes again at once; the App's own recheck is 30 seconds away.
      await page.evaluate(() => {
        delete document.documentElement.dataset.probe;
        window.dispatchEvent(new Event("online"));
      });
      await expect(unstableStatus).toHaveCount(0);
      await expect(offlineStatus).toHaveCount(0);
    });
  });

  test.describe("PWA Service Worker", () => {
    test("client app loads under an active service worker", async ({ page }) => {
      await page.goto("/home/login?presentation=pwa");
      await page.waitForLoadState("domcontentloaded");

      await expect(page.getByText("Unexpected Application Error", { exact: true })).toHaveCount(0);
      // The splash may open on either panel; any interactive auth screen will do.
      await expect(
        page.getByTestId("login-button").or(page.getByRole("button", { name: "Create Account" }))
      ).toBeVisible({ timeout: 10000 });
      await waitForActiveServiceWorker(page);

      const registrationScope = await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        return registration?.scope ?? "";
      });
      expect(new URL(registrationScope).pathname.replace(/\/$/, "")).toBe("/home");
    });

    // Production navigation-cache reload and its missing-cache control live in
    // app.pwa-preview.spec.ts. The dev worker has no precached app shell;
    // dev mock auth is intentionally unavailable in that production profile.
  });

  test.describe("Work Dashboard Offline Behavior", () => {
    test("work dashboard button remains functional during network changes", async ({
      page,
      context,
    }) => {
      const helper = await setupMockedEnvironment(page);
      await page.goto("/home?presentation=pwa", { waitUntil: "domcontentloaded" });
      await helper.waitForPageLoad();

      const dashboardButton = page.locator('[data-testid="work-dashboard-button"]');
      await expect(dashboardButton).toBeVisible({ timeout: 10000 });

      await expect(dashboardButton).toBeEnabled();

      await context.setOffline(true);
      await expect(page.getByRole("status", { name: "App is in offline mode" })).toBeVisible({
        timeout: 10000,
      });

      await expect(dashboardButton).toBeEnabled();

      await dashboardButton.click();
      await expect(page.getByRole("dialog")).toBeVisible({ timeout: 10000 });

      await context.setOffline(false);
    });
  });
});
