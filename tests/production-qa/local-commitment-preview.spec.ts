import { context, preview } from "./qa-local-commitment";
import { blocked, expect, profile, signInApp, skipTermsWhenAsked, test } from "./qa-test";
for (const id of ["ADM-125", "ADM-140"] as const) {
  test("QA-LOCAL-PREVIEW-" + id + " Review the local promise before creation", async ({ qa }) => {
    await preview(qa, id, await context());
    expect(qa.broadcasts).toEqual([]);
  });
}

test("QA-LOCAL-FORM Exercise the named-confirmer form without a Campaign", async ({ qa }) => {
  await preview(qa, "ADM-140", await context(), false);
  expect(qa.broadcasts).toEqual([]);
});

test.describe("Member take-up prerequisites", () => {
  test.use({ identity: "gardener" });
  test("QA-LOCAL-MEMBER Open the local pool as its member and check room to take up a promise", async ({
    qa,
  }) => {
    const ctx = await context();
    if (!ctx.canClaim) blocked("Needs membership for the configured QA gardener.");
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    await app.goto(new URL("/home/" + ctx.garden, profile.appOrigin).href);
    const tab = app.getByTestId("garden-header").filter({ visible: true }).getByTestId("tab-pool");
    await tab.click({ timeout: 45000 });
    await expect(tab).toHaveAttribute("aria-current", "true");
    if (!ctx.hasRoom) blocked("Needs a free open-commitment slot for the QA gardener.");
    expect(qa.broadcasts).toEqual([]);
  });
});
