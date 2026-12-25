import type { Route } from "@playwright/test";
import {
  blocked,
  chooseQaGardenWhenAsked,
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
  await chooseQaGardenWhenAsked(app);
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
    // Balances stay fresh for five seconds and outlive a reload, so the read on reconnect must fail
    // too: a good one there would leave the reloaded sheet with nothing to read again.
    fail = true;
    await app.context().setOffline(false);
  }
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
  // Every recipient is a shared person row, which opens as one button.
  const person = sheet.locator("button.gg-item-row:visible");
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
  // Choosing someone moves straight on to the amount, under a Sending To line that carries
  // their address.
  await person.first().click();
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

test.describe("gardener locale", () => {
  test.use({ identity: "gardener" });
  test("PWA-025 Portuguese and Spanish render stored garden dates and member plurals", async ({
    qa,
  }) => {
    test.setTimeout(180_000);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    if (!profile.gardenAddress || !profile.gardenName)
      blocked("Needs an active garden with a name and dated member records.");
    const directory = await qa.openSite("/");
    const [directoryReply] = await Promise.all([
      directory.waitForResponse(
        (response) => /\bquery\s+Gardens\b/.test(response.request().postData() ?? ""),
        { timeout: 30_000 }
      ),
      directory.goto(new URL("/gardens", profile.appOrigin).href),
    ]);
    expect(directoryReply.ok()).toBe(true);
    const gardens = await directoryReply.json();
    expect(gardens.errors ?? []).toEqual([]);
    expect(Array.isArray(gardens.data?.Garden)).toBe(true);
    const garden = gardens.data?.Garden?.find(
      (row: { id: string }) => row.id.toLowerCase() === profile.gardenAddress
    );
    if (!garden?.createdAt) blocked("Needs the selected garden's creation date in the directory.");
    const root = new URL("/home", app.url());
    const detail = new URL("/home/" + profile.gardenAddress, root);
    const profileUrl = new URL("/home/profile", root);
    for (const locale of [
      {
        tag: "pt",
        language: "Portuguese",
        home: "Início",
        about: "Sobre este jardim",
        insights: "Descrição e avaliações",
        singular: "membro",
        plural: "membros",
        settings: "Configurações",
        logout: "Sair",
      },
      {
        tag: "es",
        language: /Español|Espanhol/i,
        home: "Inicio",
        about: "Sobre este jardín",
        insights: "Descripción y evaluaciones",
        singular: "miembro",
        plural: "miembros",
        settings: "Configuración",
        logout: "Cerrar Sesión",
      },
    ]) {
      await app.goto(profileUrl.href);
      const language = app
        .getByText("Language", { exact: true })
        .or(app.getByText("Idioma", { exact: true }))
        .filter({ visible: true })
        .first();
      await language.locator("xpath=../..").getByRole("combobox").click();
      await app.getByRole("option", { name: locale.language, exact: false }).click();
      await expect(app.locator("html")).toHaveAttribute(
        "lang",
        new RegExp("^" + locale.tag + "(?:-|$)", "i")
      );
      await expect(
        app.getByText(locale.settings, { exact: true }).filter({ visible: true }).first()
      ).toBeVisible();
      await expect(app.getByRole("button", { name: locale.logout, exact: true })).toBeVisible();
      await app.goto(root.href);
      const about = app.getByText(locale.about, { exact: true }).filter({ visible: true }).first();
      // The previous release has a garden-card directory on Home.
      const legacyCards = app.locator(".cv-garden-card:visible");
      await expect(about.or(legacyCards.first()).first()).toBeVisible({ timeout: 30_000 });
      const legacy = !(await about.isVisible());
      if (legacy) {
        await expect(app.getByRole("heading", { name: locale.home, exact: true })).toBeVisible();
      } else {
        await expect(app.getByText(locale.insights, { exact: true })).toBeVisible();
      }
      const countPattern = new RegExp("^(\\d+(?:[.,]\\d+)?) (" + locale.plural + "?)$", "i");
      const scope = legacy ? legacyCards : app.locator('[data-component="AboutGarden"]');
      const counts = scope.getByText(countPattern).filter({ visible: true });
      await expect(counts.first()).toBeVisible();
      for (const label of new Set(await counts.allInnerTexts())) {
        const number = Number(countPattern.exec(label.trim())?.[1]?.replace(/[.,]/g, ""));
        const member = number === 1 ? locale.singular : locale.plural;
        expect
          .soft(
            label
              .trim()
              .toLowerCase()
              .endsWith(" " + member),
            "Home plural: " + label
          )
          .toBe(true);
      }
      await app.goto(detail.href);
      const header = app.getByTestId("garden-header");
      await expect(
        header.getByRole("heading", { name: profile.gardenName, exact: true })
      ).toBeVisible();
      const founded = await app.evaluate(
        ({ tag, date, legacy }) =>
          "Fundado " +
          new Intl.DateTimeFormat(tag, legacy ? undefined : { dateStyle: "medium" }).format(
            new Date(Number(date) * 1000)
          ),
        { tag: locale.tag, date: garden.createdAt, legacy }
      );
      await expect
        .soft(header.getByText(founded, { exact: true }), "Garden date in " + locale.tag)
        .toBeVisible();
      if (!legacy) {
        await header.getByTestId("tab-gardeners").click();
        const rows = app.locator("button.cv-member:visible");
        await expect(rows.first()).toBeVisible({ timeout: 30_000 });
        const count = await rows.count();
        const label = count + " " + (count === 1 ? locale.singular : locale.plural);
        await expect(
          app.getByRole("status").filter({ hasText: new RegExp("^" + label + "$") })
        ).toBeVisible();
      }
      await app.goto(profileUrl.href);
      await expect(app.getByRole("button", { name: locale.logout, exact: true })).toBeVisible();
    }
  });
});
