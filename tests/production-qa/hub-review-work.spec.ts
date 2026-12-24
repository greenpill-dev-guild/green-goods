import type { Locator, Page } from "@playwright/test";
import {
  closeRecord,
  field,
  go,
  observeReads,
  results,
  rows,
  settledRows,
  signedInReview,
  stage,
  type Attestation,
} from "./hub-review";
import { blocked, expect, identityAddress, test } from "./qa-test";

const emptyPending = /^(All caught up|Nothing pending in recent work)$/;
async function allPending(hub: Page) {
  await settledRows(hub, emptyPending);
  // Oldest first reads the whole history, including work outside the recent page.
  const sort = hub.getByRole("combobox", { name: "Sort by" });
  await sort.selectOption("oldest");
  await expect(hub).toHaveURL(/[?&]sort=oldest(?:&|$)/);
  await settledRows(hub, emptyPending);
  await expect(
    results(hub).getByText(/older work isn't loaded|statuses could not be read/i)
  ).toHaveCount(0);
  return rows(hub);
}

async function gardenNames(hub: Page) {
  const chip = hub.locator('[data-component="GardenChip"][data-slot="trigger"]');
  if (!(await chip.isVisible()))
    return [await hub.locator('[data-component="GardenChip"][data-slot="root"]').innerText()];
  await chip.click();
  const choices = hub.locator('[data-component="GardenChip"][data-slot="option"]');
  await expect(choices.first()).toBeVisible();
  const labels = await choices.allInnerTexts();
  await hub.keyboard.press("Escape");
  return labels;
}
async function selectGarden(hub: Page, name: string) {
  const chip = hub.locator(
    '[data-component="GardenChip"]:is([data-slot="trigger"],[data-slot="root"])'
  );
  if ((await chip.innerText()).trim() === name.trim()) return;
  await chip.click();
  await hub
    .locator('[data-component="GardenChip"][data-slot="option"]')
    .getByText(name, { exact: true })
    .click();
  await expect(chip).toHaveText(name);
}
async function offsetInQueue(row: Locator) {
  return row.evaluate((e) => {
    let scroll = e.parentElement;
    while (
      scroll &&
      (!/(auto|scroll)/.test(getComputedStyle(scroll).overflowY) ||
        scroll.scrollHeight <= scroll.clientHeight)
    )
      scroll = scroll.parentElement;
    const node = scroll ?? document.scrollingElement!;
    return {
      top: node.scrollTop,
      height: node.clientHeight,
      rowTop: e.getBoundingClientRect().top,
    };
  });
}

test("ADM-031 The fullest queue scrolls, searches, sorts and returns to the same work", async ({
  qa,
}) => {
  const hub = await signedInReview(qa);
  await stage(hub, "/review/work", /^Work\b/);
  await settledRows(hub, emptyPending);
  const names = await gardenNames(hub);
  let fullest = names[0];
  let most = -1;
  for (const name of names) {
    await selectGarden(hub, name);
    const count = await (await allPending(hub)).count();
    if (count > most) {
      most = count;
      fullest = name;
    }
  }
  await selectGarden(hub, fullest);
  const work = await allPending(hub);
  if ((await work.count()) < 2)
    blocked(
      "A steward-accessible garden needs enough pending submissions to scroll beyond one screen and narrow the queue with search."
    );
  const dates = () =>
    work
      .locator("time")
      .evaluateAll((nodes) => nodes.map((e) => Date.parse(e.getAttribute("datetime") ?? "")));
  const oldest = await dates();
  expect(oldest.every(Number.isFinite)).toBe(true);
  expect(oldest).toEqual([...oldest].sort((a, b) => a - b));
  const last = work.last();
  // Traverse the list in visual order. A reflow that moves a later row back
  // up the queue, or a row that cannot be brought into view, breaks the walk.
  let previousTop = 0;
  for (const card of await work.all()) {
    await card.scrollIntoViewIfNeeded();
    await expect(card).toBeInViewport();
    const position = await offsetInQueue(card);
    expect(position.top).toBeGreaterThanOrEqual(previousTop);
    previousTop = position.top;
  }
  const bottom = await offsetInQueue(last);
  if (bottom.top < bottom.height)
    blocked("The fullest pending queue needs more than a screen of scrollable work.");
  const titles = await work.locator("h3").allInnerTexts();
  const term = titles.find(
    (title) =>
      title.trim() && titles.some((other) => !other.toLowerCase().includes(title.toLowerCase()))
  );
  if (!term) blocked("The fullest pending queue needs distinct searchable submission titles.");
  const search = hub.getByRole("textbox", { name: "Search submissions" });
  await search.fill(term);
  const live = results(hub).locator('[aria-live="polite"]');
  await expect(live).toHaveText(/^\d+ results? found$/);
  const count = await work.count();
  expect(count).toBeGreaterThan(0);
  expect(count).toBeLessThan(most);
  await expect(live).toHaveText(count + (count === 1 ? " result found" : " results found"));
  await search.fill("");
  await expect(work).toHaveCount(most);
  await hub.getByRole("combobox", { name: "Sort by" }).selectOption("newest");
  await expect.poll(dates).toEqual([...oldest].reverse());
  await last.scrollIntoViewIfNeeded();
  const before = await offsetInQueue(last);
  const title = await last.locator("h3").innerText();
  await last.click();
  await expect(hub.getByRole("dialog")).toContainText(title);
  await closeRecord(hub);
  await expect(last.locator("h3")).toHaveText(title);
  await expect
    .poll(async () => Math.abs((await offsetInQueue(last)).top - before.top))
    .toBeLessThan(3);
  expect(Math.abs((await offsetInQueue(last)).rowTop - before.rowTop)).toBeLessThan(3);
});

function actionNumber(record: Attestation) {
  const raw = field(record, "actionUID");
  return Number(raw && typeof raw === "object" && "hex" in raw ? raw.hex : raw);
}
async function workHistory(hub: Page) {
  const read = observeReads(hub);
  await stage(hub, "/review/work", /^Work\b/);
  const visible = await allPending(hub);
  if (!(await visible.count())) blocked("The selected QA garden needs pending work.");
  const works = await read<Attestation>("WorkListPage", "attestations", true);
  const decisions = await read<Attestation>("WorkApprovalsForWorks", "attestations");
  const latest = new Map<string, number>();
  for (const record of decisions) {
    const id = String(field(record, "workUID")).toLowerCase();
    latest.set(id, Math.max(latest.get(id) ?? 0, Number(record.timeCreated)));
  }
  const pending = works.filter((record) => !latest.has(record.id.toLowerCase()));
  // Unknown or partially read statuses cannot establish a missing precondition.
  expect(
    pending.length,
    "the complete pending list agrees with the garden's decision records"
  ).toBe(await visible.count());
  return { read, works, pending, latest };
}

test("ADM-107 Own submissions and expired actions explain why review is blocked", async ({
  qa,
}) => {
  const hub = await signedInReview(qa);
  const { read, pending } = await workHistory(hub);
  const actions = await read<{ id: string; endTime: string }>("Actions", "Action");
  const steward = identityAddress("steward")!.toLowerCase();
  const own = pending.find((r) => r.attester.toLowerCase() === steward);
  const expired = pending.find(
    (r) =>
      r.attester.toLowerCase() !== steward &&
      actions.some(
        (a) =>
          Number(a.id.split("-").at(-1)) === actionNumber(r) &&
          Number(a.endTime) > 0 &&
          Number(a.endTime) * 1000 <= Date.now()
      )
  );
  const cases = [
    {
      work: own,
      title: "Independent review required",
      reason: "You submitted this work. Another garden steward must approve or reject it.",
      need: "the steward's own pending submission",
    },
    {
      work: expired,
      title: "Action expired",
      reason: "This action is no longer active, so new approval decisions are blocked.",
      need: "another gardener's pending submission for an expired action",
    },
  ];
  for (const c of cases) {
    if (!c.work) continue;
    await go(hub, "/review/work/" + c.work.id);
    const dialog = hub.getByRole("dialog");
    await expect(dialog.getByText(c.title, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText(c.reason, { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /^(Approve|Reject)$/ })).toHaveCount(0);
  }
  const missing = cases.filter((c) => !c.work).map((c) => c.need);
  if (missing.length) blocked("The selected QA garden needs " + missing.join(" and ") + ".");
});

test("ADM-178 Old pending work and garden health reflect the actual review history", async ({
  qa,
}) => {
  const hub = await signedInReview(qa);
  const { works, pending, latest } = await workHistory(hub);
  const day = 86_400;
  const now = Date.now() / 1000;
  const waiting = pending.filter((r) => now - Number(r.timeCreated) >= 7 * day).length;
  if (!waiting)
    blocked("The selected QA garden needs pending work submitted at least seven days ago.");
  for (const card of await rows(hub).all()) {
    const badge = card.getByText("Pending", { exact: true });
    await expect(badge).toHaveClass(/\bbg-bg-sub\b/);
    await expect(card.locator("time")).toHaveText(/^submitted .+/i);
  }
  const meta = hub
    .locator('[data-component="MetaStrip"]')
    .filter({ hasText: "waiting over a week" });
  await expect(meta).toHaveText(new RegExp("^" + waiting + "\\s*waiting over a week$"));
  await expect(meta.getByText(String(waiting), { exact: true })).toHaveClass(
    /\btext-text-strong\b/
  );
  // How long the middle decision took, in the words the Impact tab uses.
  const medianReview = (records: Attestation[]) => {
    const delays = records
      .flatMap((r) => {
        const reviewed = latest.get(r.id.toLowerCase());
        return reviewed === undefined ? [] : [Math.max(0, reviewed - Number(r.timeCreated)) / day];
      })
      .sort((a, b) => a - b);
    if (!delays.length) return null;
    const median =
      (delays[Math.floor((delays.length - 1) / 2)] + delays[Math.floor(delays.length / 2)]) / 2;
    if (median < 1) return "Under a day";
    const n = Math.round(median > 14 ? median / 7 : median);
    return n + (median > 14 ? " week" : " day") + (n === 1 ? "" : "s");
  };
  await go(hub, "/garden/health");
  const main = hub.getByRole("main");
  await expect(main.getByRole("heading", { name: "What Needs You", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  const recent = [...latest.values()].some((t) => now - t < 7 * day);
  await expect(
    main.getByText(recent ? "Needs attention" : "Critical", { exact: true })
  ).toBeVisible();
  const alert = recent
    ? waiting + (waiting === 1 ? " work has" : " works have") + " waited over a week."
    : "No reviews in 7 days, and " +
      pending.length +
      (pending.length === 1 ? " work is" : " works are") +
      " waiting.";
  await expect(main.getByText(alert, { exact: true })).toBeVisible();
  const duration = medianReview(works);
  if (!duration)
    blocked("The selected garden needs a dated review to verify its median review time.");
  // Impact works out its median from the newest page of 50 works, which may not match the whole history.
  const newest = [...works].sort((a, b) => Number(b.timeCreated) - Number(a.timeCreated));
  if (medianReview(newest.slice(0, 50)) !== duration)
    blocked(
      "The garden's newest 50 works and its whole history give different median review times."
    );
  await go(hub, "/garden/impact");
  await expect(main.getByText("Median Review Time", { exact: true }).locator("..")).toContainText(
    duration
  );
});
