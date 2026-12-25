// Helpers for the Lane B Hub write cases (hub-*.writes.ts): the designated pool, its console, and
// a wallet answer the read-only run can give without reaching the QA wallet. A read-only case never
// signs or sends; `holdSends` stands in for the person at the wallet prompt, so a case can read the
// Hub while the prompt is open and then decline it (EIP-1193 code 4001), as a person would. Nothing
// is sent, the guard records no write, and a declined prompt is the outcome the case checks.
import type { Locator, Page } from "@playwright/test";
import {
  createPublicClient,
  decodeFunctionData,
  getAddress,
  http,
  type Address,
  type Hex,
} from "viem";
import { arbitrum } from "viem/chains";
import { QA_WALLET_RDNS } from "../fixtures/qa-wallet";
import { deployedIndexer, query } from "./qa-indexer";
import { abi, eas, event, hashes, pooling, root, steward } from "./qa-request-journey";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInHub,
  skipTermsWhenAsked,
  type QaCase,
} from "./qa-test";

export const rpc = createPublicClient({ chain: arbitrum, transport: http() });

/** Upload endpoints a Hub write uses to pin its document before the wallet asks. */
export const UPLOAD_REQUESTS = [
  /^https:\/\/agent\.greengoods\.app\/api\/uploads\/sign$/,
  /^https:\/\/uploads\.pinata\.cloud\//,
];

interface PoolOnChain {
  garden: Address;
  poolType: number;
  state: number;
  openSeasonCycleId: bigint;
  liveCommitmentCount: number;
  nonTerminalCycleCount: number;
}

/** The designated Arbitrum QA garden, its steward, and its pool as the chain reads them now. */
export async function designatedPool() {
  const actor = identityAddress("steward");
  if (profile.chainId !== arbitrum.id || !profile.gardenAddress || !actor)
    return blocked("Needs the designated Arbitrum QA garden and its steward.");
  const garden = getAddress(profile.gardenAddress);
  const signer = getAddress(actor);
  expect(garden).not.toBe(root);
  const [poolId, pool] = (await rpc.readContract({
    address: pooling,
    abi,
    functionName: "getPoolByGarden",
    args: [garden],
  })) as [bigint, PoolOnChain];
  if (!poolId || pool.poolType !== 0)
    return blocked("Needs a local commitment pool in the QA garden.");
  expect(getAddress(pool.garden)).toBe(garden);
  if (!(await steward(garden, signer)))
    return blocked("Needs the QA steward to manage the designated garden.");
  return { garden, signer, poolId, pool };
}

/** Signs in to the Hub and opens the designated garden's pool console as its manager. */
export async function poolConsole(qa: QaCase, garden: Address) {
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  await hub.goto(new URL("/garden/pool?gardenId=" + garden, profile.hubOrigin).href);
  const status = hub.locator('[data-component="PoolStatusCard"]');
  const reader = hub.locator('[data-component="GardenPoolReaderView"]');
  const missing = hub.getByText("This garden has no commitment pool", { exact: true });
  await expect(status.or(reader).or(missing).first()).toBeVisible({ timeout: 45_000 });
  if (!(await status.isVisible())) blocked("Needs management access to a registered QA pool.");
  return {
    hub,
    status,
    cycles: hub.locator('[data-component="PoolCyclesCard"]'),
  };
}

/**
 * Opens Pool Details from the pool card. The card sums the pool up; the settings, the funding read
 * and its refresh are in this dialog. A pool that is not set up yet has no details to open.
 */
export async function openPoolDetails(hub: Page, waitForFunding = false) {
  const card = hub.locator('[data-component="PoolStatusCard"]');
  if (waitForFunding) {
    // The dialog says "Settlement unavailable" while the first read is under way. The card shows
    // its Funding row only once that read has answered, failed or not.
    await expect(
      card
        .locator('[data-component="FactRow"]')
        .filter({ has: hub.getByText("Funding", { exact: true }) }),
      "the pool's funding was read"
    ).toBeVisible({ timeout: 45_000 });
  }
  await card.getByRole("button", { name: "Pool Details", exact: true }).click();
  const details = hub.getByRole("dialog", { name: /^Pool Details/ });
  await expect(details).toBeVisible();
  const settlement = details
    .locator('[data-component="FactRow"]')
    .filter({ has: hub.getByText("Settlement", { exact: true }) });
  return {
    details,
    ready: settlement.getByText("Ready", { exact: true }),
    unavailable: settlement.getByText("Settlement unavailable", { exact: true }),
  };
}

/** One send the page asked the wallet for, as the stand-in read it. */
interface AskedSend {
  to: string;
  data: Hex;
}

