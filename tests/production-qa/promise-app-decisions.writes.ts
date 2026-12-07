import { decodeFunctionData, encodeFunctionData, type Hex } from "viem";
import { type Page } from "@playwright/test";
import { abi, actors, event, landed, pooling, read, steward } from "./qa-request-journey";
import {
  appPage,
  currentRow,
  detail,
  exact,
  fixture,
  inbox,
  metadata,
  type PromiseFixture,
} from "./qa-promise-transition";
import { NOT_YET_FIXTURE } from "./qa-app-promise";
import { UPLOADS } from "./qa-learning-reflection";
import { blocked, expect, profile, test, type QaCase } from "./qa-test";

async function reasoned(
  qa: QaCase,
  app: Page,
  f: PromiseFixture,
  fn: "cancelCommitment" | "raiseDispute",
  reason: string
) {
  await qa.authorizeWrite(app, f.garden, {
    contracts: [pooling],
    requests: UPLOADS,
    acceptsCall: async (call) => {
      const { functionName, args } = decodeFunctionData({ abi, data: call });
      if (functionName !== fn || args?.[0] !== f.id || typeof args[1] !== "string") return false;
      if (encodeFunctionData({ abi, functionName: fn, args: [f.id, args[1]] }) !== call)
        return false;
      const doc = await metadata(app, args[1]);
      return doc.version === 1 && doc.reason === reason;
    },
  });
}
const band = (p: Page) => p.locator('[data-component="CommitmentStatusBand"]');
test.describe("Withdraw before take-up", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-156 Withdraw an own promise and read its exact reason in History", async ({ qa }) => {
    const f = await fixture(
        "PWA-156",
        "Needs a new job-owned, untaken, zero-reward promise created by the gardener."
      ),
      { b } = actors();
    if (f.row.creator !== b || ![1, 2].includes(f.row.state))
      blocked("Needs the gardener's own untaken promise.");
    const app = await appPage(qa);
    await detail(app, f);
    await app.getByRole("button", { name: "Withdraw This", exact: true }).click();
    const sheet = app.getByRole("dialog", { name: /^Withdraw This (Request|Offer)\?/ });
    const send = sheet.getByRole("button", { name: /^Withdraw This (Request|Offer)$/ });
    await expect(send).toHaveAttribute("data-tone", "danger");
    await expect(send).toBeDisabled();
    const reason = "QA withdrawal " + f.title;
    await sheet.getByRole("textbox").fill(reason);
    await reasoned(qa, app, f, "cancelCommitment", reason);
    await send.click();
    const result = await event(await landed(qa, 1), pooling, b, "CommitmentCancelled");
    expect(result).toMatchObject({ commitmentId: f.id, canceller: b });
    expect((await metadata(app, String(result.reasonCID))).reason).toBe(reason);
    expect((await currentRow(f.id)).state).toBe(6);
    await detail(app, f);
    await expect(band(app)).toContainText(/withdrawn/i, { timeout: 90000 });
    await expect(app.getByRole("region", { name: "History", exact: true })).toContainText(reason, {
      timeout: 90000,
    });
    // The pool tab reads its list from the indexer once per page load, so a list read just after
    // the withdraw can still show the promise as live. Each look loads the tab again.
    await expect(async () => {
      await app.goto(new URL("/home/" + f.garden, profile.appOrigin).href);
      await app.getByTestId("tab-pool").click();
      const status = app.getByRole("combobox", { name: "Status", exact: true });
      await expect(
        status.or(app.getByText("No promises yet", { exact: true })).first()
      ).toBeVisible({ timeout: 45000 });
      if (await status.isVisible()) await status.selectOption("live");
      await expect(app.getByRole("button").filter({ hasText: f.title })).toHaveCount(0, {
        timeout: 15000,
      });
    }, "the withdrawn promise leaves the pool's live list").toPass({ timeout: 180_000 });
    await inbox(app, f, "History");
  });
});

