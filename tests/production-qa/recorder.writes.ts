import { createHash, randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { parseSiweMessage } from "viem/siwe";
import { approvedSignature, preflight } from "../fixtures/production-qa-guard";
import { loadApproval, QA_APPROVAL_ENV } from "../fixtures/qa-signer";
import { answerSiwe } from "../fixtures/qa-wallet";
import { blocked, expect, profile, test, type QaCase } from "./qa-test";

type RecorderCase = "QA-001" | "QA-002" | "QA-003";
type Tester = "steward" | "gardener";
type Entry = { s: string; n: string; at: string };
type State = {
  run: string;
  you: string;
  address: string;
  named: boolean;
  supportsExactRunWrites?: boolean;
  openRuns: Record<string, string>;
  entries: Record<string, Record<string, Entry>>;
  runs: Run[];
};
type Run = {
  id: string;
  n: number;
  label: string;
  environment: string;
  closedAt?: string;
  catalog?: { revision: string };
  builds?: Record<string, string>;
};
const env = new URL(profile.appOrigin).hostname.startsWith("beta.") ? "beta" : "production";
/** The team's release recorder. A recorder write case only ever runs on a disposable one. */
const TEAM_RECORDER = "https://qa.greengoods.app";
function scope(id: RecorderCase, account: PrivateKeyAccount, tester: Tester = "steward") {
  const path = process.env[QA_APPROVAL_ENV],
    job = process.env.GREEN_GOODS_QA_JOB;
  if (!path || !job || !profile.gardenAddress || !profile.chainId)
    return blocked("Needs a recorder grant naming this environment's disposable run and tester.");
  const garden = profile.gardenAddress,
    chainId = profile.chainId;
  const expected = process.env.GREEN_GOODS_QA_RECORDER_ORIGIN;
  if (!expected)
    return blocked("Needs the approved HTTPS recorder deployment for a disposable run.");
  const origin = new URL(expected).origin;
  expect(expected).toBe(origin);
  expect(new URL(origin).protocol).toBe("https:");
  if (origin === TEAM_RECORDER)
    return blocked("Runs only on a disposable recorder, never the team's release recorder.");
  const authorize = () => {
    const approved = preflight(loadApproval(path), {
      caseId: id,
      origin,
      chainId,
      gardenAddress: garden,
      signerAddress: account.address,
      machine: profile.machine,
      feeWei: "0",
    });
    expect(approved.signerRole).toBe(tester);
    expect(approved.signerAddress.toLowerCase()).toBe(
      (tester === "steward"
        ? (profile.signers?.steward ?? profile.signer)
        : profile.signers?.gardener
      )?.toLowerCase()
    );
    expect(approved.maxBroadcasts).toBe(0);
    approvedSignature(approved, { kind: "siwe", domain: new URL(origin).host });
    const grant = (
      approved as typeof approved & {
        recorder?: {
          run: string;
          label: string;
          environment: string;
          isolatedStorage: boolean;
          /** QA-003 only: the label of the one successor run the grant lets the testers start. */
          successorLabel?: string;
        };
      }
    ).recorder;
    if (
      !grant ||
      !/^run-[1-9]\d*$/.test(grant.run) ||
      grant.environment !== env ||
      !grant.label ||
      grant.isolatedStorage !== true
    )
      return blocked(
        "Needs a disposable recorder with isolated private storage and a grant for its exact open run."
      );
    return grant;
  };
  const initial = authorize();
  const check = () => expect(authorize()).toEqual(initial);
  const base =
    "QA rehearsal " + createHash("sha256").update(job).digest("hex").slice(0, 16) + " " + id;
  const marker = id === "QA-001" ? base : base + " " + randomUUID();
  const successorLabel = id === "QA-003" ? initial.successorLabel : undefined;
  if (id === "QA-003" && (!successorLabel || successorLabel === initial.label))
    return blocked("Needs a grant naming the label of the one successor run QA-003 may start.");
  return {
    origin,
    run: initial.run,
    label: initial.label,
    marker,
    /** The only notes this tester's device may save. */
    notes:
      id === "QA-001"
        ? [marker]
        : id === "QA-002"
          ? [marker, marker + " offline"]
          : [marker + (tester === "steward" ? " live" : " recovered")],
    successorLabel,
    id,
    check,
  };
}
type Scope = ReturnType<typeof scope>;
async function state(page: Page, target: Scope): Promise<State> {
  const response = await page.request.get(
    target.origin + "/api/state?exactRun=true&run=" + target.run
  );
  expect(response.ok()).toBe(true);
  const data = (await response.json()) as State;
  if (data.supportsExactRunWrites !== true)
    blocked("Needs the recorder release that can pin a write across concurrent run rollover.");
  expect(data.run).toBe(target.run);
  const record = data.runs.find((row) => row.id === target.run);
  if (
    data.openRuns[env] !== target.run ||
    record?.label !== target.label ||
    record.environment !== env ||
    record.closedAt
  )
    return blocked(
      "Needs the grant's disposable run open under its original label and environment."
    );
  if (!record.catalog?.revision || !Object.keys(record.builds ?? {}).length)
    return blocked("The disposable run needs a recorded catalog revision and build.");
  return data;
}

/** Any run of the disposable recorder, open or closed, for comparing what each run holds. */
async function readRun(page: Page, target: Scope, run: string): Promise<State> {
  const response = await page.request.get(target.origin + "/api/state?run=" + run);
  expect(response.ok()).toBe(true);
  return (await response.json()) as State;
}
async function runIndex(page: Page, target: Scope) {
  const response = await page.request.get(target.origin + "/api/runs");
  expect(response.ok()).toBe(true);
  return (await response.json()) as Pick<State, "openRuns" | "runs">;
}
/**
 * The run a save may name: the grant's run, or for QA-003 the one successor the grant allows,
 * once the grant's run has closed and that successor is the environment's open run.
 */
async function writableRun(page: Page, target: Scope, run: unknown): Promise<string | null> {
  if (run === target.run) return run;
  if (!target.successorLabel || typeof run !== "string") return null;
  const { openRuns, runs } = await runIndex(page, target);
  const closed = runs.find((row) => row.id === target.run);
  const successor = runs.find((row) => row.id === run);
  return closed?.closedAt &&
    openRuns[env] === run &&
    successor?.environment === env &&
    successor.label === target.successorLabel &&
    !successor.closedAt &&
    successor.n > closed.n
    ? run
    : null;
}
/** Keeps every message the recorder's save bar shows, because its run notices last seconds. */
async function watchSavebar(page: Page) {
  const install = () => {
    const log = window as unknown as { qaSavebar?: string[] };
    if (log.qaSavebar) return;
    log.qaSavebar = [];
    const start = () => {
      const bar = document.getElementById("savebar");
      if (!bar) return;
      new MutationObserver(() => log.qaSavebar?.push(bar.textContent ?? "")).observe(bar, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
  };
  await page.addInitScript(install);
  await page.evaluate(install);
}
const savebarLog = (page: Page) =>
  page.evaluate(() => (window as unknown as { qaSavebar?: string[] }).qaSavebar ?? []);

interface DeviceControls {
  /** Refuses the next sign-in signature once, as a tester's cancel would. */
  cancel: () => void;
  /** Saves this device sent to the recorder. */
  writes: () => number;
  /**
   * While on, this device's saves get a 503 before they leave the browser, as lock contention
   * would: the page keeps them unsent and retries. Nothing reaches the recorder.
   */
  hold: (on: boolean) => void;
  /** Run actions this device sent: QA-003's one rollover attempt at most. */
  runActions: () => number;
}

// Each device gets an independent cookie jar, local storage and network state. The tester
// can only sign the recorder's own login challenge and edit this case in the pinned run, and for
// QA-003 start the one approved successor run and save into it.
async function device(
  browser: Browser,
  target: Scope,
  account: PrivateKeyAccount,
  act: (page: Page, controls: DeviceControls) => Promise<void>
) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  let cancelled = false,
    held = false,
    writes = 0,
    runActions = 0;
  const signed = new Set<string>();
  const forbidden: string[] = [];
  try {
    await context.exposeBinding(
      "recorderWallet",
      async ({ frame }, method: string, params: unknown[]) => {
        if (new URL(frame.url()).origin !== target.origin)
          throw new Error("Unexpected recorder frame");
        if (method === "eth_requestAccounts" || method === "eth_accounts") return [account.address];
        if (method !== "personal_sign") throw new Error("Unexpected recorder wallet method");
        if (cancelled) {
          cancelled = false;
          throw new Error("User rejected the signature");
        }
        target.check();
        const raw = params[0];
        if (typeof raw !== "string") throw new Error("Missing sign-in message");
        const text = raw.startsWith("0x") ? Buffer.from(raw.slice(2), "hex").toString("utf8") : raw;
        const siwe = parseSiweMessage(text);
        expect(siwe.statement).toBe("Sign in to record Green Goods QA results.");
        expect(siwe.uri).toBe(target.origin);
        expect(siwe.chainId).toBe(1);
        const answer = await answerSiwe(
          account,
          [{ domain: new URL(target.origin).host, origin: target.origin }],
          frame.url(),
          params,
          () => {
            throw new Error("Invalid recorder challenge");
          }
        );
        if (!answer.ok) throw new Error("Refused recorder sign-in");
        signed.add(JSON.stringify([text, answer.result]));
        return answer.result;
      }
    );
    await context.addInitScript(() => {
      const wallet = window as unknown as {
        recorderWallet: (method: string, params: unknown[]) => Promise<unknown>;
        ethereum: unknown;
      };
      wallet.ethereum = {
        request: ({ method, params = [] }: { method: string; params?: unknown[] }) =>
          wallet.recorderWallet(method, params),
      };
    });
    const page = await context.newPage();
    await context.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin === target.origin) {
        if (req.method() === "GET" || req.method() === "HEAD") return route.continue();
        target.check();
        if (req.method() === "POST" && url.pathname === "/api/auth") {
          const b = req.postDataJSON();
          if (signed.delete(JSON.stringify([b.message, b.signature]))) return route.continue();
        }
        if (
          req.method() === "POST" &&
          url.pathname === "/api/runs" &&
          target.successorLabel &&
          runActions === 0
        ) {
          const b = req.postDataJSON();
          if (
            Object.keys(b).every((k) =>
              ["action", "environment", "expectedOpenRun", "label", "builds", "catalog"].includes(k)
            ) &&
            b.action === "rollover" &&
            b.environment === env &&
            b.expectedOpenRun === target.run &&
            b.label === target.successorLabel &&
            (b.builds === undefined ||
              (typeof b.builds === "object" && b.builds && !Object.keys(b.builds).length))
          ) {
            runActions++;
            return route.continue();
          }
        }
        if (req.method() === "POST" && url.pathname === "/api/state") {
          const b = req.postDataJSON();
          const patch = b.entries?.[target.id];
          const run = await writableRun(page, target, b.run);
          if (
            run &&
            Object.keys(b).every((k) => ["run", "entries"].includes(k)) &&
            Object.keys(b.entries ?? {}).length === 1 &&
            patch &&
            Object.keys(patch).length &&
            Object.keys(patch).every((k) => k === "n" || k === "s") &&
            (patch.n === undefined || target.notes.includes(patch.n)) &&
            (patch.s === undefined || ["pass", "blocked"].includes(patch.s))
          ) {
            if (held)
              return route.fulfill({ status: 503, json: { error: "held unsent by the QA case" } });
            // QA-003 lets a held save name the grant's run after it closed: the recorder refuses
            // that run by its exact ID instead of moving the save, which is what the case checks.
            if (!target.successorLabel) await state(page, target);
            target.check();
            writes++;
            return route.continue({ headers: { ...req.headers(), "x-qa-exact-run": run } });
          }
        }
      }
      if (req.method() !== "GET" && req.method() !== "HEAD")
        forbidden.push(req.method() + " " + url.pathname);
      return route.abort();
    });
    await page.goto(target.origin);
    await act(page, {
      cancel: () => {
        cancelled = true;
      },
      writes: () => writes,
      hold: (on) => {
        held = on;
      },
      runActions: () => runActions,
    });
    expect(forbidden).toEqual([]);
  } finally {
    await context.close();
  }
}
async function signIn(page: Page) {
  const enter = page.locator("#signin-btn");
  await expect(enter).toBeEnabled();
  await enter.click();
}
async function openRecord(page: Page, target: Scope, account: PrivateKeyAccount) {
  const before = await state(page, target);
  expect(before.address.toLowerCase()).toBe(account.address.toLowerCase());
  if (!before.named) blocked("Needs the QA tester's existing display name on the disposable run.");
  await page.locator("#qa-environment-select").selectOption(env);
  await expect(page.locator("#qa-run-select")).toHaveValue(target.run);
  await page.locator("#qa-view-select").selectOption(before.you);
  await page.locator('[data-tab="QA Operations"]').click();
  const note = page.locator('[data-note="' + target.id + '"]');
  await expect(note).toBeVisible();
  return { before, note };
}
function browserFor(qa: QaCase) {
  const browser = qa.browser.context.browser();
  if (!browser) throw new Error("Missing QA browser");
  return browser;
}
async function saveNote(page: Page, target: Scope, note: string) {
  const box = page.locator('[data-note="' + target.id + '"]');
  await box.fill(note);
  await expect
    .poll(
      async () => {
        const v = await state(page, target);
        return v.entries[target.id]?.[v.you]?.n;
      },
      { timeout: 30000 }
    )
    .toBe(note);
  await expect(page.locator("#savebar")).toHaveText(/^saved\s*✓$/i);
}
test.use({ identity: "steward" });
test("QA-RECORDER-ENTRY Signed-out recorder protects private entries and offers wallet sign-in", async ({
  qa,
}) => {
  const page = await qa.browser.context.newPage();
  const origin = process.env.GREEN_GOODS_QA_RECORDER_ORIGIN || "https://qa.greengoods.app";
  await page.goto(origin);
  await expect(page.locator("#signin-btn")).toBeVisible();
  const response = await page.request.get(new URL("/api/state", origin).href);
  expect(response.status()).toBe(401);
  expect(await response.json()).not.toHaveProperty("entries");
});
test.describe("Disposable recorder", () => {
  test.use({ writes: true });
  test("QA-001 Authenticate and save a private verdict across reload", async ({ qa, qaKeys }) => {
    const account = qaKeys.steward;
    if (!account) return blocked("Needs the allowlisted steward recorder wallet.");
    const target = scope("QA-001", account),
      browser = browserFor(qa);
    await device(browser, target, privateKeyToAccount(generatePrivateKey()), async (page) => {
      await signIn(page);
      await expect(page.locator("#signin-err")).toContainText(/allowlist|not allowed/i);
      expect((await page.request.get(target.origin + "/api/state")).status()).toBe(401);
    });
    await device(browser, target, account, async (page, control) => {
      control.cancel();
      await signIn(page);
      await expect(page.locator("#signin-err")).toBeVisible();
      expect((await page.request.get(target.origin + "/api/state")).status()).toBe(401);
      await signIn(page);
      await expect(page.locator("#signin-btn")).toBeHidden();
      const { before } = await openRecord(page, target, account);
      const verdict = before.entries[target.id]?.[before.you]?.s === "pass" ? "blocked" : "pass";
      await page.locator('[data-id="QA-001"][data-s="' + verdict + '"]').click();
      await saveNote(page, target, target.marker);
      await page.reload();
      const { note, before: after } = await openRecord(page, target, account);
      await expect(note).toHaveValue(target.marker);
      expect(after.entries[target.id][after.you]).toMatchObject({ s: verdict, n: target.marker });
    });
  });
  test("QA-002 Converge two recorder devices and recover an offline note", async ({
    qa,
    qaKeys,
  }) => {
    const account = qaKeys.steward;
    if (!account) return blocked("Needs the same allowlisted tester on both devices.");
    const target = scope("QA-002", account),
      browser = browserFor(qa);
    await device(browser, target, account, async (first) => {
      await signIn(first);
      await expect(first.locator("#signin-btn")).toBeHidden();
      const { before, note: firstNote } = await openRecord(first, target, account);
      const others = (v: State) =>
        Object.entries(v.entries)
          .flatMap(([id, owners]) =>
            Object.entries(owners)
              .filter(([who]) => who !== v.you)
              .map(([who, entry]) => [id, who, entry])
          )
          .sort();
      const original = others(before);
      if (!original.some(([id]) => id !== target.id))
        blocked(
          "Needs a second tester's existing entry on a different case in the same disposable run."
        );
      await device(browser, target, account, async (second, controls) => {
        await signIn(second);
        await expect(second.locator("#signin-btn")).toBeHidden();
        const { note } = await openRecord(second, target, account);
        const verdict = before.entries[target.id]?.[before.you]?.s === "pass" ? "blocked" : "pass";
        await Promise.all([
          first.locator('[data-id="QA-002"][data-s="' + verdict + '"]').click(),
          saveNote(second, target, target.marker),
        ]);
        const converged = async () => {
          const v = await state(first, target);
          return v.entries[target.id]?.[v.you];
        };
        await expect.poll(converged).toMatchObject({ s: verdict, n: target.marker });
        await expect(firstNote).toHaveValue(target.marker, { timeout: 30000 });
        await expect(
          second.locator('[data-id="QA-002"][data-s="' + verdict + '"]')
        ).toHaveAttribute("aria-pressed", "true", { timeout: 30000 });
        await second.context().setOffline(true);
        try {
          await note.fill(target.marker + " offline");
          await expect(second.locator("#savebar")).toContainText(/not saved|kept locally/i, {
            timeout: 25000,
          });
          expect(await converged()).toMatchObject({ s: verdict, n: target.marker });
          await second.reload({ timeout: 15000 }).catch((error: unknown) => {
            if (
              !(error instanceof Error) ||
              !/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/.test(error.message)
            )
              throw error;
          });
        } finally {
          await second.context().setOffline(false);
        }
        const sent = controls.writes();
        await second.goto(target.origin);
        await openRecord(second, target, account);
        await expect
          .poll(converged, { timeout: 45000 })
          .toMatchObject({ s: verdict, n: target.marker + " offline" });
        expect(controls.writes() - sent).toBe(1);
        await first.reload();
        await expect((await openRecord(first, target, account)).note).toHaveValue(
          target.marker + " offline"
        );
        expect(others(await state(second, target))).toEqual(original);
      });
    });
  });
  test("QA-003 Roll over with unsaved edits and preserve closed-run history", async ({
    qa,
    qaKeys,
  }) => {
    const stewardKey = qaKeys.steward,
      gardenerKey = qaKeys.gardener;
    if (!stewardKey || !gardenerKey)
      return blocked("Needs two allowlisted recorder testers: the steward and gardener wallets.");
    // Tester A keeps a live edit typed on this page; tester B an edit recovered after a reload.
    const a = scope("QA-003", stewardKey, "steward"),
      b = scope("QA-003", gardenerKey, "gardener");
    if (b.run !== a.run || b.successorLabel !== a.successorLabel)
      return blocked("Needs both testers' grants for the same disposable run and successor label.");
    const successorLabel = a.successorLabel as string;
    const live = a.notes[0],
      recovered = b.notes[0];
    const browser = browserFor(qa);
    const row = (page: Page) =>
      page.locator(".row").filter({ has: page.locator(".rid b").getByText(a.id, { exact: true }) });
    await device(browser, a, stewardKey, async (pageA, controlsA) => {
      await watchSavebar(pageA);
      await signIn(pageA);
      await expect(pageA.locator("#signin-btn")).toBeHidden();
      const { before, note: noteA } = await openRecord(pageA, a, stewardKey);
      const closedHistory = before.entries[a.id] ?? {};
      await device(browser, b, gardenerKey, async (pageB, controlsB) => {
        await watchSavebar(pageB);
        await signIn(pageB);
        await expect(pageB.locator("#signin-btn")).toBeHidden();
        const { before: beforeB } = await openRecord(pageB, b, gardenerKey);

        controlsB.hold(true);
        await pageB.locator('[data-note="' + b.id + '"]').fill(recovered);
        await expect(pageB.locator("#savebar")).toContainText(/not saved|kept locally/i, {
          timeout: 25000,
        });
        await pageB.reload();
        const { note: noteB } = await openRecord(pageB, b, gardenerKey);
        await expect(noteB).toHaveValue(recovered);

        controlsA.hold(true);
        await noteA.fill(live);
        await expect(pageA.locator("#savebar")).toContainText(/not saved|kept locally/i, {
          timeout: 25000,
        });
        expect((await state(pageA, a)).entries[a.id] ?? {}).toEqual(closedHistory);

        // Both testers start the successor at nearly the same time.
        for (const page of [pageA, pageB]) {
          await page.locator("#qa-run-rollover").click();
          await page.locator("#qa-rollover-label").fill(successorLabel);
        }
        await Promise.all(
          [pageA, pageB].map((page) => page.locator("#qa-rollover-submit").click())
        );
        const outcome = async (page: Page) => {
          await expect
            .poll(
              async () =>
                (await page.locator("#qa-rollover").count()) === 0 ||
                (await page.locator(".rollover-err").count()) > 0,
              { timeout: 30000 }
            )
            .toBe(true);
          return (await page.locator("#qa-rollover").count()) === 0 ? "opened" : "refused";
        };
        expect([await outcome(pageA), await outcome(pageB)].sort()).toEqual(["opened", "refused"]);
        expect(controlsA.runActions() + controlsB.runActions()).toBe(2);
        for (const page of [pageA, pageB])
          if ((await page.locator("#qa-rollover").count()) > 0)
            await expect(page.locator(".rollover-err")).toHaveText(/run changed/i);

        // Exactly one successor is open, and the closed run kept its history.
        const { openRuns, runs } = await runIndex(pageA, a);
        const closed = runs.find((run) => run.id === a.run);
        expect(closed?.closedAt).toBeTruthy();
        const successors = runs.filter(
          (run) => run.environment === env && run.label === successorLabel && run.n > closed!.n
        );
        expect(successors).toHaveLength(1);
        const [successor] = successors;
        expect(openRuns[env]).toBe(successor.id);
        const name = (run: Run) => "Run " + run.n + " · " + run.label;

        // The live edit says where it goes; the recovered one waits for the tester.
        await expect
          .poll(() => savebarLog(pageA), { timeout: 15000 })
          .toContain(name(successor) + " opened. Recording continues there.");
        await expect
          .poll(() => savebarLog(pageB), { timeout: 15000 })
          .toContain(
            name(successor) +
              " opened. 1 unsent verdict from " +
              name(closed!) +
              " needs a decision."
          );
        const carry = pageB.getByRole("group", { name: "Unsent verdicts from a closed run" });
        await expect(carry).toContainText(
          "1 verdict recorded in " + name(closed!) + " never reached the server"
        );
        await expect(carry.locator("#qa-carry-send")).toHaveText("Send to " + name(successor));

        const sentA = controlsA.writes(),
          sentB = controlsB.writes();
        controlsA.hold(false);
        controlsB.hold(false);
        const inSuccessor = async () => {
          const v = await readRun(pageA, a, successor.id);
          return v.entries[a.id] ?? {};
        };
        await expect
          .poll(async () => (await inSuccessor())[before.you]?.n, { timeout: 45000 })
          .toBe(live);
        expect(controlsA.writes() - sentA).toBe(1);

        await carry.locator("#qa-carry-keep").click();
        await expect(pageB.locator("#qa-carry-review")).toBeVisible();
        await pageB.reload();
        await expect(pageB.locator(".carry-row")).toContainText(
          "1 verdict recorded in " + name(closed!) + " never reached the server",
          { timeout: 30000 }
        );
        expect(controlsB.writes()).toBe(sentB);
        expect((await inSuccessor())[beforeB.you]).toBeUndefined();

        // Closed history cannot be edited, by the page or by a direct save.
        expect((await readRun(pageA, a, a.run)).entries[a.id] ?? {}).toEqual(closedHistory);
        const refused = await pageA.request.post(a.origin + "/api/state", {
          headers: { origin: a.origin, "x-qa-exact-run": a.run },
          data: { run: a.run, entries: { [a.id]: { n: live } } },
        });
        expect(refused.status()).toBe(409);
        expect(await refused.json()).toMatchObject({ reason: "closed" });
        expect((await readRun(pageA, a, a.run)).entries[a.id] ?? {}).toEqual(closedHistory);
        await pageA.locator("#qa-run-select").selectOption(a.run);
        await expect(row(pageA).locator(".readonly-note")).toBeVisible();
        await expect(row(pageA).locator('[data-note="' + a.id + '"]')).toHaveCount(0);
        await expect(row(pageA).locator(".readonly-note")).not.toContainText(live);

        // The successor compares against the closed run.
        await pageA.locator("#qa-run-select").selectOption(successor.id);
        await pageA.locator("#qa-compare-select").selectOption(a.run);
        await expect(row(pageA).locator(".compare")).toBeVisible();
        await expect(row(pageA).locator(".compare")).not.toContainText("loading", {
          timeout: 30000,
        });
        await expect(pageA.locator("#qa-compare-select")).toHaveValue(a.run);
        expect(await savebarLog(pageA)).not.toContain(
          "could not load " + name(closed!) + " — try again"
        );
      });
    });
  });
});
