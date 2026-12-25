// DOCS-015: the Submit Work guide walked in the App as the gardener it addresses
// (docs/docs/community/gardener-guide/uploading-your-work.mdx). docs.spec.ts checks that the page's
// labels ship and its images load; this file follows its four steps on the QA garden: Garden opens
// Start (promises first, then Log Work on Its Own and Select Your Action with its area chips), the
// guide's two-photo example on Media (Repair Event, the action that asks for two), Details and
// Review (qa-guide-submit-work.ts). Photos stay in the browser until Upload Work, so the walk adds
// two and stops there. docs-submit-work.writes.ts sends the work, online and through the offline
// queue, under Afo's approval.
import { judge, walkToReview } from "./qa-guide-submit-work";
import { expect, signInApp, skipTermsWhenAsked, test } from "./qa-test";

test.describe("Submit Work, walked as the gardener", () => {
  test.use({ identity: "gardener" });

  test("DOCS-015 Submit Work guide steps: choose the action, add two photos, fill the details and review, stopping before Upload Work", async ({
    qa,
  }) => {
    test.setTimeout(300_000);
    const drift: string[] = [];
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    await walkToReview(app, drift, "SYNTHETIC QA ONLY: guide walk, not sent");
    expect(qa.writes, "nothing was sent").toHaveLength(0);
    judge(drift);
  });
});
