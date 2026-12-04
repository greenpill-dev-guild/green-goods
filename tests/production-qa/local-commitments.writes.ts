import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { encodeFunctionData, getAddress, parseEventLogs, type Address, type Hex } from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { canonicalReceipt } from "./qa-receipt";
import {
  abi,
  context,
  moduleAddress,
  preview,
  rpc,
  titleFor,
  type SeedCase,
} from "./qa-local-commitment";
import { blocked, expect, profile, signInApp, skipTermsNotice, test, type QaCase } from "./qa-test";

// Read the existing guard ledger. Only this job's confirmed creation can feed a take-up.
function creationHash(seed: string, garden: Address, creator: Address): Hex | undefined {
  const ledger = process.env.GREEN_GOODS_QA_LEDGER,
    job = process.env.GREEN_GOODS_QA_JOB;
  if (!ledger || !job) return blocked("Needs the guarded job and its environment ledger.");
  const dir = join(ledger, seed, [42161, garden, creator].join("-").toLowerCase());
  if (!existsSync(dir)) return;
  const hashes: Hex[] = [];
  for (const file of readdirSync(dir).filter((f) => /^claim-\d+\.json$/.test(f))) {
    const claim = JSON.parse(readFileSync(join(dir, file), "utf8"));
    if (claim.jobId !== job || claim.reconciled?.nothingSent === true) continue;
    if (!claim.reconciled) blocked(seed + " has an unreconciled attempt.");
    expect(claim.reconciled.hash).toMatch(/^0x[0-9a-f]{64}$/i);
    hashes.push(claim.reconciled.hash);
  }
  expect(hashes.length).toBeLessThanOrEqual(1);
  return hashes[0];
}
async function creation(hash: Hex, creator: Address) {
  const receipt = await canonicalReceipt(arbitrum, hash);
  expect(getAddress(receipt.from)).toBe(creator);
  expect(getAddress(receipt.to!)).toBe(moduleAddress);
  const events = parseEventLogs({
    abi,
    eventName: "CommitmentCreated",
    logs: receipt.logs.filter((l) => getAddress(l.address) === moduleAddress),
    strict: true,
  });
  expect(events).toHaveLength(1);
  const e = events[0].args as {
    creator: Address;
    commitmentId: bigint;
    poolId: bigint;
    cycleId: bigint;
  };
  expect(e.creator).toBe(creator);
  return e;
}
async function sent(qa: QaCase) {
  await expect.poll(() => qa.broadcasts.length, { timeout: 150_000 }).toBe(1);
  await qa.confirmBroadcasts();
  return qa.broadcasts[0] as Hex;
}
async function seed(qa: QaCase, id: SeedCase) {
  const ctx = await context();
  if (creationHash(id, ctx.garden, ctx.creator))
    blocked("This job already created its " + id + " record.");
  const { hub, form, title, cycleId, acceptsCall } = await preview(qa, id, ctx);
  await expect(form.getByTestId("seed-prompt-count")).toContainText(/wallet will ask you once/i);
  await qa.authorizeWrite(hub, ctx.garden, {
    requests: [
      /^https:\/\/agent\.greengoods\.app\/api\/uploads\/sign$/,
      /^https:\/\/uploads\.pinata\.cloud\//,
    ],
    contracts: [moduleAddress],
    acceptsCall,
  });
  await form.getByRole("button", { name: "Create Promise", exact: true }).click();
  const created = await creation(await sent(qa), ctx.creator);
  expect(created).toMatchObject({ poolId: ctx.poolId, cycleId });
  await expect(form.getByText("The promise is created", { exact: true })).toBeVisible({
    timeout: 90000,
  });
  await form.getByRole("button", { name: "Done", exact: true }).click();
  await expect(form).toBeHidden();
  const card = hub.getByTestId("pool-commitment-" + created.commitmentId);
  await expect(card).toContainText(title, { timeout: 15000 });
  await expect(hub.getByTestId("pool-queued").getByText(title, { exact: true })).toHaveCount(0);
}
async function takeUp(qa: QaCase, seed: SeedCase) {
  const ctx = await context();
  const hash = creationHash(seed, ctx.garden, ctx.creator);
  if (!hash) return blocked("Needs the " + seed + " creation receipt from this job.");
  if (!ctx.canClaim) blocked("The QA gardener needs membership in the delivery garden.");
  if (!ctx.hasRoom) blocked("Needs a free open-commitment slot for the QA gardener.");
  const local = await creation(hash, ctx.creator);
  expect(local.poolId).toBe(ctx.poolId);
  const id = local.commitmentId;
  const read = () =>
    rpc.readContract({
      abi,
      address: moduleAddress,
      functionName: "getCommitment",
      args: [id],
    }) as Promise<{ state: number; leadProvider: Address; poolId: bigint }>;
  const row = await read();
  expect(row).toMatchObject({
    creator: ctx.creator,
    claimType: 1,
    claimMode: 0,
    direction: 1,
    poolId: ctx.poolId,
    consideration: { amount: 0n },
  });
  if (row.state !== 2) blocked("Needs this job's open, unclaimed local Request.");
  const campaign = seed === "ADM-140";
  if (campaign) {
    const relay = creationHash("ADM-139", getAddress(deployment.rootGarden.address), ctx.creator);
    if (!relay)
      return blocked(
        "Needs this job's separate ADM-139 protocol Request to compare with the local Campaign record."
      );
    const protocol = await creation(relay, ctx.creator);
    expect(protocol.poolId).toBe(
      await rpc.readContract({ address: moduleAddress, abi, functionName: "protocolPoolId" })
    );
    expect(protocol.poolId).not.toBe(local.poolId);
    expect(protocol.commitmentId).not.toBe(id);
  }
  const app = await qa.openApp();
  await signInApp(app);
  await app.goto(new URL("/home/" + ctx.garden, profile.appOrigin).href);
  await skipTermsNotice(app);
  await app
    .getByTestId("garden-header")
    .filter({ visible: true })
    .getByTestId("tab-pool")
    .click({ timeout: 45000 });
  const card = app.getByRole("button").filter({ hasText: titleFor(seed) });
  if (campaign) {
    // The rail's accessible name uses the cycle name from its pinned metadata.
    const cycle = (await rpc.readContract({
      address: moduleAddress,
      abi,
      functionName: "getCycle",
      args: [local.cycleId],
    })) as { poolId: bigint; cycleType: number; state: number; metadataCID: string };
    expect(cycle).toMatchObject({ poolId: ctx.poolId, cycleType: 1, state: 2 });
    const cid = cycle.metadataCID.replace(/^ipfs:\/\//, "");
    expect(cid).toMatch(/^[a-z0-9]+$/i);
    const response = await app.request.get("https://gateway.pinata.cloud/ipfs/" + cid);
    expect(response.ok()).toBe(true);
    const meta = await response.json();
    expect(typeof meta.name).toBe("string");
    await app.getByRole("button", { name: "Show promises in " + meta.name, exact: true }).click();
  }
  await card.click({ timeout: 90000 });
  expect(new URL(app.url()).pathname.toLowerCase()).toBe(
    "/home/" + ctx.garden.toLowerCase() + "/commitments/" + id
  );
  const expected = encodeFunctionData({
    abi,
    functionName: "claimCommitment",
    args: [id, 1, ctx.garden],
  });
  await qa.authorizeWrite(app, ctx.garden, {
    requests: [],
    contracts: [moduleAddress],
    acceptsCall: (data) => data === expected,
  });
  await app.getByRole("button", { name: /^take this up$/i }).click();
  // Earlier App releases queue from the first button. Both variants must land exactly once.
  const review = app.getByRole("dialog", { name: "Review This Promise" });
  await expect
    .poll(async () => qa.broadcasts.length > 0 || (await review.isVisible()), { timeout: 90000 })
    .toBe(true);
  if (await review.isVisible())
    await review.getByRole("button", { name: "Confirm", exact: true }).click();
  await sent(qa);
  expect(await read()).toMatchObject({
    state: 3,
    leadProvider: ctx.gardener,
    counterparty: ctx.gardener,
    poolId: ctx.poolId,
    cycleId: local.cycleId,
  });
  for (const reload of [false, true]) {
    if (reload) await app.reload();
    await expect(app.locator('[data-component="CommitmentStatusBand"]')).toContainText(
      /add proof as you go/i,
      { timeout: 90000 }
    );
    const provider = app
      .locator('[data-component="FactRow"]')
      .filter({ has: app.getByText("Doing this", { exact: true }) });
    await expect(provider.locator("dd").getByText("You", { exact: true })).toBeVisible();
    await expect(app.getByRole("button", { name: /^take this up$/i })).toHaveCount(0);
  }
}
test.describe("Local garden creation", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-125 Create one local promise and see it in the pool without reloading", async ({
    qa,
  }) => seed(qa, "ADM-125"));
  test("ADM-140 Validate the Campaign promise and its independent named confirmer", async ({
    qa,
  }) => seed(qa, "ADM-140"));
});
test.describe("Local garden take-up", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-084 Take up the open local Request and retain its provider after reload", async ({
    qa,
  }) => takeUp(qa, "ADM-125"));
  test("PWA-049 Take up the separate local Campaign commitment as the member", async ({ qa }) =>
    takeUp(qa, "ADM-140"));
});
