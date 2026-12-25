import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { createCommitmentCreationRequestKey } from "../../packages/shared/src/modules/commitment-pooling/job-identity";
import type {
  CommitmentCreationPayload,
  ConfirmationJobPayload,
} from "../../packages/shared/src/modules/commitment-pooling/job-types";
import { MAX_RETRIES } from "../../packages/shared/src/modules/job-queue/queue-policy";
import type { Address } from "../../packages/shared/src/types/domain";
import type { Job, WorkJobPayload } from "../../packages/shared/src/types/job-queue";
import { activeInjection } from "./qa-injection";

/**
 * Device-local injected state: rows written straight into the page's own IndexedDB, for read cases
 * whose missing state lives on the phone or computer rather than on any server, such as a queued
 * upload or an act that gave up. The rows use the queue's own types, so a change to the queue's
 * shape fails to compile here instead of seeding a row the app no longer reads.
 *
 * Nothing here sends. The app sends a queued item only when the person presses Upload, Send Now
 * or Try Again, or, for a commitment act, from the App's background flush, which never runs for a
 * wallet sign-in and skips an act that gave up. The read-only guard still refuses any write.
 */

/** A record written into one store of one of the page's IndexedDB databases. */
export interface DeviceRow {
  database: string;
  store: string;
  value: object;
}

/** The queue every surface reads (`packages/shared/src/modules/job-queue/db-schema.ts`). */
const JOB_QUEUE = { database: "green-goods-job-queue", store: "jobs" } as const;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;
const DAY_SECONDS = 86_400;
const ARBITRUM = 42_161;

function queued(value: Job<unknown>): DeviceRow {
  return { ...JOB_QUEUE, value };
}

/**
 * Work saved on this device and not uploaded, as the App's work flow queues it. It carries no
 * upload consent, so the background preparation stops before any upload
 * (`packages/shared/src/modules/work/prepare-queued-work.ts`).
 */
export function queuedWork(input: {
  account: string;
  chainId: number;
  garden: string;
  title: string;
}): DeviceRow {
  const now = Date.now();
  const job = {
    id: randomUUID(),
    kind: "work",
    userAddress: input.account.toLowerCase() as Address,
    chainId: input.chainId,
    meta: { chainId: input.chainId },
    createdAt: now,
    attempts: 0,
    synced: false,
    payload: {
      clientWorkId: randomUUID(),
      gardenAddress: input.garden as Address,
      actionUID: 1,
      title: input.title,
      feedback: input.title,
      details: {},
      timeSpentMinutes: 0,
      tags: [],
    },
  } satisfies Job<WorkJobPayload>;
  return queued(job);
}

/**
 * The recovery version `stuck-work-recovery.ts` stamps on a job it has given its retries back.
 * Recovery runs once per job, so a job that carries it and failed again stays failed.
 */
const RECOVERED_ONCE = 1;

/**
 * Work saved on this device whose upload failed for good, as the queue leaves it after its last
 * try: `MAX_RETRIES` tries, the queue's own last error (`process-job.ts`), and not sent. It has
 * already had its retries back once, so the App's one-time recovery of work earlier builds retired
 * leaves it failed (`packages/shared/src/modules/job-queue/stuck-work-recovery.ts`). Like
 * `queuedWork` it carries no upload consent. Only the person's own Upload now would send it again.
 */
export function failedWork(input: {
  account: string;
  chainId: number;
  garden: string;
  title: string;
}): DeviceRow {
  const work = queuedWork(input).value as Job<WorkJobPayload>;
  const lastTry = Date.now() - 60_000;
  const job = {
    ...work,
    meta: { ...work.meta, recoveryVersion: RECOVERED_ONCE },
    createdAt: lastTry - 10 * 60_000,
    attempts: MAX_RETRIES,
    lastAttemptAt: lastTry,
    lastError: `Max retries (${MAX_RETRIES}) exceeded`,
  } satisfies Job<WorkJobPayload>;
  return queued(job);
}

/**
 * A promise the Hub's seed wizard queued while offline and never sent, as `sendCreationCopies`
 * stores it (`packages/shared/src/modules/commitment-pooling/creation-send.ts`): a support Offer
 * by the steward in the garden's pool, with its words carried in place of a published CID.
 */
