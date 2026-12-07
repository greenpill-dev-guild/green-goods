// DOCS-015: the Submit Work guide walked in the App as the gardener it addresses
// (docs/docs/community/gardener-guide/uploading-your-work.mdx). docs.spec.ts checks that the page's
// labels ship and its images load; this file follows its four steps on the QA garden: Garden opens
// Start (promises first, then Log Work on Its Own and Select Your Action with its area chips), the
// guide's two-photo example on Media (Repair Event, the action that asks for two), Details and
// Review. Photos stay in the browser until Upload Work, so the walk adds two and stops there; the
// send and its offline queue are named blocked steps.
import type { Locator, Page } from "@playwright/test";
import { testPhoto } from "./qa-photo";
import { blocked, expect, profile, signInApp, skipTermsWhenAsked, test } from "./qa-test";

const GUIDE = "/community/gardener-guide/uploading-your-work";
/** The QA garden's action that asks for two photos, as the guide's "1 of 2" example. */
const TWO_PHOTO_ACTION = "Repair Event";

/** The step the flow's stepper marks as current. */
const currentStep = (app: Page) =>
  app.getByRole("list", { name: "Steps" }).locator('li[aria-current="step"]');

/** Lists the drift on the test and fails the case when there is any. */
function judge(drift: string[]): void {
  if (drift.length) test.info().annotations.push({ type: "drift", description: drift.join("; ") });
  expect(drift, `drift on ${GUIDE}`).toEqual([]);
}