/**
 * Holds the page's sends in the page itself, before the QA wallet sees them, so a case can read the
 * Hub while the prompt is open. `decline()` answers each held send with EIP-1193 code 4001, as a
 * person pressing Reject would; nothing reaches the wallet or the guard. `release()` hands each
 * held send on to the QA wallet unchanged, where a write case's signer and guard decide it, and a
 * read-only run's wallet refuses it as a write; `failures()` reads what the wallet answered any
 * that failed. Call it once the Hub has signed in.
 */
export async function holdSends(page: Page) {
  const armed = await page.evaluate((rdns) => {
    type Request = { method: string; params?: { to?: string; data?: string }[] };
    type Held = { request: Request; resolve: (v: unknown) => void; reject: (e: unknown) => void };
    const w = window as unknown as {
      __qaAsked?: { to: string; data: string }[];
      __qaHeld?: Held[];
      __qaFailed?: string[];
      __qaDeclineAll?: () => number;
      __qaReleaseAll?: () => number;
    };
    if (w.__qaAsked) return true;
    let found = false;
    const listener = (event: Event) => {
      const { info, provider } = (event as CustomEvent).detail;
      if (info?.rdns !== rdns || found) return;
      found = true;
      w.__qaAsked = [];
      w.__qaHeld = [];
      w.__qaFailed = [];
      const original = provider.request.bind(provider);
      provider.request = (request: Request) => {
        if (request.method !== "eth_sendTransaction") return original(request);
        const tx = request.params?.[0];
        w.__qaAsked!.push({ to: String(tx?.to ?? ""), data: String(tx?.data ?? "0x") });
        return new Promise((resolve, reject) => w.__qaHeld!.push({ request, resolve, reject }));
      };
      w.__qaReleaseAll = () => {
        const held = w.__qaHeld!.splice(0);
        for (const { request, resolve, reject } of held)
          original(request).then(resolve, (error: unknown) => {
            w.__qaFailed!.push(String((error as { message?: unknown })?.message ?? error));
            reject(error);
          });
        return held.length;
      };
      w.__qaDeclineAll = () => {
        const held = w.__qaHeld!.splice(0);
        for (const { reject } of held)
          reject(Object.assign(new Error("User rejected the request."), { code: 4001 }));
        return held.length;
      };
    };
    window.addEventListener("eip6963:announceProvider", listener);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    window.removeEventListener("eip6963:announceProvider", listener);
    return found;
  }, QA_WALLET_RDNS);
  expect(armed, "the stand-in reached the QA wallet's provider").toBe(true);
  const asked = () =>
    page.evaluate(
      () => (window as unknown as { __qaAsked?: AskedSend[] }).__qaAsked ?? []
    ) as Promise<AskedSend[]>;
  return {
    /** Every send the page asked for so far, in order. */
    asked,
    /** Waits until the page has asked for `count` sends in all. */
    async waitForAsk(count = 1) {
      await expect
        .poll(async () => (await asked()).length, {
          message: "the Hub asked the wallet to send",
          timeout: 60_000,
        })
        .toBe(count);
      return (await asked())[count - 1];
    },
    /** Declines every prompt still open, as a person pressing Reject would. */
    async decline() {
      return page.evaluate(() =>
        (window as unknown as { __qaDeclineAll: () => number }).__qaDeclineAll()
      );
    },
    /** What the QA wallet answered each released send that failed, in order. */
    failures: () =>
      page.evaluate(
        () => (window as unknown as { __qaFailed?: string[] }).__qaFailed ?? []
      ) as Promise<string[]>,
    /** Hands every held prompt to the QA wallet, as a person pressing Confirm would. */
    async release() {
      return page.evaluate(() =>
        (window as unknown as { __qaReleaseAll: () => number }).__qaReleaseAll()
      );
    },
  };
}

/** Decodes a send to the pooling module, or fails the case if it went elsewhere. */
export function poolingCall(send: AskedSend) {
  expect(getAddress(send.to), "the send goes to the commitment pooling module").toBe(pooling);
  return decodeFunctionData({ abi, data: send.data });
}

/**
 * A Hub dialog by its name. Danger and warning confirmations are alertdialogs
 * (packages/admin/src/components/AdminDialog.tsx), the rest are dialogs.
 */
export function dialogNamed(page: Page, name: string | RegExp): Locator {
  return page.getByRole("dialog", { name }).or(page.getByRole("alertdialog", { name }));
}

/** The Hub's line while the wallet is open, in the current words and the release before them. */
export const CONFIRM_IN_WALLET = /^Confirm in your wallet\.?$/;
/** The Hub's line once the send is out, in the current words and the release before them. */
export const CONFIRMING = /^Confirming(?: on [A-Za-z ]+)?…$/;
/** What an act's line reads after the wallet declined it. */
export const NOTHING_CHANGED = "It didn’t go through, and nothing changed. You can try again.";

