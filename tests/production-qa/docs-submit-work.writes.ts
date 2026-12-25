// DOCS-015's sends: the Submit Work guide's Upload Work, online and through its offline queue
// (docs/docs/community/gardener-guide/uploading-your-work.mdx, "How you know it worked"). Each
// case walks the guide's four steps as docs-submit-work.spec.ts does (qa-guide-submit-work.ts),
// with the two-photo action and two small synthetic PNGs, then sends one Work as the QA gardener
// to the QA garden under Afo's approval: the media and the work record go to public storage
// through the agent's upload signing, and one EAS attest of the work schema names the garden.
// A Work attestation is permanent; it waits in the garden's review queue like any other.
import type { Page } from "@playwright/test";
import { getAddress, type Address } from "viem";
import { judge, walkToReview } from "./qa-guide-submit-work";
import { passUploadTerms, UPLOADS } from "./qa-learning-reflection";
import { eas } from "./qa-request-journey";
import {
  blocked,
  expect,
  profile,
  type QaCase,
  signInApp,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
const note = (path: string) => `SYNTHETIC QA ONLY: DOCS-015 ${path} send, job ${job}`;

function garden(): Address {
  if (!profile.gardenAddress) blocked("Needs the designated QA garden.");
  return getAddress(profile.gardenAddress);
}

/** What a send may do: the Work's uploads, and one EAS attest about the QA garden. */
const sendScope = () => ({
  requests: UPLOADS,
  contracts: [eas],
  calldata: [garden().slice(2).toLowerCase()],
});

async function signedIn(qa: QaCase): Promise<Page> {
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  return app;
}

/** Your Work's Pending tab, opened from Home, with the row that carries `notes`. */
async function pendingRow(app: Page, notes: string) {
  const sheet = app.getByRole("dialog", { name: "Your Work" });
  if (!(await sheet.isVisible())) {
    await app.getByTestId("work-dashboard-button").click({ timeout: 45_000 });
    await expect(sheet, "Your Work opens").toBeVisible({ timeout: 30_000 });
  }
  const pending = sheet.getByTestId("tab-pending");
  await pending.click();
  const list = sheet.getByTestId("pending-list");
  await expect(list, "Pending lists the work").toBeVisible({ timeout: 30_000 });
  return list.locator("li").filter({ hasText: notes });
}

/** The message the App shows, when it is one of `expected`; drift when it is another of `seen`. */
async function message(app: Page, expected: string, seen: RegExp, drift: string[], when: string) {
  const shown = app.getByText(seen).first();
  await expect(shown, `a message ${when}`).toBeVisible({ timeout: 180_000 });
  const said = (await shown.innerText()).trim();
  test.info().annotations.push({ type: `message ${when}`, description: said });
  if (said !== expected) drift.push(`${when} the App says "${said}", not "${expected}"`);
}

test.describe("Submit Work, sent", () => {
  test.use({ identity: "gardener", writes: true });

  test("DOCS-015 Submit Work guide step sent: Upload Work online, then Work uploaded and the work In review in Your Work", async ({
    qa,
  }) => {
    test.setTimeout(600_000);
    const drift: string[] = [];
    const notes = note("online");
    const app = await signedIn(qa);
    await walkToReview(app, drift, notes);
    await qa.authorizeWrite(app, garden(), sendScope());
    await app.getByRole("button", { name: "Upload Work", exact: true }).click();
    await passUploadTerms(app, qa);
    await message(
      app,
      "Work uploaded",
      /^(Work uploaded|Saved offline)$/,
      drift,
      "after Upload Work"
    );
    expect(qa.broadcasts).toHaveLength(1);
    await qa.confirmBroadcasts();
    // The guide: the App takes you to Your Work, where the item is marked In review.
    const row = await pendingRow(app, notes);
    await expect(row, "Your Work lists the sent work").toBeVisible({ timeout: 120_000 });
    await expect(row).toContainText("In review", { timeout: 120_000 });
    judge(drift);
  });

  test("DOCS-015 Submit Work guide step sent: Upload Work offline is Saved offline and To upload, then Upload all sends it", async ({
    qa,
  }) => {
    test.setTimeout(600_000);
    const drift: string[] = [];
    const notes = note("offline");
    const app = await signedIn(qa);
    // The guide: the steps are the same without a signal once the App has been opened online.
    const controlled = () => app.evaluate(() => Boolean(navigator.serviceWorker.controller));
    await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    if (!(await controlled())) await app.reload();
    await expect.poll(controlled, { timeout: 60_000 }).toBe(true);
    await walkToReview(app, drift, notes);
    await app.context().setOffline(true);
    try {
      await app.getByRole("button", { name: "Upload Work", exact: true }).click();
      await message(
        app,
        "Saved offline",
        /^(Saved offline|Work uploaded)$/,
        drift,
        "offline, after Upload Work"
      );
      const row = await pendingRow(app, notes);
      await expect(row, "Your Work keeps the work on the phone").toBeVisible({ timeout: 30_000 });
      await expect(row).toContainText("To upload");
      expect(qa.broadcasts, "nothing is sent offline").toHaveLength(0);
      // The App prepares queued media as soon as it is online, so the send is approved first.
      await qa.authorizeWrite(app, garden(), sendScope());
    } finally {
      await app.context().setOffline(false);
    }
    const sheet = app.getByRole("dialog", { name: "Your Work" });
    const uploadAll = sheet.getByRole("button", { name: /^Upload all$/ });
    await expect(uploadAll, "Your Work offers Upload all").toBeEnabled({ timeout: 120_000 });
    await uploadAll.click();
    await passUploadTerms(app, qa);
    await expect.poll(() => qa.broadcasts.length, { timeout: 180_000 }).toBe(1);
    await qa.confirmBroadcasts();
    const row = await pendingRow(app, notes);
    await expect(row).toContainText("In review", { timeout: 180_000 });
    judge(drift);
  });
});
