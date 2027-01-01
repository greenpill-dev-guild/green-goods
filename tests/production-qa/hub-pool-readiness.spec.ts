import type { Locator, Page, Response, Route } from "@playwright/test";
import { toFunctionSelector } from "viem";
import rewardSafes from "../../packages/contracts/deployments/42161-reward-safes.json";
import { openPoolDetails } from "./qa-hub-acts";
import { deployedIndexer, query } from "./qa-indexer";
import {
  blocked,
  expect,
  identityAddress,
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
  /^(?:Not taking (?:promises|commitments) yet|Taking (?:promises|commitments)|Open, no season running|Set up, no season yet|Paused|Closed|Archived)$/;

async function poolState(hub: Page) {
  // Both release vocabularies describe the same recorded state.
  return (await statusCard(hub).getByText(stages).innerText()).replace("commitments", "promises");
}

async function openPool(qa: QaCase, beforePool?: (hub: Page) => void | Promise<void>) {
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  const url = new URL("/garden/pool", hub.url());
  if (!profile.gardenAddress) blocked("Needs a selected QA garden managed by the steward.");
  url.searchParams.set("gardenId", profile.gardenAddress);
  await beforePool?.(hub);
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
  if ((await poolState(hub)) !== "Not taking promises yet")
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
  await hub.setViewportSize({ width: 1280, height: 900 });
  const state = await poolState(hub);
  if (state === "Closed" || state === "Archived" || state === "Not taking promises yet")
    blocked("Needs a registered pool whose settings the QA steward can edit.");
  const edit = async () => {
    const { details } = await openPoolDetails(hub);
    await details.getByRole("button", { name: "Edit Pool", exact: true }).click();
  };
  await edit();
  const dialog = hub.getByRole("dialog").filter({
    has: hub.getByRole("heading", { name: "Pool Settings", exact: true }),
  });
  const purpose = dialog.getByRole("textbox", { name: "What this pool is for", exact: true });
  await expect(purpose).toBeEditable();
  const saved = await purpose.inputValue();
  const draft = saved === "Local QA review" ? "Disposable QA review" : "Local QA review";
  await purpose.fill(draft);
  await hub.keyboard.press("Escape");
  await expect(hub.getByRole("heading", { name: "Discard Changes?", exact: true })).toBeVisible();
  await hub.getByRole("button", { name: "Keep Editing", exact: true }).click();
  await expect(purpose).toHaveValue(draft);
  await discard(hub, dialog);
  await edit();
  await expect(purpose).toHaveValue(saved);
});

type Season = {
  garden: string;
  cycleType: string;
  state: string;
  liveCommitmentCount: string;
  endTime: string;
};
async function openSeason(qa: QaCase) {
  let poolRead: Response | undefined;
  const hub = await openPool(qa, (page) => {
    page.on("response", (reply) => {
      const request = reply.request();
      if (
        /\bquery\s+CommitmentPools\b/.test(request.postData() ?? "") &&
        request.postDataJSON()?.variables?.garden?.toLowerCase() === profile.gardenAddress
      ) {
        poolRead = reply;
      }
    });
  });
  const state = await poolState(hub);
  if (state !== "Taking promises" && state !== "Open, no season running")
    blocked("Needs an open pool with a running season in the steward's QA garden.");
  await expect
    .poll(() => Boolean(poolRead), {
      message: "the selected garden's pool was read from the indexer",
    })
    .toBe(true);
  expect(poolRead!.ok()).toBe(true);
  const poolData = await poolRead!.json();
  const poolId = poolData.data?.CommitmentPool?.[0]?.poolId;
  expect(poolId).toBeDefined();
  const cycles = await hub.evaluate(
    async ({ endpoint, chain, pool }) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          query: `query QaOpenSeasons($chain: Int!, $pool: numeric!) {
          CommitmentCycle(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}, seedSeen: {_eq: true}}) {
            garden cycleType state liveCommitmentCount endTime
          }
        }`,
          variables: { chain, pool },
        }),
      });
      const result = await response.json();
      if (!response.ok || result.errors?.length)
        throw new Error("The garden's cycles could not be read.");
      return result.data.CommitmentCycle as Season[];
    },
    { endpoint: poolRead!.url(), chain: profile.chainId, pool: String(poolId) }
  );
  if (cycles.length)
    expect(cycles.every((row) => row.garden?.toLowerCase() === profile.gardenAddress)).toBe(true);
  const active = cycles.filter((row) => row.cycleType === "SEASON" && row.state === "OPEN");
  if (!active.length) blocked("Needs an open season in the steward's QA garden.");
  expect(active).toHaveLength(1);
  const cyclesCard = hub.locator('[data-component="PoolCyclesCard"]');
  const season = cyclesCard.locator(":scope > div").filter({
    has: hub.getByText("Season", { exact: true }),
  });
  await expect(season).toBeVisible({ timeout: 30_000 });
  return { hub, season, record: active[0] };
}

