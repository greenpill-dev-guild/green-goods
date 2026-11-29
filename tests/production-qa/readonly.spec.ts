// The preflight cases every later case relies on, in Playwright's own Chromium (tests/production-qa/qa-test.ts):
// the installed App signs in with the QA wallet as the expected signer on the expected chain, the Hub signs in for
// the steward, and the App signs in with the QA passkey in Chromium's virtual authenticator
// (tests/fixtures/qa-passkey.ts). Nothing here uploads, enqueues, sends or registers.
import { addQaPasskey } from "../fixtures/qa-passkey";
import { QA_WALLET_RDNS } from "../fixtures/qa-wallet";
import { expect, identityAddress, profile, signInApp, signInHub, test } from "./qa-test";

test("QA-PREFLIGHT the installed App signs in as the expected signer on the expected chain", async ({
  qa,
}) => {
  const app = await qa.openApp();
  await signInApp(app);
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
  expect(seen?.accounts, "the wallet is the expected signer").toEqual([identityAddress("steward")]);
});

test("QA-HUB-SIGNED-IN the Hub signs in for the profile's steward", async ({ qa }) => {
  const hub = await qa.openHub();
  await signInHub(hub);
  // Absence proves nothing until the Hub has loaded the steward's gardens.
  await hub.waitForLoadState("networkidle", { timeout: 45_000 });
  await expect(
    hub.getByText("No garden access yet"),
    "the signer is a steward or evaluator of a garden"
  ).toHaveCount(0);
});

test("QA-PASSKEY-SIGN-IN the installed App signs in with the QA passkey", async ({
  qa,
  qaPasskey,
}) => {
  if (!qaPasskey.passkey) throw new Error(qaPasskey.problem);
  const app = await qa.openApp();
  // The authenticator lives as long as this session, which closes with the page.
  await addQaPasskey(app, qaPasskey.passkey);
  // The deployed App's entry offers Already have an account?; newer builds offer Continue with
  // Passkey (or Use Different Username). Each leads to the username step on a fresh profile.
  const haveAccount = /^(already have an account\?|use different username|continue with passkey)$/i;
  await app
    .getByRole("button", { name: haveAccount })
    .or(app.getByRole("link", { name: haveAccount }))
    .first()
    .click({ timeout: 45_000 });
  const name = /username or ens handle/i;
  await app
    .getByLabel(name)
    .or(app.getByPlaceholder(name))
    .first()
    .fill(qaPasskey.passkey.userName);
  // The deployed App names this button Sign in with Passkey and only signs in. A later build
  // names it Continue and also creates a missing account; creation is refused either way, so
  // a wrong username fails here instead of registering.
  await app.getByRole("button", { name: /^(sign in with passkey|continue)$/i }).click();
  await expect(
    app.getByTestId("authenticated-nav"),
    "the App signs in with the QA passkey"
  ).toBeVisible({
    timeout: 60_000,
  });
  await expect(app, "the App stays inside its scope").toHaveURL(/\/home(\/|\?|$)/);
});
