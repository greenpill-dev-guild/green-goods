// Lane A App case PWA-060 (QA catalog): edit, recover and remove the QA gardener's profile photo.
// Saving uploads the photo (the agent's /api/uploads/sign, then the signed Pinata upload), asks the
// wallet to sign a "Green Goods Profile Avatar" message, and posts it to the agent's
// /public/profile-avatars endpoint; removing signs and posts again with no photo. No contract call.
// The read-only preview (QA-AVATAR-EDITOR) opens the editor, picks a photo and stops at the upload
// rules, which it closes: the draft the case recovers is saved only after they are accepted.
// The catalog case runs under Afo's approval (tests/production-qa/qa-test.ts): the approval names
// the messages in order (tests/fixtures/qa-profile-avatar.ts), the uploads and the agent's profile
// photo endpoint. The messages are "set", then "clear"; when an earlier run left a photo, the case
// removes it first, so they are "clear", "set", "clear". It interrupts the first save by failing
// the App's first read of the endpoint, reopens the App, recovers the draft and saves it, then
// removes the photo, so the gardener ends with none.
import type { Page } from "@playwright/test";
import { appears, memberContext, openWatchedApp } from "./qa-app-promise";
import { passUploadTerms, UPLOADS } from "./qa-learning-reflection";
import { expect, identityAddress, profile, test } from "./qa-test";
import { photo } from "./qa-work-draft";

const AGENT = "https://agent.greengoods.app";
/** The agent's profile photo record for one account: read with GET, written with POST. */
const AVATAR_ENDPOINT =
  /^https:\/\/agent\.greengoods\.app\/public\/profile-avatars\/\d+\/0x[0-9a-f]{40}$/;

/** The QA gardener's saved profile photo, as the agent serves it (null when none is set). */
async function savedPhoto(page: Page): Promise<string | null> {
  const gardener = identityAddress("gardener")?.toLowerCase();
  if (!gardener || !profile.chainId) throw new Error("Needs the QA gardener and the run's chain");
  // The agent answers only the App's origin, and keeps the photo in the record it returns.
  const reply = await page.request.get(
    `${AGENT}/public/profile-avatars/${profile.chainId}/${gardener}`,
    { headers: { Origin: new URL(profile.appOrigin).origin } }
  );
  if (reply.status() === 404) return null;
  expect(reply.ok(), "the agent serves the profile photo record").toBe(true);
  const body = (await reply.json()) as { record?: { avatarUri?: string | null } };
  return body.record?.avatarUri ?? null;
}

/** Opens the profile photo editor from the profile. */
async function openEditor(app: Page) {
  await app.goto(new URL("/home/profile", profile.appOrigin).href);
  await app.getByRole("button", { name: "Edit Profile Photo", exact: true }).click({
    timeout: 45_000,
  });
  const sheet = app.getByTestId("profile-photo-sheet");
  await expect(sheet).toBeVisible();
  return sheet;
}

