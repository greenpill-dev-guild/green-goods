import { expect, test } from "@playwright/test";
import { MOCK_CLIENT_GARDEN } from "../helpers/mock-backend";
import { ClientTestHelper, setupAuthenticatedClient, TEST_URLS } from "../helpers/test-utils";

const CLIENT_URL = TEST_URLS.client;

test.describe("Client PWA", () => {
  test.use({ baseURL: CLIENT_URL });

  test.describe("Authentication", () => {
    test("redirects unauthenticated /home -> /home/login", async ({ page }) => {
      await page.goto("/home?presentation=pwa", { waitUntil: "domcontentloaded" });

      await page.waitForURL(/\/home\/login/);
      expect(page.url()).toContain("/home/login");

      await expect(page.getByTestId("login-button")).toBeVisible({ timeout: 10000 });

      const walletLink = page
        .locator(
          'button:has-text("Login with wallet"), a:has-text("Login with wallet"), text="Login with wallet"'
        )
        .first();
      const hasWalletLink = await walletLink.isVisible({ timeout: 3000 }).catch(() => false);

      expect(hasWalletLink || (await page.getByTestId("login-button").isVisible())).toBeTruthy();
    });

    test("shows login page with correct branding", async ({ page }) => {
      await page.goto("/home/login?presentation=pwa");
      await page.waitForLoadState("domcontentloaded");

      await expect(page.locator('img[alt*="Green Goods"]')).toBeVisible();

      await expect(page.getByTestId("login-button")).toBeVisible();
    });

    test("keeps a disconnected mock session signed out despite legacy wallet storage", async ({
      page,
    }) => {
      const helper = new ClientTestHelper(page);
      await helper.injectWalletAuth();
      await helper.enableMockAuth("disconnected");
      await page.goto("/home?presentation=pwa");
      await helper.waitForPageLoad();

      // The supported dev-auth seam explicitly selects a disconnected session.
      // Legacy wallet storage must not override that test-session state.
      // Real connector restoration is covered by separate auth/device QA.
      await expect(page).toHaveURL(/\/home\/login/);
      await expect(page.getByTestId("login-button")).toBeVisible();
      await expect(page.getByTestId("authenticated-nav")).toHaveCount(0);
    });
  });

  test.describe("Gardens Data", () => {
    test("lists gardens in Explore when authenticated", async ({ page }) => {
      const helper = await setupAuthenticatedClient(page);
      await page.goto("/home/explore?presentation=pwa", { waitUntil: "domcontentloaded" });
      await helper.waitForPageLoad();

      await expect(page).not.toHaveURL(/\/home\/login/);
      await expect(page.getByTestId("garden-card").first()).toBeVisible();
    });

    test("can access a garden detail page with mocked data", async ({ page }) => {
      const helper = await setupAuthenticatedClient(page);
      await page.goto(`/home/${MOCK_CLIENT_GARDEN.id}?presentation=pwa`, {
        waitUntil: "domcontentloaded",
      });
      await helper.waitForPageLoad();

      await expect(page).toHaveURL(new RegExp(`/home/${MOCK_CLIENT_GARDEN.id}`));
      await expect(page.getByRole("heading", { name: MOCK_CLIENT_GARDEN.name })).toBeVisible();
    });
  });

  test.describe("Service Health", () => {
    test("client responds with valid HTML", async ({ request }) => {
      const response = await request.get("/");
      expect(response.status()).toBeLessThan(500);

      const html = await response.text();
      expect(html.toLowerCase()).toContain("<!doctype html>");
      expect(html).toContain("Green Goods");
    });

    test("client app loads without critical errors", async ({ page }) => {
      await page.goto("/");

      await page.waitForLoadState("domcontentloaded");
      await page.waitForTimeout(3000);

      const hasAppError = await page
        .locator('text="Unexpected Application Error"')
        .isVisible({ timeout: 2000 })
        .catch(() => false);
      const hasQueryClientError = await page
        .locator('text="No QueryClient set"')
        .isVisible({ timeout: 1000 })
        .catch(() => false);

      if (hasAppError || hasQueryClientError) {
        const errorText = await page.locator("body").textContent();
        console.error("App error found:", errorText?.substring(0, 500));

        await page.reload();
        await page.waitForLoadState("domcontentloaded");
        await page.waitForTimeout(2000);

        const stillHasError = await page
          .locator('text="Unexpected Application Error"')
          .isVisible({ timeout: 1000 })
          .catch(() => false);
        expect(stillHasError).toBe(false);
      }

      // A visitor who is not signed in may land on the public page or be sent to sign in. On the
      // mobile WebKit profile `/` opens the app, whose session gate redirects to
      // /home/login?redirectTo=..., so the path is checked and the query is not.
      const { pathname } = new URL(page.url());
      expect(pathname).toMatch(/^\/(?:home\/login|login|landing|home)?$/);
    });
  });
});
