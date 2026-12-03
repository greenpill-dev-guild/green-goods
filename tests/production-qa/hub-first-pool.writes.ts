import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import {
  BaseError,
  createPublicClient,
  getAddress,
  http,
  MethodNotFoundRpcError,
  MethodNotSupportedRpcError,
  parseAbi,
  toFunctionSelector,
  type Address,
} from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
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

const rpc = createPublicClient({ chain: arbitrum, transport: http() });
const moduleAddress = getAddress(deployment.commitmentPoolingModule);
const abi = parseAbi([
  "struct Pool { address garden; uint8 poolType; uint8 state; bool proofEnabled; bool settlementEnabled; string charterCID; uint256 openSeasonCycleId; address settlementAdapter; uint32 liveCommitmentCount; uint32 nonTerminalCycleCount; }",
  "struct Allocation {uint16 gardeners; uint16 treasury; uint16 operator; uint16 evaluator; uint16 community; uint16 funder;}",
  "struct Recognition {uint16 equalParticipationBps; uint16 verifiedContributionBps;}",
  "function getPoolByGarden(address) view returns (uint256, Pool)",
  "function getPool(uint256) view returns (Pool)",
  "function nextCycleId() view returns (uint256)",
  "function isStewardOf(address,address) view returns(bool)",
  "function isOwnerOf(address,address) view returns(bool)",
  "function setPoolCharter(uint256,string)",
  "function setProviderOpenCommitmentCap(uint256,uint256)",
  "function markPoolReady(uint256)",
  "function seedCycle(uint256,uint8,uint64,uint64,string) returns(uint256)",
  "function openPool(uint256)",
  "function openCycle(uint256,Allocation,Recognition)",
  "function providerOpenCommitmentCapOf(uint256) view returns(uint256)",
  "error InvalidAllocation()",
]);
const purpose = "QA first season setup";
const name = "QA first season";
const cap = 24n;
const shares = {
  gardeners: 6000,
  treasury: 1500,
  operator: 1000,
  evaluator: 500,
  community: 500,
  funder: 500,
};
const recognition = { equalParticipationBps: 2000, verifiedContributionBps: 8000 };

function gardenAndSteward() {
  const actor = identityAddress("steward");
  if (!profile.gardenAddress || !actor || profile.chainId !== arbitrum.id)
    blocked("Needs the designated Arbitrum QA garden and its steward.");
  const garden = getAddress(profile.gardenAddress);
  expect(garden).not.toBe(getAddress(deployment.rootGarden.address));
  return { garden, steward: getAddress(actor) };
}

async function openHubPool(qa: QaCase, garden: Address) {
  const hub = await qa.openHub();
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  await hub.goto(new URL("/garden/pool?gardenId=" + garden, profile.hubOrigin).href);
  const status = hub.locator('[data-component="PoolStatusCard"]');
  const reader = hub.locator('[data-component="GardenPoolReaderView"]');
  const absent = hub.getByText("This garden has no commitment pool", { exact: true });
  await expect(status.or(reader).or(absent).first()).toBeVisible({ timeout: 45000 });
  if (await reader.isVisible())
    blocked("Needs pool management rights in the designated QA garden.");
  if (await absent.isVisible()) blocked("Needs a registered pool in the designated QA garden.");
  return { hub, status };
}

async function appPromises(qa: QaCase, garden: Address) {
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  await app.goto(new URL("/home/" + garden, profile.appOrigin).href);
  const tab = app.getByTestId("garden-header").filter({ visible: true }).getByTestId("tab-pool");
  await expect(tab).toHaveAccessibleName("Promises", { timeout: 30000 });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-current", "true");
}

test.use({ identity: "steward" });

test("QA-FIRST-POOL-READY A configured garden shows its pool status and opens Promises", async ({
  qa,
}) => {
  const { garden } = gardenAndSteward();
  const [id, pool] = await rpc.readContract({
    address: moduleAddress,
    abi,
    functionName: "getPoolByGarden",
    args: [garden],
  });
  if (!id || pool.state !== 3 || !pool.openSeasonCycleId)
    blocked("Needs an open pool with its first season in the designated QA garden.");
  expect(getAddress(pool.garden)).toBe(garden);
  const { status } = await openHubPool(qa, garden);
  await expect(status.getByText(/^Taking (?:promises|commitments)$/)).toBeVisible();
  await appPromises(qa, garden);
});

