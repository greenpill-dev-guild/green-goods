// Lane A App case PWA-080 (QA catalog): a Learning Reflection draft with two photos, one removed on
// the media step and the other damaged in the draft's storage, as the QA gardener in the test
// garden. The read-only preview (QA-WORK-BROKEN-MEDIA) checks that the removed photo leaves the
// saved draft, that the damaged one is marked broken when the draft is resumed, and that Remove
// Broken Media clears it while the details stay, then stops at Upload Work: uploading the Work is a
// write. The catalog case also checks that the review blocks Upload Work while a broken photo is
// left, then uploads the Work under Afo's approval (tests/production-qa/qa-test.ts): the Work's
// uploads and one EAS attest of the work schema to the test garden. The Work is permanent and
// waits for review like any other.
import type { Page } from "@playwright/test";
import { decodeFunctionData, getAddress, type Hex } from "viem";
import { memberContext, openWatchedApp } from "./qa-app-promise";
import { passUploadTerms, prepareLearningReflection, UPLOADS } from "./qa-learning-reflection";
import { attestationAbi, eas, schemas } from "./qa-request-journey";
import { blocked, expect, profile, test, type QaCase } from "./qa-test";
import { activeDraft, damageDraftPhotos, photo } from "./qa-work-draft";

/** Whether a call is one EAS attest of the work schema to the test garden. */
const workAttest = (garden: string) => (data: Hex) => {
  const { functionName, args } = decodeFunctionData({ abi: attestationAbi, data });
  const request = args?.[0] as { schema: Hex; data: { recipient: string; value: bigint } };
  return (
    functionName === "attest" &&
    request.schema.toLowerCase() === schemas.workSchemaUID.toLowerCase() &&
    getAddress(request.data.recipient) === getAddress(garden) &&
    request.data.value === 0n
  );
};

/**
 * Builds the draft and resumes it with a broken photo. Returns the review's Upload Work button,
 * whether the review held it while the broken photo was there, and the Work's notes.
 */
async function brokenMediaDraft(app: Page, marker: string) {
  await prepareLearningReflection(app, marker, {
    media: async () => {
      const uploaded = app.getByRole("img", { name: /^Uploaded \d+$/ });
      await app
        .locator("#work-media-upload")
        .setInputFiles([
          photo("qa-first.png", [190, 60, 60]),
          photo("qa-second.png", [60, 60, 190]),
        ]);
      await expect(uploaded, "both photos on the media step").toHaveCount(2, { timeout: 30_000 });
      await app.getByRole("button", { name: "Remove media 2", exact: true }).click();
      await expect(uploaded, "the removed photo leaves the media step").toHaveCount(1);
    },
  });
  // Leave the wizard, so the draft saves: the removed photo is not in it.
  await app.goto(new URL("/home", profile.appOrigin).href);
  await expect
    .poll(async () => (await activeDraft(app))?.photos ?? -1, {
      message: "the saved draft keeps one photo",
      timeout: 30_000,
    })
    .toBe(1);
  const draft = await activeDraft(app);
  if (!draft) throw new Error("The App saved no active Work draft");
  expect(await damageDraftPhotos(app, draft.draftId)).toBe(1);
  // Resumed, the draft opens on its review with the broken photo marked.
  await app.goto(new URL(`/home/garden?draftId=${draft.draftId}`, profile.appOrigin).href);
  const broken = app.getByRole("status").filter({ hasText: "Some media previews failed" }).first();
  await expect(broken, "the broken photo is marked").toBeVisible({ timeout: 60_000 });
  await expect(broken).toContainText(
    "Remove the broken item before submitting again. Your details will stay here."
  );
  const upload = app.getByRole("button", { name: /^upload work$/i });
  await expect(upload).toBeVisible();
  const heldWhileBroken = await upload.isDisabled();
  test.info().annotations.push({
    type: "review with a broken photo",
    description: heldWhileBroken ? "Upload Work is held" : "Upload Work stays enabled",
  });
  await broken.getByRole("button", { name: "Remove Broken Media", exact: true }).click();
  await expect(broken).toBeHidden({ timeout: 30_000 });
  await expect(app.getByText(marker).first(), "the details stay").toBeVisible();
  await expect(upload).toBeEnabled();
  return { upload, heldWhileBroken };
}

async function preview(qa: QaCase) {
  await memberContext({ seat: false });
  const app = await openWatchedApp(qa);
  await brokenMediaDraft(app, "SYNTHETIC QA ONLY: read-only broken-media preview");
  expect(qa.broadcasts).toEqual([]);
}

async function submit(qa: QaCase) {
  const job = process.env.GREEN_GOODS_QA_JOB;
  if (!job) blocked("Needs the private QA job identifier for this Work's marker.");
  const ctx = await memberContext({ seat: false });
  const app = await openWatchedApp(qa, ["pass"]);
  const { upload, heldWhileBroken } = await brokenMediaDraft(
    app,
    `SYNTHETIC QA ONLY: PWA-080 Jarvis automated QA, job ${job}`
  );
  expect(heldWhileBroken, "the review blocks Upload Work while a broken photo is left").toBe(true);
  await qa.authorizeWrite(app, ctx.garden, {
    requests: UPLOADS,
    contracts: [eas],
    acceptsCall: workAttest(ctx.garden),
  });
  await upload.click();
  await passUploadTerms(app, qa);
  await expect
    .poll(() => qa.broadcasts.length, { message: "the Work was sent", timeout: 180_000 })
    .toBe(1);
  await qa.confirmBroadcasts();
  await expect(upload, "the review submits normally").toBeHidden({ timeout: 90_000 });
  expect(qa.broadcasts).toHaveLength(1);
}

test.describe("Broken media preview", () => {
  test.use({ identity: "gardener" });
  test("QA-WORK-BROKEN-MEDIA Remove a photo, damage the other and clear it from the resumed draft", async ({
    qa,
  }) => preview(qa));
});

test.describe("Broken media submission", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-080 Remove a photo before submitting and clear a broken media item from a resumed draft", async ({
    qa,
  }) => submit(qa));
});