/** A promise in the designated pool, as the deployed indexer lists it. */
export interface IndexedPromise {
  commitmentId: string;
  cycleId: string | null;
  state: string;
  direction: string;
  commitmentType: string;
  claimMode: string;
  creator: string | null;
  leadProvider: string | null;
  requirementCount: number;
  evidenceCount: number;
  dueDate: string | null;
  /** The Work linked to the promise, as the indexer has it. */
  workUIDs: string[];
}

/** The pool's promises, newest first, from the indexer the Hub itself reads. */
export async function poolPromises(hub: Page, poolId: bigint): Promise<IndexedPromise[]> {
  const endpoint = await deployedIndexer(hub);
  const data = await query<{ Commitment: IndexedPromise[] }>(
    hub,
    endpoint,
    `query QaPoolPromises($pool: numeric!) {
      Commitment(where: {poolId: {_eq: $pool}}, order_by: {commitmentId: desc}, limit: 200) {
        commitmentId cycleId state direction commitmentType claimMode creator leadProvider
        requirementCount evidenceCount dueDate workUIDs
      }
    }`,
    { pool: poolId.toString() }
  );
  return data.Commitment;
}

/** Opens a promise's inspector by its route and returns the panel, or null if it is unavailable. */
export async function openInspector(hub: Page, garden: Address, id: string | bigint) {
  await hub.goto(new URL(`/garden/pool/${id}?gardenId=${garden}`, profile.hubOrigin).href);
  const dialog = hub.getByRole("dialog", { name: "Promise" });
  const panel = dialog.locator('[data-component="CommitmentDialogPanel"]');
  await expect(panel).toBeVisible({ timeout: 45_000 });
  return { dialog, panel };
}

/** The decline fixture PWA-085 and PWA-103 keep open; no Hub case may change it. */
export const DECLINE_FIXTURE = /SYNTHETIC QA ONLY - decline claim/;

/**
 * Sends one exact call through the QA wallet from a fresh Hub tab, as a wallet's owner can from
 * the wallet itself, and returns once it has landed. A write case's signer and guard decide it as
 * they decide any send. For fixture steps whose exact value the Hub cannot enter, such as putting
 * back a garden's earlier banner link. One send at a time: the next starts after this one landed.
 */
export async function sendFromWallet(qa: QaCase, to: Address, data: Hex) {
  const tab = await qa.openHub("/");
  const before = qa.broadcasts.length;
  try {
    await tab.evaluate(
      async ({ rdns, to, data }) => {
        type Provider = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
        let provider: Provider | undefined;
        const listener = (event: Event) => {
          const detail = (event as CustomEvent).detail as
            | { info?: { rdns?: string }; provider?: Provider }
            | undefined;
          if (detail?.info?.rdns === rdns) provider = detail.provider;
        };
        window.addEventListener("eip6963:announceProvider", listener);
        window.dispatchEvent(new Event("eip6963:requestProvider"));
        window.removeEventListener("eip6963:announceProvider", listener);
        if (!provider) throw new Error("The QA wallet is not in this tab");
        const [from] = (await provider.request({ method: "eth_accounts" })) as string[];
        return provider.request({ method: "eth_sendTransaction", params: [{ from, to, data }] });
      },
      { rdns: QA_WALLET_RDNS, to, data }
    );
    expect(qa.broadcasts, "the call was sent once").toHaveLength(before + 1);
    await qa.confirmBroadcasts();
  } finally {
    await tab.close();
  }
}

/** The id of the promise this job's `caseId` created, signed by `signer`, from its receipt. */
export async function jobPromise(caseId: string, signer: Address) {
  if (!process.env.GREEN_GOODS_QA_JOB || !process.env.GREEN_GOODS_QA_LEDGER)
    return blocked(`Needs this job's ${caseId} receipt, from a guarded run.`);
  const { garden } = await designatedPool();
  const [hash] = hashes(caseId, garden, signer);
  if (!hash) return blocked(`Needs this job's ${caseId} record first.`);
  const created = await event(hash, pooling, signer, "CommitmentCreated");
  return created.commitmentId as bigint;
}

/** The Work this job's `caseId` attested, signed by `signer`, from its receipt. */
export async function jobWork(caseId: string, signer: Address) {
  if (!process.env.GREEN_GOODS_QA_JOB || !process.env.GREEN_GOODS_QA_LEDGER)
    return blocked(`Needs this job's ${caseId} receipt, from a guarded run.`);
  const { garden } = await designatedPool();
  const [hash] = hashes(caseId, garden, signer);
  if (!hash) return blocked(`Needs this job's ${caseId} Work first.`);
  const attested = await event(hash, eas, signer, "Attested");
  return attested.uid as Hex;
}
