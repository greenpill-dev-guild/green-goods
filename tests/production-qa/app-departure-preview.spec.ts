import en from "../../packages/shared/src/i18n/en.json";
import { blocked, expect, profile, signInApp, skipTermsWhenAsked, test } from "./qa-test";

test.use({ identity: "gardener" });

// The full PWA-139 includes a confirmed departure and rejoin. This read-only check ends in Profile.
test("QA-DEPARTURE-PREVIEW PWA-139 check departure warnings and dismiss without changing membership", async ({
  qa,
}) => {
  if (!profile.gardenName) blocked("The environment needs the name of the designated QA garden.");
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  await app.getByRole("link", { name: "Profile", exact: true }).click();
  await expect(app.getByRole("heading", { name: "My gardens", exact: true })).toBeVisible();
  const garden = app
    .getByRole("listitem")
    .filter({ has: app.getByText(profile.gardenName, { exact: true }) });
  const noGardens = app.getByText("No gardens yet", { exact: true });
  await expect(garden.or(noGardens)).toBeVisible({ timeout: 45000 });
  if (await noGardens.isVisible())
    blocked("The QA gardener needs an existing membership in the designated garden.");
  const leave = garden.getByRole("button", {
    name: "Leave Garden: " + profile.gardenName,
    exact: true,
  });
  await expect(leave, "The deployed membership card offers Leave Garden").toBeVisible();
  for (const [width, dismiss] of [
    [375, "Cancel"],
    [1280, "Escape"],
    [375, "Close"],
  ] as const) {
    await app.setViewportSize({ width, height: 812 });
    await leave.click();
    const sheet = app.getByRole("dialog", {
      name: "Leave " + profile.gardenName + "?",
      exact: true,
    });
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute("data-component", "PwaSheet");
    await expect
      .poll(() =>
        sheet.evaluate((node) => Math.abs(node.getBoundingClientRect().bottom - window.innerHeight))
      )
      .toBeLessThanOrEqual(2);
    for (const key of ["effects", "queue", "obligations", "rejoin"] as const)
      await expect(sheet).toContainText(en[`app.garden.leave.${key}`]);
    const submit = sheet.getByRole("button", { name: "Leave Garden", exact: true });
    await expect(sheet.getByRole("status")).toHaveCount(0, { timeout: 30000 });
    const alert = sheet.getByRole("alert");
    if (await alert.count()) {
      await expect(submit).toBeDisabled();
      await expect(sheet.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
      test
        .info()
        .annotations.push({ type: "capability", description: await alert.first().innerText() });
    } else {
      await expect(submit).toBeEnabled();
    }
    if (dismiss === "Escape") await app.keyboard.press("Escape");
    else await sheet.getByRole("button", { name: dismiss, exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(leave).toBeFocused();
    await expect(garden).toBeVisible();
  }
  expect(qa.writes).toHaveLength(0);
});