test.describe("Dispute authority", () => {
  test.use({ identity: "gardener" });
  test("PWA-157 A gardener outside every permitted role cannot dispute this promise", async ({
    qa,
  }) => {
    const f = await fixture(
        "PWA-157",
        "Needs the ready PWA-157 promise and a garden member outside all dispute roles.",
        NOT_YET_FIXTURE
      ),
      { b } = actors();
    const named = await read("getConfirmers", f.id);
    if (
      f.row.state !== 4 ||
      f.row.creator === b ||
      f.row.counterparty === b ||
      named.includes(b) ||
      (await steward(f.garden, b))
    )
      blocked(
        "Needs a gardener outside the creator, counterparty, named confirmer and steward roles before the dispute."
      );
    const app = await appPage(qa);
    await detail(app, f);
    await expect(band(app)).toBeVisible();
    const open = app.getByRole("button", { name: /^confirm (it was kept|the work|kept)/i });
    if (await open.isVisible()) await open.click();
    await expect(app.getByRole("button", { name: /^not yet$|report a problem/i })).toHaveCount(0);
  });
});
test.describe("Independent App decisions", () => {
  test.use({ identity: "steward", writes: true });
  test("PWA-157 Retain a rejected Not Yet note and show the recorded reason on the disputed promise", async ({
    qa,
  }) => {
    const f = await fixture(
        "PWA-157",
        "Needs a separate ready, zero-reward promise the QA steward may dispute.",
        NOT_YET_FIXTURE
      ),
      { a } = actors();
    if (f.row.state !== 4 || !(await steward(f.garden, a)))
      blocked("Needs a ready promise with the QA signer as an authorized local steward.");
    const app = await appPage(qa);
    await detail(app, f);
    await app.getByRole("button", { name: /^Confirm (It Was Kept|the Work|Kept)/i }).click();
    const sheet = app.getByRole("dialog");
    await sheet.getByRole("button", { name: "Not Yet", exact: true }).click();
    const send = sheet.getByRole("button", { name: "Send to the Stewards", exact: true }),
      note = sheet.getByRole("textbox");
    await expect(send).toBeDisabled();
    const reason = "QA dispute " + f.title;
    await note.fill(reason);
    await reasoned(qa, app, f, "raiseDispute", reason);
    // Refuse every attempt until the first failure is observed. Retry explicitly releases the QA wallet.
    await app.evaluate(() => {
      const wallet = window as unknown as {
        __greenGoodsQaWalletSend: (m: string, p: unknown) => Promise<unknown>;
        __qaRetryDispute?: boolean;
      };
      const send = wallet.__greenGoodsQaWalletSend;
      if (typeof send !== "function") throw Error("Missing controlled QA wallet");
      wallet.__greenGoodsQaWalletSend = async (m, p) =>
        m.toLowerCase() === "eth_sendtransaction" && !wallet.__qaRetryDispute
          ? { ok: false, code: 4001, message: "User rejected the transaction" }
          : send(m, p);
    });
    await send.click();
    await expect(sheet).toContainText("Your note is kept on this device.", { timeout: 90000 });
    await expect(note).toHaveValue(reason);
    expect(qa.broadcasts).toHaveLength(0);
    expect((await currentRow(f.id)).state).toBe(4);
    await app.evaluate(() => {
      (window as unknown as { __qaRetryDispute: boolean }).__qaRetryDispute = true;
    });
    await send.click();
    const result = await event(await landed(qa, 1), pooling, a, "CommitmentDisputed");
    expect(result).toMatchObject({ commitmentId: f.id, raiser: a, previousState: 4 });
    expect((await metadata(app, String(result.reasonCID))).reason).toBe(reason);
    expect((await currentRow(f.id)).state).toBe(8);
    await detail(app, f);
    await expect(band(app)).toContainText(/stewards.*review|disputed|under review/i, {
      timeout: 90000,
    });
    // The immutable CID proves what was recorded. The separate UI assertion must also succeed.
    await expect(app.getByText(reason, { exact: false }).first()).toBeVisible({ timeout: 45000 });
  });
  test("PWA-159 Confirm the identified promise and observe its saved and kept states", async ({
    qa,
  }) => {
    const f = await fixture(
        "PWA-159",
        "Needs a job-owned zero-reward promise ready for the QA steward's final ordinary confirmation."
      ),
      { a } = actors();
    if (
      f.row.state !== 4 ||
      f.row.confirmationCount + 1 !== f.row.confirmationThreshold ||
      (await read("isContributor", f.id, a))
    )
      blocked("Needs an independent QA steward eligible for the final vote.");
    const named = await read("getConfirmers", f.id);
    if (named.length && !named.includes(a)) blocked("Needs the QA confirmer in the named group.");
    if (!named.length && f.row.direction === 1 && f.row.creator !== a)
      blocked("Needs the QA steward to be the requesting creator or named confirmer.");
    const app = await appPage(qa);
    await inbox(
      app,
      f,
      f.row.direction === 0 && f.row.counterpartyKind === 0 ? "To confirm" : "Live"
    );
    await expect(app.getByRole("heading", { name: f.title, exact: true })).toBeVisible();
    await app.getByRole("button", { name: /^confirm (it was kept|the work|kept)/i }).click();
    const sheet = app.getByRole("dialog");
    await expect(sheet).toContainText(
      f.row.confirmationCount + " of " + f.row.confirmationThreshold
    );
    await expect(sheet).toContainText(/proof|evidence|work/i);
    await exact(qa, app, f, "confirmFulfillment", []);
    // Observe short-lived transitions without delaying any wallet operation.
    const saved = sheet
      .getByText("Confirmation saved", { exact: true })
      .waitFor({ timeout: 90000 });
    const observed = saved.then(
      () => true,
      () => false
    );
    await sheet.getByRole("button", { name: /^confirm/i }).click();
    const hash = (await landed(qa, 1)) as Hex;
    expect(await event(hash, pooling, a, "CommitmentFulfilled")).toMatchObject({
      commitmentId: f.id,
      confirmer: a,
      confirmationPath: 0,
    });
    expect(await observed).toBe(true);
    await expect(sheet).toContainText("Promise kept", { timeout: 90000 });
    await sheet.getByRole("button", { name: "Done", exact: true }).click();
    await detail(app, f);
    await expect(band(app)).toContainText(/kept/i);
  });
});
