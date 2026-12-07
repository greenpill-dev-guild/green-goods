import { getAddress } from "viem";
import { actors, read, root, steward } from "./qa-request-journey";
import { currentRow, exact, fixture, hubPage, oneEvent } from "./qa-promise-transition";
import { blocked, expect, identityAddress, test, type QaCase } from "./qa-test";

/**
 * Who confirms: ADM-213's garden fallback is the QA steward; ADM-214's Green Goods team fallback is
 * the QA evaluator, a protocol (root) garden steward for the run and no steward of the QA garden.
 */
function signerFor(caseId: "ADM-213" | "ADM-214") {
  if (caseId === "ADM-213") return actors().a;
  const evaluator = identityAddress("evaluator");
  if (!evaluator) return blocked("Needs the QA evaluator's address in the private settings.");
  return getAddress(evaluator);
}

async function fallback(qa: QaCase, caseId: "ADM-213" | "ADM-214") {
  const team = caseId === "ADM-214",
    label = team ? "Confirm for Green Goods Team" : "Confirm as Garden Fallback";
  const need = team
    ? "Needs a job-owned, zero-reward local promise ready for confirmation, with ordinary confirmation unreachable and protocol fallback enabled. The signer must be a protocol steward outside the local steward and contributor roles."
    : "Needs a job-owned, zero-reward local promise ready for confirmation with ordinary confirmation unreachable and a local steward outside the frozen team.";
  const f = await fixture(caseId, need),
    a = signerFor(caseId);
  if (
    f.row.state !== 4 ||
    (await read("getPool", f.row.poolId)).state !== 3 ||
    (await read("isContributor", f.id, a))
  )
    blocked(need);
  const local = await steward(f.garden, a);
  if (team ? local || !f.row.protocolFallbackEnabled || !(await steward(root, a)) : !local)
    blocked(need);
  const named = await read("getConfirmers", f.id);
  if (named.length) {
    const excluded = await Promise.all(named.map((who) => read("isContributor", f.id, who)));
    if (excluded.filter((value) => !value).length >= f.row.confirmationThreshold) blocked(need);
  } else {
    if (f.row.direction !== 1 && f.row.counterpartyKind === 0) blocked(need);
    if (
      !(await read(
        "isContributor",
        f.id,
        f.row.direction === 1 ? f.row.creator : f.row.counterparty
      ))
    )
      blocked(need);
  }
  const path = "/garden/pool/" + f.id + "?gardenId=" + f.garden;
  const hub = await hubPage(qa, team ? "/community/coordination?gardenId=" + f.garden : path);
  if (team) {
    const row = hub
      .getByTestId("review-confirm-" + f.id)
      .or(hub.getByTestId("hub-confirm-" + f.id));
    await expect(hub.getByText("Protocol Confirmations", { exact: true }).first()).toBeVisible();
    await expect(row).toContainText(f.title, { timeout: 90000 });
    await row.getByRole("button", { name: /^Confirm Kept/ }).click();
  }
  const facts = hub.getByRole("region", { name: "Facts", exact: true });
  await expect(hub.getByText(f.title, { exact: true }).first()).toBeVisible({ timeout: 90000 });
  await expect(
    hub
      .getByText(/ordinary confirmation unreachable|nobody on the ordinary path can still confirm/i)
      .first()
  ).toBeVisible();
  await hub.getByRole("button", { name: new RegExp("^" + label) }).click();
  const dialog = hub
    .getByRole("dialog", { name: label, exact: true })
    .or(hub.getByRole("alertdialog", { name: label, exact: true }));
  await expect(dialog).toContainText(
    team ? /protocol garden.s authority/i : /this garden.s steward authority/i
  );
  await expect(dialog).toContainText(
    team ? /module ownership alone grants nothing/i : /every frozen team address is blocked/i
  );
  const confirm = dialog.getByRole("button", { name: label, exact: true });
  await expect(confirm).toBeDisabled();
  const reason =
    "Synthetic QA " +
    caseId +
    " " +
    f.title.split(" ").at(-1) +
    " verified ordinary confirmation unreachable";
  await dialog.getByRole("textbox").fill(reason);
  await expect(confirm).toBeEnabled();
  await exact(qa, hub, f, "confirmFulfillmentAsFallback", [reason]);
  await confirm.click();
  await oneEvent(qa, "CommitmentFulfilled", {
    commitmentId: f.id,
    confirmer: a,
    confirmationPath: team ? 2 : 1,
    reason,
  });
  expect((await currentRow(f.id)).state).toBe(5);
  await hub.goto(new URL(path, hub.url()).href);
  await expect(facts).toBeVisible({ timeout: 90000 });
  await expect(hub.getByText("Kept", { exact: true }).first()).toBeVisible();
  await expect(facts.getByText("Confirmed by", { exact: true })).toBeVisible();
  await expect(
    facts.getByText(team ? "Green Goods team (fallback)" : "your garden steward (fallback)", {
      exact: true,
    })
  ).toBeVisible();
  await expect(facts.getByText("Fallback reason", { exact: true })).toBeVisible();
  await expect(facts.getByText(reason, { exact: true })).toBeVisible();
}
test.describe("Fallback confirmation authority and reason", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-213 The garden steward confirms an unreachable local promise and Facts preserves the reason", async ({
    qa,
  }) => fallback(qa, "ADM-213"));
});
test.describe("Green Goods team fallback", () => {
  test.use({ identity: "evaluator", writes: true });
  test("ADM-214 A protocol-only steward confirms an opted-in garden promise and Facts preserves the reason", async ({
    qa,
  }) => fallback(qa, "ADM-214"));
});
