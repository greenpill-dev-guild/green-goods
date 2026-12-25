import type { Page } from "@playwright/test";
import { blocked, expect, profile, type QaCase, skipTermsNotice } from "./qa-test";

/** The upload path: the Agent signs an upload URL, then the browser posts the file to Pinata. */
export const UPLOADS = [
  /^https:\/\/agent\.greengoods\.app\/api\/uploads\/sign$/,
  /^https:\/\/uploads\.pinata\.cloud\//,
];

/**
 * The App asks for its upload Terms of Use ("Before You Share") in each fresh browser. The case
 * accepts them only when Afo's approval says the QA accounts may; otherwise it is Blocked.
 */
export async function passUploadTerms(page: Page, qa: QaCase): Promise<void> {
  const terms = page.getByRole("dialog").filter({ hasText: "Before You Share" });
  const asked = await terms
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (!asked) return;
  if (!qa.acceptsUploadTerms()) {
    blocked("the App asks to accept its upload Terms of Use, and the approval does not allow it");
  }
  await terms.getByRole("checkbox", { name: /i agree to the terms of use/i }).check();
  await terms.getByRole("button", { name: /^agree and continue$/i }).click();
  await expect(terms, "the terms dialog closes").toBeHidden({ timeout: 15_000 });
}

export async function prepareLearningReflection(
  app: Page,
  marker: string,
  steps: {
    beforeAction?: () => Promise<void>;
    media?: () => Promise<void>;
    details?: () => Promise<void>;
  } = {}
) {
  await app.goto(new URL("/home/garden", app.url()).toString());
  await skipTermsNotice(app);
  await expect(
    app.getByText(`Logging work in ${profile.gardenName}`),
    "the flow logs work in the test garden"
  ).toBeVisible({ timeout: 45_000 });
  await steps.beforeAction?.();
  // Start: an action that asks for no media, so the work uploads only its own record.
  await app
    .getByRole("radio", { name: /learning reflection/i })
    .or(app.getByRole("button", { name: /learning reflection/i }))
    .or(app.getByRole("option", { name: /learning reflection/i }))
    .first()
    .click({ timeout: 45_000 });
  // Media (optional for this action), then Details.
  await steps.media?.();
  await app.getByRole("button", { name: /^details$/i }).click();
  await steps.details?.();
  await app.getByLabel(/time spent/i).fill("1");
  await app.getByLabel(/key insights/i).click();
  await app.getByRole("option", { name: "1", exact: true }).click();
  await app.getByRole("button", { name: /^what worked well$/i }).click();
  await app.getByRole("button", { name: /^no change needed$/i }).click();
  await app.locator("textarea").last().fill(marker);
  await app.getByRole("button", { name: /^review work$/i }).click();
  // Review shows what will be sent before anything is.
  await expect(app.getByText(marker), "Review shows the work's notes").toBeVisible();
  await expect(app.getByText(profile.gardenName ?? "").first()).toBeVisible();
}
