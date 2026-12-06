import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import {
  createPublicClient,
  decodeFunctionData,
  getAddress,
  http,
  parseAbi,
  type Address,
} from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { getJsonByHash } from "../../packages/shared/src/modules/data/ipfs/resolve";
import { holdSends } from "./qa-hub-acts";
import {
  blocked,
  expect,
  profile,
  signInHub,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

const address = getAddress(deployment.commitmentPoolingModule);
const rpc = createPublicClient({ chain: arbitrum, transport: http() });
const abi = parseAbi([
  "struct Pool { address garden; uint8 poolType; uint8 state; bool proofEnabled; bool settlementEnabled; string charterCID; uint256 openSeasonCycleId; address settlementAdapter; uint32 liveCommitmentCount; uint32 nonTerminalCycleCount; }",
  "function getPoolByGarden(address) view returns (uint256, Pool)",
  "function setPoolCharter(uint256,string)",
  "function setProviderOpenCommitmentCap(uint256,uint256)",
]);
const contract = { address, abi };
const capOf = (id: bigint) =>
  rpc.readContract({
    address: getAddress(deployment.commitmentRegistry),
    abi: parseAbi(["function providerOpenCommitmentCapOf(uint256) view returns (uint256)"]),
    functionName: "providerOpenCommitmentCapOf",
    args: [id],
  });
const poolFor = (garden: Address) =>
  rpc.readContract({ ...contract, functionName: "getPoolByGarden", args: [garden] });

async function agreement(raw: string) {
  const cid = raw.replace(/^ipfs:\/\//, "");
  if (!/^(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(cid))
    throw new Error("Invalid pool charter CID");
  return getJsonByHash<{ purpose: string; version: number }>(cid);
}

async function settings(hub: Page) {
  await hub
    .locator('[data-component="PoolStatusCard"]')
    .getByRole("button", { name: "Edit Pool", exact: true })
    .click();
  const dialog = hub.getByRole("dialog").filter({
    has: hub.getByRole("heading", { name: "Pool Settings", exact: true }),
  });
  return {
    dialog,
    purpose: dialog.getByRole("textbox", { name: "What this pool is for", exact: true }),
    cap: dialog.getByRole("textbox", {
      name: /^How many (?:promises|commitments) one person can hold at once$/,
    }),
  };
}

type Settings = { purpose: string; cap: bigint };

async function exercise(qa: QaCase, preview: boolean) {
  if (profile.chainId !== arbitrum.id || !profile.gardenAddress)
    blocked("Needs the designated Arbitrum QA garden.");
  const garden = getAddress(profile.gardenAddress);
  expect(garden).not.toBe(getAddress(deployment.rootGarden.address));
  const [id, pool] = await poolFor(garden);
  if (!id || pool.poolType !== 0 || ![2, 3, 4].includes(pool.state) || !pool.charterCID)
    blocked("Needs a local, editable QA pool with existing agreement and promise limit.");
  expect(getAddress(pool.garden)).toBe(garden);
  const original: Settings = {
    purpose: (await agreement(pool.charterCID)).purpose,
    cap: await capOf(id),
  };
  if (!original.purpose?.trim() || original.purpose.length > 420 || original.cap === 0n)
    blocked(
      "Needs an existing agreement and positive limit that can both be restored in the editor."
    );

  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  await hub.setViewportSize({ width: 1280, height: 900 });
  const url = new URL("/garden/pool", profile.hubOrigin);
  url.searchParams.set("gardenId", garden);
  await hub.goto(url.href);
  const status = hub.locator('[data-component="PoolStatusCard"]');
  const reader = hub.locator('[data-component="GardenPoolReaderView"]');
  await expect(status.or(reader).first()).toBeVisible({ timeout: 45_000 });
  if (await reader.isVisible()) blocked("Needs management access to the designated QA pool.");

  const job = process.env.GREEN_GOODS_QA_JOB ?? "read-only";
  const marker = createHash("sha256").update(job).digest("hex").slice(0, 12);
  const updated = { purpose: "QA pool settings " + marker, cap: original.cap + 1n };
  if (original.purpose === updated.purpose || original.purpose.startsWith("QA pool settings "))
    blocked(
      "Reconcile a prior QA settings attempt and restore the recorded values before retrying."
    );

  const edit = async (before: Settings, after: Settings, initialCID: string) => {
    const { dialog, purpose, cap } = await settings(hub);
    await expect(purpose).toHaveValue(before.purpose, { timeout: 45_000 });
    await expect(cap).toHaveValue(String(before.cap));
    await purpose.fill(after.purpose);
    await cap.fill(String(after.cap));
    await expect(
      dialog.getByText("Your wallet will ask you twice, one after the other.", { exact: true })
    ).toBeVisible();
    const save = dialog.getByRole("button", { name: "Save Settings", exact: true });
    await expect(save).toBeEnabled();
    if (preview) {
      await hub.keyboard.press("Escape");
      await hub.getByRole("button", { name: "Discard", exact: true }).click();
      await expect(dialog).toBeHidden();
      return;
    }

    const prior = qa.broadcasts.length;
    let expectedCID: string | undefined;
    await qa.authorizeWrite(hub, garden, {
      contracts: [address],
      requests: [
        /^https:\/\/agent\.greengoods\.app\/api\/uploads\/sign$/,
        /^https:\/\/uploads\.pinata\.cloud\//,
      ],
      acceptsCall: async (data) => {
        const call = decodeFunctionData({ abi, data });
        const [currentId, live] = await poolFor(garden);
        if (currentId !== id || live.state !== pool.state || (await capOf(id)) !== before.cap)
          return false;
        if (qa.broadcasts.length === prior && call.functionName === "setPoolCharter") {
          const [target, cid] = call.args;
          if (target !== id || live.charterCID !== initialCID) return false;
          const document = await agreement(cid);
          if (document.version !== 1 || document.purpose !== after.purpose) return false;
          expectedCID = cid;
          return true;
        }
        return (
          qa.broadcasts.length === prior + 1 &&
          call.functionName === "setProviderOpenCommitmentCap" &&
          expectedCID !== undefined &&
          live.charterCID === expectedCID &&
          call.args[0] === id &&
          call.args[1] === after.cap
        );
      },
    });
    await save.click();
    await expect(dialog.getByText("Settings saved.", { exact: true })).toBeVisible({
      timeout: 120_000,
    });
    const changes = dialog.getByTestId("pool-setup-writes");
    await expect(changes.getByText("Agreement written", { exact: true })).toBeVisible();
    await expect(changes.getByText(/^(?:Promise|Commitment) limit set$/)).toBeVisible();
    expect(qa.broadcasts).toHaveLength(prior + 2);
    await qa.confirmBroadcasts();
    expect((await poolFor(garden))[1].charterCID).toBe(expectedCID);
    expect(await capOf(id)).toBe(after.cap);
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    await expect(status.getByText(after.purpose, { exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(status.getByText(after.cap + " per person at once", { exact: true })).toBeVisible({
      timeout: 45_000,
    });
  };

  await edit(original, updated, pool.charterCID);
  if (!preview) await edit(updated, original, (await poolFor(garden))[1].charterCID);
}

test.use({ identity: "steward" });
test("QA-POOL-SETTINGS Preview both wallet prompts and discard the unsent changes", async ({
  qa,
}) => exercise(qa, true));

test.describe("Scoped pool settings", () => {
  test.use({ writes: true });
  test("ADM-147 Save an agreement and limit, verify each change, then restore both", async ({
    qa,
  }) => exercise(qa, false));
});

// ADM-148: a save stopped partway. QA-POOL-SETTINGS is its read-only preview; the write confirms the
// agreement, declines the limit at the wallet, retries only the limit, then restores both.
test.describe("Scoped pool settings stopped partway", () => {
  test.use({ writes: true });
  test("ADM-148 A settings save stopped partway says what was saved, and Try Again sends only the rest", async ({
    qa,
  }) => {
    if (profile.chainId !== arbitrum.id || !profile.gardenAddress)
      blocked("Needs the designated Arbitrum QA garden.");
    const garden = getAddress(profile.gardenAddress);
    const [id, pool] = await poolFor(garden);
    if (!id || pool.poolType !== 0 || ![2, 3, 4].includes(pool.state) || !pool.charterCID)
      blocked("Needs a local, editable QA pool with existing agreement and promise limit.");
    const original: Settings = {
      purpose: (await agreement(pool.charterCID)).purpose,
      cap: await capOf(id),
    };
    const marker = createHash("sha256")
      .update(process.env.GREEN_GOODS_QA_JOB ?? "")
      .digest("hex");
    const updated = {
      purpose: "QA pool settings partial " + marker.slice(0, 12),
      cap: original.cap + 1n,
    };
    if (original.purpose.startsWith("QA pool settings"))
      blocked("Reconcile a prior QA settings attempt and restore the recorded values first.");
    const hub = await qa.openHub("/");
    await skipTermsWhenAsked(hub);
    await signInHub(hub);
    await hub.setViewportSize({ width: 1280, height: 900 });
    const url = new URL("/garden/pool", profile.hubOrigin);
    url.searchParams.set("gardenId", garden);
    await hub.goto(url.href);
    const status = hub.locator('[data-component="PoolStatusCard"]');
    await expect(status).toBeVisible({ timeout: 45_000 });
    const sends = await holdSends(hub);
    const expected = [
      { fn: "setPoolCharter", purpose: updated.purpose },
      { fn: "setProviderOpenCommitmentCap", cap: updated.cap },
      { fn: "setPoolCharter", purpose: original.purpose },
      { fn: "setProviderOpenCommitmentCap", cap: original.cap },
    ] as const;
    await qa.authorizeWrite(hub, garden, {
      contracts: [address],
      requests: [
        /^https:\/\/agent\.greengoods\.app\/api\/uploads\/sign$/,
        /^https:\/\/uploads\.pinata\.cloud\//,
      ],
      acceptsCall: async (data) => {
        const step = expected[qa.broadcasts.length];
        if (!step) return false;
        const call = decodeFunctionData({ abi, data });
        if (call.functionName !== step.fn || call.args[0] !== id) return false;
        if ("cap" in step) return call.args[1] === step.cap;
        const document = await agreement(String(call.args[1]));
        return document.version === 1 && document.purpose === step.purpose;
      },
    });
    const save = async (from: Settings, to: Settings) => {
      const { dialog, purpose, cap } = await settings(hub);
      await expect(purpose).toHaveValue(from.purpose, { timeout: 45_000 });
      await purpose.fill(to.purpose);
      await cap.fill(String(to.cap));
      await expect(
        dialog.getByText("Your wallet will ask you twice, one after the other.", { exact: true })
      ).toBeVisible();
      await dialog.getByRole("button", { name: "Save Settings", exact: true }).click();
      return dialog;
    };
    const dialog = await save(original, updated);
    await sends.waitForAsk(1);
    await sends.release();
    await sends.waitForAsk(2);
    await sends.decline();
    await expect(
      dialog.getByText("The new agreement is saved. The promise limit is not.", { exact: true })
    ).toBeVisible({ timeout: 120_000 });
    await expect(dialog.getByText(/^Your wallet will ask once more\./)).toBeVisible();
    expect(qa.broadcasts).toHaveLength(1);
    await qa.confirmBroadcasts();
    expect(await capOf(id)).toBe(original.cap);
    await dialog.getByRole("button", { name: "Try Again", exact: true }).click();
    await sends.waitForAsk(3);
    await sends.release();
    await expect(dialog.getByText("Settings saved.", { exact: true })).toBeVisible({
      timeout: 120_000,
    });
    expect(qa.broadcasts).toHaveLength(2);
    await qa.confirmBroadcasts();
    expect(await capOf(id)).toBe(updated.cap);
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    // Restore both settings.
    const restore = await save(updated, original);
    for (const n of [4, 5]) {
      await sends.waitForAsk(n);
      await sends.release();
    }
    await expect(restore.getByText("Settings saved.", { exact: true })).toBeVisible({
      timeout: 120_000,
    });
    expect(qa.broadcasts).toHaveLength(4);
    await qa.confirmBroadcasts();
    expect(await capOf(id)).toBe(original.cap);
    expect((await agreement((await poolFor(garden))[1].charterCID)).purpose).toBe(original.purpose);
  });
});
