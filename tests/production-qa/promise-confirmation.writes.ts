import { getAddress, type Address } from "viem";
import { actors, event, hashes, pooling, read, steward } from "./qa-request-journey";
import {
  appPage,
  currentRow,
  detail,
  exact,
  fixture,
  hubPage,
  inbox,
  oneEvent,
  type PromiseFixture,
} from "./qa-promise-transition";
import { exactRole, grantQaRole, revokeQaRole } from "./qa-membership";
import { blocked, expect, identityAddress, profile, test, type QaCase } from "./qa-test";

function eligible(f: PromiseFixture, state: number, need: string) {
  if (f.row.state !== state) blocked(need);
}
async function confirmFromHub(qa: QaCase, id: "ADM-145" | "ADM-200") {
  const f = await fixture(
    id,
    "Needs a distinct current-job zero-reward local promise in the steward's ordinary confirmation queue."
  );
  eligible(f, 4, "Needs an independently delivered promise ready for ordinary confirmation.");
  const actor = actors().a;
  if (await read("isContributor", f.id, actor))
    blocked("The steward must be outside the frozen team.");
  if (id === "ADM-200" && f.row.confirmationCount + 1 !== f.row.confirmationThreshold)
    blocked("Needs a final confirmation owed specifically by the QA steward.");
  const hub = await hubPage(qa, "/review/confirm?gardenId=" + f.garden);
  const row = hub.getByTestId("review-confirm-" + f.id);
  await expect(row).toContainText(f.title, { timeout: 90000 });
  if (id === "ADM-200") {
    await expect(row).toContainText(/yours to confirm/i);
    const tab = hub
      .getByRole("link", { name: /^confirm.*[1-9]/i })
      .or(hub.getByRole("tab", { name: /^confirm.*[1-9]/i }));
    await expect(tab.first()).toBeVisible();
  }
  await row.getByRole("button", { name: /^Confirm Kept/ }).click();
  const review = hub
    .getByRole("dialog", { name: "Confirm This Promise Kept" })
    .or(hub.getByRole("alertdialog", { name: "Confirm This Promise Kept" }));
  await expect(review).toContainText(f.title);
  await expect(review).toContainText(profile.gardenName!);
  await expect(review).toContainText("Kept by");
  const next = f.row.confirmationCount + 1,
    final = next >= f.row.confirmationThreshold;
  await expect(review).toContainText(
    final
      ? /closes.*kept.*cannot be undone/i
      : new RegExp("confirmation " + next + " of the " + f.row.confirmationThreshold + " needed")
  );
  await exact(qa, hub, f, "confirmFulfillment", []);
  await review.getByRole("button", { name: "Confirm Kept", exact: true }).click();
  await oneEvent(qa, "ConfirmationRecorded", {
    commitmentId: f.id,
    confirmer: actor,
    confirmationCount: next,
    threshold: f.row.confirmationThreshold,
  });
  expect(await currentRow(f.id)).toMatchObject({ state: final ? 5 : 4, confirmationCount: next });
  // The queue drops the row once the index has the confirmation, which can lag it: reload until then.
  await expect(async () => {
    await hub.reload();
    await expect(
      hub
        .getByTestId("review-confirm-queue")
        .or(hub.getByText("Nothing to confirm", { exact: true }))
        .first()
    ).toBeVisible({ timeout: 30_000 });
    await expect(row).toHaveCount(0, { timeout: 10_000 });
  }).toPass({ timeout: 300_000, intervals: [10_000] });
  if (!final) {
    // This signer no longer has an action in Review. The canonical receipt and current
    // count above prove progress. The inspector shows that exact confirmation after reload.
    await hub.goto(
      new URL("/garden/pool/" + f.id + "?gardenId=" + f.garden, profile.hubOrigin).href
    );
    const panel = hub.locator('[data-component="CommitmentDialogPanel"]');
    await expect(panel).toContainText(f.title, { timeout: 90000 });
    await expect(panel).toHaveAttribute("data-state", "ready_for_confirmation");
    const timeline = panel.getByRole("region", { name: "Timeline" });
    const receipt = timeline.locator(
      '[data-event-id^="42161-' + qa.broadcasts[0].toLowerCase() + '-"]'
    );
    await expect(receipt.getByText("Confirmation recorded", { exact: true })).toBeVisible({
      timeout: 90000,
    });
  }
}
async function appConfirmation(qa: QaCase, prior: number) {
  const caseId = "PWA-118";
  const f = await fixture(
    caseId,
    "Needs a separate ready local promise with two named independent confirmers, the steward and evaluator, and threshold two."
  );
  eligible(f, 4, "Needs the designated promise ready for confirmation.");
  const actor = getAddress(identityAddress(qa.identity)!);
  if (await read("isContributor", f.id, actor))
    blocked("The named confirmer must be outside the frozen team.");
  {
    const named = await read("getConfirmers", f.id),
      second = identityAddress("evaluator");
    if (
      !second ||
      getAddress(second) === actors().a ||
      named.length !== 2 ||
      ![actors().a, getAddress(second)].every((x) => named.includes(x)) ||
      f.row.confirmationThreshold !== 2
    )
      blocked(
        "Needs an independent steward and evaluator named on this promise with threshold two."
      );
    if (prior === 1) {
      const records = hashes(caseId, f.garden, actors().a);
      if (records.length !== 1) blocked("Needs the first named confirmer's receipt from this job.");
      expect(await event(records[0], pooling, actors().a, "ConfirmationRecorded")).toMatchObject({
        commitmentId: f.id,
        confirmationCount: 1,
        threshold: 2,
      });
    }
  }
  const count = f.row.confirmationCount,
    threshold = f.row.confirmationThreshold;
  if (count !== prior) blocked("Needs the expected outstanding confirmation on this job's record.");
  const app = await appPage(qa);
  await inbox(
    app,
    f,
    f.row.direction === 0 && f.row.counterpartyKind === 0 ? "To confirm" : "Live"
  );
  await app.getByRole("button", { name: /^confirm (it was kept|the work|kept)/i }).click();
  const sheet = app.getByRole("dialog");
  await expect(sheet).toContainText(count + " of " + threshold);
  await expect(sheet).toContainText("Any 2 of the named people may confirm");
  await exact(qa, app, f, "confirmFulfillment", []);
  await sheet.getByRole("button", { name: /^confirm/i }).click();

  await oneEvent(qa, "ConfirmationRecorded", {
    commitmentId: f.id,
    confirmer: actor,
    confirmationCount: count + 1,
    threshold,
  });
  const final = count + 1 === threshold;
  expect(await currentRow(f.id)).toMatchObject({
    state: final ? 5 : 4,
    confirmationCount: count + 1,
  });
  if (final)
    await expect(sheet.locator('[data-component="ConfirmSheetKept"]')).toBeVisible({
      timeout: 90000,
    });
  await detail(app, f);
  await expect(app.locator('[data-component="CommitmentStatusBand"]')).toContainText(
    final ? /kept/i : /confirm/i
  );
}
async function ordinaryObserver(f: PromiseFixture, caseId: "PWA-088" | "ADM-075", sender: Address) {
  const account = identityAddress(caseId === "ADM-075" ? "evaluator" : "steward");
  if (!account)
    blocked("Needs a configured second QA account to read the ordinary confirmer's queue.");
  const viewer = getAddress(account);
  if (viewer === sender || (await read("isContributor", f.id, viewer)))
    blocked(
      "Needs a confirmer distinct from the submitting lead and outside the contributor team."
    );
  const named = await read("getConfirmers", f.id);
  const gardenConfirms =
    named.length === 0 && f.row.direction === 0 && f.row.counterpartyKind === 0;
  const eligible = named.length
    ? named.includes(viewer)
    : gardenConfirms
      ? viewer !== f.row.counterparty && (await steward(f.row.counterparty, viewer))
      : viewer === (f.row.direction === 0 ? f.row.counterparty : f.row.creator);
  if (!eligible)
    blocked(
      "Needs the second QA account to be a named ordinary confirmer or the eligible default confirmer for this promise."
    );
  return { gardenConfirms, confirmingGarden: gardenConfirms ? f.row.counterparty : f.garden };
}
async function send(qa: QaCase, caseId: "PWA-088" | "ADM-075") {
  const f = await fixture(
    caseId,
    "Needs a dedicated accepted local promise with evidence, a provider who can submit it and a separate confirmer."
  );
  eligible(f, 3, "Needs an accepted promise with evidence that still requires submission.");
  const sender = getAddress(identityAddress(qa.identity)!);
  if (f.row.leadProvider !== sender || !f.row.evidenceCount)
    blocked("Needs the signed-in lead provider and recorded evidence.");
  await ordinaryObserver(f, caseId, sender);
  const hubMode = caseId === "ADM-075";
  const page = hubMode
    ? await hubPage(qa, "/garden/pool/" + f.id + "?gardenId=" + f.garden)
    : await appPage(qa);
  if (hubMode)
    await expect(
      page.getByRole("dialog").filter({ has: page.getByTestId("commitment-acts") })
    ).toContainText(f.title);
  else await detail(page, f);
  const button = page.getByRole("button", { name: "Send for Confirmation", exact: true });
  await expect(button).toBeEnabled();
  await exact(qa, page, f, "submitForConfirmation", []);
  await button.click();
  await oneEvent(qa, "CommitmentReadyForConfirmation", { commitmentId: f.id, overridden: false });
  expect((await currentRow(f.id)).state).toBe(4);
  if (hubMode)
    await expect(page.getByRole("region", { name: "Timeline" })).toContainText(
      /ready for confirmation|sent for confirmation/i,
      { timeout: 90000 }
    );
  else
    await expect(page.locator('[data-component="CommitmentStatusBand"]')).toContainText(
      /confirms it next|waiting to be confirmed/i,
      { timeout: 90000 }
    );
}
async function queueAfterSend(qa: QaCase, caseId: "PWA-088" | "ADM-075") {
  const f = await fixture(
    caseId,
    "Needs this job's submitted promise to inspect the confirmer's queue."
  );
  const signer = getAddress(identityAddress(caseId === "ADM-075" ? "steward" : "gardener")!);
  const records = hashes(caseId, f.garden, signer);
  if (records.length !== 1) blocked("Needs the provider's submission receipt from this job.");
  expect(await event(records[0], pooling, signer, "CommitmentReadyForConfirmation")).toMatchObject({
    commitmentId: f.id,
  });
  eligible(f, 4, "Needs the submitted promise still awaiting confirmation.");
  const { gardenConfirms, confirmingGarden } = await ordinaryObserver(f, caseId, signer);
  if (caseId === "ADM-075") {
    // The evaluator reaches the Hub only with the QA garden role QA-EVALUATOR-GRANT gives it.
    if (!(await exactRole(getAddress(identityAddress("evaluator")!), "isEvaluatorOf")))
      blocked(
        "The evaluator has no Hub access to the QA garden. Run QA-EVALUATOR-GRANT before this step in the same job."
      );
    const path = "/review/confirm?gardenId=" + confirmingGarden;
    const hub = await hubPage(qa, path);
    const row = hub.getByTestId("review-confirm-" + f.id);
    // The evaluator's Hub opens the garden once QA-EVALUATOR-GRANT's role reads back, which can lag.
    await expect(async () => {
      await hub.goto(new URL(path, profile.hubOrigin).href);
      await expect(row).toContainText(f.title, { timeout: 30_000 });
    }).toPass({ timeout: 240_000, intervals: [10_000] });
    await expect(row.getByText(/^(Ready to confirm|Yours to confirm)$/)).toBeVisible();
    await expect(row.getByRole("button", { name: /^Confirm Kept/ })).toBeEnabled();
  } else {
    const app = await appPage(qa);
    await inbox(app, f, gardenConfirms ? "To confirm" : "Live");
    await expect(
      app.getByRole("button", { name: /^Confirm (It Was Kept|the Work|Kept)/i })
    ).toBeEnabled();
  }
}
// ADM-075's second step reads the confirmer's queue as the evaluator, who has no Hub access of its
// own. QA-EVALUATOR-GRANT gives it the QA garden's Evaluator role just before that step, and
// QA-EVALUATOR-REVOKE removes the role just after, so the evaluator is a non-member again (ADM-055
// and PWA-054 need it so). Both are cases, not fixture steps, so they run in file order around the
// step. Only the designated QA garden is touched (qa-membership.ts).
function evaluator() {
  const configured = identityAddress("evaluator");
  if (!configured) return blocked("The private QA settings name no evaluator address.");
  return getAddress(configured);
}