/** Start, as the guide's step 1 reads it: promises first when there are any, then the actions. */
async function chooseAction(app: Page, drift: string[]): Promise<Locator> {
  await app.getByRole("link", { name: "Garden", exact: true }).click();
  await expect(app, "Garden opens the work flow").toHaveURL(/\/home\/garden(?:\?|$)/);
  const steps = app.getByRole("list", { name: "Steps" });
  await expect(steps, "the flow shows where you are").toBeVisible({ timeout: 45_000 });
  const names = (await steps.getByRole("listitem").allInnerTexts()).map((text) =>
    text.replace(/\s+/g, " ").trim()
  );
  for (const step of ["Start", "Media", "Details", "Review"])
    if (!names.some((name) => name.includes(step)))
      drift.push(`${GUIDE}: the steps name no "${step}"`);
  await expect(currentStep(app)).toContainText("Start");

  const promises = app.getByRole("heading", { name: "Keep a Promise", exact: true });
  const onItsOwn = app.getByRole("button", { name: /^Log Work on Its Own\b/ });
  const actions = app.getByRole("listbox", { name: "Select Your Action" });
  await expect(promises.or(actions).first(), "Start settles").toBeVisible({ timeout: 45_000 });
  if (await promises.isVisible()) {
    await expect(app.getByText("Which promise is this work for?", { exact: true })).toBeVisible();
    await expect(onItsOwn, "work that isn't for a promise has its own way in").toBeVisible();
    test.info().annotations.push({
      type: "promises",
      description: "Keep a Promise came first, with Log Work on Its Own under the promises",
    });
    await onItsOwn.click();
  } else {
    test.info().annotations.push({
      type: "promises",
      description: "no promise in progress here, so Start opened Select Your Action",
    });
  }
  await expect(app.getByRole("heading", { name: "Select Your Action", exact: true })).toBeVisible();
  await expect(actions.getByRole("option").first(), "the garden's actions").toBeVisible({
    timeout: 45_000,
  });

  // The area chips narrow the list; they choose nothing.
  const chips = app.getByRole("group", { name: "Domains", exact: true });
  const action = actions.getByRole("option", { name: new RegExp(`^${TWO_PHOTO_ACTION}\\b`) });
  if (await chips.isVisible()) {
    await expect(chips.getByRole("button", { name: "All", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    const all = await actions.getByRole("option").count();
    const waste = chips.getByRole("button", { name: "Waste", exact: true });
    if (await waste.isVisible()) {
      await waste.click();
      await expect(waste).toHaveAttribute("aria-pressed", "true");
      await expect
        .poll(() => actions.getByRole("option").count(), { message: "Waste narrows the list" })
        .toBeLessThan(all);
      await expect(action, `${TWO_PHOTO_ACTION} is a Waste action`).toBeVisible();
    }
    await expect(currentStep(app), "a chip moves no step").toContainText("Start");
  } else {
    test.info().annotations.push({
      type: "area chips",
      description: "the garden covers one area of work, so no chips show",
    });
  }
  if (!(await action.isVisible()))
    blocked(
      `Needs the ${TWO_PHOTO_ACTION} action, which asks for two photos, open in the QA garden.`
    );
  return action;
}

test.describe("Submit Work, walked as the gardener", () => {
  test.use({ identity: "gardener" });

  test("DOCS-015 Submit Work guide steps: choose the action, add two photos, fill the details and review, stopping before Upload Work", async ({
    qa,
  }) => {
    test.setTimeout(300_000);
    if (!profile.gardenName) blocked("Needs the named QA garden.");
    const drift: string[] = [];
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);

    // Step 1: choose what you did. Tapping the action moves on; there is no button.
    const action = await chooseAction(app, drift);
    await action.click();
    await expect(currentStep(app), "tapping the action opens Media").toContainText("Media", {
      timeout: 30_000,
    });

    // Step 2: add evidence. The counter counts up to what the action needs; Details waits for it.
    const details = app.getByRole("button", { name: "Details", exact: true });
    const counter = app.getByRole("status").filter({ hasText: /\bof 2\b|\badded$/ });
    await expect(counter, "the counter names the two the action needs").toHaveText(/^0 of 2 \w+/, {
      timeout: 30_000,
    });
    await expect(details, "Details stays gray with no photo").toBeDisabled();
    for (const name of ["Take a Photo", "Record a voice note"])
      await expect(app.getByRole("button", { name, exact: true })).toBeVisible();
    const photos = app.locator("#work-media-upload");
    await photos.setInputFiles(testPhoto("qa-guide-before.png", 0));
    await expect(counter).toHaveText(/^1 of 2 \w+/);
    await expect(details, "Details stays gray with one of two photos").toBeDisabled();
    await photos.setInputFiles(testPhoto("qa-guide-after.png", 80));
    await expect(counter).toHaveText(/^2 \w+(?: \w+)? added$/);
    test.info().annotations.push({
      type: "media counter",
      description: (await counter.innerText()).trim(),
    });
    await expect(details, "Details turns on with two photos").toBeEnabled();
    await details.click();

    // Step 3: add details. Time and location are optional, location starts off, Review Work waits
    // for the starred fields.
    await expect(currentStep(app)).toContainText("Details");
    const review = app.getByRole("button", { name: "Review Work", exact: true });
    await expect(review, "Review Work stays gray until the starred fields are filled").toBeDisabled(
      {
        timeout: 30_000,
      }
    );
    await expect(app.getByLabel("Time Spent (hours)")).toBeVisible();
    const location = app.getByRole("switch", { name: "Share Location", exact: true });
    await expect(location, "Share Location starts off").toHaveAttribute("aria-checked", "false");
    for (const field of [
      /^Items Brought for Repair/,
      /^Items Successfully Repaired/,
      /^Repair Volunteers/,
    ])
      await app.getByLabel(field).fill("2");
    await expect(review, "with the starred fields filled, Review Work turns on").toBeEnabled();
    await app.getByLabel("Time Spent (hours)").fill("1.5");
    await app.locator("textarea#feedback").fill("SYNTHETIC QA ONLY: guide walk, not sent");
    await review.click();

    // Step 4: review. The garden, the photos and the answers, then Upload Work (not pressed).
    await expect(currentStep(app)).toContainText("Review");
    const garden = app.locator('[data-component="WorkGarden"]');
    await expect(garden, "Review names the garden").toContainText(profile.gardenName);
    const answers = app.locator('[data-component="WorkDetails"]');
    await expect(answers).toContainText(TWO_PHOTO_ACTION);
    await expect(answers).toContainText("SYNTHETIC QA ONLY: guide walk, not sent");
    await expect(app.getByRole("button", { name: "Upload Work", exact: true })).toBeEnabled();
    expect(qa.writes, "nothing was sent").toHaveLength(0);
    judge(drift);
  });

  const writes: Record<string, string> = {
    "Upload Work":
      "Upload Work puts the photos in public storage and records the work, so it needs Afo's scoped write approval for one submission by the QA gardener.",
    "Saved offline and Upload all":
      "Saving offline queues the work on the phone, and Upload all sends it, so the offline path needs the same scoped write approval.",
  };
  for (const [step, reason] of Object.entries(writes)) {
    test(`DOCS-015 Submit Work guide step: ${step}`, async () => {
      blocked(reason);
    });
  }
});
