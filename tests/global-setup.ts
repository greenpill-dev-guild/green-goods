import { chromium, type Page } from "@playwright/test";
import { resolvePlaywrightApps, shouldUsePlaywrightIndexer } from "./fixtures/playwright-services";
import { setupAuthenticatedClient } from "./helpers/test-utils";

function envFlag(name: string): boolean {
  return process.env[name]?.toLowerCase() === "true";
}

const ADMIN_WARMUP_TIMEOUT_MS = 120_000;

/** Compile the Client's PWA graph before the first spec's interaction budget starts. */
async function warmClientBoot(page: Page, clientUrl: string): Promise<void> {
  const startedAt = Date.now();
  await page.goto(`${clientUrl}/home/login?presentation=pwa`, {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  await page.getByTestId("login-button").waitFor({ timeout: 120_000 });
  console.log(
    `  🔥 Client (port 3001) - PWA login booted in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`
  );

  // The production preview has no dev mock auth, and its modules are already built.
  if (envFlag("PLAYWRIGHT_PWA_PREVIEW")) return;

  // Login leaves the signed-in shell uncompiled. On a CI runner that compile took up to 24 of a
  // spec's 30 seconds, and a reconnect probe sent during it waited on the busy server.
  const shellStartedAt = Date.now();
  await setupAuthenticatedClient(page);
  await page.goto(`${clientUrl}/home?presentation=pwa`, {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  // The launcher enables once the sheets Home preloads have arrived.
  await page.locator('[data-testid="work-dashboard-button"]:enabled').waitFor({ timeout: 120_000 });
  console.log(
    `  🔥 Client (port 3001) - signed-in shell booted in ${((Date.now() - shellStartedAt) / 1000).toFixed(1)}s`
  );
}

/**
 * A fresh Vite dev server compiles the admin root on its first page load, which
 * held the boot shell past 15 seconds for whichever spec ran first in CI. Boot
 * the admin once here so every spec starts against a compiled module graph.
 * Never throws: if the warm-up cannot finish, the specs report the real failure.
 */
async function warmAdminBoot(page: Page, adminUrl: string): Promise<void> {
  const startedAt = Date.now();
  try {
    await page.goto(`${adminUrl}/review`, {
      waitUntil: "domcontentloaded",
      timeout: ADMIN_WARMUP_TIMEOUT_MS,
    });
    // The boot shell is replaced once `import("./AdminRoot")` resolves and the
    // workspace renders, or by the recovery screen if that import fails.
    await page.waitForFunction(
      () => {
        const root = document.getElementById("root");
        return Boolean(
          root?.firstElementChild && !root.querySelector('[data-component="AdminBootShell"]')
        );
      },
      undefined,
      { timeout: ADMIN_WARMUP_TIMEOUT_MS }
    );
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    if (await page.locator('[data-component="AdminBootRecovery"]').count()) {
      console.log(`  ⚠️  Admin warm-up reached the boot recovery screen after ${seconds}s`);
    } else {
      console.log(`  🔥 Admin (port 3002) - booted once in ${seconds}s to warm the dev server`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.log(
      `  ⚠️  Admin warm-up did not finish (${message}); the first spec may pay the compile`
    );
  }
}

/**
 * Global setup for E2E tests
 *
 * - Sets environment variables for test configuration
 * - Performs health checks on services (app, hub, indexer)
 * - Boots the selected app graphs once before the first spec's interaction budget
 * - Can be extended to set up virtual WebAuthn authenticator state
 */
async function globalSetup() {
  console.log("🚀 Starting global test setup...\n");

  const selectedApps = resolvePlaywrightApps({ playwrightApp: process.env.PLAYWRIGHT_APP });
  const shouldCheckIndexer = shouldUsePlaywrightIndexer();

  // In CI, Vite skips mkcert and runs on HTTP instead of HTTPS
  const isCI = process.env.CI === "true";
  const protocol = isCI ? "http" : "https";

  process.env.TEST_INDEXER_URL = "http://localhost:3006/v1/graphql";
  process.env.TEST_CLIENT_URL = `${protocol}://localhost:3001`;
  process.env.TEST_ADMIN_URL = `${protocol}://localhost:3002`;
  process.env.TEST_CHAIN_ID = "11155111"; // Sepolia

  if (process.env.ENABLE_PWA_E2E === "true") {
    process.env.VITE_ENABLE_SW_DEV = "true";
  }

  if (envFlag("SKIP_HEALTH_CHECK")) {
    console.log("⏭️  Skipping health check (SKIP_HEALTH_CHECK=true)\n");
    console.log("✅ Global setup complete\n");
    return;
  }

  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_QUALIFIED === "true" ? "chromium" : undefined,
  });
  const context = await browser.newContext({
    ignoreHTTPSErrors: true, // Accept self-signed certs from mkcert
  });
  const page = await context.newPage();

  try {
    console.log("📊 Checking service availability...\n");

    if (shouldCheckIndexer) {
      try {
        const indexerResponse = await page.request.post("http://localhost:3006/v1/graphql", {
          data: { query: `query { __schema { types { name } } }` },
          headers: { "Content-Type": "application/json" },
          timeout: 5000,
        });

        if (indexerResponse.ok()) {
          console.log("  ✅ Indexer (port 3006) - available");
        } else {
          console.log("  ⚠️  Indexer (port 3006) - responded with error");
        }
      } catch {
        console.log("  ⚠️  Indexer (port 3006) - not available (will be started by webServer)");
      }
    }

    if (selectedApps.app) {
      try {
        await warmClientBoot(page, `${protocol}://localhost:3001`);
      } catch (error) {
        const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
        console.log(
          `  ⚠️  Client warm-up did not finish (${message}); specs must still prove readiness`
        );
      }
    }

    if (selectedApps.hub) {
      try {
        await page.goto(`${protocol}://localhost:3002`, { timeout: 5000 });
        console.log("  ✅ Admin (port 3002) - available");
      } catch {
        console.log("  ⚠️  Admin (port 3002) - not available (will be started by webServer)");
      }
      await warmAdminBoot(page, `${protocol}://localhost:3002`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`\n⚠️  Health check failed: ${message}`);
    console.log("   Tests will attempt to start services via webServer config\n");
  } finally {
    await browser.close();
  }

  console.log("\n✅ Global setup complete\n");
}

export default globalSetup;
