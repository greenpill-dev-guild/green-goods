// ADM-189: a garden action whose Work window closes while the steward seeds promises in the Hub.
// Nothing is sent: the case prepares two rows that name the action while it is open, lets it
// close, and reads what the seed flow then offers. With GREEN_GOODS_QA_INJECT=1 the action comes
// from qa-scenarios-hub-garden.ts; without it the case needs a real action that closes this soon.
import { deployedIndexer, query } from "./qa-indexer";
import { context } from "./qa-local-commitment";
import { blocked, expect, profile, signInHub, skipTermsNotice, test } from "./qa-test";

test.use({ identity: "steward" });

type ActionWindow = { id: string; title: string; startTime: string; endTime: string };

/** The Hub's own action list (packages/shared/src/modules/data/greengoods.ts, getActions). */
const ACTIONS = `query QaClosingActions {
  Action(where: {chainId: {_eq: 42161}}, order_by: {createdAt: desc}, limit: 100) { id title startTime endTime }
}`;

/** How soon an action must close for this preview to watch it happen. */
const CLOSING_WITHIN_SECONDS = 10 * 60;

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("ADM-189 An action that closes mid-seed keeps its rows from being created, and the unsent row stays editable", async ({
  qa,
}) => {
  // The case waits for the window to close, up to CLOSE_AFTER_SECONDS in the scenario.
  test.setTimeout(240_000);
  const ctx = await context();
  if (!ctx.canSeed) blocked("Needs a steward of the local QA garden.");
  const hub = await qa.openHub();
  await signInHub(hub);
  await hub.goto(new URL("/garden/pool/seed?gardenId=" + ctx.garden, profile.hubOrigin).href);
  await skipTermsNotice(hub);
  await expect(hub.getByRole("dialog").filter({ has: hub.getByLabel(/^title/i) })).toBeVisible({
    timeout: 45_000,
  });
  const form = hub.getByRole("dialog", { name: /seed promises/i });

  const { Action: actions } = await query<{ Action: ActionWindow[] }>(
    hub,
    await deployedIndexer(hub),
    ACTIONS,
    {}
  );
  const now = Date.now() / 1000;
  const isOpen = (action: ActionWindow) =>
    Number(action.startTime) <= now && now <= Number(action.endTime);
  const action = actions.find(
    (candidate) => isOpen(candidate) && Number(candidate.endTime) - now <= CLOSING_WITHIN_SECONDS
  );
  if (!action) blocked("Needs a garden action whose Work window ends during the preview.");
  const other = actions.find(
    (candidate) =>
      candidate !== action && isOpen(candidate) && Number(candidate.endTime) > now + 3600
  );
  if (!other) blocked("Needs a second open action for a row that stays valid.");
  const uid = action.id.replace(/^42161-/, "");
  const otherUid = other.id.replace(/^42161-/, "");
  // hasActionEnded: the window's last millisecond is endTime itself.
  const closesAt = Number(action.endTime) * 1000 + 1;
  const closedNote = new RegExp(
    `${literal(action.title.trim())} has closed and can.t take work any more`,
    "i"
  );

  const next = form.getByRole("button", { name: "Next", exact: true });
  const title = form.getByLabel(/^title/i);
  const chooser = form.getByLabel("Action", { exact: true });
  const closing = chooser.first().locator(`option[value="${uid}"]`);
  const review = form.getByTestId("seed-review");
  const first = "SYNTHETIC QA ONLY - ADM-189 first row";
  const second = "SYNTHETIC QA ONLY - ADM-189 second row";

  // The first row names the action while it is open.
  await form.getByLabel(/what does this (?:promise|commitment) tie to/i).selectOption("0");
  await form.getByRole("radio", { name: /garden work/i }).click();
  await form.getByRole("radio", { name: /the pool (?:asks|requests)/i }).click();
  await next.click();
  await expect(title).toBeVisible();
  await title.fill(first);
  await next.click();
  // The Unit starts empty and must be named before How Much lets the row on.
  await form.getByLabel(/^unit/i).fill("hours");
  await form.getByLabel(/^amount/i).fill("1");
  await form.getByRole("button", { name: "Add Action" }).click();
  await expect(
    closing,
    "the chooser offers the action while its window is open (if not, the scenario's window closed before the row was ready)"
  ).toBeEnabled();
  await chooser.first().selectOption(uid);
  await next.click();
  await form.getByRole("radio", { name: /^open\b/i }).click();
  await form.getByLabel(/^add a confirmer/i).fill(ctx.creator);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(form.getByRole("button", { name: /^remove /i })).toHaveCount(1);
  await next.click();
  await expect(review).toContainText(first);
  await expect(review).toContainText(new RegExp(`${literal(action.title.trim())} × 1`, "i"));

  // The first row goes to the tray; the second starts from its answers.
  await form.getByRole("button", { name: "Add Another Like This", exact: true }).click();
  await expect(title).toHaveValue(first);
  await title.fill(second);
  await next.click();
  await expect(chooser.first()).toHaveValue(uid);
  await next.click();
  await next.click();
  await expect(review).toContainText(second);
  const tray = form.getByTestId("seed-tray");
  await expect(tray).toContainText(first);
  const create = form.getByRole("button", { name: "Create 2 Promises", exact: true });
  expect(
    Date.now(),
    "both rows were ready before the action closed (the scenario's window is too short otherwise)"
  ).toBeLessThan(closesAt - 2_000);
  await expect(create, "both rows may be created while the action is open").toBeEnabled();

  // Once the window closes, creating stops for every row and says why.
  await expect(create, "Create is withdrawn when the action closes").toBeDisabled({
    timeout: Math.max(closesAt - Date.now(), 0) + 15_000,
  });
  await expect(form.getByTestId("seed-prompt-count")).toContainText(closedNote);

  // The row in hand still names the closed action, which no new choice offers.
  await form.getByRole("button", { name: "Edit How Much", exact: true }).click();
  await expect(chooser.first()).toHaveValue(uid);
  await expect(closing, "a chosen closed action stays named but cannot be chosen").toBeDisabled();
  await expect(form.getByRole("alert").filter({ hasText: closedNote })).toBeVisible();
  await form.getByRole("button", { name: "Add Action" }).click();
  await expect(chooser).toHaveCount(2);
  await expect(chooser.nth(1).locator(`option[value="${uid}"]`)).toHaveCount(0);
  await next.click();
  await expect(
    form.getByLabel(/^amount/i),
    "Next waits while a closed action is chosen"
  ).toBeVisible();

  // Swapping in an open action makes the row in hand valid; the tray row still holds creating back.
  await chooser.nth(1).selectOption(otherUid);
  await form.getByRole("button", { name: "Remove", exact: true }).first().click();
  await expect(chooser).toHaveCount(1);
  await expect(chooser.first()).toHaveValue(otherUid);
  await expect(form.getByRole("alert").filter({ hasText: closedNote })).toHaveCount(0);
  await next.click();
  await next.click();
  await expect(review).toContainText(new RegExp(`${literal(other.title.trim())} × 1`, "i"));
  await expect(create, "the closed tray row is never created").toBeDisabled();
  await expect(form.getByTestId("seed-prompt-count")).toContainText(closedNote);

  // The unsent row stays editable: it opens with its answers, and its closed action can be reached.
  await tray.getByRole("button", { name: `Edit ${first}`, exact: true }).click();
  await expect(title).toHaveValue(first);
  await next.click();
  await expect(
    form.getByRole("alert").filter({ hasText: closedNote }),
    "Next from the edited row reaches its closed action"
  ).toBeVisible({ timeout: 10_000 });
  await expect(chooser.first()).toHaveValue(uid);
  expect(qa.broadcasts).toEqual([]);
});
