import type { Locator, Page, Response } from "@playwright/test";
import { blocked, expect, profile, test } from "./qa-test";

test.use({ identity: "visitor" });

const loadTime = { timeout: 45_000 };

async function followExternal(page: Page, link: Locator) {
  const href = await link.getAttribute("href");
  expect(href).toBeTruthy();
  const url = new URL(href!, page.url());
  expect(url.protocol).toBe("https:");
  expect(url.origin).not.toBe(new URL(page.url()).origin);
  const [popup] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  return { popup, url };
}

async function allowClipboard(page: Page) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(page.url()).origin,
  });
}

function actionList(page: Page) {
  const region = page.locator("section[aria-labelledby=public-actions-grid-title]");
  const cards = region.locator("button:has(h3)");
  const empty = region.getByText(/action templates will appear here/i);
  return { cards, empty };
}

function canFingerprintInputs(inputs: unknown[]): boolean {
  return inputs.every((input) => {
    if (input === null || input === undefined) return false;
    const fields = (input as { repeaterFields?: unknown }).repeaterFields;
    return (
      fields === null ||
      fields === undefined ||
      (Array.isArray(fields) && canFingerprintInputs(fields))
    );
  });
}

test("PUB-007 Actions shows public content and public detail links", async ({ qa }) => {
  const page = await qa.openSite("/actions");
  const { cards, empty } = actionList(page);
  await expect(cards.first().or(empty)).toBeVisible(loadTime);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const inspect = async (surface: Locator) => {
    await expect(surface).not.toContainText(
      /admin dashboard|manage action templates|create action template|admin only|impersonate user/i
    );
    await expect(
      surface.locator('a[href^="/admin"], a[href*="//admin."], a[href*="//beta.admin."]')
    ).toHaveCount(0);
  };
  await inspect(page.getByRole("main"));
  if (await cards.count()) {
    await cards.first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading")).toBeVisible();
    await inspect(dialog);
  }
});

