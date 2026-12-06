// Lane A App case PWA-060 (QA catalog): edit, recover and remove the QA gardener's profile photo.
// Saving uploads the photo (the agent's /api/uploads/sign, then the signed Pinata upload), asks the
// wallet to sign a "Green Goods Profile Avatar" message, and posts it to the agent's
// /public/profile-avatars endpoint; removing signs and posts again with no photo. No contract call.
// The read-only preview (QA-AVATAR-EDITOR) opens the editor, picks a photo and stops at the upload
// rules, which it closes: the draft the case recovers is saved only after they are accepted.
// The catalog case cannot run yet: the QA signer signs only Sign-In with Ethereum messages and
// join-request proofs (tests/fixtures/qa-signer.ts), so an approval cannot name the avatar message.
import { memberContext, openWatchedApp } from "./qa-app-promise";
import { blocked, expect, profile, test } from "./qa-test";
import { photo } from "./qa-work-draft";

test.describe("Avatar editor preview", () => {
  test.use({ identity: "gardener" });
  test("QA-AVATAR-EDITOR Open the profile photo editor, pick a photo and close the upload rules", async ({
    qa,
  }) => {
    await memberContext();
    const app = await openWatchedApp(qa);
    await app.goto(new URL("/home/profile", profile.appOrigin).href);
    await app.getByRole("button", { name: "Edit Profile Photo", exact: true }).click({
      timeout: 45_000,
    });
    const sheet = app.getByTestId("profile-photo-sheet");
    await expect(sheet).toBeVisible();
    await expect(
      sheet.getByText("Photos stay public on IPFS, even after replacement or removal.", {
        exact: true,
      })
    ).toBeVisible();
    const remove = sheet.getByRole("button", { name: "Remove Photo", exact: true });
    test.info().annotations.push({
      type: "current photo",
      description: (await remove.isVisible())
        ? "set in the App: Remove Photo is offered"
        : "not set in the App: Remove Photo is not offered",
    });
    await app
      .getByTestId("profile-photo-input")
      .setInputFiles(photo("qa-avatar.png", [70, 150, 90]));
    // The upload rules come first; this preview never accepts them, so nothing is uploaded.
    const rules = app.getByRole("dialog").filter({ hasText: "Before You Share" });
    await expect(rules).toBeVisible({ timeout: 30_000 });
    await expect(
      rules.getByRole("button", { name: "Agree and Continue", exact: true })
    ).toBeDisabled();
    await rules.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(rules).toBeHidden();
    await expect(sheet.getByText("Unpublished draft", { exact: true })).toHaveCount(0);
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Avatar save and removal", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-060 Edit and remove the profile avatar, recovering an interrupted edit", async () => {
    blocked(
      "Saving and removing each sign a Green Goods Profile Avatar message with the wallet; the QA signer signs only Sign-In with Ethereum and join-request proofs, so the approval has no way to name that message yet."
    );
  });
});
