// Playwright's own Chromium for read-only production QA: a fresh, throwaway profile for every run,
// so no browser update, extension integrity check or leftover state can break a scheduled run. It
// installs the Green Goods App from its manifest and opens it in an app window, because production
// shows the App only in installed (standalone) display mode; an ordinary tab shows the website.
// It needs no desktop session: the app window works in headless mode too.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserContext, chromium, type Page } from "@playwright/test";

export interface QaBrowser {
  context: BrowserContext;
  /** "Chromium <version>", for receipts. */
  label: string;
  /** Installs the App of `appOrigin`, opens it in an app window and loads its start page. */
  openInstalledApp(appOrigin: string): Promise<Page>;
  /** Uninstalls what the run installed, closes the browser and deletes the profile. */
  close(): Promise<void>;
}

const INSTALL_ATTEMPTS = 4;
const INSTALL_RETRY_MS = 5_000;

export async function launchQaBrowser(
  env: NodeJS.ProcessEnv = process.env,
  braveExecutable?: string
): Promise<QaBrowser> {
  const dir = mkdtempSync(join(tmpdir(), "green-goods-qa-"));
  const proxy = env.HTTPS_PROXY ?? env.https_proxy;
  const bypass = env.NO_PROXY ?? env.no_proxy;
  // Channel "chromium" is the full browser, headless by default. Playwright's default headless
  // shell has no web-app support, so it cannot install the App.
  const context = await chromium.launchPersistentContext(dir, {
    ...(braveExecutable
      ? {
          executablePath: braveExecutable,
          args: ["--enable-features=WebMCP", "--enable-blink-features=WebMCP"],
        }
      : { channel: "chromium" }),
    headless: env.GREEN_GOODS_QA_HEADED !== "1",
    viewport: { width: 420, height: 860 },
    ...(proxy ? { proxy: { server: proxy, ...(bypass ? { bypass } : {}) } } : {}),
  });
  const browser = context.browser();
  if (!browser) throw new Error("Playwright gave the QA browser no browser handle");
  const browserSession = await browser.newBrowserCDPSession();
  const installed = new Set<string>();

  return {
    context,
    label: `${braveExecutable ? "Brave" : "Chromium"} ${browser.version()}`,

    async openInstalledApp(appOrigin) {
      const page = await context.newPage();
      await page.goto(appOrigin);
      const manifestHref = await page.locator('link[rel="manifest"]').getAttribute("href");
      if (!manifestHref) throw new Error(`${appOrigin} links no web app manifest`);
      const manifestUrl = new URL(manifestHref, page.url()).href;
      const manifest = (await page.evaluate(
        async (url) => (await fetch(url)).json(),
        manifestUrl
      )) as { id?: string; start_url?: string };
      const startUrl = new URL(manifest.start_url ?? "/", manifestUrl).href;
      const manifestId = new URL(manifest.id ?? startUrl, startUrl).href;

      // The browser fetches the install details itself, and the first attempt can come before
      // the site's service worker is ready.
      for (let attempt = 1; ; attempt++) {
        try {
          await browserSession.send("PWA.install", {
            manifestId,
            installUrlOrBundleUrl: page.url(),
          });
          break;
        } catch (error) {
          if (attempt >= INSTALL_ATTEMPTS) throw error;
          await page.waitForTimeout(INSTALL_RETRY_MS);
        }
      }
      installed.add(manifestId);

      // Moving this tab into the app window keeps the same Page, so its routes and wallet stay.
      const pageSession = await context.newCDPSession(page);
      await pageSession.send("PWA.openCurrentPageInApp", { manifestId });
      await pageSession.detach();
      // The App reads its display mode once, at start: load its start page inside the window.
      await page.goto(startUrl);
      const standalone = await page.evaluate(
        () =>
          matchMedia("(display-mode: standalone)").matches ||
          matchMedia("(display-mode: window-controls-overlay)").matches
      );
      if (!standalone) throw new Error("The App window did not open in installed display mode");
      return page;
    },

    async close() {
      try {
        // Uninstalling removes the app shim macOS keeps for an installed app. It is best effort:
        // the profile is deleted either way, and a failed uninstall must not hide the run's result.
        for (const manifestId of installed) {
          await browserSession.send("PWA.uninstall", { manifestId }).catch(() => undefined);
        }
        await context.close();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