async function reachReview(hub: Page) {
  const dialog = hub.getByRole("dialog", { name: "Set Up Promises", exact: true });
  const next = dialog.getByRole("button", { name: "Next", exact: true });
  await dialog.getByLabel("What this pool is for", { exact: true }).fill(purpose);
  await dialog
    .getByLabel("How many promises one person can hold at once", { exact: true })
    .fill(String(cap));
  await next.click();
  await dialog.getByLabel(/^Name(?:\s*\*)?$/).fill(name);
  await next.click();
  await dialog.getByText("Garden-led (standard)", { exact: true }).click();
  await next.click();
  await expect(
    dialog.getByText("Your wallet will ask you 6 times, one after another.", { exact: true })
  ).toBeVisible();
  const checklist = dialog.getByTestId("pool-setup-writes");
  await expect(checklist.getByRole("listitem")).toHaveCount(6);
  for (const [i, title] of [
    "Write the agreement",
    "Set the promise limit",
    "Mark the pool ready",
    "Prepare the season",
    "Open the pool",
    "Open the season with its split",
  ].entries())
    await expect(
      checklist.getByRole("listitem").nth(i).getByTitle(title, { exact: true })
    ).toBeVisible();
  return dialog;
}

test("ADM-056 Set up a registered NotReady pool and review its first season", async ({ qa }) => {
  const { garden } = gardenAndSteward();
  const { hub, status } = await openHubPool(qa, garden);
  const checklist = status.getByRole("list", { name: "Setup checklist", exact: true });
  if (!(await checklist.count()))
    blocked(
      "Needs a steward-managed registered NotReady QA pool. First setup permanently advances the current pool."
    );
  await expect(checklist.getByRole("listitem")).not.toHaveCount(0);
  await hub.getByRole("button", { name: "Set Up Promises", exact: true }).click();
  const review = await reachReview(hub);
  const submit = review.getByRole("button", { name: "Set Up and Open", exact: true });
  // Exercise a real pin refusal in the UI. The request never leaves the browser.
  const pin = /\/api\/uploads\/sign(?:\?|$)/;
  const attempts: Array<{ source: string; gardenAddress: string }> = [];
  await hub.route(pin, async (route) => {
    const payload = route.request().postDataJSON();
    attempts.push(payload);
    await route.fulfill({ status: 503, contentType: "application/json", body: '{"ok":false}' });
  });
  for (let retry = 0; retry < 2; retry++) {
    const previous = attempts.length;
    await submit.click();
    await expect.poll(() => attempts.length).toBeGreaterThan(previous);
    expect(attempts[previous].source).toBe("commitment-cycle-metadata");
    expect(getAddress(attempts[previous].gardenAddress)).toBe(garden);
    await expect(
      review.getByText(/The name could not be stored, so nothing was sent/)
    ).toBeVisible();
    await expect(review).toContainText(name);
    await expect(
      review.getByTestId("pool-setup-writes").locator('[data-status="pending"]')
    ).toHaveCount(6);
    await expect(submit).toBeEnabled();
  }
  expect(qa.broadcasts).toHaveLength(0);
  blocked(
    "Pin failure and repeat submission verified. Full live setup needs a resettable NotReady pool and approved wallet and passkey runs."
  );
});

