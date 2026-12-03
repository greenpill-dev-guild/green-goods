import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createPublicClient,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  http,
  isHash,
  parseEventLogs,
  type Abi,
  type Address,
} from "viem";
import { arbitrum } from "viem/chains";
import pooling from "../../packages/contracts/abis/ICommitmentPoolingModule.json";
import release from "../../packages/contracts/deployments/42161-latest.json";
import { canonicalReceipt } from "./qa-receipt";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInApp,
  signInHub,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

const moduleAddress = getAddress(release.commitmentPoolingModule);
const abi = pooling as Abi;
const rpc = createPublicClient({ chain: arbitrum, transport: http() });
const contract = { address: moduleAddress, abi };
const allocation = {
  gardeners: 6000,
  treasury: 1500,
  operator: 1000,
  evaluator: 500,
  community: 500,
  funder: 500,
};
const recognition = { equalParticipationBps: 2000, verifiedContributionBps: 8000 };

function checkPriorAttempt(caseId: string, garden: Address, steward: Address) {
  const ledger = process.env.GREEN_GOODS_QA_LEDGER,
    job = process.env.GREEN_GOODS_QA_JOB;
  if (!ledger || !job) return; // An unarmed proof can still read the entire form.
  const dir = join(ledger, caseId, [42161, garden, steward].join("-").toLowerCase());
  if (!existsSync(dir)) return;
  for (const file of readdirSync(dir).filter((f) => /^claim-\d+\.json$/.test(f))) {
    const claim = JSON.parse(readFileSync(join(dir, file), "utf8"));
    if (claim.jobId === job && claim.reconciled?.nothingSent !== true)
      blocked("Reconcile this job's previous cycle attempt before starting another cycle.");
  }
}

