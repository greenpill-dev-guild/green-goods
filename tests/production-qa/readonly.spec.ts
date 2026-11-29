// Read-only production checks in Playwright's own Chromium (tests/fixtures/qa-browser.ts), signed
// in with the QA wallet (tests/fixtures/qa-wallet.ts): a fresh profile for every run, whose wallet
// answers with the private settings' signer on their chain and refuses every signature and send.
// They prove what every later case relies on: the installed App opens and signs in as the expected
// signer on the expected chain, the Hub signs in for the profile's steward, and the App signs in
// with the QA passkey in Chromium's virtual authenticator (tests/fixtures/qa-passkey.ts). Nothing
// here uploads, enqueues, sends or registers; a request that would write, a signature or send the
// wallet refuses, or an attempt to create a passkey fails the case.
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
import {
  addQaPasskey,
  type QaPasskey,
  refusePasskeyCreation,
  takeQaPasskey,
} from "../fixtures/qa-passkey";
import { installQaWallet, QA_WALLET_NAME, QA_WALLET_RDNS } from "../fixtures/qa-wallet";

const profile = loadQaProfile(process.env, { needsCdp: false });

let qa: QaBrowser;
let passkey: QaPasskey | undefined;
let passkeyProblem = "";
const writes: string[] = [];
let keptLocal = 0;

test.beforeAll(() => {
  if (!profile.signer || !profile.chainId) {
    throw new Error("The private QA settings must name the run's signer and chainId");
  }
  // Taken before any browser starts, so no browser inherits the secret.
  try {
    passkey = takeQaPasskey();
  } catch (error) {
    passkeyProblem = error instanceof Error ? error.message : String(error);
  }
});

// Each case gets its own fresh browser, so no sign-in carries over from another case and a case
// selected alone behaves as it does in the whole suite.
test.beforeEach(async () => {
  const signer = profile.signer as string;
  const chainId = profile.chainId as number;
  keptLocal = 0;
  qa = await launchQaBrowser();
  await refusePasskeyCreation(qa.context, (what) => writes.push(`refused ${what}`));
  await installQaWallet(qa.context, signer, chainId, (method) =>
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

test.afterEach(async () => {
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

/**
 * Starts the wallet sign-in, and picks the QA wallet if a wallet list opens. Newer builds keep the
 * wallet button behind Other Ways to Sign In, so that opens first when the button is not shown.
 */
async function signIn(page: Page, button: Locator): Promise<void> {
  const otherWays = page.getByRole("button", { name: /^other ways to sign in$/i });
  await expect(button.or(otherWays).first(), "the sign-in button").toBeVisible({ timeout: 45_000 });
  if (!(await button.first().isVisible())) await otherWays.click();
  await button.first().click();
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
      // The sign-in shell by its test id (any locale), or its English heading on older builds.
      const connect = hub
        .getByTestId(/^(connect-shell|admin-sign-in-shell)$/)
        .or(hub.getByText("Connect to continue"))
        .first();
      await expect(connect, "the Hub asks to connect before sign-in").toBeVisible({
        timeout: 45_000,
      });
      await signIn(hub, hub.getByRole("button", { name: /connect wallet|sign in with a wallet/i }));
      await expect(connect, "the Hub signed in").toBeHidden({ timeout: 30_000 });
      // A positive signed-in state: the canvas sheet renders only for a signed-in account.
      await expect(hub.getByTestId("main-sheet"), "the Hub shows its signed-in canvas").toBeVisible(
        {
          timeout: 45_000,
        }
      );
      // Absence proves nothing until the Hub has loaded the steward's gardens.
      await hub.waitForLoadState("networkidle", { timeout: 45_000 });
      await expect(
        hub.getByText("No garden access yet"),
        "the signer is a steward or evaluator of a garden"
      ).toHaveCount(0);
    }
  );
});

test("QA-PASSKEY-SIGN-IN the installed App signs in with the QA passkey", async () => {
  if (!passkey) throw new Error(passkeyProblem || "No QA passkey was given");
  const qaPasskey = passkey;
  await runCase(
    "qa-passkey-sign-in",
    profile.appOrigin,
    () => qa.openInstalledApp(profile.appOrigin),
    async (app) => {
      // The authenticator lives as long as this session, which closes with the page.
      await addQaPasskey(app, qaPasskey);
      // The deployed App's entry offers Already have an account?; newer builds offer Continue with
      // Passkey (or Use Different Username). Each leads to the username step on a fresh profile.
      const haveAccount =
        /^(already have an account\?|use different username|continue with passkey)$/i;
      await app
        .getByRole("button", { name: haveAccount })
        .or(app.getByRole("link", { name: haveAccount }))
        .first()
        .click({ timeout: 45_000 });
      const name = /username or ens handle/i;
      await app.getByLabel(name).or(app.getByPlaceholder(name)).first().fill(qaPasskey.userName);
      // The deployed App names this button Sign in with Passkey and only signs in. A later build
      // names it Continue and also creates a missing account; creation is refused either way, so
      // a wrong username fails here instead of registering.
      await app.getByRole("button", { name: /^(sign in with passkey|continue)$/i }).click();
      await expect(
        app.getByTestId("authenticated-nav"),
        "the App signs in with the QA passkey"
      ).toBeVisible({ timeout: 60_000 });
      await expect(app, "the App stays inside its scope").toHaveURL(/\/home(\/|\?|$)/);
    }
  );
});