export function queuedCreation(input: {
  account: string;
  chainId: number;
  garden: string;
  poolId: bigint;
  title: string;
  unitLabel: string;
}): DeviceRow {
  // The module address names the request key; the deployment file is Arbitrum's.
  if (input.chainId !== ARBITRUM)
    throw new Error(`Queued creations are built for chain ${ARBITRUM} only`);
  const clientCommitmentId = randomUUID();
  const now = Date.now();
  const job = {
    id: randomUUID(),
    kind: "commitment",
    userAddress: input.account.toLowerCase() as Address,
    chainId: input.chainId,
    meta: { chainId: input.chainId },
    createdAt: now,
    attempts: 0,
    synced: false,
    payload: {
      clientCommitmentId,
      creationRequestKey: createCommitmentCreationRequestKey({
        chainId: input.chainId,
        moduleAddress: deployment.commitmentPoolingModule as Address,
        // Lowercase: the key does not depend on case, and viem refuses a bad mixed-case checksum.
        creator: input.account.toLowerCase() as Address,
        clientCommitmentId,
      }),
      poolId: input.poolId,
      cycleId: 0n,
      commitmentSeriesId: 0n,
      direction: 0,
      commitmentType: 1,
      claimType: 1,
      claimMode: 0,
      contributorPolicy: 0,
      onBehalfOf: ZERO_ADDRESS,
      domainTags: [],
      requirements: [],
      unitLabel: input.unitLabel,
      targetUnits: 1n,
      requiresAssessment: false,
      dueDate: BigInt(Math.floor(now / 1000) + 14 * DAY_SECONDS),
      metadataCID: "",
      metadata: { version: 1, title: input.title },
      needUID: `0x${"0".repeat(64)}`,
      counterCommitmentId: 0n,
      confirmers: [],
      confirmationThreshold: 1,
      protocolFallbackEnabled: true,
      consideration: { rail: 0, source: ZERO_ADDRESS, token: ZERO_ADDRESS, amount: 0n },
      declaredUnitValue: 0n,
      declaredValueBasis: "",
      gardenAddress: input.garden as Address,
    },
  } satisfies Job<CommitmentCreationPayload>;
  return queued(job);
}

/**
 * A Submit for Confirmation that gave up: five tries, then the queue stopped
 * (`packages/shared/src/modules/job-queue/queue-policy.ts`). `terminalFailure` keeps the App's
 * background flush from touching it (`process-job.ts`).
 */
export function gaveUpSubmit(input: {
  account: string;
  chainId: number;
  garden: string;
  commitmentId: bigint;
}): DeviceRow {
  const lastTry = Date.now() - 60_000;
  const job = {
    id: randomUUID(),
    kind: "confirmation",
    userAddress: input.account.toLowerCase() as Address,
    chainId: input.chainId,
    meta: { chainId: input.chainId, terminalFailure: true },
    createdAt: lastTry - 60_000,
    attempts: 5,
    lastAttemptAt: lastTry,
    lastError: "Max retries (5) exceeded",
    synced: false,
    payload: {
      action: "submit",
      commitmentId: input.commitmentId,
      gardenAddress: input.garden as Address,
    },
  } satisfies Job<ConfirmationJobPayload>;
  return queued(job);
}

/** Bigints cross into the page as tagged strings, since the page revives them for IndexedDB. */
export function encodeForPage(value: unknown): unknown {
  if (typeof value === "bigint") return { __qaBigInt: value.toString() };
  if (Array.isArray(value)) return value.map(encodeForPage);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, encodeForPage(item)])
    );
  return value;
}

/**
 * Puts, deletes or looks up each row in the page's IndexedDB. A database the page has not created
 * yet is an error rather than created here, so the app's own schema always comes first.
 */
async function inStores(
  page: Page,
  rows: DeviceRow[],
  mode: "put" | "delete" | "has"
): Promise<boolean[]> {
  return page.evaluate(
    async ({ rows, mode }) => {
      const revive = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(revive);
        if (value && typeof value === "object") {
          const record = value as Record<string, unknown>;
          const keys = Object.keys(record);
          if (keys.length === 1 && typeof record.__qaBigInt === "string")
            return BigInt(record.__qaBigInt);
          return Object.fromEntries(keys.map((key) => [key, revive(record[key])]));
        }
        return value;
      };
      const open = (name: string) =>
        new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(name);
          request.onupgradeneeded = () => request.transaction?.abort();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () =>
            reject(new Error(`The page has not created its ${name} database yet.`));
        });
      const results: boolean[] = [];
      for (const row of rows) {
        const db = await open(row.database);
        try {
          if (!db.objectStoreNames.contains(row.store))
            throw new Error(`The page's ${row.database} database has no ${row.store} store.`);
          const transaction = db.transaction(row.store, mode === "has" ? "readonly" : "readwrite");
          const done = new Promise<void>((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error ?? new Error("aborted"));
          });
          const store = transaction.objectStore(row.store);
          const value = revive(row.value) as Record<string, unknown>;
          const key = value[String(store.keyPath)] as IDBValidKey;
          let found = true;
          if (mode === "put") store.put(value);
          else if (mode === "delete") store.delete(key);
          else {
            const lookup = store.getKey(key);
            lookup.onsuccess = () => {
              found = lookup.result !== undefined;
            };
          }
          await done;
          results.push(found);
        } finally {
          db.close();
        }
      }
      return results;
    },
    {
      rows: rows.map((row) => ({ ...row, value: encodeForPage(row.value) as object })),
      mode,
    }
  );
}

