import type { Locator, Page } from "@playwright/test";
import {
  blocked,
  expect,
  profile,
  type QaCase,
  signInHub,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

test.use({ identity: "steward" });
const offlineNote = "Needs a connection. Pool changes are sent right away, not queued.";
const statusCard = (hub: Page) => hub.locator('[data-component="PoolStatusCard"]');
const stages =
  /^(?:Not taking promises yet|Taking promises|Open, no season running|Set up, no season yet|Paused|Closed|Archived)$/;

async function openPool(qa: QaCase) {
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  const url = new URL("/garden/pool", hub.url());
  if (!profile.gardenAddress) blocked("Needs a selected QA garden managed by the steward.");
  url.searchParams.set("gardenId", profile.gardenAddress);
  await hub.goto(url.href);
  const stage = statusCard(hub).getByText(stages);
  const unregistered = hub.getByText("This garden has no commitment pool", { exact: true });
  const reader = hub.locator('[data-component="GardenPoolReaderView"]');
  await expect(stage.or(unregistered).or(reader).first()).toBeVisible({ timeout: 45_000 });
  if (await reader.isVisible()) blocked("Needs management access to the selected QA garden.");
  if (await unregistered.isVisible())
    blocked("Needs an existing registered pool in the selected QA garden.");
  return hub;
}

async function readyForSetup(qa: QaCase) {
  const hub = await openPool(qa);
  if ((await statusCard(hub).getByText(stages).innerText()) !== "Not taking promises yet")
    blocked(
      "Needs an existing registered pool in NotReady state in a garden this steward manages."
    );
  const card = hub.locator('[data-component="PoolNotReadyCard"]');
  const setup = card.getByRole("button", { name: "Set Up Promises", exact: true });
  await expect(setup).toBeEnabled();
  return { hub, card, setup };
}

async function splitStep(hub: Page, setup: Locator) {
  await setup.click();
  const dialog = hub.getByRole("dialog", { name: "Set Up Promises", exact: true });
  const next = dialog.getByRole("button", { name: "Next", exact: true });
  await dialog
    .getByLabel("What this pool is for", { exact: true })
    .fill("A local review of the setup form");
  await dialog
    .getByLabel("How many promises one person can hold at once", { exact: true })
    .fill("24");
  await next.click();
  await dialog.getByLabel("Name", { exact: true }).fill("Local QA season");
  await next.click();
  await expect(dialog.getByLabel("Gardeners", { exact: true })).toBeVisible();
  return dialog;
}

async function discard(hub: Page, dialog: Locator) {
  await hub.keyboard.press("Escape");
  await expect(hub.getByRole("heading", { name: "Discard Changes?", exact: true })).toBeVisible();
  await hub.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(dialog).toBeHidden();
}

test("ADM-162 Pool setup explains why it waits while offline and recovers online", async ({
  qa,
}) => {
  const { hub, card, setup } = await readyForSetup(qa);
  const note = card.getByText(offlineNote, { exact: true });
  await hub.context().setOffline(true);
  try {
    await expect(setup).toBeDisabled();
    await expect(note).toBeVisible();
  } finally {
    await hub.context().setOffline(false);
  }
  await expect(note).toBeHidden();
  await expect(setup).toBeEnabled();
});

test("ADM-163 Pool setup names the four steps and wallet prompts before sending", async ({
  qa,
}) => {
  const { hub, setup } = await readyForSetup(qa);
  await expect(statusCard(hub)).toContainText(
    "in four short steps. Your wallet will ask up to six times, fewer when it can take several changes at once."
  );
  const dialog = await splitStep(hub, setup);
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(
    dialog.getByText(/Your wallet will ask you (?:once|twice|[3-6] times)/)
  ).toBeVisible();
  await discard(hub, dialog);
});

test("ADM-171 The split explains when the season's certificate shares become permanent", async ({
  qa,
}) => {
  const { hub, setup } = await readyForSetup(qa);
  const dialog = await splitStep(hub, setup);
  await expect(
    dialog.getByText(
      "This split is fixed for good once the season opens, and it decides how the season's impact certificate is shared.",
      { exact: true }
    )
  ).toBeVisible();
  await discard(hub, dialog);
});

const shares = [
  ["Gardeners", "60", "Shared among the gardeners whose promises were kept"],
  ["Treasury", "15", "Held by the garden itself"],
  ["Steward", "10", "For the garden's stewards"],
  ["Evaluator", "5", "For those who assess the garden's impact"],
  ["Community", "5", "For the wider community around the garden"],
  ["Funder", "5", "For those who fund the garden"],
] as const;

test("ADM-172 The garden-led preset assigns the standard six role shares", async ({ qa }) => {
  const { hub, setup } = await readyForSetup(qa);
  const dialog = await splitStep(hub, setup);
  await dialog.getByText("Garden-led (standard)", { exact: true }).click();
  for (const [role, percent] of shares)
    await expect(dialog.getByLabel(role, { exact: true })).toHaveValue(percent);
  await discard(hub, dialog);
});

test("ADM-173 Each of the six shares explains what its role receives", async ({ qa }) => {
  const { hub, setup } = await readyForSetup(qa);
  const dialog = await splitStep(hub, setup);
  for (const [role, , hint] of shares) {
    const input = dialog.getByLabel(role, { exact: true });
    await expect(input).toBeVisible();
    await expect(input).toHaveAccessibleDescription(
      new RegExp(hint.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    );
    await expect(dialog.getByText(hint, { exact: true })).toBeVisible();
  }
  await discard(hub, dialog);
});

test("ADM-174 The setup review names Set Up and Open and can be discarded", async ({ qa }) => {
  const { hub, setup } = await readyForSetup(qa);
  const dialog = await splitStep(hub, setup);
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Set Up and Open", exact: true })).toBeVisible();
  await discard(hub, dialog);
  await expect(setup).toBeEnabled();
});

test("ADM-149 Pool Settings keeps a local edit until the steward discards it", async ({ qa }) => {
  const hub = await openPool(qa);
  const edit = statusCard(hub).getByRole("button", { name: "Edit Pool", exact: true });
  const state = await statusCard(hub).getByText(stages).innerText();
  if (state === "Closed" || state === "Archived" || state === "Not taking promises yet")
    blocked("Needs a registered pool whose settings the QA steward can edit.");
  await edit.click();
  const dialog = hub.getByRole("dialog", { name: "Pool Settings", exact: true });
  const limit = dialog.getByLabel("How many promises one person can hold at once", { exact: true });
  const saved = await limit.inputValue();
  const draft = saved === "12" ? "13" : "12";
  await limit.fill(draft);
  await hub.keyboard.press("Escape");
  await expect(hub.getByRole("heading", { name: "Discard Changes?", exact: true })).toBeVisible();
  await hub.getByRole("button", { name: "Keep Editing", exact: true }).click();
  await expect(limit).toHaveValue(draft);
  await discard(hub, dialog);
  await edit.click();
  await expect(limit).toHaveValue(saved);
});

type Season = {
  garden: string;
  cycleType: string;
  state: string;
  liveCommitmentCount: string;
  endTime: string;
};
async function openSeason(qa: QaCase) {
  const hub = await openPool(qa);
  const poolState = await statusCard(hub).getByText(stages).innerText();
  if (poolState !== "Taking promises" && poolState !== "Open, no season running")
    blocked("Needs an open pool with a running season in the steward's QA garden.");
  const [read] = await Promise.all([
    hub.waitForResponse(
      (r) =>
        /\bquery\s+CommitmentCycles\b/.test(r.request().postData() ?? "") &&
        !r.request().postDataJSON().variables.cycleType &&
        !r.request().postDataJSON().variables.state
    ),
    hub.reload(),
  ]);
  expect(read.ok()).toBe(true);
  const payload = await read.json();
  expect(payload.errors).toBeUndefined();
  const cycles: Season[] = payload.data.CommitmentCycle;
  if (cycles.length)
    expect(
      cycles.every((row) => row.garden?.toLowerCase() === profile.gardenAddress?.toLowerCase())
    ).toBe(true);
  const active = cycles.filter((row) => row.cycleType === "SEASON" && row.state === "OPEN");
  if (!active.length) blocked("Needs an open season in the steward's QA garden.");
  expect(active).toHaveLength(1);
  const season = hub.getByTestId("pool-cycles-season");
  await expect(season).toBeVisible({ timeout: 30_000 });
  return { hub, season, record: active[0] };
}

test("ADM-152 A season with live promises explains the count and withholds End Season", async ({
  qa,
}) => {
  const { season, record } = await openSeason(qa);
  const live = BigInt(record.liveCommitmentCount);
  if (live === 0n) blocked("Needs an open season with at least one live promise.");
  const subject = live === 1n ? "promise is" : "promises are";
  await expect(season).toContainText(
    live + " " + subject + " still live. It can end once each is kept, canceled or expired."
  );
  await expect(season.getByRole("button", { name: /^End Season/i })).toHaveCount(0);
});

test("ADM-176 A named running season offers a campaign alongside it", async ({ qa }) => {
  const { hub, season, record } = await openSeason(qa);
  if (Number(record.endTime) * 1000 <= Date.now())
    blocked("Needs an open season whose end date is still ahead.");
  await expect(season.getByText("Open", { exact: true })).toBeVisible();
  const title = season.locator("[title]").first();
  await expect(title).toHaveText(/\S/);
  if (/^Season \d+$/.test(await title.innerText()))
    blocked("Needs a running season with a recorded name.");
  const cycles = hub.locator('[data-component="PoolCyclesCard"]');
  await expect(
    cycles
      .getByRole("button", { name: "Start Season", exact: true })
      .filter({ visible: true })
      .and(hub.locator(":enabled"))
  ).toHaveCount(0);
  await expect(cycles.getByRole("button", { name: "Start Campaign", exact: true })).toBeEnabled();
});