test.describe("Steward confirmation queue", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-145 Review a promise and confirm it from the Hub queue", async ({ qa }) =>
    confirmFromHub(qa, "ADM-145"));
  test("ADM-200 Confirm the promise counted as yours in the Hub queue", async ({ qa }) =>
    confirmFromHub(qa, "ADM-200"));
  test("PWA-118 First named confirmer leaves the promise waiting for the second", async ({ qa }) =>
    appConfirmation(qa, 0));
  test("ADM-075 Lead steward sends a promise for confirmation from the inspector", async ({ qa }) =>
    send(qa, "ADM-075"));
});
test.describe("Provider and second confirmer", () => {
  test.describe("Gardener", () => {
    test.use({ identity: "gardener", writes: true });
    test("PWA-088 Lead gardener sends a promise with evidence for confirmation", async ({ qa }) =>
      send(qa, "PWA-088"));
  });
  test.describe("Independent evaluator", () => {
    test.use({ identity: "evaluator", writes: true });
    test("PWA-118 Second named confirmer completes the same promise", async ({ qa }) =>
      appConfirmation(qa, 1));
  });
});
test.describe("Evaluator's Hub access for ADM-075", () => {
  test.use({ identity: "steward", writes: true });
  test("QA-EVALUATOR-GRANT Give the evaluator the QA garden's Evaluator role for ADM-075's read", async ({
    qa,
  }) => grantQaRole(qa, evaluator(), "evaluator", "write"));
});
test.describe("Hub confirmation inbox after provider submission", () => {
  test.use({ identity: "evaluator" });
  test("ADM-075 Independent confirmer finds the submitted promise in the Hub", async ({ qa }) =>
    queueAfterSend(qa, "ADM-075"));
});
test.describe("Evaluator back to a non-member", () => {
  test.use({ identity: "steward", writes: true });
  test("QA-EVALUATOR-REVOKE Remove the Evaluator role QA-EVALUATOR-GRANT gave", async ({ qa }) =>
    revokeQaRole(qa, evaluator(), "evaluator", "QA-EVALUATOR-GRANT"));
});
test.describe("App confirmation inbox after provider submission", () => {
  test.use({ identity: "steward" });
  test("PWA-088 Independent confirmer finds the provider's submitted promise in the App", async ({
    qa,
  }) => queueAfterSend(qa, "PWA-088"));
});

test.describe("Read-only confirmation discovery", () => {
  test.use({ identity: "steward" });
  test("QA-PREVIEW-EVALUATOR-GRANT Stage the evaluator's Evaluator role to Add 1 Evaluator and send nothing", async ({
    qa,
  }) => grantQaRole(qa, evaluator(), "evaluator", "preview"));
  test("QA-PROMISE-QUEUE Inspect the designated garden's confirmation queue", async ({ qa }) => {
    const { garden } = actors();
    const hub = await hubPage(qa, "/review/confirm?gardenId=" + garden);
    const queue = hub.getByTestId("review-confirm-queue"),
      empty = hub.getByText("Nothing to confirm", { exact: true });
    const missing = hub.getByRole("heading", { name: "Page not found", exact: true });
    await expect(queue.or(empty).or(missing).first()).toBeVisible({ timeout: 45000 });
    if (await missing.isVisible())
      blocked("This Hub release predates the confirmation review route.");
    await expect(queue.or(empty).first()).toBeVisible({ timeout: 45000 });
    if (await queue.isVisible()) await expect(queue.getByRole("listitem").first()).toBeVisible();
    else blocked("Needs an eligible ready promise in this garden's review queue.");
  });
});
