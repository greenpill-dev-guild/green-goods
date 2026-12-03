import { createHash, randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { parseSiweMessage } from "viem/siwe";
import { approvedSignature, preflight } from "../fixtures/production-qa-guard";
import { loadApproval, QA_APPROVAL_ENV } from "../fixtures/qa-signer";
import { answerSiwe } from "../fixtures/qa-wallet";
import { blocked, expect, profile, test, type QaCase } from "./qa-test";

type RecorderCase = "QA-001" | "QA-002";
type Entry = { s: string; n: string; at: string };
type State = {
  run: string;
  you: string;
  address: string;
  named: boolean;
  supportsExactRunWrites?: boolean;
  openRuns: Record<string, string>;
  entries: Record<string, Record<string, Entry>>;
  runs: {
    id: string;
    label: string;
    environment: string;
    closedAt?: string;
    catalog?: { revision: string };
    builds?: Record<string, string>;
  }[];
};
const env = new URL(profile.appOrigin).hostname.startsWith("beta.") ? "beta" : "production";
function scope(id: RecorderCase, account: PrivateKeyAccount) {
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
    expect(approved.signerRole).toBe("steward");
    expect(approved.signerAddress.toLowerCase()).toBe(
      profile.signers?.steward?.toLowerCase() ?? profile.signer?.toLowerCase()
    );
    expect(approved.maxBroadcasts).toBe(0);
    approvedSignature(approved, { kind: "siwe", domain: new URL(origin).host });
    const grant = (
      approved as typeof approved & {
        recorder?: { run: string; label: string; environment: string; isolatedStorage: boolean };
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
  const marker =
    "QA rehearsal " + createHash("sha256").update(job).digest("hex").slice(0, 16) + " " + id;
  return {
    origin,
    run: initial.run,
    label: initial.label,
    marker: id === "QA-002" ? marker + " " + randomUUID() : marker,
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

// Each device gets an independent cookie jar, local storage and network state. The tester
// can only sign the recorder's own login challenge and edit this case in the pinned run.
async function device(
  browser: Browser,
  target: Scope,
  account: PrivateKeyAccount,
  act: (page: Page, controls: { cancel: () => void; writes: () => number }) => Promise<void>
) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  let cancelled = false,
    writes = 0;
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
        if (req.method() === "POST" && url.pathname === "/api/state") {
          const b = req.postDataJSON();
          const patch = b.entries?.[target.id];
          if (
            b.run === target.run &&
            Object.keys(b).every((k) => ["run", "entries"].includes(k)) &&
            Object.keys(b.entries ?? {}).length === 1 &&
            patch &&
            Object.keys(patch).length &&
            Object.keys(patch).every((k) => k === "n" || k === "s") &&
            (patch.n === undefined ||
              patch.n === target.marker ||
              patch.n === target.marker + " offline") &&
            (patch.s === undefined || ["pass", "blocked"].includes(patch.s))
          ) {
            await state(page, target);
            target.check();
            writes++;
            return route.continue({ headers: { ...req.headers(), "x-qa-exact-run": target.run } });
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
});