test("ADM-152 A season with live promises explains the count and withholds End Season", async ({
  qa,
}) => {
  const { season, record } = await openSeason(qa);
  const live = BigInt(record.liveCommitmentCount);
  if (live === 0n) blocked("Needs an open season with at least one live promise.");
  const subject = live === 1n ? "(?:promise|commitment) is" : "(?:promises|commitments) are";
  await expect(season).toContainText(
    new RegExp(
      live + " " + subject + " still live\\. It can end once each is kept, cancell?ed or expired\\."
    )
  );
  await expect(season.getByRole("button", { name: /^End Season/i })).toHaveCount(0);
});

// The cancellation that changes the count belongs to hub-season-last-promise.writes.ts.
// This check exercises only the state the designated season is already in.
test("QA-PREVIEW-ADM-137 Season cancellation agrees with the indexed live count", async ({
  qa,
}, info) => {
  const { hub, season, record } = await openSeason(qa);
  const cancel = season.getByRole("button", { name: /^Cancel Season(?:…|\.\.\.)$/ });
  const live = BigInt(record.liveCommitmentCount);
  if (live > 0n) {
    await expect(season).toContainText(
      new RegExp(`\\b${live} (?:promise|commitment)s? (?:is|are) still live`)
    );
    await expect(cancel).toHaveCount(0);
  } else {
    await cancel.click();
    const reason = hub.getByRole("dialog", { name: "Cancel This Season", exact: true });
    await expect(reason).toContainText("has no live promises");
    await expect(reason.getByRole("button", { name: "Cancel Season", exact: true })).toBeDisabled();
    await reason.getByRole("button", { name: "Keep It", exact: true }).click();
    await expect(reason).toBeHidden();
    await expect(cancel).toBeEnabled();
  }
  await info.attach(live > 0n ? "season-with-live-promises" : "season-without-live-promises", {
    body: await season.screenshot(),
    contentType: "image/png",
  });
  expect(qa.writes).toHaveLength(0);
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

test("ADM-124 Read Again restores the payout plan after an interrupted settlement read", async ({
  qa,
}) => {
  test.setTimeout(180_000);
  const hub = await openPool(qa);
  const poolUrl = hub.url();
  const list = hub.getByTestId("pool-commitments");
  const inspector = hub.locator('[data-component="CommitmentDialogPanel"][data-state="fulfilled"]');
  const settlement = inspector.locator('[data-component="CommitmentSettlement"]');
  const plan = settlement.locator('[data-fact="plan"]');
  const rows = settlement.locator("[data-disbursement]");
  const failing = settlement.getByText("Couldn't read the settlement module", { exact: true });
  const retry = settlement.getByRole("button", { name: "Read Again", exact: true });
  const confirmed = list.getByRole("button", { name: "Confirmed", exact: true });
  await expect(confirmed).toBeVisible();
  await confirmed.click();

  const candidates = await list
    .locator('li[data-testid^="pool-commitment-"]')
    .filter({ has: hub.getByText("Kept", { exact: true }) })
    .evaluateAll((items) => items.map((item) => item.getAttribute("data-testid")!));
  let fixture: string | undefined;
  let readAt = 0;
  const payoutPlanOfCommitment = toFunctionSelector("payoutPlanOfCommitment(uint256)").slice(2);
  const callFor = (id: string) =>
    payoutPlanOfCommitment +
    BigInt(id.replace("pool-commitment-", "")).toString(16).padStart(64, "0");
  const isPlanRead = (body: string | null, id: string) =>
    /"method"\s*:\s*"eth_call"/.test(body ?? "") &&
    (body ?? "").toLowerCase().includes(callFor(id));
  const open = (id: string) => list.getByTestId(id).getByRole("button").first().click();
  for (const id of candidates) {
    await open(id);
    await expect(inspector).toBeVisible();
    if (await plan.isVisible()) {
      await expect(plan).toContainText(/Plan #\d+|Not created yet/);
      // The chain query fills in the plan and disbursements together.
      const ready = await expect
        .poll(async () => (await failing.isVisible()) || (await rows.count()) > 0, {
          timeout: 5_000,
        })
        .toBe(true)
        .then(
          () => true,
          () => false
        );
      if (await failing.isVisible())
        blocked("Needs a working settlement RPC for the existing fulfilled promise.");
      if (ready && (await rows.count()) > 0) {
        fixture = id;
        readAt = Date.now();
        break;
      }
    }
    await hub.keyboard.press("Escape");
    await expect(inspector).toBeHidden();
  }
  if (!fixture)
    blocked(
      "Needs a fulfilled G$ promise on the first Confirmed page with a visible settlement plan and disbursements."
    );
  const expectedPlan = await plan.innerText();
  expect(expectedPlan).toMatch(/Plan #\d+.*\S/);
  const displays = () =>
    rows.evaluateAll((items) =>
      items.map((item) => [
        item.getAttribute("data-disbursement"),
        item.getAttribute("data-display"),
      ])
    );
  const expectedRows = await displays();
  expect(expectedRows.every(([id, state]) => Boolean(id && state))).toBe(true);

  const selected = fixture;
  let interrupted = 0;
  const failRead = async (route: Route) => {
    if (!isPlanRead(route.request().postData(), selected)) return route.fallback();
    interrupted++;
    await route.abort("internetdisconnected");
  };
  // The Hub keeps its reading cache across documents, and the plan read stays fresh for 30
  // seconds, so a reload before then shows the kept answer without asking the chain. Once it is
  // stale, the fresh document's read is the one interrupted.
  await hub.waitForTimeout(Math.max(0, readAt + 31_000 - Date.now()));
  await hub.route("**/*", failRead);
  try {
    await hub.goto(poolUrl);
    await confirmed.click();
    await open(selected);
    await expect(failing).toBeVisible({ timeout: 45_000 });
    expect(interrupted).toBeGreaterThan(0);
    await expect(retry).toBeEnabled();
  } finally {
    await hub.unroute("**/*", failRead);
  }
  const before = await hub.evaluate(() => performance.timeOrigin);
  const restored = hub.waitForResponse(
    (response) => response.ok() && isPlanRead(response.request().postData(), selected)
  );
  await Promise.all([restored, retry.click()]);
  await expect(failing).toBeHidden();
  // innerText, as the plan was read before: the label and value sit on separate lines.
  await expect.poll(() => plan.innerText()).toBe(expectedPlan);
  await expect.poll(displays).toEqual(expectedRows);
  expect(await hub.evaluate(() => performance.timeOrigin)).toBe(before);
});

test("ADM-123 A rejected wallet prompt leaves a queued or dispatched disbursement unchanged", async ({
  qa,
}) => {
  test.setTimeout(180_000);
  if (!profile.gardenAddress || profile.chainId !== 42161)
    blocked("Needs the Arbitrum QA garden profile.");
  const garden = profile.gardenAddress;
  const site = await qa.openSite("/fund");
  const { Disbursement: payouts } = await query<{
    Disbursement: { commitmentId: string; disbursementId: string; state: string }[];
  }>(
    site,
    await deployedIndexer(site),
    `query($g:String!){
    Disbursement(where:{chainId:{_eq:42161},executorGarden:{_ilike:$g},commitmentId:{_gt:"0"},payoutPlanId:{_gt:"0"},
      kind:{_in:[GARDEN_BENEFICIARY,CONTRIBUTOR_CONSIDERATION]},amount:{_gt:"0"},state:{_in:[QUEUED,DISPATCHED]}},
      order_by:{disbursementId:desc},limit:1){commitmentId disbursementId state}}`,
    { g: garden }
  );
  const target =
    payouts[0] ?? blocked("Needs a prepared or dispatched earned payout from the QA garden.");
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  await hub.goto(
    new URL(`/garden/pool/${BigInt(target.commitmentId)}?gardenId=${garden}`, profile.hubOrigin)
      .href
  );
  const panel = hub.locator('[data-component="CommitmentSettlement"]');
  await expect(panel).toBeVisible({ timeout: 45_000 });
  const row = panel.locator(`[data-disbursement="${BigInt(target.disbursementId)}"]`);
  const act = row.getByRole("button", {
    name: target.state === "QUEUED" ? "Dispatch…" : "Resend…",
    exact: true,
  });
  const reason = panel
    .getByTestId("settlement-blockers")
    .or(row.getByTestId("settlement-resend-block"))
    .first();
  await expect(act.or(reason).first()).toBeVisible({ timeout: 45_000 });
  // The blockers list also stands for reads still under way: "Reading the settlement module…"
  // while the chain is read, then "…Celo Safe balance and limits haven't been read" while the
  // paying Safe's funding is (several Celo reads, often the slower). Only a list that outlasts
  // both reads is a reason to stop.
  const offered = await act
    .waitFor({ state: "visible", timeout: 60_000 })
    .then(() => true)
    .catch(() => false);
  if (!offered) blocked(await reason.innerText());
  await expect(act).toBeEnabled();
  const display = await row.getAttribute("data-display");
  const before = await row.innerText();
  await act.click();
  const review = hub.getByRole("alertdialog", { name: /review before sending/i });
  await expect(review).toContainText(`#${target.disbursementId}`);
  await review.getByRole("button", { name: "Send Transaction", exact: true }).click();
  // The QA wallet answers the send as a user rejection (EIP-1193 4001): nothing is signed or sent.
  const status = panel.getByTestId("settlement-act-status");
  await expect(status).toHaveAttribute("data-phase", "failed", { timeout: 45_000 });
  await expect(status).toHaveText(
    "The transaction failed or was rejected. Nothing changed on chain."
  );
  await expect(review).toBeHidden();
  // That one refused send is the rejection under test, so it is taken off the refused writes
  // here and recorded instead; any other refused request still fails the case.
  await expect.poll(() => qa.writes).toEqual(["wallet refused eth_sendTransaction"]);
  qa.writes.length = 0;
  test.info().annotations.push({
    type: "wallet rejection",
    description: `the QA wallet refused the send for disbursement #${target.disbursementId} with code 4001`,
  });
  expect(qa.broadcasts).toEqual([]);
  await expect(row).toHaveAttribute("data-display", display ?? "");
  await expect.poll(() => row.innerText()).toBe(before);
  await expect(row).not.toContainText(/failed/i);
  await expect(act).toBeEnabled();
});

test("ADM-154 A ready settlement keeps its funding state when the read is refreshed", async ({
  qa,
}) => {
  test.setTimeout(180_000);
  const hub = await openPool(qa);
  if ((await poolState(hub)) === "Not taking promises yet")
    blocked("Needs a pool that is set up, so its funding can be read.");
  const { details: funding, ready, unavailable } = await openPoolDetails(hub, true);
  await expect(ready.or(unavailable)).toBeVisible({ timeout: 45_000 });
  if (await unavailable.isVisible())
    blocked(
      "Needs a QA garden with funded Celo settlement, active matching routes and a current ledger on both chains."
    );
  await expect(funding.getByText("Funding unavailable", { exact: true })).toHaveCount(0);
  const stamp = funding.getByText(/^Read \d/);
  const first = await stamp.innerText();
  // The displayed read time has minute precision. Refresh in the next displayed minute.
  const ms = 60_000 - (Date.now() % 60_000) + 1_000;
  await new Promise((resolve) => setTimeout(resolve, ms));
  // The page also reads the funding every 30 seconds, so the click has to start a read of its own.
  const [refreshed] = await Promise.all([
    hub.waitForResponse(
      (response) => /\bquery\s+PoolFundingHeader\b/.test(response.request().postData() ?? ""),
      { timeout: 10_000 }
    ),
    funding.getByRole("button", { name: "Refresh Pool Funding", exact: true }).click(),
  ]);
  expect(refreshed.ok(), "Refresh reads the funding again").toBe(true);
  await expect(stamp).not.toHaveText(first, { timeout: 45_000 });
  await expect(ready).toBeVisible();
  await expect(funding.getByText("Funding unavailable", { exact: true })).toHaveCount(0);
});

test("ADM-161 The protocol pool carries an identity chip and garden pools do not", async ({
  qa,
}) => {
  const hub = await openPool(qa);
  const chip = hub.locator(
    '[data-component="GardenChip"]:is([data-slot="root"],[data-slot="trigger"]):visible'
  );
  const options = hub.locator('[data-component="GardenChip"][data-slot="option"]');
  const protocol = "Green Goods Community Garden";
  const opener = chip.filter({ hasText: /\S/ });
  const protocolMark = () => statusCard(hub).getByText("Protocol pool", { exact: true });
  await expect(opener).toBeVisible();
  if (!(await opener.evaluate((node) => node.matches("button"))))
    blocked(
      "Needs steward access to both the Green Goods protocol garden and another garden with a pool."
    );
  if (!((await opener.innerText()).trim() === protocol)) {
    await opener.click();
    await expect(options.first()).toBeVisible();
    const target = options.getByText(protocol, { exact: true }).first();
    if (!(await target.isVisible()))
      blocked("Needs a steward who manages the Green Goods protocol garden.");
    await target.click();
    await expect(opener).toHaveText(protocol);
  }
  await expect(protocolMark()).toBeVisible({ timeout: 30_000 });
  await opener.click();
  const second = options.filter({ hasNotText: protocol }).first();
  await expect(second).toBeVisible();
  const name = (await second.innerText()).trim();
  await second.click();
  await expect(opener).toHaveText(name);
  const stage = statusCard(hub).getByText(stages);
  const unregistered = hub.getByText("This garden has no commitment pool", { exact: true });
  const reader = hub.locator('[data-component="GardenPoolReaderView"]');
  await expect(stage.or(unregistered).or(reader).first()).toBeVisible({ timeout: 30_000 });
  if ((await unregistered.isVisible()) || (await reader.isVisible()))
    blocked(
      "Needs a second garden with a pool and Hub management access for the protocol steward."
    );
  await expect(protocolMark()).toHaveCount(0);
});

test("ADM-170 The promise form counts and limits field length and translates the title error", async ({
  qa,
}) => {
  const hub = await openPool(qa);
  await hub.setViewportSize({ width: 1280, height: 900 });
  if ((await poolState(hub)) !== "Taking promises")
    blocked("Needs an open garden pool that offers Seed Promises to the QA steward.");
  const poolUrl = new URL(hub.url());
  const open = hub
    .getByTestId("pool-commitments")
    .getByRole("button", { name: "Seed Promises", exact: true });
  await open.click();
  const dialog = hub.getByRole("dialog", { name: "Seed Promises", exact: true });
  const next = dialog.getByRole("button", { name: "Next", exact: true });
  await expect(dialog.getByRole("textbox", { name: /^Title\b/ })).toBeVisible();
  await next.click();
  await expect(dialog.getByText("Give it a name.", { exact: true })).toBeVisible();
  const paste = "x".repeat(300);
  await hub
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: profile.hubOrigin });
  await hub.evaluate((value) => navigator.clipboard.writeText(value), paste);
  const readLimit = async (label: string, limit: number) => {
    const field = dialog.getByRole("textbox", { name: new RegExp("^" + label + "\\b") });
    await field.focus();
    await hub.keyboard.press("ControlOrMeta+A");
    await hub.keyboard.press("ControlOrMeta+V");
    await expect(field).toHaveValue(paste.slice(0, limit));
    const descriptions = ((await field.getAttribute("aria-describedby")) ?? "").split(/\s+/);
    const id = descriptions.find((value) => value.endsWith("-count"));
    expect(id, "the field references its character count").toBeDefined();
    const counter = dialog
      .locator('[data-component="CharacterCounter"]')
      .filter({ has: hub.locator('[id="' + id + '"]') })
      .locator('[aria-hidden="true"]');
    await expect(counter).toBeVisible();
    await expect(counter).toHaveText(limit + " / " + limit);
  };
  await readLimit("Title", 60);
  await readLimit("Note", 280);
  await next.click();
  await readLimit("Unit", 24);
  await discard(hub, dialog);

  await hub.setViewportSize({ width: 375, height: 800 });
  await hub.goto(new URL("/profile?tab=settings", hub.url()).href);
  const language = hub.getByRole("radio", { name: "Español", exact: true });
  await language.click();
  await expect(language).toHaveAttribute("aria-checked", "true");
  await hub.setViewportSize({ width: 1280, height: 900 });
  await hub.goto(poolUrl.href);
  await hub
    .getByTestId("pool-commitments")
    .getByRole("button", { name: "Sembrar promesas", exact: true })
    .click();
  const translated = hub.getByRole("dialog", { name: "Sembrar promesas", exact: true });
  await translated.getByRole("button", { name: "Siguiente", exact: true }).click();
  await expect(translated.getByText("Ponle un nombre.", { exact: true })).toBeVisible();
  await expect(translated.getByText("Give it a name.", { exact: true })).toHaveCount(0);
});

test("ADM-155 Pool funding names an unreadable GoodDollar balance in the rail and details", async ({
  qa,
}) => {
  let safe: Promise<string | undefined> | undefined;
  let token: Promise<string | undefined> | undefined;
  let interrupted = 0;
  const observeFundingConfiguration = (response: Response) => {
    if (!response.ok()) return;
    const request = response.request();
    const query = request.postData() ?? "";
    if (
      /\bquery\s+PoolFundingHeader\b/.test(query) &&
      request.postDataJSON()?.variables?.garden?.toLowerCase() === profile.gardenAddress
    ) {
      safe = response
        .json()
        .then((body) => body.data?.SettlementGardenRoute?.[0]?.safe?.toLowerCase());
    }
    if (/\bquery\s+PoolFundingExecutorConfiguration\b/.test(query)) {
      token = response
        .json()
        .then((body) => body.data?.SettlementConfiguration?.[0]?.gDollarToken?.toLowerCase());
    }
  };
  const failBalance = async (route: Route) => {
    const selector = "0x70a08231";
    if (!route.request().postData()?.includes(selector)) return route.fallback();
    const message = route.request().postDataJSON();
    const call = message?.params?.[0];
    const [account, rewardToken] = await Promise.all([safe, token]);
    if (
      !account ||
      !rewardToken ||
      message?.method !== "eth_call" ||
      call?.to?.toLowerCase() !== rewardToken ||
      typeof call?.data !== "string" ||
      call.data.toLowerCase() !== selector + account.slice(2).padStart(64, "0")
    )
      return route.fallback();
    interrupted++;
    await route.fulfill({
      json: {
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32000, message: "QA balance read unavailable" },
      },
    });
  };
  // Read the public funding configuration before the first balance can succeed.
  const hub = await openPool(qa, async (page) => {
    page.on("response", observeFundingConfiguration);
    await page.route("**/*", failBalance);
  });
  try {
    await hub.setViewportSize({ width: 1280, height: 900 });
    if ((await poolState(hub)) === "Not taking promises yet")
      blocked("Needs a pool that is set up, so its funding can be read.");
    await expect(statusCard(hub).getByText("Funding unavailable", { exact: true })).toBeVisible({
      timeout: 45_000,
    });
    const { details: funding, ready, unavailable } = await openPoolDetails(hub, true);
    await expect(ready.or(unavailable)).toBeVisible({ timeout: 45_000 });
    if (!(await safe) || !(await token))
      blocked("Needs a configured Celo settlement Safe and executor reward token.");
    await expect.poll(() => interrupted, { timeout: 45_000 }).toBeGreaterThan(0);
    const reason = "The current G$ balance could not be read.";
    await expect(unavailable).toBeVisible();
    await expect.soft(funding.getByText(reason, { exact: true })).toBeVisible();
    await expect(ready).toHaveCount(0);
    await funding.getByRole("button", { name: "View Funding Details", exact: true }).click();
    const popup = hub.getByRole("dialog").filter({
      has: hub.getByRole("heading", { name: "Pool Funding Details", exact: true }),
    });
    await expect(popup.getByText(reason, { exact: true })).toBeVisible();
    await expect(popup.getByText("Settlement ready", { exact: true })).toHaveCount(0);
  } finally {
    hub.off("response", observeFundingConfiguration);
    await hub.unroute("**/*", failBalance);
  }
});

async function openSeedComposer(hub: Page) {
  if ((await poolState(hub)) !== "Taking promises")
    blocked("Needs an open pool that offers Seed Promises to the QA steward.");
  await hub
    .getByTestId("pool-commitments")
    .getByRole("button", { name: "Seed Promises", exact: true })
    .click();
  const form = hub.getByRole("dialog", { name: "Seed Promises", exact: true });
  const cycle = form.getByLabel(/what does this (?:promise|commitment) tie to/i);
  await expect(cycle).toBeVisible();
  if (!(await cycle.locator('option[value="0"]:enabled').count()))
    blocked("Needs the standalone promise option in the QA pool.");
  await cycle.selectOption("0");
  await form.getByRole("radio", { name: /^support/i }).click();
  return form;
}

async function reviewSeed(form: Locator) {
  const next = form.getByRole("button", { name: "Next", exact: true });
  await next.click();
  await expect(form.getByLabel(/^unit/i)).toBeVisible();
  await next.click();
  await expect(form.getByRole("radio", { name: /^open\b/i })).toBeVisible();
  await next.click();
  await expect(form.getByTestId("seed-review")).toBeVisible();
}

async function composeSupportPromise(form: Locator, title: string, amount: string) {
  const next = form.getByRole("button", { name: "Next", exact: true });
  await form.getByRole("textbox", { name: /^title/i }).fill(title);
  await next.click();
  await form.getByLabel(/^unit/i).fill("visits");
  await form.getByLabel(/^amount/i).fill(amount);
  await next.click();
  await form.getByRole("radio", { name: /^open\b/i }).click();
  await next.click();
  await expect(form.getByTestId("seed-review")).toBeVisible();
}

async function threeSupportPromises(qa: QaCase) {
  const hub = await openPool(qa);
  const form = await openSeedComposer(hub);
  await form.getByRole("radio", { name: /the pool (?:asks|requests)/i }).click();
  const add = form.getByRole("button", { name: "Add Another Like This", exact: true });
  await composeSupportPromise(form, "QA first tray promise", "2");
  await add.click();
  await composeSupportPromise(form, "QA second tray promise", "3");
  await add.click();
  await composeSupportPromise(form, "QA third tray promise", "4");

  const tray = form.getByTestId("seed-tray");
  await expect(tray.getByRole("listitem")).toHaveCount(2);
  await expect(form.getByRole("button", { name: "Create 3 Promises", exact: true })).toBeEnabled();
  return { hub, form, tray };
}

test("ADM-142 Removing a tray promise keeps the other row and the current review", async ({
  qa,
}) => {
  const { hub, form, tray } = await threeSupportPromises(qa);
  await tray.getByRole("button", { name: "Remove QA first tray promise", exact: true }).click();
  const remaining = tray.getByRole("listitem");
  await expect(remaining).toHaveCount(1);
  await expect(remaining).toContainText("QA second tray promise");
  await expect(remaining).toContainText("3 visits each");
  await expect(remaining).toContainText("Open");
  const review = form.getByTestId("seed-review");
  await expect(review).not.toContainText("QA first tray promise");
  await expect(review.getByText("QA third tray promise", { exact: true })).toBeVisible();
  await expect(review.getByText("4 visits", { exact: true })).toBeVisible();
  await expect(form.getByRole("button", { name: "Create 2 Promises", exact: true })).toBeEnabled();
  await discard(hub, form);
  expect(qa.writes).toHaveLength(0);
});

test("ADM-219 Switching the review before removal preserves each remaining promise", async ({
  qa,
}, info) => {
  const { hub, form, tray } = await threeSupportPromises(qa);
  const review = form.getByTestId("seed-review");
  for (const [removed, current, visits, create] of [
    ["third", "second", "3", "Create 2 Promises"],
    ["second", "first", "2", "Create Promise"],
  ] as const) {
    const outgoing = "QA " + removed + " tray promise";
    const incoming = "QA " + current + " tray promise";
    await tray.getByRole("button", { name: "Edit " + incoming, exact: true }).click();
    await expect(form.getByRole("textbox", { name: /^title/i })).toHaveValue(incoming);
    await reviewSeed(form);
    await tray.getByRole("button", { name: "Remove " + outgoing, exact: true }).click();
    await expect(review).not.toContainText(outgoing);
    if (current === "second") {
      const remaining = tray.getByRole("listitem");
      await expect(remaining).toHaveCount(1);
      await expect(remaining).toContainText("QA first tray promise");
      await expect(remaining).toContainText("2 visits each");
    }
    await expect(review.getByText(incoming, { exact: true })).toBeVisible();
    await expect(review.getByText(visits + " visits", { exact: true })).toBeVisible();
    await expect(form.getByRole("button", { name: create, exact: true })).toBeEnabled();
    await info.attach("review-" + current, {
      body: await form.screenshot(),
      contentType: "image/png",
    });
  }
  await expect(tray).toHaveCount(0);
  await discard(hub, form);
  expect(qa.writes).toHaveLength(0);
});

test("ADM-130 Editing a tray promise keeps the other two and their answers", async ({ qa }) => {
  const { hub, form, tray } = await threeSupportPromises(qa);
  const first = "QA first tray promise";
  await tray.getByRole("button", { name: "Edit " + first, exact: true }).click();
  const title = form.getByRole("textbox", { name: /^title/i });
  await expect(title).toHaveValue(first);
  await expect(form.getByRole("radio", { name: /the pool (?:asks|requests)/i })).toBeChecked();
  await title.fill("QA first tray promise edited");
  await form.getByRole("button", { name: "Next", exact: true }).click();
  await expect(form.getByLabel(/^unit/i)).toHaveValue("visits");
  await expect(form.getByLabel(/^amount/i)).toHaveValue("2");
  await form.getByRole("button", { name: "Next", exact: true }).click();
  await expect(form.getByRole("radio", { name: /^open\b/i })).toBeChecked();
  await form.getByRole("button", { name: "Next", exact: true }).click();

  await expect(tray.getByRole("listitem")).toHaveCount(2);
  for (const [name, amount] of [
    ["QA second tray promise", 3],
    ["QA third tray promise", 4],
  ]) {
    const row = tray.getByRole("listitem").filter({ hasText: String(name) });
    await expect(row).toContainText(amount + " visits each");
    await expect(row).toContainText("Open");
  }
  await expect(tray.getByText("QA first tray promise edited", { exact: true })).toHaveCount(0);
  await expect(form.getByTestId("seed-review")).toContainText("QA first tray promise edited");
  await expect(form.getByRole("button", { name: "Create 3 Promises", exact: true })).toBeEnabled();
  await discard(hub, form);
});

test("ADM-133 A full offer allowance blocks an offer while allowing a request", async ({ qa }) => {
  const hub = await openPool(qa);
  const garden = profile.gardenAddress;
  const steward = identityAddress("steward");
  if (!garden || !steward || profile.chainId !== 42161)
    blocked("Needs the designated Arbitrum QA garden and steward.");
  const endpoint = await deployedIndexer(hub);
  const pools = await query<{
    CommitmentPool: { poolId: string; providerOpenCommitmentCap: string }[];
  }>(
    hub,
    endpoint,
    `query($garden:String!){CommitmentPool(where:{chainId:{_eq:42161},garden:{_ilike:$garden},registrationSeen:{_eq:true}}){poolId providerOpenCommitmentCap}}`,
    { garden }
  );
  if (!pools.CommitmentPool.length) blocked("Needs the indexed pool for the QA garden.");
  expect(pools.CommitmentPool).toHaveLength(1);
  const { poolId, providerOpenCommitmentCap } = pools.CommitmentPool[0];
  const cap = BigInt(providerOpenCommitmentCap);
  const exposures = await query<{ CommitmentProviderExposure: { openCommitmentCount: string }[] }>(
    hub,
    endpoint,
    `query($pool:numeric!,$steward:String!){CommitmentProviderExposure(where:{chainId:{_eq:42161},poolId:{_eq:$pool},provider:{_ilike:$steward}}){openCommitmentCount}}`,
    { pool: String(poolId), steward }
  );
  if (cap <= 0n || BigInt(exposures.CommitmentProviderExposure[0]?.openCommitmentCount ?? 0) < cap)
    blocked("Needs a QA steward already at the garden pool's configured offer limit (ADM-147).");

  const form = await openSeedComposer(hub);
  const create = form.getByRole("button", { name: "Create Promise", exact: true });
  const add = form.getByRole("button", { name: "Add Another Like This", exact: true });
  const capacity = form.getByText(
    "You have room for no more under the pool's promise limit of " + cap + " per person.",
    { exact: false }
  );
  await form.getByRole("radio", { name: "The pool offers", exact: true }).click();
  await composeSupportPromise(form, "QA capacity comparison", "1");
  await expect(capacity).toBeVisible();
  await expect(create).toBeDisabled();
  await expect(add).toBeDisabled();
  for (let step = 0; step < 3; step++)
    await form.getByRole("button", { name: "Back", exact: true }).click();
  await form.getByRole("radio", { name: /the pool (?:asks|requests)/i }).click();
  await reviewSeed(form);
  await expect(capacity).toHaveCount(0);
  await expect(create).toBeEnabled();
  await discard(hub, form);
});

async function openRewardStep(qa: QaCase, title: string) {
  const hub = await openPool(qa);
  const form = await openSeedComposer(hub);
  await form.getByRole("radio", { name: /the pool (?:asks|requests)/i }).click();
  await form.getByRole("textbox", { name: /^title/i }).fill(title);
  const next = form.getByRole("button", { name: "Next", exact: true });
  await next.click();
  await form.getByLabel(/^unit/i).fill("visits");
  await form.getByLabel(/^amount/i).fill("1");
  await next.click();
  await form.getByRole("radio", { name: /^open\b/i }).click();

  const reward = form.getByTestId("seed-reward");
  return { hub, form, reward, next };
}

// A run has one designated garden. Both configurations are needed for a full verdict.
test("QA-PREVIEW-ADM-220 USDC reward choices follow the garden's paying Safe", async ({
  qa,
}, info) => {
  const garden = profile.gardenAddress?.toLowerCase();
  const payment = rewardSafes.safes.find((entry) => entry.garden.toLowerCase() === garden);
  if (profile.chainId !== rewardSafes.chainId || !garden)
    blocked("Needs a designated Arbitrum garden.");
  const { hub, form, reward, next } = await openRewardStep(qa, "QA USDC reward preview");
  const usdc = reward.getByRole("radio", { name: /^USDC\b/ });
  if (!payment) {
    await expect(reward.getByRole("radio", { name: /^No\b/i })).toBeVisible();
    await expect(usdc).toHaveCount(0);
    await expect(reward.getByLabel("Amount for each (USDC)", { exact: true })).toHaveCount(0);
    await info.attach("without-safe", {
      body: await reward.screenshot(),
      contentType: "image/png",
    });
    await discard(hub, form);
    expect(qa.writes).toHaveLength(0);
    return;
  }
  await usdc.click();
  const amount = reward.getByLabel("Amount for each (USDC)", { exact: true });
  const error = reward.getByText(
    "Enter a positive USDC amount with up to six decimal places, like 20.000001.",
    { exact: true }
  );
  await amount.fill("2.5000001");
  await expect(error).toBeVisible();
  await info.attach("precision-error", {
    body: await reward.screenshot(),
    contentType: "image/png",
  });
  await amount.fill("2.500000");
  await expect(error).toHaveCount(0);
  await info.attach("usdc-field", { body: await reward.screenshot(), contentType: "image/png" });
  await next.click();
  const review = form.getByTestId("seed-review");
  await expect(review.getByText("2.5 USDC", { exact: true })).toBeVisible();
  await expect(review.getByText("Paying Safe", { exact: true })).toBeVisible();
  await expect(review.getByText(new RegExp(payment.safe, "i"))).toBeVisible();
  await info.attach("usdc-review", { body: await review.screenshot(), contentType: "image/png" });
  await discard(hub, form);
  expect(qa.writes).toHaveLength(0);
});

test("ADM-216 Enter dollars per promise and review its estimated G$ reward before discarding", async ({
  qa,
}) => {
  const { hub, form, reward, next } = await openRewardStep(qa, "QA dollar reward preview");
  const yes = reward.getByRole("radio", { name: /^yes\b/i });
  await expect(yes).toBeVisible();
  try {
    await expect(yes).toBeEnabled({ timeout: 10_000 });
  } catch (error) {
    if (
      await reward
        .getByText(/needs this garden.s settlement account to be active first/i)
        .isVisible()
    )
      blocked("Needs an active settlement account in the steward's designated QA garden.");
    throw error;
  }
  await yes.click();
  const dollars = reward.getByLabel("Amount for each (USD)", { exact: true });
  const unavailable = reward.getByText(
    /reserve is paused|price is out of date|price can't be read/i
  );
  await expect
    .poll(async () => (await dollars.isEnabled()) || (await unavailable.isVisible()), {
      timeout: 30_000,
    })
    .toBe(true);
  if (await unavailable.isVisible())
    blocked("Needs a current GoodDollar price for this garden's reward preview.");
  await dollars.fill("10.251");
  await expect(
    reward.getByText("Enter an amount in dollars above zero, like 5.00.", { exact: true })
  ).toBeVisible();
  await dollars.fill("10.25");
  const estimate = reward.getByText(
    /^About [\d,]+ G\$ at today's rate\. The G\$ amount is fixed when you create\.$/
  );
  await expect(estimate).toBeVisible();
  const amount = (await estimate.innerText()).match(/^About ([\d,]+) G\$/)?.[1];
  expect(Number(amount?.replaceAll(",", ""))).toBeGreaterThan(0);
  await next.click();
  const review = form.getByTestId("seed-review");
  await expect(
    review.getByText("$10.25, paid in G$ once it's kept", { exact: true })
  ).toBeVisible();
  await expect(
    review.getByText("About " + amount + " G$ each, fixed when you create", { exact: true })
  ).toBeVisible();
  await discard(hub, form);
});
