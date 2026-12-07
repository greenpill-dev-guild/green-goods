import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { type Page } from "@playwright/test";
import {
  createPublicClient,
  encodeFunctionData,
  getAddress,
  http,
  type Address,
  type Hex,
} from "viem";
import { arbitrum } from "viem/chains";
import { abi, actors, event, hashes, landed, pooling, read } from "./qa-request-journey";
import { CASE_FIXTURES } from "./qa-app-promise";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInApp,
  signInHub,
  skipTermsWhenAsked,
  type QaCase,
} from "./qa-test";

const rpc = createPublicClient({ chain: arbitrum, transport: http() });
// The full ABI also returns the immutable terms and confirmation counts.
function getPromise(id: bigint) {
  return rpc.readContract({
    abi,
    address: pooling,
    functionName: "getCommitment",
    args: [id],
  }) as Promise<{
    poolId: bigint;
    state: number;
    creator: Address;
    leadProvider: Address;
    counterparty: Address;
    counterpartyKind: number;
    direction: number;
    claimType: number;
    claimMode: number;
    evidenceCount: number;
    confirmationCount: number;
    confirmationThreshold: number;
    protocolFallbackEnabled: boolean;
    metadataCID: string;
    consideration: { amount: bigint };
    requirements: { actionUID: bigint; approvedCount: number; requiredCount: number }[];
  }>;
}
export const currentRow = getPromise;
/**
 * The title QA gives the record `id` places in this job (and its `copy`, for one of several):
 * "SYNTHETIC QA ONLY - <id> <job token>". The composers keep 60 characters
 * (COMMITMENT_TITLE_MAX_LENGTH), so a long ID shortens the token, never the ID.
 */
export function syntheticTitle(id: string, copy?: number): string {
  const head = `SYNTHETIC QA ONLY - ${id}${copy ? ` ${copy}` : ""}`;
  const token = createHash("sha256")
    .update(process.env.GREEN_GOODS_QA_JOB ?? "read-only preview")
    .digest("hex")
    .slice(0, Math.min(16, 60 - head.length - 1));
  return `${head} ${token}`;
}
type CaseFixture = { job: string; garden: string; creator: string; creationHash: Hex };
/**
 * The promise `caseId` acts on: the one Afo's private manifest names for this job, or else the one
 * this job's `source` step created as the QA steward, found by its creation receipt.
 */
export async function fixture(caseId: string, need: string, source?: string) {
  const { a, b, garden } = actors(),
    job = process.env.GREEN_GOODS_QA_JOB;
  if (!job) return blocked(need);
  // Alternative terminal branches need separate records. The private manifest
  // names the originating receipt, never an arbitrary promise ID to mutate.
  const file = process.env.GREEN_GOODS_QA_PROMISE_FIXTURES;
  const designated: CaseFixture | undefined = file
    ? JSON.parse(readFileSync(file, "utf8"))[caseId]
    : undefined;
  let hash: Hex, creator: Address, title: string;
  // This job's own fixture step (QA-FIXTURE-<caseId> in hub-0-fixtures.writes.ts) seeds the record
  // as the steward, under the same title, when no manifest entry or source names one.
  const seeded = designated || source ? [] : hashes("QA-FIXTURE-" + caseId, garden, a);
  if (seeded.length) {
    expect(seeded).toHaveLength(1);
    [hash] = seeded;
    creator = a;
    title = syntheticTitle(caseId);
  } else if (designated) {
    expect(designated.job).toBe(job);
    expect(getAddress(designated.garden)).toBe(garden);
    creator = getAddress(designated.creator);
    expect([a, b]).toContain(creator);
    expect(designated.creationHash).toMatch(/^0x[0-9a-f]{64}$/i);
    hash = designated.creationHash;
    title = syntheticTitle(caseId);
  } else if (CASE_FIXTURES[caseId]) {
    // This job's own fixture for the case, from its placer's creation receipt in the ledger.
    const { fixture: placed, placer } = CASE_FIXTURES[caseId];
    creator = placer === "steward" ? a : b;
    const receipts = hashes(placed, garden, creator);
    if (!receipts.length) return blocked(need);
    expect(receipts).toHaveLength(1);
    [hash] = receipts;
    title = syntheticTitle(placed);
  } else {
    if (!source) return blocked(need);
    const receipts = hashes(source, garden, a);
    if (!receipts.length) return blocked(need);
    expect(receipts).toHaveLength(1);
    [hash] = receipts;
    creator = a;
    title = syntheticTitle(source);
  }
  const seed = await event(hash, pooling, creator, "CommitmentCreated");
  expect(typeof seed.commitmentId).toBe("bigint");
  const id = seed.commitmentId as bigint,
    row = await getPromise(id);
  expect(row.creator).toBe(creator);
  expect(row.consideration.amount).toBe(0n);
  expect(getAddress((await read("getPool", row.poolId)).garden)).toBe(garden);
  expect(seed.poolId).toBe(row.poolId);
  return { id, row, title, garden };
}
export type PromiseFixture = Awaited<ReturnType<typeof fixture>>;
export async function appPage(qa: QaCase) {
  const page = await qa.openApp();
  await skipTermsWhenAsked(page);
  await signInApp(page);
  return page;
}
export async function detail(page: Page, f: PromiseFixture) {
  await page.goto(new URL("/home/" + f.garden + "/commitments/" + f.id, profile.appOrigin).href);
  await expect(page.getByRole("heading", { name: f.title, exact: true })).toBeVisible({
    timeout: 90000,
  });
}
export async function hubPage(qa: QaCase, path: string) {
  const page = await qa.openHub("/");
  await skipTermsWhenAsked(page);
  await signInHub(page);
  await page.goto(new URL(path, profile.hubOrigin).href);
  return page;
}
export async function exact(
  qa: QaCase,
  page: Page,
  f: PromiseFixture,
  fn: string,
  args: unknown[]
) {
  const data = encodeFunctionData({ abi, functionName: fn, args: [f.id, ...args] });
  await qa.authorizeWrite(page, f.garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: (call) => call === data,
  });
}
export async function oneEvent(qa: QaCase, name: string, expected: Record<string, unknown>) {
  const result = await event(
    await landed(qa, 1),
    pooling,
    getAddress(identityAddress(qa.identity)!),
    name
  );
  expect(result).toMatchObject(expected);
}
/** The App's pinned-document gateway, then its fallbacks. */
const GATEWAYS = [
  "https://greengoods.mypinata.cloud",
  "https://gateway.pinata.cloud",
  "https://ipfs.io",
] as const;

