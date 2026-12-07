import type { Page } from "@playwright/test";
import { deployedIndexer, query } from "./qa-indexer";
import { createHash } from "node:crypto";
import {
  createPublicClient,
  http,
  parseAbi,
  getAddress,
  zeroAddress,
  type Address,
  type Abi,
  decodeFunctionData,
  type Hex,
} from "viem";
import { arbitrum } from "viem/chains";
import pooling from "../../packages/contracts/abis/ICommitmentPoolingModule.json";
import release from "../../packages/contracts/deployments/42161-latest.json";
import type { CommitmentCreationPayload } from "../../packages/shared/src/modules/commitment-pooling/job-types";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInHub,
  skipTermsNotice,
  type QaCase,
} from "./qa-test";

/** A Hub seed: ADM-125's support request, ADM-140's garden work, or PWA-118's two-confirmer fixture. */
export type SeedCase = "ADM-125" | "ADM-140" | "QA-FIXTURE-TWO-CONFIRMERS";
export const moduleAddress = getAddress(release.commitmentPoolingModule);
export const abi = pooling as Abi;
export const rpc = createPublicClient({ chain: arbitrum, transport: http() });
const gardenAbi = parseAbi([
  "function isOwner(address) view returns (bool)",
  "function isOperator(address) view returns (bool)",
  "function isGardener(address) view returns (bool)",
]);
/**
 * One title per job and case (and copy, for a case that places several), so a rerun never mistakes
 * another job's record for its own. The App's composer and the Hub's seed form keep 60 characters
 * (COMMITMENT_TITLE_MAX_LENGTH), so a long ID shortens the job token.
 */
export function fixtureTitle(id: string, copy?: number): string {
  const head = `SYNTHETIC QA ONLY - ${id}${copy ? ` ${copy}` : ""}`;
  const token = createHash("sha256")
    .update(process.env.GREEN_GOODS_QA_JOB ?? "read-only preview")
    .digest("hex")
    .slice(0, Math.min(16, 60 - head.length - 1));
  return `${head} ${token}`;
}
export const titleFor = (caseId: SeedCase) => fixtureTitle(caseId);
export async function context() {
  const configured = identityAddress("steward"),
    member = identityAddress("gardener");
  if (profile.chainId !== 42161 || !profile.gardenAddress || !configured || !member)
    return blocked("Needs the designated Arbitrum QA garden and both QA identities.");
  const garden = getAddress(profile.gardenAddress),
    creator = getAddress(configured),
    gardener = getAddress(member);
  expect(garden).not.toBe(getAddress(release.rootGarden.address));
  expect(creator).not.toBe(gardener);
  const [poolId, pool] = (await rpc.readContract({
    address: moduleAddress,
    abi,
    functionName: "getPoolByGarden",
    args: [garden],
  })) as [bigint, { state: number; garden: Address }];
  if (!poolId || pool.state !== 3) blocked("Needs an open pool in the designated garden.");
  expect(pool.garden).toBe(garden);
  const role = { address: garden, abi: gardenAbi } as const;
  const [owner, operator, canClaim] = await Promise.all([
    rpc.readContract({ ...role, functionName: "isOwner", args: [creator] }),
    rpc.readContract({ ...role, functionName: "isOperator", args: [creator] }),
    rpc.readContract({ ...role, functionName: "isGardener", args: [gardener] }),
  ]);
  const registry = {
    address: getAddress(release.commitmentRegistry),
    abi: parseAbi([
      "function openCommitmentCountOf(uint256,address) view returns (uint256)",
      "function providerOpenCommitmentCapOf(uint256) view returns (uint256)",
    ]),
  } as const;
  const [count, cap] = await Promise.all([
    rpc.readContract({
      ...registry,
      functionName: "openCommitmentCountOf",
      args: [poolId, gardener],
    }),
    rpc.readContract({ ...registry, functionName: "providerOpenCommitmentCapOf", args: [poolId] }),
  ]);
  return {
    garden,
    creator,
    gardener,
    poolId,
    canSeed: owner || operator,
    canClaim,
    hasRoom: count < cap,
  };
}
export type LocalContext = Awaited<ReturnType<typeof context>>;

/**
 * The UID of the one action with this title the Hub's Action chooser offers, read with the query
 * the Hub sends (getActions in packages/shared/src/modules/data/greengoods.ts): the chain's newest
 * 100 actions, of which the chooser enables those whose Work window has not ended. Undefined when
 * none is offered; more than one fails, since the preview could not tell them apart.
 */
