// Read-only production checks in Playwright's own Chromium (tests/fixtures/qa-browser.ts), signed
// in with the QA wallet (tests/fixtures/qa-wallet.ts): a fresh profile for every run, whose wallet
// answers with the private settings' signer on their chain and refuses every signature and send.
// They prove what every later case relies on: the installed App opens and signs in as the expected
// signer on the expected chain, and the Hub signs in for the profile's steward. Nothing here signs,
// uploads or enqueues; a request that would write, or a signature or send the wallet refuses,
// fails the case.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { launchQaBrowser, type QaBrowser } from "../fixtures/qa-browser";
import {
  KEPT_LOCAL,
  loadQaProfile,
  observeSessionType,
  readDeployedRelease,
  writeReason,
  writeReceipt,
} from "../fixtures/qa-cdp";
import { installQaWallet, QA_WALLET_NAME, QA_WALLET_RDNS } from "../fixtures/qa-wallet";

const profile = loadQaProfile(process.env, { needsCdp: false });

let qa: QaBrowser;
const writes: string[] = [];
let keptLocal = 0;

test.beforeAll(async () => {
  if (!profile.signer || !profile.chainId) {
    throw new Error("The private QA settings must name the run's signer and chainId");
  }
  qa = await launchQaBrowser();
  await installQaWallet(qa.context, profile.signer, profile.chainId, (method) =>
    writes.push(`wallet refused ${method}`)
  );
  await qa.context.route("**/*", async (route) => {
    const request = route.request();
    if (KEPT_LOCAL.test(request.url())) {
      keptLocal++;
      return route.fulfill({ status: 204, body: "" });
    }
    const reason = writeReason({
      method: request.method(),
      url: request.url(),
      postData: request.postData(),
    });
    if (reason) {
      writes.push(reason);
      return route.abort("blockedbyclient");
    }
    return route.continue();
  });
});

test.afterAll(async () => {
  await qa?.close();
});

async function runCase<T>(
  name: string,
  url: string,
  open: () => Promise<Page>,
  check: (page: Page) => Promise<T>
): Promise<T> {
  const startedAt = new Date();
  const before = writes.length;
  let page: Page | undefined;
  let verdict = "fail";
  let failure: string | undefined;
  try {
    page = await open();
    const result = await check(page);
    expect(writes.slice(before), "no request would have written").toEqual([]);
    verdict = "pass";
    return result;
  } catch (error) {
    failure = error instanceof Error ? error.message.split("\n")[0] : String(error);
    throw error;
  } finally {
    await page?.close().catch(() => undefined);
    writeReceipt(
      profile.evidenceDir,
      `${name}-${profile.machine}-${startedAt.toISOString().replace(/[:.]/g, "-")}`,
      {
        kind: name,
        at: startedAt.toISOString(),
        machine: profile.machine,
        sessionType: observeSessionType(),
        browserChannel: "playwright-chromium",
        browserApp: qa.label,
        wallet: QA_WALLET_NAME,
        url,
        deployedBuild: await readDeployedRelease(new URL(url).origin),
        analyticsKeptLocal: keptLocal,
        refusedWrites: writes.slice(before),
        verdict,
        failure,
      }
    );
  }
}

/** Starts the wallet sign-in, and picks the QA wallet if a wallet list opens. */
async function signIn(page: Page, button: Locator): Promise<void> {
  await expect(button, "the sign-in button").toBeVisible({ timeout: 45_000 });
  await button.click();
  // With one wallet announced the App and the Hub connect at once; a list may still open.
  const choice = page.getByText(QA_WALLET_NAME, { exact: true }).first();
  const listed = await choice
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (listed) await choice.click();
}

async function openTab(url: string): Promise<Page> {
  const tab = await qa.context.newPage();
  await tab.goto(url);
  return tab;
}

test("QA-PREFLIGHT the installed App signs in as the expected signer on the expected chain", async () => {
  await runCase(
    "qa-preflight",
    profile.appOrigin,
    () => qa.openInstalledApp(profile.appOrigin),
    async (app) => {
      await signIn(app, app.getByRole("button", { name: /sign in with a wallet/i }));
      await expect(
        app.getByTestId("authenticated-nav"),
        "the App shows its signed-in navigation"
      ).toBeVisible({ timeout: 30_000 });
      await expect(app, "the App stays inside its scope").toHaveURL(/\/home(\/|\?|$)/);
      // What the App's wallet answers, read the way the App finds it (EIP-6963). Both only read.
      const seen = await app.evaluate(async (rdns) => {
        type Provider = { request: (a: { method: string }) => Promise<unknown> };
        const found: { info: { rdns: string }; provider: Provider }[] = [];
        const collect = (event: Event) => found.push((event as CustomEvent).detail);
        window.addEventListener("eip6963:announceProvider", collect);
        window.dispatchEvent(new Event("eip6963:requestProvider"));
        window.removeEventListener("eip6963:announceProvider", collect);
        const wallet = found.find((entry) => entry.info.rdns === rdns)?.provider;
        if (!wallet) return null;
        const [chainId, accounts] = await Promise.all([
          wallet.request({ method: "eth_chainId" }),
          wallet.request({ method: "eth_accounts" }),
        ]);
        return {
          chainId: Number(chainId),
          accounts: (accounts as string[]).map((a) => a.toLowerCase()),
        };
      }, QA_WALLET_RDNS);
      expect(seen, "the App's page has the QA wallet").not.toBeNull();
      expect(seen?.chainId, "the wallet is on the case's chain").toBe(profile.chainId);
      expect(seen?.accounts, "the wallet is the expected signer").toEqual([profile.signer]);
    }
  );
});

test("QA-HUB-SIGNED-IN the Hub signs in for the profile's steward", async () => {
  await runCase(
    "qa-hub-signed-in",
    profile.hubOrigin,
    () => openTab(profile.hubOrigin),
    async (hub) => {
      const connect = hub.getByText("Connect to continue");
      await expect(connect, "the Hub asks to connect before sign-in").toBeVisible({
        timeout: 45_000,
      });
      await signIn(hub, hub.getByRole("button", { name: /connect wallet|sign in with a wallet/i }));
      await expect(connect, "the Hub signed in").toBeHidden({ timeout: 30_000 });
      // Absence proves nothing until the Hub has loaded the steward's gardens.
      await hub.waitForLoadState("networkidle", { timeout: 45_000 });
      await expect(
        hub.getByText("No garden access yet"),
        "the signer is a steward or evaluator of a garden"
      ).toHaveCount(0);
    }
  );
});
