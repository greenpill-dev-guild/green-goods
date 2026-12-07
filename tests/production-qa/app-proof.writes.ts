// Lane B App case PWA-137 (QA catalog): Add Proof on a promise in the test garden that the QA
// gardener is keeping. The read-only preview (QA-PROOF-GATES) walks the composer's gates (media
// can be skipped; no content, whitespace-only words, no credit and an invalid link each block) and
// shows that a photo, a link or a few words alone is enough, then stops at an enabled Add This
// Proof, since adding uploads the proof first. The catalog case adds one words-and-link proof
// under Afo's approval (tests/production-qa/qa-test.ts): one evidence upload and one
// attachEvidence call crediting the QA gardener. Video and voice samples are not covered here: a
// voice note needs the App's recorder and a microphone, and the suite has no sample clip.
import type { Page } from "@playwright/test";
import { decodeFunctionData, getAddress } from "viem";
import { passUploadTerms, UPLOADS } from "./qa-learning-reflection";
import { abi } from "./qa-local-commitment";
import {
  appears,
  expectPrompts,
  isContributor,
  jobFixture,
  memberContext,
  moduleAddress,
  openWatchedApp,
  poolPromises,
  readPromise,
  SERVICE_FIXTURES,
  STATE,
  type LocalContext,
} from "./qa-app-promise";
import { blocked, expect, profile, test, type QaCase } from "./qa-test";
import { promptedSends } from "./qa-wallet-prompt";

/** A one-pixel PNG, the smallest photo the composer takes. */
const PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);
const LINK = "https://greengoods.app/";

/** The oldest in-progress promise in the test garden that the QA gardener keeps or helps with. */
async function keptByGardener(app: Page, ctx: LocalContext): Promise<bigint> {
  const ids = await poolPromises(app, ctx, "state:{_eq:ACCEPTED}");
  for (const id of ids) if (await keptNow(ctx, id)) return id;
  return blocked(
    "Needs an in-progress promise in the test garden that the QA gardener keeps or has joined (a PWA-114, PWA-125 or PWA-092 write would make one)."
  );
}

/** The composer's forward button and the reason it is held, in the fixed bar. */
const bar = (app: Page) => ({
  details: app.getByRole("button", { name: "Details", exact: true }),
  review: app.getByRole("button", { name: "Review Proof", exact: true }),
  add: app.getByRole("button", { name: "Add This Proof", exact: true }),
  holds: (words: string) => expect(app.getByText(words, { exact: true }).first()).toBeVisible(),
});

/**
 * Walks Add Proof's gates and single-content checks, ending on Review with words and a link and
 * Add This Proof enabled. A lead keeping the promise alone is offered "Send for confirmation too"
 * there, on by default, which turns the press into Add and Send; it is switched off, so the press
 * adds the proof alone. Returns the words.
 */