/**
 * Writes the rows into the page's storage as the case's injected state, and records them on the
 * receipt. The page reads them on its next load, so reload or open a new tab afterwards.
 */
export async function seedDevice(page: Page, rows: DeviceRow[], description: string) {
  const injection = activeInjection();
  if (!injection) throw new Error("Device rows are injected state: set GREEN_GOODS_QA_INJECT=1.");
  await inStores(page, rows, "put");
  injection.deviceRows += rows.length;
  injection.device = injection.device ? `${injection.device}; ${description}` : description;
}

/**
 * Makes `garden` the App's remembered active garden for the account on this device, as its garden
 * switcher stores the choice (`packages/shared/src/stores/useActiveGardenStore.ts`). Without a
 * remembered choice, an account in two gardens has none active and every upload counts as in scope.
 */
export async function rememberActiveGarden(
  page: Page,
  input: { chainId: number; account: string; garden: string; description: string }
) {
  const injection = activeInjection();
  if (!injection) throw new Error("Device state is injected state: set GREEN_GOODS_QA_INJECT=1.");
  await page.evaluate(
    ({ scope, garden }) => {
      const key = "green-goods:active-garden";
      const stored = JSON.parse(localStorage.getItem(key) ?? "null") ?? { state: {}, version: 0 };
      stored.state = { gardenIdsByScope: {}, seenGardenIdsByScope: {}, ...stored.state };
      stored.state.gardenIdsByScope = { ...stored.state.gardenIdsByScope, [scope]: garden };
      localStorage.setItem(key, JSON.stringify(stored));
    },
    { scope: `${input.chainId}:${input.account.toLowerCase()}`, garden: input.garden }
  );
  injection.device = injection.device
    ? `${injection.device}; ${input.description}`
    : input.description;
}

/** The text every saved reading of the commitment queue carries in its cache key. */
const QUEUE_READING = '"commitment-pooling","queue"';

/**
 * Drops the app's saved reading of the commitment queue, so its next load reads the queue itself.
 * The App and the Hub restore their last reading on load and keep it until a queue event
 * (`useCommitmentQueueState`, staleTime Infinity), and rows written from outside raise none. Only
 * that reading goes, from IndexedDB and from any copy in localStorage, as on a device whose reading
 * cache was cleared; the queue and every other reading stay. Returns how many entries went.
 */
export async function forgetQueueReading(page: Page): Promise<number> {
  const removed = await page.evaluate(async (marker) => {
    let count = 0;
    for (const key of Object.keys(localStorage))
      if (key.includes(marker)) {
        localStorage.removeItem(key);
        count++;
      }
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        for (const storeName of Array.from(db.objectStoreNames)) {
          const transaction = db.transaction(storeName, "readwrite");
          const store = transaction.objectStore(storeName);
          const done = new Promise<void>((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
          });
          const cursor = store.openKeyCursor();
          cursor.onsuccess = () => {
            const at = cursor.result;
            if (!at) return;
            if (typeof at.primaryKey === "string" && at.primaryKey.includes(marker)) {
              store.delete(at.primaryKey);
              count++;
            }
            at.continue();
          };
          await done;
        }
      } finally {
        db.close();
      }
    }
    return count;
  }, QUEUE_READING);
  const injection = activeInjection();
  if (injection && removed)
    injection.device = `${injection.device ?? ""}; the saved queue reading cleared`.replace(
      /^; /,
      ""
    );
  return removed;
}

/** Removes seeded rows the app left in place, between a case's variants. */
export async function removeDevice(page: Page, rows: DeviceRow[]): Promise<void> {
  await inStores(page, rows, "delete");
}

/** Whether the page's storage still holds the row, read straight from IndexedDB. */
export async function onDevice(page: Page, row: DeviceRow): Promise<boolean> {
  const [found] = await inStores(page, [row], "has");
  return found;
}
