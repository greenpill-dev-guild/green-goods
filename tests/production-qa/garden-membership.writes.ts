import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import pooling from "../../packages/contracts/abis/ICommitmentPoolingModule.json";
import { canonicalReceipt } from "./qa-receipt";
import { deployedIndexer, query } from "./qa-indexer";
import {
  parseAbi,
  parseEventLogs,
  type Abi,
  type Address,
  encodeFunctionData,
  getAddress,
} from "viem";
import {
  blocked,
  expect,
  profile,
  test,
  signInApp,
  skipTermsWhenAsked,
  type QaCase,
} from "./qa-test";
import { previewVerdict } from "../fixtures/qa-write-safety";
import {
  appGarden,
  flags,
  gardenAbi,
  exactRole,
  requireGardenerReset,
  hasCommitmentRole,
  landed,
  membershipTarget,
  jobTxs,
  rpc,
} from "./qa-membership";
test.describe("Membership fixtures", () => {
  test.use({ identity: "gardener" });
  test("QA-MEMBER-STATE Read the designated garden and test member", async ({ qa }) => {
    const state = await flags();
    const { header } = await appGarden(qa);
    const join = header.getByRole("button", { name: /^join garden$/i }),
      ask = header.getByRole("button", { name: /^(ask|request) to join/i });
    if (state.member) {
      await expect(join.or(ask)).toHaveCount(0);
    } else if (state.open && !state.full) await expect(join).toBeEnabled();
    else if (!state.open) await expect(ask).toBeEnabled();
    else blocked("The designated open garden is full.");
    test.info().annotations.push({
      type: "fixture",
      description: [
        state.open ? "open joining" : "closed joining",
        state.member ? "gardener already a member" : "gardener is a nonmember",
        state.manager ? "steward can manage" : "steward lacks manage rights",
        state.ownAccess ? "gardener also manages" : "gardener has no management rights",
      ].join(", "),
    });
  });
});

/** A writing step runs only after QA-MEMBER-STATE, the fixture read, passed in this job. */
function memberStatePassed() {
  const decision = previewVerdict("QA-MEMBER-STATE", profile.evidenceDir);
  if (!decision.passed) blocked(decision.reason ?? "QA-MEMBER-STATE did not pass in this job");
}

async function join(qa: QaCase) {
  memberStatePassed();
  const state = await flags();
  if (!state.open || state.member || state.full)
    blocked(
      "Needs open joining, space and a QA gardener who is not already a member of the designated garden."
    );
  const { garden, gardener } = membershipTarget();
  const maxGardeners = await rpc.readContract({
    address: garden,
    abi: gardenAbi,
    functionName: "maxGardeners",
  });
  if (maxGardeners !== 0n)
    blocked(
      "Needs an uncapped open QA garden. Removing the hat does not restore the garden's join counter."
    );
  await requireGardenerReset(true);
  const { app, header } = await appGarden(qa);
  const button = header.getByRole("button", { name: "Join Garden", exact: true });
  const expected = encodeFunctionData({ abi: gardenAbi, functionName: "joinGarden" });
  await qa.authorizeWrite(app, garden, {
    requests: [],
    contracts: [garden],
    acceptsCall: (data) => qa.broadcasts.length === 0 && data === expected,
  });
  await button.click();
  const dialog = app.getByRole("dialog", { name: "Join Garden", exact: true });
  await expect
    .poll(async () => (await dialog.isVisible()) || qa.broadcasts.length === 1)
    .toBe(true);
  if (await dialog.isVisible()) {
    await expect(dialog).toContainText(profile.gardenName!);
    await dialog.getByRole("button", { name: "Join", exact: true }).click();
  }
  await expect(app.getByText("Successfully joined garden", { exact: true }).first()).toBeVisible({
    timeout: 45000,
  });
  await expect(header.getByRole("button", { name: "Join Garden", exact: true })).toHaveCount(0);
  const receipt = await landed(qa, 1);
  expect(getAddress(receipt.to!)).toBe(garden);
  expect(getAddress(receipt.from)).toBe(gardener);
  expect(await exactRole(gardener, "isGardenerOf")).toBe(true);
  return app;
}

