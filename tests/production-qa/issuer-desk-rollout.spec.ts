import { blocked, expect, signInApp, skipTermsWhenAsked, test } from "./qa-test";

test.use({ identity: "gardener" });

test("QA-ISSUER-DESK-PREFLIGHT The member desk waits for a request and explains an offline draft lookup", async ({
  qa,
}) => {
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  const deskRequests: string[] = [];
  app.context().on("request", (request) => {
    if (new URL(request.url()).pathname === "/public/service-issuer-desk")
      deskRequests.push(request.method());
  });
  await app.getByRole("link", { name: "Profile", exact: true }).click();
  await expect(app.getByRole("button", { name: "Logout", exact: true })).toBeVisible();
  const services = app.locator('[data-component="ServiceAssets"]');
  if (!(await services.count()))
    blocked("The deployed App needs the Your Services issuer desk on the member's Account tab.");
  await expect(services.getByRole("heading", { name: "Your Services" })).toBeVisible();
  if (await services.getByText(/No verified service assets are available yet/).isVisible())
    blocked("The issuer desk needs a reviewed service route in this App build.");
  const lookup = services.getByRole("button", { name: "Check for Drafts From Your Steward" });
  await expect(lookup).toBeEnabled();
  expect(deskRequests).toEqual([]);
  const failure = services.getByText("Service drafts could not be loaded. Try again.", {
    exact: true,
  });
  await expect(failure).toHaveCount(0);
  await app.context().setOffline(true);
  try {
    await expect.poll(() => app.evaluate(() => navigator.onLine)).toBe(false);
    await expect(failure).toHaveCount(0);
    await lookup.click();
    await expect(failure).toBeVisible();
    await expect(services.getByText("No drafts waiting for you.", { exact: true })).toHaveCount(0);
    expect(deskRequests).toEqual([]);
  } finally {
    await app.context().setOffline(false);
  }
});
