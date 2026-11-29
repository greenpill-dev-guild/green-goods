// Read-only production checks in ordinary tabs of the QA profile. They prove what every later case
// relies on: the production origins answer, the profile's wallet is the expected identity on the
// expected chain, and the Hub opens signed in. Nothing here signs, uploads or enqueues; a request
// that would write is refused and fails the case.
import {
  type Browser,
  type BrowserContext,
  chromium,
  expect,
  type Page,
  type Response,
  test,
} from "@playwright/test";
import {
  KEPT_LOCAL,
  loadQaProfile,
  observeBrowserApp,
  observeSessionType,
  readDeployedRelease,
  writeReason,
  writeReceipt,
} from "../fixtures/qa-cdp";

const profile = loadQaProfile();
const expectedChainId = Number(process.env.GREEN_GOODS_QA_CHAIN_ID ?? Number.NaN);
const expectedSigner = process.env.GREEN_GOODS_QA_SIGNER?.toLowerCase();

let browser: Browser;
let context: BrowserContext;
const writes: string[] = [];
let keptLocal = 0;

/** A receipt for a run that could not start, so a setup failure leaves evidence like a case does. */
function setupReceipt(failure: string): void {
  const at = new Date().toISOString();
  writeReceipt(profile.evidenceDir, `qa-setup-${profile.machine}-${at.replace(/[:.]/g, "-")}`, {
    kind: "qa-setup",
    at,
    machine: profile.machine,
    sessionType: observeSessionType(),
    browserChannel: profile.browserChannel,
    verdict: "blocked",
    failure,
  });
}

test.beforeAll(async () => {
  // The run's identity is required: without it the preflight would pass with any wallet on any chain.
  if (
    !Number.isSafeInteger(expectedChainId) ||
    expectedChainId <= 0 ||
    !expectedSigner?.match(/^0x[0-9a-f]{40}$/)
  ) {
    const failure =
      "Set GREEN_GOODS_QA_CHAIN_ID and GREEN_GOODS_QA_SIGNER: the chain and signer this run expects";
    setupReceipt(failure);
    throw new Error(failure);
  }
  try {
    browser = await chromium.connectOverCDP(profile.cdpEndpoint);
    context = browser.contexts()[0];
    if (!context) throw new Error("the QA profile has no browser context");
  } catch (error) {
    const failure = `could not attach to the QA profile at ${profile.cdpEndpoint}: ${
      error instanceof Error ? error.message.split("\n")[0] : String(error)
    }`;
    setupReceipt(failure);
    throw new Error(failure, { cause: error });
  }
  await context.route("**/*", async (route) => {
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
  await context?.unrouteAll({ behavior: "ignoreErrors" });
  // Disconnects; a CDP-attached profile keeps running.
  await browser?.close();
});

async function withTab<T>(
  name: string,
  url: string,
  check: (tab: Page, response: Response | null) => Promise<T>
): Promise<T> {
  const startedAt = new Date();
  const before = writes.length;
  let tab: Page | undefined;
  let verdict = "fail";
  let failure: string | undefined;
  try {
    tab = await context.newPage();
    const response = await tab.goto(url);
    const result = await check(tab, response);
    expect(writes.slice(before), "no request would have written").toEqual([]);
    verdict = "pass";
    return result;
  } catch (error) {
    failure = error instanceof Error ? error.message.split("\n")[0] : String(error);
    throw error;
  } finally {
    await tab?.close().catch(() => undefined);
    writeReceipt(
      profile.evidenceDir,
      `${name}-${profile.machine}-${startedAt.toISOString().replace(/[:.]/g, "-")}`,
      {
        kind: name,
        at: startedAt.toISOString(),
        machine: profile.machine,
        sessionType: observeSessionType(),
        browserChannel: profile.browserChannel,
        browserApp: observeBrowserApp(profile.cdpEndpoint),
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

test("QA-PREFLIGHT the App origin answers and the wallet is the expected signer on the expected chain", async () => {
  await withTab("qa-preflight", profile.appOrigin, async (tab) => {
    expect(new URL(tab.url()).origin, "the tab stays on the App origin").toBe(profile.appOrigin);
    // eth_accounts and eth_chainId only read: they never open the wallet's prompt.
    const wallet = await tab.evaluate(async () => {
      const ethereum = (
        window as unknown as { ethereum?: { request: (a: { method: string }) => Promise<unknown> } }
      ).ethereum;
      if (!ethereum) return null;
      const [chainId, accounts] = await Promise.all([
        ethereum.request({ method: "eth_chainId" }),
        ethereum.request({ method: "eth_accounts" }),
      ]);
      return {
        chainId: Number(chainId),
        accounts: (accounts as string[]).map((a) => a.toLowerCase()),
      };
    });
    expect(wallet, "a wallet extension is enabled in the QA profile").not.toBeNull();
    expect(wallet?.chainId, "the wallet is on the case's chain").toBe(expectedChainId);
    expect(wallet?.accounts, "the wallet exposes the expected signer").toContain(expectedSigner);
  });
});

test("QA-HUB-SIGNED-IN the Hub opens signed in for the profile's steward", async () => {
  await withTab("qa-hub-signed-in", profile.hubOrigin, async (tab, response) => {
    expect(response?.ok(), "the Hub answered its page").toBe(true);
    // A positive signed-in state: the Hub's canvas sheet only renders for a signed-in account. The
    // sign-in shell is found by its test id, so the check holds in every locale.
    await expect(tab.getByTestId("main-sheet"), "the Hub shows its signed-in canvas").toBeVisible({
      timeout: 45_000,
    });
    await expect(
      tab.getByTestId(/^(connect-shell|admin-sign-in-shell)$/),
      "no sign-in shell"
    ).toHaveCount(0);
  });
});
