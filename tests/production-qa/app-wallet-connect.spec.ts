import { QA_WALLET_RDNS } from "../fixtures/qa-wallet";
import { expect, signInApp, skipTermsWhenAsked, test } from "./qa-test";

test.use({ identity: "gardener" });

// PWA-020 asks for a rejected login signature. Observe what the released
// browser actually requests before deciding how to exercise that branch.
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