test("PUB-063 Action details show the record and close by Escape and scrim", async ({ qa }) => {
  const page = await qa.openSite("/glossary");
  // Pick a published source from the public reads independently of the control under test.
  const cid = (reference: string) =>
    reference.match(/(?:^|[/.])(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,})(?=$|[/.?#])/i)?.[1];
  const documents = new Map<string, Response[]>();
  page.on("response", (response) => {
    if (!response.ok() || response.request().method() !== "GET") return;
    const id = cid(response.url());
    if (id) documents.set(id, [...(documents.get(id) ?? []), response]);
  });
  const [index] = await Promise.all([
    page.waitForResponse(
      (r) => /\bquery\s+Actions\s*\(/.test(r.request().postData() ?? ""),
      loadTime
    ),
    page.goto(new URL("/actions", page.url()).href),
  ]);
  expect(index.ok()).toBe(true);
  const rows: Array<{ instructions?: string; media?: string[] }> = (await index.json()).data.Action;
  expect(Array.isArray(rows)).toBe(true);
  const refs = rows.map((row) => cid(row.instructions ?? ""));
  if (!refs.some(Boolean))
    blocked("Needs a published action with an external instructions source.");
  const { cards } = actionList(page);
  await expect(cards).toHaveCount(rows.length, loadTime);
  // A successful gateway response can still hold an error page. The action only
  // publishes the source link when its instructions parse without a fallback.
  const readable = new Set<string>();
  const published = [...new Set(refs.filter((ref): ref is string => ref !== undefined))];
  for (const ref of published) {
    for (const response of documents.get(ref) ?? []) {
      const body = await response.text();
      try {
        const document = JSON.parse(body) as {
          uiConfig?: { details?: { inputs?: unknown } };
        } | null;
        const inputs = document?.uiConfig?.details?.inputs;
        // Missing definitions use the template. An array that the source
        // fingerprint cannot traverse makes the loader suppress the source link.
        if (Array.isArray(inputs) && !canFingerprintInputs(inputs)) continue;
        readable.add(ref);
        break;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
  }
  const available = (ref: string | undefined) => ref !== undefined && readable.has(ref);
  const withMedia = refs.findIndex((ref, i) => available(ref) && rows[i].media?.length);
  const position = withMedia >= 0 ? withMedia : refs.findIndex(available);
  if (position < 0) {
    expect(
      published.every((ref) => documents.has(ref)),
      "the published instructions could all be read"
    ).toBe(true);
    blocked(
      "Needs a published action with readable JSON instructions and traversable work inputs."
    );
  }
  const card = cards.nth(position);
  const title = await card.locator("h3").innerText();
  const domain = await card.locator(":scope > span").textContent();
  const description = await card.locator("p[title]").allTextContents();
  await card.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: title, exact: true })).toBeVisible();
  expect(domain?.trim()).toBeTruthy();
  await expect(dialog.getByText(domain!.trim(), { exact: true })).toBeVisible();
  for (const text of description)
    await expect(dialog.getByText(text, { exact: true })).toBeVisible();
  const publishedMedia = rows[position].media?.[0];
  if (publishedMedia) {
    const image = dialog.getByRole("img", { name: title, exact: true });
    await expect(image).toBeVisible();
    await expect
      .poll(
        () => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0),
        loadTime
      )
      .toBe(true);
    const src = await image.evaluate((el: HTMLImageElement) => el.currentSrc);
    const publishedCid = cid(publishedMedia);
    if (publishedCid) expect(cid(src)).toBe(publishedCid);
    else expect(src).toBe(new URL(publishedMedia).href);
  }
  await expect(
    dialog
      .getByRole("link", { name: /install app|open app/i })
      .or(dialog.getByRole("button", { name: /install app|open app/i }))
  ).toHaveCount(0);
  const source = dialog.getByRole("link", { name: /view source/i });
  await expect(source).toBeVisible();
  const { popup, url } = await followExternal(page, source);
  expect(cid(url.href)).toBe(refs[position]);
  await expect(popup).toHaveURL(url.href, loadTime);
  await popup.close();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await card.click();
  await dialog.locator('[data-pressable="scrim"]').click({ position: { x: 3, y: 3 } });
  await expect(dialog).toHaveCount(0);
});

test("QA-PREVIEW-PUB-042 Seasonal letter validates the email and distinguishes local success from a failed request", async ({
  qa,
}) => {
  const page = await qa.openSite("/");
  const form = page.locator("#contact form");
  const email = form.getByLabel("Your email");
  const submit = form.getByRole("button", { name: "Subscribe", exact: true });
  const status = form.getByRole("status");
  const alert = form.getByRole("alert");
  const address = "seasonal-qa@example.invalid";
  const attempts: unknown[] = [];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Nothing goes to the mailing list. Hold the first response to observe the busy
  // state, then fail the retry locally. The original guard handles every other URL.
  await page.route(
    (url) => url.pathname === "/public/subscribe",
    async (route) => {
      const request = route.request();
      if (request.method() !== "POST") return route.abort();
      attempts.push(request.postDataJSON());
      if (attempts.length > 1) return route.abort("failed");
      await pending;
      await route.fulfill({ json: { ok: true, status: "subscribed" } });
    }
  );

  await email.fill("missing-at-sign");
  await submit.click();
  expect(
    await email.evaluate(
      (input: HTMLInputElement) => input.validity.typeMismatch && Boolean(input.validationMessage)
    )
  ).toBe(true);
  await expect(email).toBeFocused();
  expect(attempts).toHaveLength(0);
  await email.fill(address);
  try {
    await submit.click();
    const busy = form.getByRole("button", { name: "Subscribing…", exact: true });
    await expect(busy).toBeVisible();
    await expect(busy).toHaveAttribute("aria-busy", "true");
    await expect(status).toHaveCount(0);
  } finally {
    release();
  }
  const payload = { email: address, consent: true, source: "homepage_get_in_touch" };
  await expect(status).toHaveText("Thanks. You're on the list.");
  expect(attempts).toEqual([payload]);
  await test.info().attach("subscription-local-success", {
    body: await form.screenshot(),
    contentType: "image/png",
  });
  await expect(email).toHaveValue("");
  await email.fill(address);
  await submit.click();
  await expect(alert).toHaveText("We couldn't reach the server. Please try again.");
  await expect(status).toHaveCount(0);
  await expect(email).toHaveValue(address);
  await expect(submit).toBeEnabled();
  expect(attempts).toEqual([payload, payload]);
  const fallback = page.locator("#contact").getByRole("link", { name: /schedule a call/i });
  await expect(fallback).toBeVisible();
  await expect(fallback).toHaveAttribute("href", /^https:\/\//);
  await test.info().attach("subscription-local-error", {
    body: await page.locator("#contact").screenshot(),
    contentType: "image/png",
  });
  test.info().annotations.push({
    type: "controlled preview",
    description: "Local responses only. No address was subscribed.",
  });
});

test("PUB-043 Schedule a Call opens the booking page in a new tab", async ({ qa }) => {
  const page = await qa.openSite("/");
  const initial = page.url();
  const schedule = page.getByRole("link", { name: /schedule a call/i });
  const contact = page.getByRole("link", { name: /contact green goods/i });
  await expect(schedule.or(contact).first()).toBeVisible(loadTime);
  if (!(await schedule.count())) blocked("Needs a configured public appointment URL.");
  // The catalog ends at the booking document. Keep the provider's calendar client
  // from starting its own RPCs, and keep the QA guard on every other request.
  await page
    .context()
    .route(/^https:\/\/[^/]*\.(?:google|gstatic)\.com\//, (route) =>
      route.request().method() === "GET" &&
      route.request().resourceType() === "script" &&
      !route.request().serviceWorker() &&
      new URL(route.request().frame().url()).hostname === "calendar.google.com"
        ? route.abort("blockedbyclient")
        : route.fallback()
    );
  const bookingResponse = page
    .context()
    .waitForEvent(
      "response",
      (response) =>
        response.request().isNavigationRequest() &&
        /^https:\/\/calendar\.google\.com\/.*(?:appointment|schedule)/i.test(response.url()) &&
        response.status() === 200
    );
  const [{ popup }, response] = await Promise.all([
    followExternal(page, schedule.first()),
    bookingResponse,
  ]);
  expect(response.headers()["content-type"]).toMatch(/text\/html/i);
  await expect(popup).toHaveURL(
    /^https:\/\/calendar\.google\.com\/.*(?:appointment|schedule)/i,
    loadTime
  );
  await popup.close();
  await expect(page).toHaveURL(initial);
});

test("PUB-044 Every persona toggles by mouse, Enter and Space and tabs into its content", async ({
  qa,
}) => {
  const page = await qa.openSite("/");
  for (const persona of ["gardener", "steward", "evaluator", "funder", "community"]) {
    const id = `persona-body-${persona}`;
    const trigger = page.locator(`button[aria-controls="${id}"]`);
    const link = page.locator(`#${id}`).getByRole("link");
    await expect(trigger).toHaveAttribute("aria-expanded", "false", loadTime);
    for (const input of ["click", "Enter", "Space"]) {
      const toggle = () => (input === "click" ? trigger.click() : trigger.press(input));
      await toggle();
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await expect(link).toBeVisible();
      await trigger.press("Tab");
      await expect(link).toBeFocused();
      await link.press("Shift+Tab");
      await expect(trigger).toBeFocused();
      await toggle();
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await expect
        .poll(() =>
          page.locator(`#${id}`).evaluate((panel) => panel.getBoundingClientRect().height)
        )
        .toBe(0);
    }
  }
});

// Exercise the website's Android branches without an installation, an external intent or a wallet.
// A real phone still has to prove that the OS opens the installed App.
test("QA-PREVIEW-PUB-050 Android shows manual steps, a Brave handoff and the installed launch link", async ({
  qa,
}, info) => {
  for (const mode of ["manual", "brave", "installed"] as const) {
    const page = await qa.browser.context.newPage();
    const cdp = await page.context().newCDPSession(page);
    try {
      const viewport = { width: 375, height: 812 };
      await page.setViewportSize(viewport);
      await cdp.send("Emulation.setUserAgentOverride", {
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36",
        platform: "Linux armv8l",
      });
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        ...viewport,
        mobile: true,
        deviceScaleFactor: 1,
      });
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      await page.addInitScript((variant) => {
        // Keep the manual steps deterministic if Chrome considers the site installable.
        window.addEventListener(
          "beforeinstallprompt",
          (event) => {
            event.preventDefault();
            event.stopImmediatePropagation();
          },
          { capture: true }
        );
        if (variant === "brave")
          Object.defineProperty(navigator, "brave", { value: { isBrave: async () => true } });
        Object.defineProperty(navigator, "getInstalledRelatedApps", {
          value: async () => (variant === "installed" ? [{ platform: "webapp" }] : []),
        });
      }, mode);
      const source = new URL("/?presentation=website", profile.appOrigin);
      await page.goto(source.href);
      const intent = `intent://${source.host}/home/#Intent;scheme=${source.protocol.slice(0, -1)};`;
      const action = page.locator("main [data-install-action]:visible").first();
      if (mode === "installed") {
        await expect(action).toHaveText("Open App", loadTime);
        await expect(action).toHaveAttribute("data-install-action", "open-app");
        const fallback = new URL(source);
        fallback.searchParams.set("ggAppLaunch", "0,0");
        await expect(action).toHaveAttribute(
          "href",
          `${intent}S.browser_fallback_url=${encodeURIComponent(fallback.href)};end`
        );
      } else {
        await expect(action).toHaveText("Install App", loadTime);
        await action.click();
        const dialog = page.getByRole("dialog");
        if (mode === "brave") {
          const chrome = dialog.getByRole("link", { name: "Open in Chrome", exact: true });
          await expect(chrome).toBeVisible();
          await expect(chrome).toHaveAttribute("href", `${intent}package=com.android.chrome;end`);
        } else {
          const steps = dialog.getByRole("listitem");
          await expect(steps).toHaveCount(2);
          await expect(steps.first()).toContainText(/menu button/i);
          await expect(steps.last()).toContainText(/Add to Home Screen or Install App/);
        }
      }
      await info.attach("phone-" + mode, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    } finally {
      await page.close();
    }
  }
});

test("PUB-049 Desktop install shows the QR and steps, copies the app URL and returns focus", async ({
  qa,
}) => {
  const page = await qa.openSite("/");
  await allowClipboard(page);
  const opener = page
    .locator("header [data-install-action]:visible")
    .filter({ hasText: /install app/i });
  await opener.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("img", { name: /QR code for the Green Goods app/i })).toBeVisible();
  const steps = dialog.getByRole("listitem");
  await expect(steps).toHaveCount(3);
  for (const [i, instruction] of [
    /scan.*camera/i,
    /Safari.*Chrome/i,
    /Add to Home Screen.*Install app/i,
  ].entries()) {
    await expect(steps.nth(i)).toContainText(instruction);
  }
  await dialog.getByRole("button", { name: /copy link/i }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(new URL("/home/", page.url()).href);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("PUB-010 Glossary cross-links, direct terms, history and the unknown-route fallback", async ({
  qa,
}) => {
  const page = await qa.openSite("/");
  const home = page.url();
  await page.goto(new URL("/glossary", home).href);
  await expect(page).toHaveURL(new URL("/glossary", home).href);
  for (const term of ["Action", "Assessment"]) {
    const row = page
      .locator("dl > div")
      .filter({ has: page.getByText(term, { exact: true }) })
      .first();
    await expect(row.locator("dd")).toHaveText(/\S/);
    const { popup, url } = await followExternal(
      page,
      row.getByRole("link", { name: /read in docs/i })
    );
    expect(url.hash).toBe("#" + term.toLowerCase());
    await expect(popup.locator(url.hash)).toBeVisible(loadTime);
    await popup.close();
    if (term === "Assessment") {
      const direct = await page.context().newPage();
      await direct.goto(url.href);
      await expect(direct.locator(url.hash)).toBeInViewport(loadTime);
      await direct.close();
    }
  }
  await page.goBack();
  await expect(page).toHaveURL(home);
  await page.goto(new URL("/qa-unknown-public-route", profile.appOrigin).href);
  await expect(page).toHaveURL(home);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
});
