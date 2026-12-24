import { QA_WALLET_RDNS } from "../fixtures/qa-wallet";
import { expect, signInApp, skipTermsWhenAsked, test, walletModal } from "./qa-test";

test.use({ identity: "gardener" });

// PWA-020 asks for a rejected login signature. The App signs in by connecting alone, so this case
// watches what the browser requests and fails if sign-in starts asking for a signature again.
test("QA-APP-WALLET-CONNECT Observe the wallet requests that reach Home", async ({ qa }) => {
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await app.evaluate((rdns) => {
    type Request = { method: string; params?: unknown };
    type Provider = { request: (input: Request) => Promise<unknown> };
    const methods: string[] = [];
    const listen = (event: Event) => {
      const { info, provider } = (
        event as CustomEvent<{ info: { rdns: string }; provider: Provider }>
      ).detail;
      if (info.rdns !== rdns) return;
      const request = provider.request.bind(provider);
      provider.request = (input: Request) => {
        methods.push(input.method.toLowerCase());
        return request(input);
      };
      window.removeEventListener("eip6963:announceProvider", listen);
    };
    window.addEventListener("eip6963:announceProvider", listen);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    Object.assign(window, { qaLoginMethods: methods });
  }, QA_WALLET_RDNS);
  await signInApp(app);
  await expect(app.getByRole("link", { name: "Home", exact: true })).toBeVisible();
  const methods = await app.evaluate(
    () => (window as Window & { qaLoginMethods?: string[] }).qaLoginMethods ?? []
  );
  expect(methods.some((method) => ["eth_accounts", "eth_requestaccounts"].includes(method))).toBe(
    true
  );
  expect(methods.filter((method) => /sign|send/.test(method))).toEqual([]);
});

test.describe("Wallet chooser cancellation", () => {
  // The Green Goods picker lists four supported wallets. Simulate the EIP-6963
  // identity of an installed one while retaining the read-only QA provider.
  const rabby = { name: "Rabby Wallet", rdns: "io.rabby" };
  test.use({ identity: "gardener", walletListing: rabby });
  test("PWA-155 Cancel a wallet connection and retry from the same sign-in page", async ({
    qa,
  }) => {
    // Keep the same announced wallet for both attempts. Until the chooser is dismissed,
    // its existing accounts are private, as on a browser with a locked wallet.
    await qa.browser.context.addInitScript((rdns) => {
      const hooked = new WeakSet<object>();
      window.addEventListener("eip6963:announceProvider", (event) => {
        type Input = { method: string; params?: unknown };
        const { info, provider } = (
          event as CustomEvent<{
            info: { rdns: string };
            provider: { request: (input: Input) => Promise<unknown> };
          }>
        ).detail;
        if (info.rdns !== rdns || hooked.has(provider)) return;
        hooked.add(provider);
        const original = provider.request.bind(provider);
        provider.request = async (input: Input) => {
          if (!(window as Window & { qaShareWallet?: boolean }).qaShareWallet) {
            if (input.method.toLowerCase() === "eth_accounts") return [];
            if (input.method.toLowerCase() === "eth_requestaccounts")
              throw Object.assign(new Error("Connection canceled"), { code: 4001 });
          }
          return original(input);
        };
      });
      window.dispatchEvent(new Event("eip6963:requestProvider"));
    }, rabby.rdns);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    const login = app.getByRole("button", { name: /sign in with a wallet/i });
    const otherWays = app.getByRole("button", { name: /^other ways to sign in$/i });
    await expect(login.or(otherWays).first()).toBeVisible();
    if (!(await login.isVisible())) await otherWays.click();
    await login.click();
    const chooser = walletModal(app);
    await expect(chooser.getByRole("button", { name: /rabby/i })).toBeVisible({
      timeout: 30000,
    });
    // Reown's close button has no accessible name.
    await app.getByTestId("w3m-header-close").click();
    await expect(chooser).toBeHidden();
    await expect(app.getByTestId("authenticated-nav")).toHaveCount(0);
    await expect(login).toBeEnabled();
    await app.evaluate(() => {
      (window as Window & { qaShareWallet?: boolean }).qaShareWallet = true;
    });
    await login.click();
    const session = app.getByTestId("authenticated-nav");
    const wallet = chooser.getByRole("button", { name: /rabby/i }).first();
    await expect(
      session.or(wallet).first(),
      "Retry should reconnect or offer the announced browser wallet"
    ).toBeVisible({ timeout: 30000 });
    if (!(await session.isVisible())) await wallet.click();
    await expect(session).toBeVisible({ timeout: 30000 });
    await expect(app.getByRole("link", { name: "Home", exact: true })).toBeVisible();
  });
});
