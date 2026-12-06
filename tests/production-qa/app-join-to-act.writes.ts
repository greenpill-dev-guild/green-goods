// Lane A App case PWA-123 (QA catalog): a signed-in reader who is not a member of the test garden
// opens one of its open Requests by link. The QA applicant is the evaluator identity, which is not a
// member there. The read-only preview (QA-JOIN-TO-ACT) checks that the promise reads in full, that
// no act bar is drawn, and that the card under the status band offers the garden's own door: Join
// Garden when it is open to join, Ask to Join otherwise.
// The catalog case's last step presses Join Garden, and the test garden is closed to joining, so
// the case is three steps under Afo's approval (tests/production-qa/qa-test.ts), each its own test
// so the last one runs even when the join fails:
// 1. the QA steward reads open joining, keeps that value in the job's private evidence and, if it
//    was off, turns it on (GardenAccount.setOpenJoining(true));
// 2. the applicant joins from the promise's card (GardenAccount.joinGarden()) and Take This Up
//    appears without a reload;
// 3. the QA steward puts open joining back to the value step 1 found (setOpenJoining(false)), and
//    only if it is not already that.
// Joining gives the applicant a Gardener role in the test garden, which these steps leave in place.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import { gardenAbi, rpc } from "./qa-membership";
import { actButton, openPromise, openRequestBeforeDue, watchIndexer } from "./qa-app-promise";
import { context } from "./qa-local-commitment";
import { QA_WALLET_RDNS } from "../fixtures/qa-wallet";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInApp,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

const joiningAbi = parseAbi(["function setOpenJoining(bool)"]);
const setOpenJoining = (open: boolean) =>
  encodeFunctionData({ abi: joiningAbi, functionName: "setOpenJoining", args: [open] });

const readOpenJoining = (garden: Address) =>
  rpc.readContract({ address: garden, abi: gardenAbi, functionName: "openJoining" });

/** Where this job keeps the open-joining value it found, in the private evidence folder. */
function foundFile(): string {
  const job = process.env.GREEN_GOODS_QA_JOB;
  if (!job) blocked("Needs the private QA job identifier to keep what it changes.");
  const tag = createHash("sha256").update(job).digest("hex").slice(0, 16);
  return join(profile.evidenceDir, `pwa-123-open-joining-${tag}.json`);
}

/** The App, signed in as the case's identity, with no wallet answers planned. */
async function signedInApp(qa: QaCase): Promise<Page> {
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  return app;
}

/**
 * Sends one approved call from the App's own wallet as the case's identity, and waits until it
 * lands. Used for the steward's open-joining steps, which have no App screen of their own.
 */
async function sendFromApp(qa: QaCase, app: Page, garden: Address, data: Hex) {
  await qa.authorizeWrite(app, garden, {
    requests: [],
    contracts: [garden],
    acceptsCall: (call) => call === data,
  });
  const before = qa.broadcasts.length;
  await app.evaluate(
    async ({ rdns, to, data }) => {
      type Provider = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
      let provider: Provider | undefined;
      const listener = (event: Event) => {
        const detail = (event as CustomEvent).detail as
          | { info?: { rdns?: string }; provider?: Provider }
          | undefined;
        if (detail?.info?.rdns === rdns) provider = detail.provider;
      };
      window.addEventListener("eip6963:announceProvider", listener);
      window.dispatchEvent(new Event("eip6963:requestProvider"));
      window.removeEventListener("eip6963:announceProvider", listener);
      if (!provider) throw new Error("The QA wallet is not in this page");
      const [from] = (await provider.request({ method: "eth_accounts" })) as string[];
      return provider.request({ method: "eth_sendTransaction", params: [{ from, to, data }] });
    },
    { rdns: QA_WALLET_RDNS, to: garden, data }
  );
  expect(qa.broadcasts, "the call was sent once").toHaveLength(before + 1);
  await qa.confirmBroadcasts();
}

/** The test garden's joining rule, and that the applicant is not yet a member. */
async function applicant() {
  const ctx = await context();
  const who = identityAddress("evaluator");
  if (!who) blocked("Needs the QA evaluator, the applicant, in the private settings.");
  const base = { address: ctx.garden, abi: gardenAbi } as const;
  const [open, member] = await Promise.all([
    rpc.readContract({ ...base, functionName: "openJoining" }),
    rpc.readContract({ ...base, functionName: "isGardener", args: [getAddress(who)] }),
  ]);
  if (member) blocked("Needs a QA applicant who is not a member of the test garden.");
  return { ctx, open };
}