async function openActionUID(hub: Page, title: string): Promise<string | undefined> {
  const { Action: actions } = await query<{
    Action: { id: string; title: string; endTime: string }[];
  }>(
    hub,
    await deployedIndexer(hub),
    `query QaSeedActions { Action(where: {chainId: {_eq: 42161}}, order_by: {createdAt: desc}, limit: 100) { id title endTime } }`,
    {}
  );
  const now = Date.now();
  const offered = actions.filter(
    (action) =>
      action.id.startsWith("42161-") &&
      action.title.trim().toLowerCase() === title.toLowerCase() &&
      Number(action.endTime) * 1000 >= now
  );
  expect(offered.length, `at most one open "${title}" action`).toBeLessThanOrEqual(1);
  return offered[0]?.id.slice("42161-".length);
}
export async function preview(qa: QaCase, id: SeedCase, ctx: LocalContext, requireCampaign = true) {
  if (!ctx.canSeed) blocked("Needs a steward of the local QA garden.");
  const hub = await qa.openHub();
  await signInHub(hub);
  await hub.goto(new URL("/garden/pool/seed?gardenId=" + ctx.garden, profile.hubOrigin).href);
  await skipTermsNotice(hub);
  const dialog = hub.getByRole("dialog").filter({ has: hub.getByLabel(/^title/i) });
  await expect(dialog).toBeVisible({ timeout: 45000 });
  // The title field is only on step one; use the named dialog for subsequent steps.
  const form = hub.getByRole("dialog", { name: /seed promises/i });
  const cycle = form.getByLabel(/what does this (?:promise|commitment) tie to/i);
  let cycleId = 0n;
  let cycleName = "";
  await expect(cycle).toBeVisible();
  if (id === "ADM-140" && requireCampaign) {
    const endpoint = await deployedIndexer(hub);
    const { CommitmentCycle: cycles } = await query<{ CommitmentCycle: { cycleId: string }[] }>(
      hub,
      endpoint,
      `query($pool:numeric!){CommitmentCycle(where:{chainId:{_eq:42161},poolId:{_eq:$pool},cycleType:{_eq:CAMPAIGN},state:{_eq:OPEN},seedSeen:{_eq:true}},order_by:{cycleId:desc}){cycleId}}`,
      { pool: String(ctx.poolId) }
    );
    if (!cycles.length) blocked("Needs an open Campaign in the designated QA garden.");
    cycleId = BigInt(cycles[0].cycleId);
    const option = cycle.locator('option[value="' + cycleId + '"]');
    await expect(option).toHaveCount(1);
    cycleName = (await option.innerText()).replace(/^campaign\s*·\s*/i, "");
    expect(
      await rpc.readContract({
        address: moduleAddress,
        abi,
        functionName: "getCycle",
        args: [cycleId],
      })
    ).toMatchObject({ poolId: ctx.poolId, cycleType: 1, state: 2 });
  }
  // Once the pool loads, the Hub moves an untouched Cycle onto the pool's live season. Choosing
  // No cycle before then leaves the field untouched, so the season replaced it and the Hub
  // refused the promise, unsent, because that season takes no more promises. The case chooses
  // only once the season's option is there.
  const { CommitmentCycle: seasons } = await query<{ CommitmentCycle: { cycleId: string }[] }>(
    hub,
    await deployedIndexer(hub),
    `query($pool:numeric!){CommitmentCycle(where:{chainId:{_eq:42161},poolId:{_eq:$pool},cycleType:{_eq:SEASON},state:{_in:[SEEDED,OPEN]}}){cycleId}}`,
    { pool: String(ctx.poolId) }
  );
  if (seasons.length)
    await expect(
      cycle.locator(seasons.map(({ cycleId: s }) => `option[value="${s}"]`).join(", ")),
      "the Cycle chooser offers the pool's season once the pool has loaded"
    ).not.toHaveCount(0, { timeout: 45_000 });
  await cycle.selectOption(String(cycleId));
  await expect(cycle).toHaveValue(String(cycleId));
  const work = id === "ADM-140";
  // PWA-118's fixture names the steward and the evaluator, and needs both to confirm.
  const named = id === "QA-FIXTURE-TWO-CONFIRMERS";
  const evaluator = identityAddress("evaluator");
  if (named && !evaluator) blocked("Needs the QA evaluator's address in the private settings.");
  await form.getByRole("radio", { name: work ? /garden work/i : /^support/i }).click();
  await form.getByRole("radio", { name: /the pool (?:asks|requests)/i }).click();
  const next = form.getByRole("button", { name: "Next", exact: true });
  if (work) {
    await next.click();
    await expect(form.getByLabel(/^title/i)).toBeVisible();
  }
  const title = titleFor(id);
  await form.getByLabel(/^title/i).fill(title);
  await next.click();
  // The Unit starts empty on the current seed form, so each kind names its own.
  const unit = work ? "hours" : "visits";
  await form.getByLabel(/^unit/i).fill(unit);
  await form.getByLabel(/^amount/i).fill("1");
  let actionUID: bigint | undefined;
  if (work) {
    // A loading chooser and an empty one both show only the placeholder, so the indexer says what
    // the Hub's finished load offers: none is Blocked, one is waited for, and a load that never
    // shows it fails.
    const uid = await openActionUID(hub, "Learning Reflection");
    if (!uid) blocked("Needs the active Learning Reflection action for this garden.");
    await form.getByRole("button", { name: "Add Action" }).click();
    const action = form.getByLabel("Action", { exact: true });
    // The chooser fills only once the Hub has read every action's instructions from IPFS.
    await expect(
      action.locator(`option[value="${uid}"]`),
      "the Action chooser offers Learning Reflection once the Hub's action list has loaded"
    ).toBeEnabled({ timeout: 45_000 });
    await expect(
      action.locator("option:enabled").filter({ hasText: /^Learning Reflection$/i })
    ).toHaveCount(1);
    actionUID = BigInt(uid);
    await action.selectOption(uid);
  }
  await next.click();
  await form.getByRole("radio", { name: /^open\b/i }).click();
  if (work) {
    const input = form.getByLabel(/^add a confirmer/i),
      add = form.getByRole("button", { name: "Add", exact: true });
    await input.fill(zeroAddress);
    await add.click();
    await expect(form.getByText(/enter a confirmer.s own name or address/i)).toBeVisible();
    await input.fill(ctx.creator);
    await add.click();
    await expect(form.getByRole("button", { name: /^remove /i })).toHaveCount(1);
    await input.fill(ctx.creator);
    await add.click();
    await expect(form.getByText("Already named.")).toBeVisible();
    await input.fill("");
  }
  if (named) {
    const input = form.getByLabel(/^add a confirmer/i),
      add = form.getByRole("button", { name: "Add", exact: true });
    for (const who of [ctx.creator, getAddress(evaluator!)]) {
      await input.fill(who);
      await add.click();
    }
    await expect(form.getByRole("button", { name: /^remove /i })).toHaveCount(2);
    await form.getByLabel("How many must confirm", { exact: true }).fill("2");
  }
  await next.click();
  const review = form.getByTestId("seed-review");
  await expect(review).toContainText(title);
  await expect(review).toContainText(/the pool (?:asks|requests)/i);
  await expect(review).toContainText(work ? /garden work/i : /support/i);
  if (cycleId === 0n) await expect(review).toContainText("No cycle (runs on its own)");
  if (work) {
    if (cycleName) await expect(review).toContainText(cycleName);
    await expect(review).toContainText(/learning reflection × 1/i);
    await expect(review).toContainText(/1 must confirm/i);
  }
  if (named) await expect(review).toContainText(/2 must confirm/i);
  await expect(form.getByRole("button", { name: "Create Promise", exact: true })).toBeEnabled();
  const acceptsCall = (data: Hex) => {
    const decoded = decodeFunctionData({ abi, data });
    if (decoded.functionName !== "createCommitment") return false;
    const p = decoded.args?.[0] as CommitmentCreationPayload;
    return (
      p.poolId === ctx.poolId &&
      p.cycleId === cycleId &&
      p.commitmentSeriesId === 0n &&
      p.onBehalfOf === zeroAddress &&
      p.direction === 1 &&
      p.commitmentType === (work ? 0 : 1) &&
      p.claimType === 1 &&
      p.claimMode === 0 &&
      p.targetUnits === 1n &&
      p.unitLabel === unit &&
      !p.requiresAssessment &&
      p.counterCommitmentId === 0n &&
      p.consideration.amount === 0n &&
      p.consideration.rail === 0 &&
      p.confirmationThreshold === (named ? 2 : 1) &&
      (named
        ? !p.requirements.length &&
          p.confirmers.length === 2 &&
          new Set(p.confirmers.map((c) => getAddress(c))).size === 2 &&
          p.confirmers.every((c) => [ctx.creator, getAddress(evaluator!)].includes(getAddress(c)))
        : work
          ? p.requirements.length === 1 &&
            p.requirements[0].actionUID === actionUID &&
            p.requirements[0].requiredCount === 1 &&
            p.confirmers.length === 1 &&
            getAddress(p.confirmers[0]) === ctx.creator
          : !p.requirements.length && !p.confirmers.length)
    );
  };
  return { hub, form, title, cycleId, acceptsCall };
}
