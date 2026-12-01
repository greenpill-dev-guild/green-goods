import type { Route } from "@playwright/test";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  type QaCase,
  signInApp,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

test.use({ identity: "steward" });

async function wallet(qa: QaCase, failBalance?: (route: Route) => Promise<void>) {
  const app = await qa.openApp();
  if (failBalance) await app.route("**/*", failBalance);
  await skipTermsWhenAsked(app);
  await signInApp(app);
  await app.getByRole("button", { name: "Your Wallet", exact: true }).click();
  const sheet = app.getByRole("dialog");
  await sheet.getByText("Tokens", { exact: true }).click();
  return { app, sheet };
}

test("PWA-070 Balances, unavailable amounts and the Receive address stay honest offline", async ({
  qa,
}) => {
  const viewer = identityAddress("steward");
  if (!viewer) blocked("Needs the QA steward's wallet identity.");
  let calls = 0;
  let token: string | undefined;
  let fail = false;
  const readBalances = async (route: Route) => {
    const body = route.request().postData();
    if (!body || !body.includes("0x70a08231") || !body.includes(viewer.slice(2).toLowerCase()))
      return route.fallback();
    const message = route.request().postDataJSON();
    const call = message?.params?.[0];
    if (
      message?.method !== "eth_call" ||
      !call?.data?.startsWith("0x70a08231") ||
      !call?.data?.endsWith(viewer.slice(2).toLowerCase()) ||
      typeof call.to !== "string"
    )
      return route.fallback();
    if (fail && token === undefined) token = call.to.toLowerCase();
    if (fail && token === call.to.toLowerCase()) {
      calls++;
      return route.fulfill({
        json: {
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32000, message: "QA balance read unavailable" },
        },
      });
    }
    await route.fallback();
  };
  const { app, sheet } = await wallet(qa, readBalances);
  const balance = sheet.getByRole("tab", { name: "Balance", exact: true });
  const known = sheet.getByRole("button", { name: /^Send (?!GOODS\b)\S+ · [\d.,]+$/i });
  const empty = sheet.getByText("No tokens yet", { exact: true });
  const governance = sheet.getByText(/^(?:GOODS|Governance)$/);
  await balance.click();
  await expect(known.first().or(empty)).toBeVisible({ timeout: 30000 });
  await expect(governance).toHaveCount(0);
  const receive = sheet.getByRole("tab", { name: "Receive", exact: true });
  await receive.click();
  await expect(sheet.getByRole("img", { name: "Your wallet QR code", exact: true })).toBeVisible();
  await app
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: profile.appOrigin });
  await sheet.getByRole("button", { name: "Copy Address", exact: true }).click();
  await expect
    .poll(async () => (await app.evaluate(() => navigator.clipboard.readText())).toLowerCase())
    .toBe(viewer.toLowerCase());
  await app.context().setOffline(true);
  try {
    await balance.click();
    await expect(
      sheet.getByText("You're offline, so balances can't refresh right now.", { exact: true })
    ).toBeVisible();
    await expect(empty).toHaveCount(0);
  } finally {
    await app.context().setOffline(false);
  }
  fail = true;
  await app.reload();
  await app.getByRole("button", { name: "Your Wallet", exact: true }).click();
  await sheet.getByText("Tokens", { exact: true }).click();
  await balance.click();
  await expect(governance).toHaveCount(0);
  await expect.poll(() => calls, { timeout: 45_000 }).toBeGreaterThan(0);
  const unknown = sheet.getByRole("button", { name: /^Send \S+ · Balance unavailable$/i });
  await expect(unknown.first()).toBeVisible({ timeout: 30_000 });
  await expect(unknown.first().locator('[title="Balance unavailable"]')).toHaveText(
    /^\p{Dash_Punctuation}$/u
  );
  await expect(empty).toHaveCount(0);
});

test("PWA-072 Search, paste and ENS identify recipients before the Send review", async ({ qa }) => {
  const { app, sheet } = await wallet(qa);
  await sheet.getByRole("tab", { name: "Balance", exact: true }).click();
  const rows = sheet.getByRole("button", { name: /^Send (?!GOODS\b|G\$\b)\S+ · [\d.,]+$/i });
  const empty = sheet.getByText("No tokens yet", { exact: true });
  await expect(rows.first().or(empty)).toBeVisible({ timeout: 30_000 });
  const funded = await rows.evaluateAll((nodes) =>
    nodes.findIndex((node) => {
      const amount = (node.getAttribute("aria-label") ?? "").split(" · ").at(-1) ?? "";
      return Number(amount.replace(/,/g, "")) > 0;
    })
  );
  if (funded < 0) blocked("Needs a QA wallet holding a supported non-governance token.");
  const address = identityAddress("gardener");
  if (!address || !profile.gardenName)
    blocked("Needs a second QA wallet and a named garden with members.");
  await rows.nth(funded).click();
  const input = sheet.getByRole("textbox", { name: "Search people, paste address or ENS" });
  const continueButton = sheet.getByRole("button", { name: "Continue", exact: true });
  const person = sheet.locator('button[data-component="ItemRow"]:visible');
  const invalid = sheet.getByText("That doesn't look like a valid address or name.", {
    exact: true,
  });
  await input.fill(profile.gardenName);
  await expect(person.first()).toBeVisible();
  for (const result of await person.all()) await expect(result).toContainText(profile.gardenName);
  await input.fill("! invalid wallet !");
  await expect(invalid).toBeVisible();
  await expect(continueButton).toBeDisabled();
  await expect(person).toHaveCount(0);
  await input.fill("vitalik.eth");
  const rejected = sheet.getByText(
    "Couldn't find that name. Check the spelling or paste an address.",
    { exact: true }
  );
  await expect(person.first().or(rejected)).toBeVisible({ timeout: 30_000 });
  if (await rejected.isVisible())
    blocked("Needs a reachable ENS resolver for the public vitalik.eth example.");
  await person.first().click();
  await expect(continueButton).toBeEnabled();
  await continueButton.click();
  const selection = sheet.locator('[title^="0x"]').filter({ visible: true });
  await expect(selection.first()).toHaveAttribute("title", /^0x[0-9a-f]{40}$/i);
  await sheet.getByRole("button", { name: "Back", exact: true }).click();
  await app
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: profile.appOrigin });
  await app.evaluate((value) => navigator.clipboard.writeText(value), address);
  await input.fill("");
  await input.focus();
  await app.keyboard.press("ControlOrMeta+V");
  await expect(input).toHaveValue(address);
  await expect(person.first()).toBeVisible();
  await person.first().click();
  await continueButton.click();
  await expect(selection.first()).toHaveAttribute("title", new RegExp("^" + address + "$", "i"));
  await sheet.getByRole("textbox", { name: "How much", exact: true }).fill("0.01");
  const review = sheet.getByRole("button", { name: "Review", exact: true });
  await expect(review, "the funded token allows the amount to be reviewed").toBeEnabled();
  await review.click();
  await expect(sheet.getByText("To", { exact: true })).toBeVisible();
  await expect(sheet.getByText("0.01", { exact: false }).first()).toBeVisible();
  await expect(selection.first()).toHaveAttribute("title", new RegExp("^" + address + "$", "i"));
  await expect(sheet.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await expect(app.getByRole("dialog", { name: "Confirm Send" })).toHaveCount(0);
  test.info().annotations.push({
    type: "environment",
    description:
      "Camera scanning requires an available camera and a second display. Scout is headless.",
  });
});