test.describe("Open-garden joining", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-051 Join the designated open garden and retain membership after reload", async ({
    qa,
  }) => {
    const app = await join(qa);
    await app.goto(new URL("/home/" + membershipTarget().garden, profile.appOrigin).href);
    const header = app.getByTestId("garden-header").filter({ visible: true });
    for (const reload of [false, true]) {
      if (reload) await app.reload();
      await expect(
        header.getByRole("heading", { name: profile.gardenName, exact: true })
      ).toBeVisible({ timeout: 45000 });
      await expect(header.getByRole("button", { name: /^join garden$/i })).toHaveCount(0);
    }
  });
});

const commitmentModule = getAddress(deployment.commitmentPoolingModule);
const commitmentAbi = pooling as Abi;
type TakeUpDirection = "Offer" | "Request";
interface PromiseRow {
  state: number;
  direction: number;
  claimType: number;
  claimMode: number;
  creator: Address;
  leadProvider: Address;
  counterparty: Address;
  poolId: bigint;
  consideration: { amount: bigint };
}
function promiseRow(id: bigint) {
  return rpc.readContract({
    abi: commitmentAbi,
    address: commitmentModule,
    functionName: "getCommitment",
    args: [id],
  }) as Promise<PromiseRow>;
}
async function takeUpFixture(direction: TakeUpDirection) {
  const file = process.env.GREEN_GOODS_QA_PROMISE_FIXTURES,
    job = process.env.GREEN_GOODS_QA_JOB;
  const { garden, gardener, steward } = membershipTarget(),
    key = "PWA-162-" + direction;
  if (!file || !job)
    return blocked(
      "Needs this job's two dedicated free, open individual promises and their QA creation receipts."
    );
  const designated = JSON.parse(readFileSync(file, "utf8"))[key];
  if (!designated)
    return blocked("Needs the private " + key + " QA creation receipt for this job.");
  expect(designated.job).toBe(job);
  expect(getAddress(designated.garden)).toBe(garden);
  expect(getAddress(designated.creator)).toBe(steward);
  expect(designated.creationHash).toMatch(/^0x[a-f\d]{64}$/i);
  const receipt = await canonicalReceipt(arbitrum, designated.creationHash);
  expect(getAddress(receipt.from)).toBe(steward);
  expect(getAddress(receipt.to!)).toBe(commitmentModule);
  const events = parseEventLogs({
    abi: commitmentAbi,
    eventName: "CommitmentCreated",
    logs: receipt.logs.filter((l) => getAddress(l.address) === commitmentModule),
  });
  expect(events).toHaveLength(1);
  const { commitmentId: id, poolId } = events[0].args as { commitmentId: bigint; poolId: bigint };
  const pool = (await rpc.readContract({
    abi: commitmentAbi,
    address: commitmentModule,
    functionName: "getPool",
    args: [poolId],
  })) as { garden: Address; state: number; poolType: number };
  expect(pool).toMatchObject({ garden, state: 3, poolType: 0 });
  const row = await promiseRow(id);
  expect(row).toMatchObject({
    poolId,
    direction: direction === "Offer" ? 0 : 1,
    claimType: 1,
    claimMode: 0,
    creator: steward,
    consideration: { amount: 0n },
  });
  if (row.state !== (direction === "Offer" ? 1 : 2))
    blocked("Needs this job's " + direction + " still open and unclaimed.");
  const title =
    "SYNTHETIC QA ONLY - " +
    key +
    " " +
    createHash("sha256").update(job).digest("hex").slice(0, 16);
  return { id, title, provider: direction === "Offer" ? steward : gardener, direction };
}
test.describe("Take up immediately after joining", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-162 Open both unpriced promises after joining and distinguish Offer and Request providers", async ({
    qa,
  }) => {
    memberStatePassed();
    const { garden, gardener } = membershipTarget();
    const targets = await Promise.all([takeUpFixture("Offer"), takeUpFixture("Request")]);
    expect(targets[0].id).not.toBe(targets[1].id);
    const hashes = jobTxs("PWA-051", gardener);
    if (!hashes.length)
      blocked("Needs PWA-051's confirmed, current-job join before taking up these promises.");
    expect(hashes).toHaveLength(1);
    const joined = await canonicalReceipt(arbitrum, hashes[0]);
    expect(getAddress(joined.from)).toBe(gardener);
    expect(getAddress(joined.to!)).toBe(garden);
    const tx = await rpc.getTransaction({ hash: hashes[0] });
    expect(tx.value).toBe(0n);
    expect(tx.input).toBe(encodeFunctionData({ abi: gardenAbi, functionName: "joinGarden" }));
    if (await hasCommitmentRole(gardener, joined.blockNumber - 1n))
      blocked(
        "Needs a PWA-051 applicant with no commitment-eligible hat before joining and a separately approved sole-hat reset."
      );
    const joinBlock = await rpc.getBlock({ blockNumber: joined.blockNumber });
    if (Date.now() / 1000 - Number(joinBlock.timestamp) >= 60)
      blocked("Needs PWA-162 to start within one minute of PWA-051's confirmed join.");
    expect(await exactRole(gardener, "isGardenerOf")).toBe(true);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    const pages = [app, await qa.browser.context.newPage()];
    await Promise.all(
      targets.map(async (f, i) => {
        const page = pages[i];
        await page.goto(
          new URL("/home/" + garden + "/commitments/" + f.id, profile.appOrigin).href
        );
        await expect(page.getByRole("heading", { name: f.title, exact: true })).toBeVisible({
          timeout: 45000,
        });
      })
    );
    const endpoint = await deployedIndexer(app);
    if (Date.now() / 1000 - Number(joinBlock.timestamp) >= 60)
      blocked("Needs both promises opened within one minute of the confirmed join.");
    for (const [i, f] of targets.entries()) {
      const page = pages[i],
        count = i + 1;
      await expect(page.getByRole("button", { name: "Take This Up", exact: true })).toBeEnabled();
      await expect(page.getByText(/you are not a member|join .* to take this up/i)).toHaveCount(0);
      const call = encodeFunctionData({
        abi: commitmentAbi,
        functionName: "claimCommitment",
        args: [f.id, 1, garden],
      });
      await qa.authorizeWrite(page, garden, {
        requests: [],
        contracts: [commitmentModule],
        acceptsCall: (actual) => actual === call,
      });
      const result = await query<{ Garden: { gardeners: string[] }[] }>(
        app,
        endpoint,
        "query($id:String!){Garden(where:{id:{_ilike:$id},chainId:{_eq:42161}}){gardeners}}",
        { id: garden }
      );
      expect(result.Garden).toHaveLength(1);
      if (result.Garden[0].gardeners.some((a) => a.toLowerCase() === gardener.toLowerCase()))
        blocked(
          "Needs " + f.direction + " taken up before the deployed indexer publishes the gardener."
        );
      await page.getByRole("button", { name: "Take This Up", exact: true }).click();
      const review = page.getByRole("dialog", { name: "Review This Promise" });
      await expect
        .poll(async () => (await review.isVisible()) || qa.broadcasts.length === count, {
          timeout: 90000,
        })
        .toBe(true);
      if (await review.isVisible())
        await review.getByRole("button", { name: "Confirm", exact: true }).click();
      const receipt = await landed(qa, count);
      expect(getAddress(receipt.from)).toBe(gardener);
      const events = parseEventLogs({
        abi: parseAbi([
          "event CommitmentAccepted(uint256 indexed commitmentId,address indexed claimant,address indexed counterparty,uint8 kind,address gardenContext,address leadProvider,address providerGarden,address payerGarden)",
        ]),
        eventName: "CommitmentAccepted",
        logs: receipt.logs.filter((log) => getAddress(log.address) === commitmentModule),
      });
      expect(events).toHaveLength(1);
      expect(events[0].args).toMatchObject({
        commitmentId: f.id,
        claimant: gardener,
        kind: 1,
        gardenContext: garden,
        leadProvider: f.provider,
      });
      expect(await promiseRow(f.id)).toMatchObject({
        state: 3,
        leadProvider: f.provider,
        counterparty: gardener,
      });
    }
    for (const [i, f] of targets.entries()) {
      const page = pages[i];
      await page.reload();
      const people = page
        .locator('[data-component="FactRow"]')
        .filter({ has: page.getByText("Doing this", { exact: true }) })
        .locator("dd");
      await expect(people).toBeVisible({ timeout: 90000 });
      if (f.direction === "Request")
        await expect(people.getByText("You", { exact: true })).toBeVisible();
      else {
        const address = people
          .locator('[title$="' + f.provider + '" i]')
          .or(people.getByText(f.provider, { exact: true }));
        await expect(address.first()).toBeAttached();
        await expect(people.getByText("You", { exact: true })).toHaveCount(0);
      }
      await expect(page.locator('[data-component="CommitmentStatusBand"]')).toContainText(
        f.direction === "Request"
          ? /add proof as you go/i
          : /nothing to do yet|you will be asked to confirm/i
      );
      await expect(page.getByRole("button", { name: "Take This Up", exact: true })).toHaveCount(0);
    }
  });
});