async function walkGates(app: Page, ctx: LocalContext, id: bigint): Promise<string> {
  const words = `SYNTHETIC QA ONLY - PWA-137 proof ${process.env.GREEN_GOODS_QA_JOB ?? "preview"}`;
  const b = bar(app);
  await app.goto(new URL(`/home/${ctx.garden}/commitments/${id}/proof`, profile.appOrigin).href);
  await expect(app.getByRole("heading", { name: "Show What Was Done" })).toBeVisible({
    timeout: 90_000,
  });
  await expect(app.getByText("Nothing added yet", { exact: true })).toBeVisible();
  // Media can be skipped.
  await expect(b.details).toBeEnabled();
  await b.details.click();
  // Details: nothing, then whitespace only, holds Review.
  const note = app.locator("#proof-note");
  await expect(note).toBeVisible();
  await expect(b.review).toBeDisabled();
  await b.holds("Add media, a voice note, a link or a few words first.");
  await note.fill("   ");
  await expect(b.review).toBeDisabled();
  await b.holds("Add media, a voice note, a link or a few words first.");
  // Words alone are enough, with someone credited; with nobody credited they are held.
  await note.fill(words);
  await expect(b.review).toBeEnabled();
  const self = app
    .getByRole("listitem")
    .filter({ hasText: /^.*You$/ })
    .getByRole("checkbox", { name: /^Credit / });
  await expect(self).toBeChecked();
  await self.uncheck();
  await expect(b.review).toBeDisabled();
  await b.holds("Name at least one person who did this.");
  await self.check();
  await expect(b.review).toBeEnabled();
  // A link alone is enough; an invalid one holds Review until it is removed.
  await note.fill("");
  await expect(b.review).toBeDisabled();
  const link = app.locator("#proof-link");
  await link.fill("not a link");
  await app.getByRole("button", { name: "Add Link", exact: true }).click();
  await expect(
    app.getByText("Enter a web address that starts with http.", { exact: true }).first()
  ).toBeVisible();
  await expect(b.review).toBeDisabled();
  await app.getByRole("button", { name: "Remove not a link", exact: true }).click();
  await link.fill(LINK);
  await app.getByRole("button", { name: "Add Link", exact: true }).click();
  await expect(b.review).toBeEnabled();
  // A photo alone is enough: back to Media, add one, and Details lets it through with no link.
  await app.getByRole("button", { name: `Remove ${LINK}`, exact: true }).click();
  await expect(b.review).toBeDisabled();
  await app.getByRole("button", { name: "Go back" }).click();
  await app.locator("#proof-media-upload").setInputFiles({
    name: "qa-proof.png",
    mimeType: "image/png",
    buffer: PHOTO,
  });
  await expect(app.getByText("Proof added: 1 photo", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await b.details.click();
  await expect(b.review).toBeEnabled();
  // The chosen proof: words and a link. The photo stays on the phone and is removed first.
  await app.getByRole("button", { name: "Go back" }).click();
  const removePhoto = app.getByRole("button", { name: /^remove/i }).first();
  await removePhoto.click();
  await expect(app.getByText("Nothing added yet", { exact: true })).toBeVisible();
  await b.details.click();
  await note.fill(words);
  await link.fill(LINK);
  await app.getByRole("button", { name: "Add Link", exact: true }).click();
  await b.review.click();
  await expect(app.getByText(words, { exact: true }).first()).toBeVisible();
  // Review shows a link without its scheme and keeps the whole address as its title.
  await expect(
    app.getByTitle(LINK, { exact: true }).first(),
    "Review lists the link"
  ).toBeVisible();
  const sendToo = app.getByRole("switch", { name: "Send for confirmation too" });
  await expect(b.add.or(sendToo).first()).toBeVisible();
  const offered = await sendToo.isVisible();
  if (offered) await sendToo.uncheck();
  test.info().annotations.push({
    type: "send for confirmation too",
    description: offered ? "offered and switched off" : "not offered",
  });
  await expect(b.add).toBeEnabled();
  return words;
}

/** Whether the promise is in progress and the QA gardener keeps it or helps with it. */
async function keptNow(ctx: LocalContext, id: bigint): Promise<boolean> {
  const row = await readPromise(id);
  return (
    row.poolId === ctx.poolId &&
    row.state === STATE.accepted &&
    !row.contributorsFrozen &&
    (getAddress(row.leadProvider) === ctx.gardener || (await isContributor(id, ctx.gardener)))
  );
}

/** This job's proof fixture, once the gardener has taken it up (QA-FIXTURE-PROOF). */
async function jobKept(ctx: LocalContext): Promise<bigint> {
  const fixture = SERVICE_FIXTURES["PWA-137"];
  const id = await jobFixture(fixture, ctx);
  if (!(await keptNow(ctx, id)))
    blocked(
      `This job's ${fixture} request is not in progress with the QA gardener; the gardener takes it up first.`
    );
  return id;
}

async function preview(qa: QaCase) {
  const ctx = await memberContext();
  const app = await openWatchedApp(qa);
  const id = await keptByGardener(app, ctx);
  await walkGates(app, ctx, id);
  expect(await promptedSends(app)).toEqual([]);
  expect(qa.broadcasts).toEqual([]);
}

async function addProof(qa: QaCase) {
  const ctx = await memberContext({ seat: false });
  const app = await openWatchedApp(qa, ["pass"]);
  const id = await jobKept(ctx);
  const before = (await readPromise(id)).evidenceCount;
  const words = await walkGates(app, ctx, id);
  await qa.authorizeWrite(app, ctx.garden, {
    requests: UPLOADS,
    contracts: [moduleAddress],
    acceptsCall: (data) => {
      const { functionName, args } = decodeFunctionData({ abi, data });
      return (
        functionName === "attachEvidence" &&
        args?.[0] === id &&
        typeof args[1] === "string" &&
        /^(?:ipfs:\/\/)?(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(args[1]) &&
        Array.isArray(args[2]) &&
        args[2].length === 1 &&
        getAddress(String(args[2][0])) === ctx.gardener
      );
    },
  });
  const b = bar(app);
  // An interruption before the queue takes it: closing the upload rules keeps every answer.
  await b.add.click();
  const terms = app.getByRole("dialog").filter({ hasText: "Before You Share" });
  if (await appears(terms, 10_000)) {
    await terms.getByRole("button", { name: /^cancel$/i }).click();
    await expect(terms).toBeHidden();
    await expect(app.getByText(words, { exact: true }).first()).toBeVisible();
    await expect(b.add).toBeEnabled();
    await b.add.click();
    await passUploadTerms(app, qa);
  } else {
    test.info().annotations.push({
      type: "not exercised",
      description:
        "The App asked no upload rules, so the interruption before admission did not occur.",
    });
  }
  await expect
    .poll(() => qa.broadcasts.length, { message: "the proof was sent", timeout: 180_000 })
    .toBe(1);
  await qa.confirmBroadcasts();
  expect((await readPromise(id)).evidenceCount).toBe(before + 1);
  await expectPrompts(app, 1);
  await app.goto(new URL(`/home/${ctx.garden}/commitments/${id}`, profile.appOrigin).href);
  await expect(app.locator('[data-component="QueuedActRow"]')).toHaveCount(0, { timeout: 90_000 });
  await expect(app.getByText(words).first()).toBeVisible({ timeout: 90_000 });
  expect(qa.broadcasts).toHaveLength(1);
  // The catalog case also needs a video and a voice note on their own; without them it is not done.
  blocked(
    "Words, link and photo gates verified and one proof added. Video and voice need a sample clip and a recorder input."
  );
}

test.describe("Proof composer preview", () => {
  test.use({ identity: "gardener" });
  test("QA-PROOF-GATES Walk Add Proof's gates and single-content checks to an enabled Add This Proof", async ({
    qa,
  }) => preview(qa));
});

test.describe("Adding proof", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-137 Proof accepts photos, video, voice, links or words and blocks empty or invalid content", async ({
    qa,
  }) => addProof(qa));
});