// Pin the historical QA state once in the private profile. The simulation executes against the
// real module on that block and drops every change, so the same first season can run again.
async function runPoolSimulation() {
  const rpc = createPublicClient({
    chain: arbitrum,
    transport: http(process.env.ARBITRUM_RPC_URL),
  });
  const { garden, steward } = gardenAndSteward();
  const config = process.env.GREEN_GOODS_QA_CONFIG;
  const blockValue =
    process.env.GREEN_GOODS_QA_POOL_SETUP_BLOCK ??
    (config ? JSON.parse(readFileSync(config, "utf8")).poolSetupNotReadyBlock : undefined);
  if (blockValue !== undefined && !/^[1-9]\d*$/.test(String(blockValue)))
    throw new Error("The QA pool setup block must be a positive decimal Arbitrum block number.");
  expect(await rpc.getChainId()).toBe(arbitrum.id);
  const block = await rpc.getBlock(blockValue ? { blockNumber: BigInt(blockValue) } : {});
  if (blockValue) {
    // Probe using only the public module before asking the archive about a QA identity.
    expect(await rpc.getCode({ address: moduleAddress, blockNumber: block.number })).toMatch(
      /^0x[0-9a-f]+$/i
    );
  }
  const target = { address: moduleAddress, abi, blockNumber: block.number } as const;
  const [poolId, initial] = await rpc.readContract({
    ...target,
    functionName: "getPoolByGarden",
    args: [garden],
  });
  if (!poolId || initial.state !== 1)
    blocked(
      "Needs poolSetupNotReadyBlock at an Arbitrum block where the designated garden was registered and NotReady and the QA steward held the role."
    );
  expect(getAddress(initial.garden)).toBe(garden);
  const hats = {
    ...target,
    address: getAddress(deployment.hatsModule),
    args: [garden, steward],
  } as const;
  const [isSteward, isOwner] = await Promise.all([
    rpc.readContract({ ...hats, functionName: "isStewardOf" }),
    rpc.readContract({ ...hats, functionName: "isOwnerOf" }),
  ]);
  if (!isSteward && !isOwner)
    blocked(
      "Needs a QA identity holding the steward or owner hat in this garden at the selected block."
    );
  const id = await rpc.readContract({ ...target, functionName: "nextCycleId" });
  const send = { to: moduleAddress, abi, account: steward } as const;
  const open = { ...send, functionName: "openCycle", args: [id, shares, recognition] } as const;
  const [run] = await rpc.simulateBlocks({
    blockNumber: block.number,
    blocks: [
      {
        calls: [
          { ...send, functionName: "setPoolCharter", args: [poolId, "qa-charter"] },
          { ...send, functionName: "setProviderOpenCommitmentCap", args: [poolId, cap] },
          { ...send, functionName: "markPoolReady", args: [poolId] },
          {
            ...send,
            functionName: "seedCycle",
            args: [poolId, 0, block.timestamp, block.timestamp + 604800n, "qa-first-season"],
          },
          { ...send, functionName: "openPool", args: [poolId] },
          { ...open, args: [id, { ...shares, gardeners: 0 }, recognition] as const },
          { ...send, functionName: "getPool", args: [poolId] },
          open,
          { ...send, functionName: "getPool", args: [poolId] },
          {
            to: getAddress(deployment.commitmentRegistry),
            abi,
            functionName: "providerOpenCommitmentCapOf",
            args: [poolId],
          },
        ],
      },
    ],
  });
  expect(run.calls.map((call) => call.status)).toEqual([
    "success",
    "success",
    "success",
    "success",
    "success",
    "failure",
    "success",
    "success",
    "success",
    "success",
  ]);
  expect(run.calls[3].result).toBe(id);
  expect(run.calls[5].data).toBe(toFunctionSelector("InvalidAllocation()"));
  expect(run.calls[6].result).toMatchObject({
    garden: initial.garden,
    state: 3,
    openSeasonCycleId: 0n,
    nonTerminalCycleCount: 1,
  });
  expect(run.calls[8].result).toMatchObject({
    garden: initial.garden,
    state: 3,
    charterCID: "qa-charter",
    openSeasonCycleId: id,
    nonTerminalCycleCount: 1,
  });
  expect(run.calls[9].result).toBe(cap);
}

test("QA-FIRST-POOL-SIMULATION The six setup calls open one season after a failed final call", async () => {
  try {
    await runPoolSimulation();
  } catch (error) {
    if (!(error instanceof BaseError)) throw error;
    if (
      /missing trie node|historical state .*not available|state (?:is )?pruned/i.test(error.message)
    )
      blocked("Needs an Arbitrum archive RPC retaining the designated pool setup block.");
    if (
      /eth_simulateV1/i.test(error.message) &&
      error.walk(
        (cause) =>
          cause instanceof MethodNotFoundRpcError || cause instanceof MethodNotSupportedRpcError
      )
    )
      blocked("Needs an Arbitrum archive RPC supporting eth_simulateV1 for unsigned execution.");
    // viem error messages may contain the private RPC URL. Keep only the error class.
    throw new Error(
      "Arbitrum RPC failed during the unsigned pool setup check (" + error.name + ")."
    );
  }
});