/** Opens an open Request by link as the applicant and checks the join card in place of an act. */
async function readAsNonMember(
  qa: QaCase,
  open: boolean,
  ctx: Awaited<ReturnType<typeof context>>
) {
  watchIndexer(qa.browser.context);
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  const id = await openRequestBeforeDue(app, ctx);
  await openPromise(app, ctx, id);
  // The promise reads in full: its title, its status band and its people.
  await expect(app.getByRole("heading").first()).toBeVisible();
  await expect(app.locator('[data-component="CommitmentActionBar"]'), "no act bar").toHaveCount(0);
  const card = app.locator('[data-component="JoinToAct"]');
  await expect(card).toBeVisible({ timeout: 45_000 });
  await expect(card).toHaveAttribute("data-mode", open ? "join" : "request");
  await expect(card).toContainText(`Join ${profile.gardenName} to take this up.`);
  const door = card.getByRole("button", {
    name: open ? "Join Garden" : "Ask to Join",
    exact: true,
  });
  await expect(door).toBeEnabled();
  return { app, id, door };
}

test.describe("Join card preview", () => {
  test.use({ identity: "evaluator" });
  test("QA-JOIN-TO-ACT Open a promise by link as a non-member and read the join card instead of an act", async ({
    qa,
  }) => {
    const { ctx, open } = await applicant();
    await readAsNonMember(qa, open, ctx);
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Opening the test garden for one join", () => {
  test.use({ identity: "steward", writes: true });
  test("PWA-123 The steward opens the test garden to joining for this job's join", async ({
    qa,
  }) => {
    const { garden } = await context();
    const file = foundFile();
    if (existsSync(file)) {
      test
        .info()
        .annotations.push({ type: "open joining", description: "already opened by this job" });
      expect(await readOpenJoining(garden), "the garden is still open from this job").toBe(true);
      return;
    }
    const found = await readOpenJoining(garden);
    writeFileSync(file, JSON.stringify({ garden, openJoining: found }), { mode: 0o600 });
    test.info().annotations.push({ type: "open joining found", description: String(found) });
    if (found) return;
    const app = await signedInApp(qa);
    await sendFromApp(qa, app, garden, setOpenJoining(true));
    expect(await readOpenJoining(garden)).toBe(true);
  });
});

test.describe("Joining from a promise", () => {
  test.use({ identity: "evaluator", writes: true });
  test("PWA-123 A signed-in visitor reads a commitment and is shown how to join, not an act", async ({
    qa,
  }) => {
    const { ctx, open } = await applicant();
    if (!open)
      blocked(
        "The test garden is closed to joining; the steward's step before this one opens it for the job."
      );
    const { app, door } = await readAsNonMember(qa, open, ctx);
    const expected = encodeFunctionData({ abi: gardenAbi, functionName: "joinGarden" });
    await qa.authorizeWrite(app, ctx.garden, {
      requests: [],
      contracts: [ctx.garden],
      acceptsCall: (data) => qa.broadcasts.length === 0 && data === expected,
    });
    await door.click();
    await confirmJoin(app);
    await expect
      .poll(() => qa.broadcasts.length, { message: "the join was sent", timeout: 180_000 })
      .toBe(1);
    await qa.confirmBroadcasts();
    // Without a reload, the card gives way to the act.
    await expect(app.locator('[data-component="JoinToAct"]')).toHaveCount(0, { timeout: 90_000 });
    await expect(actButton(app, "takeUp").or(actButton(app, "askToTakeUp"))).toBeVisible({
      timeout: 90_000,
    });
    expect(qa.broadcasts).toHaveLength(1);
  });
});

test.describe("Closing the test garden again", () => {
  test.use({ identity: "steward", writes: true });
  test("PWA-123 The steward puts the test garden's open joining back to what this job found", async ({
    qa,
  }) => {
    const { garden } = await context();
    const file = foundFile();
    if (!existsSync(file)) blocked("This job did not record the garden's open joining first.");
    const kept = JSON.parse(readFileSync(file, "utf8")) as { garden: string; openJoining: boolean };
    expect(getAddress(kept.garden)).toBe(garden);
    if ((await readOpenJoining(garden)) === kept.openJoining) {
      test.info().annotations.push({ type: "restored", description: "nothing to put back" });
      return;
    }
    const app = await signedInApp(qa);
    await sendFromApp(qa, app, garden, setOpenJoining(kept.openJoining));
    expect(await readOpenJoining(garden), "open joining is back to what the job found").toBe(
      kept.openJoining
    );
    test.info().annotations.push({ type: "restored", description: String(kept.openJoining) });
  });
});

/** The App may ask to confirm the join in a dialog before it sends. */
async function confirmJoin(app: Page) {
  const dialog = app.getByRole("dialog", { name: "Join Garden", exact: true });
  if (await dialog.isVisible({ timeout: 10_000 }).catch(() => false)) {
    await expect(dialog).toContainText(profile.gardenName ?? "");
    await dialog.getByRole("button", { name: "Join", exact: true }).click();
  }
}