async function exerciseCycle(
  qa: QaCase,
  caseId: "ADM-038" | "ADM-057" | "ADM-212",
  mode: "preview" | "write"
) {
  const season = caseId === "ADM-057";
  const kind = season ? "Season" : "Campaign";
  const signer = identityAddress("steward");
  if (profile.chainId !== arbitrum.id || !profile.gardenAddress || !signer)
    return blocked("Needs the designated Arbitrum garden and steward.");
  const garden = getAddress(profile.gardenAddress),
    steward = getAddress(signer);
  expect(garden).not.toBe(getAddress(release.rootGarden.address));
  checkPriorAttempt(caseId, garden, steward);
  const readPool = () =>
    rpc.readContract({ ...contract, functionName: "getPoolByGarden", args: [garden] }) as Promise<
      [bigint, { garden: Address; state: number; openSeasonCycleId: bigint }]
    >;
  const [poolId, pool] = await readPool();
  if (!poolId || ![2, 3].includes(pool.state))
    blocked("Needs a Ready or Open pool in the steward's QA garden.");
  expect(getAddress(pool.garden)).toBe(garden);
  const hub = await qa.openHub();
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  await hub.goto(new URL("/garden/pool?gardenId=" + garden, profile.hubOrigin).href);
  const cycles = hub.locator('[data-component="PoolCyclesCard"]');
  const reader = hub.locator('[data-component="GardenPoolReaderView"]');
  await expect(cycles.or(reader).first()).toBeVisible({ timeout: 45000 });
  if (await reader.isVisible()) blocked("Needs management access to the designated QA garden.");
  const existing = cycles
    .locator(":scope > div")
    .filter({ has: hub.getByText("Season", { exact: true }) })
    .first();
  if (season && pool.openSeasonCycleId !== 0n)
    return blocked(
      "Needs a Ready or Open QA pool with no running Season. The existing Season must finish first."
    );
  if (!season && (pool.state !== 3 || !pool.openSeasonCycleId))
    return blocked("Needs an open Season in the designated QA garden for the relay Campaign.");
  const readSeason = () =>
    rpc.readContract({
      ...contract,
      functionName: "getCycle",
      args: [pool.openSeasonCycleId],
    }) as Promise<{
      poolId: bigint;
      cycleType: number;
      state: number;
      startTime: bigint;
      endTime: bigint;
    }>;
  if (!season) {
    const selected = await readSeason();
    expect(selected).toMatchObject({ poolId, cycleType: 0, state: 2 });
    const expired = selected.endTime < (await rpc.getBlock()).timestamp;
    // Older Hub releases show chain state even after the end date.
    const standing = existing.getByText(expired ? /^(Ended|Open)$/ : /^Open$/);
    await expect(standing).toBeVisible({
      timeout: 30000,
    });
    if (expired)
      test.info().annotations.push({
        type: "fixture",
        description:
          "The Season is past its end date and open on chain. Hub label: " +
          (await standing.innerText()),
      });
  }
  const start = cycles.getByRole("button", { name: "Start " + kind, exact: true });
  if (
    season &&
    (await cycles.getByRole("button", { name: "Open to the Garden", exact: true }).isVisible())
  )
    return blocked("Needs a QA pool with no seeded Season awaiting opening.");
  await expect(start).toBeEnabled();
  await start.click();
  const dialog = hub.getByRole("dialog", { name: "Start a " + kind });
  const token = createHash("sha256")
    .update(process.env.GREEN_GOODS_QA_JOB ?? "preview")
    .digest("hex")
    .slice(0, 16);
  const name = "SYNTHETIC QA ONLY - " + caseId + " " + token;
  await expect(dialog).toBeVisible();
  const field = dialog.getByRole("textbox", { name: /^Name(?:\s*\*)?$/i });
  await expect(field).toBeEditable();
  await field.fill(name);
  const dates = await hub.evaluate(() => {
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    const first = day(0),
      last = day(2);
    return {
      first,
      last,
      start: Date.parse(first + "T00:00:00") / 1000,
      end: Date.parse(last + "T23:59:59") / 1000,
    };
  });
  await dialog.getByLabel(/^Starts(?:\s*\*)?$/i).fill(dates.first);
  await dialog.getByLabel(/^Runs through(?:\s*\*)?$/i).fill(dates.last);
  const next = dialog.getByRole("button", { name: "Next", exact: true });
  await next.click();
  await dialog.getByText("Garden-led (standard)", { exact: true }).click();
  for (const [role, percent] of [
    ["Gardeners", "60"],
    ["Treasury", "15"],
    ["Steward", "10"],
    ["Evaluator", "5"],
    ["Community", "5"],
    ["Funder", "5"],
  ]) {
    await expect(dialog.getByLabel(role, { exact: true })).toHaveValue(percent);
  }
  await next.click();
  const count = pool.state === 2 ? 3 : 2;
  await expect(
    dialog.getByText(
      count === 3
        ? "Your wallet will ask you 3 times, one after another."
        : "Your wallet will ask you twice, one after the other.",
      { exact: true }
    )
  ).toBeVisible();
  await expect(dialog).toContainText(name);
  const submit = dialog.getByRole("button", {
    name: season ? "Open to the Garden" : "Open Campaign",
    exact: true,
  });
  await expect(submit).toBeEnabled();
  if (mode === "preview") return;
  const type = season ? 0 : 1,
    from = BigInt(dates.start),
    to = BigInt(dates.end);
  const campaignFitsSeason = async () => {
    const [[currentId, current], selected, { timestamp }] = await Promise.all([
      readPool(),
      readSeason(),
      rpc.getBlock(),
    ]);
    return (
      currentId === poolId &&
      current.openSeasonCycleId === pool.openSeasonCycleId &&
      selected.poolId === poolId &&
      selected.cycleType === 0 &&
      selected.state === 2 &&
      selected.startTime <= timestamp &&
      timestamp < selected.endTime &&
      selected.startTime <= from &&
      to <= selected.endTime
    );
  };
  if (!season && !(await campaignFitsSeason()))
    blocked("Needs a running QA Season that contains all the requested Campaign dates.");
  const seededId = async () => {
    const seedHash = qa.broadcasts[0];
    if (!seedHash || !isHash(seedHash))
      throw new Error("Expected the seed broadcast before opening the cycle");
    const receipt = await canonicalReceipt(arbitrum, seedHash, { waitForReader: true });
    expect(getAddress(receipt.from)).toBe(steward);
    expect(getAddress(receipt.to!)).toBe(moduleAddress);
    const logs = parseEventLogs({
      abi,
      eventName: "CycleSeeded",
      logs: receipt.logs.filter((l) => getAddress(l.address) === moduleAddress),
    });
    expect(logs).toHaveLength(1);
    const event = logs[0].args as {
      cycleId: bigint;
      poolId: bigint;
      cycleType: number;
      startTime: bigint;
      endTime: bigint;
    };
    expect(event).toMatchObject({ poolId, cycleType: type, startTime: from, endTime: to });
    return event.cycleId;
  };
  let nextIndex = 0;
  await qa.authorizeWrite(hub, garden, {
    requests: [
      /^https:\/\/agent\.greengoods\.app\/api\/uploads\/sign$/,
      /^https:\/\/uploads\.pinata\.cloud\//,
    ],
    contracts: [moduleAddress],
    acceptsCall: async (data) => {
      const i = nextIndex++;
      if (i !== qa.broadcasts.length || i >= count) return false;
      if (!season && !(await campaignFitsSeason())) return false;
      if (i === 0) {
        const call = decodeFunctionData({ abi, data });
        const cid = call.args?.[4];
        if (
          call.functionName !== "seedCycle" ||
          typeof cid !== "string" ||
          !/^(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(cid)
        )
          return false;
        if (
          data !==
          encodeFunctionData({
            abi,
            functionName: "seedCycle",
            args: [poolId, type, from, to, cid],
          })
        )
          return false;
        const response = await hub.request.get("https://gateway.pinata.cloud/ipfs/" + cid, {
          timeout: 25000,
        });
        if (!response.ok()) return false;
        const doc = await response.json();
        return doc.version === 1 && doc.name === name && Object.keys(doc).length === 2;
      }
      if (count === 3 && i === 1)
        return data === encodeFunctionData({ abi, functionName: "openPool", args: [poolId] });
      const [, current] = await readPool();
      if (current.openSeasonCycleId !== pool.openSeasonCycleId) return false;
      return (
        data ===
        encodeFunctionData({
          abi,
          functionName: "openCycle",
          args: [await seededId(), allocation, recognition],
        })
      );
    },
  });
  await submit.click();
  await expect(
    dialog.getByText("The " + kind.toLowerCase() + " is open", { exact: true })
  ).toBeVisible({ timeout: 150000 });
  expect(qa.broadcasts).toHaveLength(count);
  await qa.confirmBroadcasts();
  const id = await seededId();
  const cycle = await rpc.readContract({ ...contract, functionName: "getCycle", args: [id] });
  expect(cycle).toMatchObject({
    poolId,
    cycleType: type,
    state: 2,
    startTime: from,
    endTime: to,
    allocation,
    recognitionPolicy: recognition,
  });
  expect((await readPool())[1].openSeasonCycleId).toBe(season ? id : pool.openSeasonCycleId);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  const row = season ? existing : cycles.getByTestId("pool-cycle-" + id);
  await expect(row).toContainText(name, { timeout: 60000 });
  await expect(row.getByText("Open", { exact: true })).toBeVisible();
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  await app.goto(new URL("/home/" + garden, profile.appOrigin).href);
  await app.getByTestId("garden-header").filter({ visible: true }).getByTestId("tab-pool").click();
  const card = app.locator('button[data-pressable="card"]').filter({ hasText: name });
  await expect(card.getByText(kind, { exact: true })).toBeVisible({ timeout: 60000 });
  await expect(card.getByText("Open", { exact: true })).toBeVisible();
  for (const stamp of [dates.start, dates.end]) {
    const label = await app.evaluate(
      (s) =>
        new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(
          new Date(s * 1000)
        ),
      stamp
    );
    await expect(card).toContainText(label);
  }
}

test.use({ identity: "steward" });
test.describe("Cycle form previews", () => {
  test("QA-CYCLE-SEASON Inspect the new Season through its wallet prompt count", async ({ qa }) =>
    exerciseCycle(qa, "ADM-057", "preview"));
  test("QA-CYCLE-CAMPAIGN Inspect the relay Campaign through its wallet prompt count", async ({
    qa,
  }) => exerciseCycle(qa, "ADM-038", "preview"));
});
test.describe("Cycle writes", () => {
  test.use({ writes: true });
  test("ADM-057 Start and open a Season in the QA garden", async ({ qa }) =>
    exerciseCycle(qa, "ADM-057", "write"));
  test("ADM-038 Open a relay Campaign beside the QA Season before making promises", async ({
    qa,
  }) => exerciseCycle(qa, "ADM-038", "write"));
  test("ADM-212 Start and open a Campaign through the two-prompt wizard", async ({ qa }) =>
    exerciseCycle(qa, "ADM-212", "write"));
});
