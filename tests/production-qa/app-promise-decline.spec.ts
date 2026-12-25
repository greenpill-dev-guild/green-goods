// PWA-114 in the read suite. Its decline half: the QA gardener presses the act on an open Request
// in the test garden and declines the wallet's prompt (tests/fixtures/qa-wallet-decline.ts), then
// reads the message, the action bar, the promise's queue and the Promises drawer, and presses
// again for a new prompt, declined too. Nothing is signed or sent, and the chain is read before and
// after. Its confirm half sends the act once, so it needs Afo's scoped write approval and stays
// Blocked here.
import type { BrowserContext, Page } from "@playwright/test";
import { type Address, encodeFunctionData, getAddress } from "viem";
import { declinedSends, declineWalletSends } from "../fixtures/qa-wallet-decline";
import { query } from "./qa-indexer";
import { abi, context, type LocalContext, moduleAddress, rpc } from "./qa-local-commitment";
import { blocked, expect, profile, signInApp, skipTermsWhenAsked, test } from "./qa-test";

/** The pooling module's on-chain promise states and claim kinds these cases read. */
const REQUESTED = 2;
const INDIVIDUAL = 1;
const APPROVAL_GATED = 1;
/** claimCommitment's kind for taking a promise up as its provider. */
const AS_PROVIDER = 1;

/** The words the App uses when the wallet declined the act. */
const NOT_SENT = /transaction (was )?cancel+ed|nothing was sent/i;

/** What the queue says about an act left on the phone, which a declined act must not leave. */
const LEFT_WAITING = [
  "Your last act here is waiting to send from this phone.",
  "Saved on this phone, not sent",
  "Signature canceled. Nothing was sent",
  "May already be sent",
  "The send gave up",
  "It couldn't be sent",
];

/** A Request the gardener can take up, and the act the App offers for it. */
interface Target {
  id: bigint;
  /** "takeUp" in open claim mode; "askToTakeUp" when a steward approves who takes it. */
  act: "takeUp" | "askToTakeUp";
}

const ACT_LABEL = { takeUp: "Take This Up", askToTakeUp: "Ask to Take Up" } as const;

/** A promise as getCommitment returns it, with the fields the pick reads. */
interface PromiseRow {
  poolId: bigint;
  creator: Address;
  state: number;
  claimType: number;
  claimMode: number;
  dueDate: bigint;
  consideration: { amount: bigint };
}

const readPromise = async (id: bigint) =>
  (await rpc.readContract({
    address: moduleAddress,
    abi,
    functionName: "getCommitment",
    args: [id],
  })) as PromiseRow;

/** Whether the gardener already provides the promise or has asked to. */
async function gardenerOn(id: bigint, gardener: Address) {
  const [contributor, pending] = await Promise.all([
    rpc.readContract({
      address: moduleAddress,
      abi,
      functionName: "isContributor",
      args: [id, gardener],
    }) as Promise<boolean>,
    rpc.readContract({
      address: moduleAddress,
      abi,
      functionName: "getPendingClaim",
      args: [id, gardener],
    }) as Promise<{ active: boolean }>,
  ]);
  return { contributor, asked: pending.active };
}

/** The test garden with the QA gardener able to take up one more promise. */
async function gardenerContext(): Promise<LocalContext> {
  const ctx = await context();
  if (!ctx.canClaim) blocked("Needs the QA gardener's membership in the test garden.");
  if (!ctx.hasRoom) blocked("Needs a free open-promise slot for the QA gardener.");
  return ctx;
}

/**
 * The deployed indexer the App queries, read from the browser's own requests: the installed App
 * loads too many files for its resource timings to keep the indexer's entry.
 */
function indexerOf(browser: BrowserContext): () => Promise<string> {
  let seen: string | undefined;
  browser.on("request", (request) => {
    const url = new URL(request.url());
    if (!seen && url.protocol === "https:" && url.pathname.endsWith("/v1/graphql"))
      seen = url.origin + url.pathname;
  });
  return async () => {
    await expect.poll(() => seen, { message: "the App's indexer", timeout: 45_000 }).toBeTruthy();
    return seen!;
  };
}

/**
 * The oldest open, untaken, zero-reward Request for one person in the test garden's pool, due more
 * than an hour from now, that someone else made and the gardener neither provides nor asked for.
 * The indexer lists candidates; the chain, which the App acts on, decides.
 */
async function requestToTakeUp(app: Page, ctx: LocalContext, indexer: string): Promise<Target> {
  const { Commitment: rows } = await query<{ Commitment: { commitmentId: string }[] }>(
    app,
    indexer,
    `query($pool:numeric!){Commitment(where:{chainId:{_eq:42161},poolId:{_eq:$pool},state:{_eq:REQUESTED},claimType:{_eq:INDIVIDUAL},direction:{_eq:REQUEST}},order_by:{commitmentId:asc},limit:40){commitmentId}}`,
    { pool: String(ctx.poolId) }
  );
  const soon = BigInt(Math.floor(Date.now() / 1000) + 3600);
  for (const { commitmentId } of rows) {
    const id = BigInt(commitmentId);
    const row = await readPromise(id);
    if (
      row.poolId !== ctx.poolId ||
      row.state !== REQUESTED ||
      row.claimType !== INDIVIDUAL ||
      row.consideration.amount !== 0n ||
      getAddress(row.creator) === ctx.gardener ||
      (row.dueDate !== 0n && row.dueDate <= soon)
    )
      continue;
    const on = await gardenerOn(id, ctx.gardener);
    if (!on.contributor && !on.asked)
      return { id, act: row.claimMode === APPROVAL_GATED ? "askToTakeUp" : "takeUp" };
  }
  return blocked(
    "Needs an open, untaken, zero-reward Request in the test garden, due more than an hour from now, that the QA gardener can take up."
  );
}

