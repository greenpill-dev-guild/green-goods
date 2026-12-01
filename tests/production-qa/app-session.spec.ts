import type { Page } from "@playwright/test";
import {
  expect,
  identityAddress,
  profile,
  type QaCase,
  signInApp,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

declare global {
  interface Window {
    qaColdStart?: { interactive: number; recovered: boolean };
  }
}

async function signedApp(qa: QaCase) {
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  return app;
}

async function openProfile(app: Page) {
  await app.getByRole("link", { name: "Profile", exact: true }).click();
  await expect(app.getByRole("button", { name: "Logout", exact: true })).toBeVisible();
}

test.use({ identity: "gardener" });

test("PWA-064 Logout clears the session and signing back in restores the same account", async ({
  qa,
}) => {
  const app = await signedApp(qa);
  await app
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: profile.appOrigin });
  const id = identityAddress("gardener");
  if (!id) throw new Error("The gardener account must be configured.");
  const checkAccount = async () => {
    await openProfile(app);
    const copy = app.getByRole("button", { name: /0x.*copy/i });
    await copy.click();
    await expect
      .poll(
        async () =>
          (await app.evaluate(() => navigator.clipboard.readText())).toLowerCase() ===
          id.toLowerCase()
      )
      .toBe(true);
    await expect(app.getByRole("button", { name: /0x.*copied/i })).toBeVisible();
  };
  await checkAccount();
  await app.getByRole("button", { name: "Logout", exact: true }).click();
  const login = app
    .getByRole("button", { name: /^(?:other ways to sign in|sign in with a wallet)$/i })
    .filter({ visible: true })
    .first();
  await expect(login).toBeVisible({ timeout: 30000 });
  await expect(app.getByTestId("authenticated-nav")).toHaveCount(0);
  await app.goto(new URL("/home/profile", app.url()).href);
  await expect(login).toBeVisible({ timeout: 30000 });
  await expect(app.getByTestId("authenticated-nav")).toHaveCount(0);
  await signInApp(app);
  await checkAccount();
});

test("PWA-061 Theme and language persist across navigation and reload", async ({ qa }) => {
  const app = await signedApp(qa);
  await openProfile(app);
  // Settings cards also identify the two controls on builds predating accessible trigger names.
  const setting = (name: string) =>
    app.getByText(name, { exact: true }).locator("xpath=../..").getByRole("combobox");
  const root = app.locator("html");
  const newTheme = (await root.getAttribute("data-theme")) === "dark" ? "Light" : "Dark";
  await setting("Theme").click();
  await app.getByRole("option", { name: newTheme, exact: true }).click();
  await expect(root).toHaveAttribute("data-theme", newTheme.toLowerCase());
  await app.getByRole("link", { name: "Home", exact: true }).click();
  await expect(root).toHaveAttribute("data-theme", newTheme.toLowerCase());
  await openProfile(app);
  await setting("Language").click();
  await app.getByRole("option", { name: "Spanish", exact: true }).click();
  await expect(setting("Idioma")).toHaveText(/español/i);
  await expect(app.getByRole("button", { name: "Cerrar Sesión", exact: true })).toBeVisible();
  await app.reload();
  await expect(setting("Idioma")).toHaveText(/español/i);
  await expect(root).toHaveAttribute("data-theme", newTheme.toLowerCase());
  await expect(app.getByRole("button", { name: "Cerrar Sesión", exact: true })).toBeVisible();
});

test("PWA-040 The wallet explains offline balances and sending, then recovers in the same document", async ({
  qa,
}) => {
  const app = await signedApp(qa);
  await app.getByRole("button", { name: "Your Wallet", exact: true }).click();
  const sheet = app.getByRole("dialog");
  await sheet.getByText("Tokens", { exact: true }).click();
  await sheet.getByRole("tab", { name: "Balance", exact: true }).click();
  const offline = sheet.getByText("You're offline, so balances can't refresh right now.", {
    exact: true,
  });
  const sendWarning = sheet.getByText("You're offline. Reconnect to send.", { exact: true });
  const origin = await app.evaluate(() => performance.timeOrigin);
  await app.context().setOffline(true);
  try {
    await expect(offline).toBeVisible();
    await sheet.getByRole("tab", { name: "Send", exact: true }).click();
    await expect(sendWarning).toBeVisible();
  } finally {
    await app.context().setOffline(false);
  }
  await expect(sendWarning).toBeHidden();
  await sheet.getByRole("tab", { name: "Balance", exact: true }).click();
  await expect(offline).toBeHidden();
  await sheet.getByRole("tab", { name: "Receive", exact: true }).click();
  await expect(sheet.getByRole("img", { name: /qr/i })).toBeVisible();
  expect(await app.evaluate(() => performance.timeOrigin)).toBe(origin);
});

test("PWA-065 A cleared-cache cold start reaches sign-in within the boot watchdog", async ({
  qa,
}) => {
  const app = await qa.openApp();
  const startUrl = await app.evaluate(async () => {
    const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!manifest) throw new Error("The installed App needs a launch manifest.");
    const response = await fetch(manifest.href);
    if (!response.ok) throw new Error("The App manifest could not be read.");
    const { start_url } = await response.json();
    return new URL(start_url, manifest.href).href;
  });
  await app.goto("about:blank");
  const cdp = await app.context().newCDPSession(app);
  try {
    // Only the disposable QA browser is cleared. Keep the installed display mode for the cold load.
    await cdp.send("Storage.clearDataForOrigin", {
      origin: profile.appOrigin,
      storageTypes: "all",
    });
    await cdp.send("Network.clearBrowserCache");
  } finally {
    await cdp.detach();
  }
  await app.addInitScript(() => {
    const measurement = { interactive: 0, recovered: false };
    window.qaColdStart = measurement;
    const observer = new MutationObserver((changes) => {
      const fallback = document.getElementById("boot-fallback");
      if (
        fallback?.dataset.state === "recovery" ||
        changes.some(
          (r) =>
            r.attributeName === "data-state" &&
            r.oldValue === "recovery" &&
            (r.target as Element).id === "boot-fallback"
        )
      )
        measurement.recovered = true;
      if (!measurement.interactive) {
        const login = Array.from(document.querySelectorAll("button")).find(
          (b) =>
            /^(?:other ways to sign in|sign in with a wallet)$/i.test(
              b.textContent?.trim() ?? ""
            ) &&
            !b.disabled &&
            b.getClientRects().length > 0
        );
        if (login) measurement.interactive = performance.now();
      }
    });
    observer.observe(document, {
      childList: true,
      attributes: true,
      attributeOldValue: true,
      subtree: true,
    });
  });
  await app.goto(startUrl);
  const login = app
    .getByRole("button", { name: /^(?:other ways to sign in|sign in with a wallet)$/i })
    .filter({ visible: true })
    .first();
  await expect(login).toBeVisible({ timeout: 30000 });
  await expect(login).toBeEnabled();
  const measured = await app.evaluate(() => window.qaColdStart);
  if (!measured) throw new Error("The cold-start observer did not run.");
  expect(measured.recovered, "the startup recovery screen never appeared").toBe(false);
  expect(measured.interactive).toBeGreaterThan(0);
  expect(measured.interactive, "milliseconds from navigation start to usable sign-in").toBeLessThan(
    4500
  );
});