export async function metadata(page: Page, cid: string) {
  const key = cid.replace(/^ipfs:\/\//, "");
  if (!/^(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(key))
    throw new Error("Invalid immutable document CID");
  // A gateway sometimes drops a connection or answers late. Only this read is tried again, never
  // the write before it, through the App's own gateway and then its fallbacks
  // (packages/shared/src/modules/data/ipfs/client.ts), in turn.
  for (let attempt = 1; ; attempt++) {
    try {
      const gateway = GATEWAYS[(attempt - 1) % GATEWAYS.length];
      const reply = await page.request.get(`${gateway}/ipfs/${key}`, { timeout: 30_000 });
      if (reply.ok() || attempt >= 5) {
        expect(reply.ok(), "the pinned document is readable").toBe(true);
        return reply.json();
      }
    } catch (error) {
      if (attempt >= 5) throw error;
    }
    await page.waitForTimeout(3_000 * attempt);
  }
}
/**
 * Opens Home in the QA test garden. Home offers its launchers only once a garden is chosen, and a
 * fresh browser signed in to an account in several gardens shows the account's gardens first.
 */
async function homeInTestGarden(page: Page) {
  await page.goto(new URL("/home", profile.appOrigin).href);
  const name = profile.gardenName;
  if (!name) throw new Error("The private QA settings name no test garden.");
  const chip = page.locator('[data-component="GardenChip"]:visible');
  const chooser = page
    .getByRole("region", { name: "Your Gardens" })
    .getByRole("button")
    .filter({ hasText: name });
  await expect(chip.or(chooser).first()).toBeVisible({ timeout: 45_000 });
  if (await chooser.isVisible()) await chooser.click();
  else if (!(await chip.innerText()).includes(name)) {
    await chip.click();
    await page.getByRole("dialog").getByRole("button").filter({ hasText: name }).click();
  }
  await expect(chip).toContainText(name, { timeout: 30_000 });
}
export async function inbox(page: Page, f: PromiseFixture, tab: "To confirm" | "Live" | "History") {
  if (f.garden.toLowerCase() === profile.gardenAddress?.toLowerCase()) await homeInTestGarden(page);
  else await page.goto(new URL("/home", profile.appOrigin).href);
  // The launcher stays disabled until the sheet's code has loaded.
  await page.getByTestId("commitments-sheet-button").click({ timeout: 45_000 });
  const sheet = page.getByRole("dialog");
  await sheet
    .getByTestId(
      "tab-" + ({ "To confirm": "to-confirm", Live: "live", History: "over-time" } as const)[tab]
    )
    .click();
  const card = sheet.getByRole("button").filter({ hasText: f.title });
  await expect(card.first()).toBeVisible({ timeout: 90000 });
  await card.first().click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname.toLowerCase() === "/home/" + f.garden.toLowerCase() + "/commitments/" + f.id
  );
}