async function openPromise(app: Page, garden: Address, id: bigint) {
  await app.goto(new URL(`/home/${garden}/commitments/${id}`, profile.appOrigin).href);
  await expect(
    app.locator('[data-component="CommitmentStatusBand"]'),
    "the promise's status band"
  ).toBeVisible({ timeout: 90_000 });
}

/** The promise page's act button in its fixed bar, by the act's kind. */
const actButton = (app: Page, act: Target["act"]) =>
  app.locator(`[data-component="CommitmentActionBar"][data-act="${act}"]`);

/** Presses the act and confirms its review, which asks the wallet. Returns the review. */
async function pressAct(app: Page, target: Target) {
  const act = actButton(app, target.act);
  await expect(act).toHaveText(ACT_LABEL[target.act], { timeout: 45_000 });
  await expect(act).toBeEnabled();
  await act.click();
  const review = app.getByRole("dialog", { name: "Review This Promise" });
  await expect(review).toBeVisible({ timeout: 30_000 });
  await review.getByRole("button", { name: "Confirm", exact: true }).click();
  return review;
}

/** Waits until this page has asked the wallet `count` times, and returns what it asked. */
async function declinedOnPage(app: Page, count: number) {
  await expect
    .poll(async () => (await declinedSends(app)).length, {
      message: `the App asked the wallet ${count} time(s)`,
      timeout: 90_000,
    })
    .toBe(count);
  return declinedSends(app);
}

/** The promise page holds no act on the phone: no waiting line in the bar, no queued or failed act. */
async function nothingLeftWaiting(app: Page) {
  for (const words of LEFT_WAITING)
    await expect(app.getByText(words, { exact: true }), `no "${words}"`).toHaveCount(0);
  await expect(app.locator('[data-component="QueuedActRow"]')).toHaveCount(0);
  await expect(app.locator('[data-component="FailedActAlert"]')).toHaveCount(0);
}

/** The Promises drawer on Home shows no failure badge on any live promise. */
async function drawerShowsNoFailure(app: Page) {
  await app.goto(new URL("/home", profile.appOrigin).href);
  await app.getByTestId("commitments-sheet-button").click({ timeout: 45_000 });
  const sheet = app.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await sheet.getByTestId("tab-live").click();
  await expect(
    sheet.locator('[data-component="CommitmentRow"][data-pending="sendFailed"]')
  ).toHaveCount(0);
  await expect(sheet.getByText("Didn't send", { exact: true })).toHaveCount(0);
  await app.keyboard.press("Escape");
}

/** The Request is still open on chain and the gardener neither took it up nor asked to. */
async function unchanged(ctx: LocalContext, id: bigint) {
  expect((await readPromise(id)).state, "the Request is still open").toBe(REQUESTED);
  expect(await gardenerOn(id, ctx.gardener)).toEqual({ contributor: false, asked: false });
}

/** Keeps a screenshot with the run's private evidence. */
async function keep(app: Page, name: string) {
  const path = test.info().outputPath(`${name}.png`);
  await app.screenshot({ path, fullPage: true });
  await test.info().attach(name, { path, contentType: "image/png" });
}

test.describe("Declining a promise's act", () => {
  test.use({ identity: "gardener" });

  test("PWA-114 With a wallet, declining the prompt drops the act instead of queueing it (decline half)", async ({
    qa,
  }) => {
    test.setTimeout(240_000);
    const ctx = await gardenerContext();
    const indexer = indexerOf(qa.browser.context);
    await declineWalletSends(qa.browser.context);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    const target = await requestToTakeUp(app, ctx, await indexer());
    test.info().annotations.push({
      type: "promise",
      description: `${target.id} (${ACT_LABEL[target.act]})`,
    });
    const asked = {
      to: moduleAddress,
      data: encodeFunctionData({
        abi,
        functionName: "claimCommitment",
        args: [target.id, AS_PROVIDER, ctx.garden],
      }),
      value: 0n,
    };

    await openPromise(app, ctx.garden, target.id);
    const review = await pressAct(app, target);
    expect(await declinedOnPage(app, 1), "the one prompt, for this promise's take-up").toEqual([
      asked,
    ]);
    await expect(app.getByText(NOT_SENT).first(), "the App says the act was not sent").toBeVisible({
      timeout: 30_000,
    });
    await keep(app, "pwa-114-after-the-rejection");
    // The review stays open to try again; Cancel shows the promise and its bar behind it.
    if (await review.isVisible()) {
      await expect(review.getByRole("button", { name: "Confirm", exact: true })).toBeEnabled();
      await review.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(review).toBeHidden();
    }
    await nothingLeftWaiting(app);
    await expect(actButton(app, target.act), "the act is offered again").toBeEnabled();
    await keep(app, "pwa-114-action-bar");
    await unchanged(ctx, target.id);
    await drawerShowsNoFailure(app);

    // Pressing again opens a new prompt for the same call, declined too, and still nothing waits.
    await openPromise(app, ctx.garden, target.id);
    await nothingLeftWaiting(app);
    await pressAct(app, target);
    expect(await declinedOnPage(app, 1), "a new prompt for the same take-up").toEqual([asked]);
    await expect(app.getByText(NOT_SENT).first()).toBeVisible({ timeout: 30_000 });
    await unchanged(ctx, target.id);
  });

  test("PWA-114 With a wallet, declining the prompt drops the act instead of queueing it (confirm half)", () =>
    blocked(
      "The confirm half sends the take-up once and reads that it lands once, so it needs Afo's scoped write approval for one claimCommitment by the QA gardener on the Request the decline half used."
    ));
});