test.describe("Avatar editor preview", () => {
  test.use({ identity: "gardener" });
  test("QA-AVATAR-EDITOR Open the profile photo editor, pick a photo and close the upload rules", async ({
    qa,
  }) => {
    await memberContext({ seat: false });
    const app = await openWatchedApp(qa);
    const sheet = await openEditor(app);
    await expect(
      sheet.getByText("Photos stay public on IPFS, even after replacement or removal.", {
        exact: true,
      })
    ).toBeVisible();
    const remove = sheet.getByRole("button", { name: "Remove Photo", exact: true });
    const shown = await appears(remove, 15_000);
    test.info().annotations.push({
      type: "current photo",
      description: shown
        ? "set in the App: Remove Photo is offered"
        : "not set in the App: Remove Photo is not offered",
    });
    if (shown) {
      // The removal path up to its signature: Remove Photo asks first, and Keep Photo changes nothing.
      await remove.click();
      const confirm = app.getByTestId("confirm-dialog");
      await expect(confirm).toContainText("Remove profile photo?");
      await expect(
        confirm.getByRole("button", { name: "Remove Photo", exact: true })
      ).toBeEnabled();
      await confirm.getByRole("button", { name: "Keep Photo", exact: true }).click();
      await expect(confirm).toBeHidden();
    }
    // The agent's record, read the way the catalog case reads it before and after each save.
    test.info().annotations.push({
      type: "agent record",
      description: (await savedPhoto(app)) ? "a photo is saved" : "no photo is saved",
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

/**
 * Removes the QA gardener's published photo through the editor, as a person does: Remove Photo,
 * confirm, and the App signs the removal and posts it to the agent. The editor closes once it is
 * done, and the agent's record then holds no photo.
 */
async function removePhoto(app: Page) {
  const sheet = await openEditor(app);
  const remove = sheet.getByRole("button", { name: "Remove Photo", exact: true });
  await expect(remove, "the editor offers Remove Photo for the published photo").toBeVisible({
    timeout: 60_000,
  });
  await remove.click();
  const confirm = app.getByTestId("confirm-dialog");
  await expect(confirm).toContainText("Remove profile photo?");
  await confirm.getByRole("button", { name: "Remove Photo", exact: true }).click();
  await expect(sheet, "the editor closes once the removal is signed").toBeHidden({
    timeout: 120_000,
  });
  await expect.poll(() => savedPhoto(app), { timeout: 120_000 }).toBeNull();
}

test.describe("Avatar save and removal", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-060 Edit and remove the profile avatar, recovering an interrupted edit", async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    const app = await openWatchedApp(qa);
    // A photo an earlier run left is removed first, so the case starts from none and ends there.
    const left = Boolean(await savedPhoto(app));
    await qa.authorizeWrite(app, ctx.garden, {
      contracts: [],
      requests: [...UPLOADS, AVATAR_ENDPOINT],
      profileAvatar: left ? ["clear", "set", "clear"] : ["set", "clear"],
    });
    if (left) {
      await removePhoto(app);
      test.info().annotations.push({
        type: "cleared first",
        description: "the profile photo an earlier run left",
      });
    }
    // The first read of the photo record fails, as a dropped connection would, after the draft is kept.
    let interrupted = false;
    await app.route(AVATAR_ENDPOINT, async (route) => {
      if (!interrupted && route.request().method() === "GET") {
        interrupted = true;
        return route.abort("internetdisconnected");
      }
      return route.fallback();
    });
    let sheet = await openEditor(app);
    await app
      .getByTestId("profile-photo-input")
      .setInputFiles(photo("qa-avatar.png", [70, 150, 90]));
    await passUploadTerms(app, qa);
    await expect(sheet.getByRole("alert")).toContainText(
      "We couldn't confirm your photo change. Check your connection, then try again.",
      { timeout: 60_000 }
    );
    expect(interrupted).toBe(true);
    // Reopened, the App offers the unpublished draft, and Try Again publishes it and closes.
    await app.reload();
    sheet = await openEditor(app);
    await expect(sheet.getByText("Unpublished draft", { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      sheet.getByText("This draft photo has not been published.", { exact: true })
    ).toBeVisible();
    await sheet.getByRole("button", { name: "Try Again", exact: true }).click();
    await expect(sheet, "publishing the draft closes the editor").toBeHidden({ timeout: 120_000 });
    await expect.poll(() => savedPhoto(app), { timeout: 60_000 }).toMatch(/^ipfs:\/\//);
    // Remove: reopened, the editor offers Remove Photo; confirm, sign, and the photo is gone.
    await removePhoto(app);
    const after = await openEditor(app);
    await expect(after.getByRole("button", { name: "Remove Photo", exact: true })).toHaveCount(0, {
      timeout: 60_000,
    });
    expect(qa.broadcasts, "a profile photo is signed, never broadcast").toEqual([]);
  });
});
