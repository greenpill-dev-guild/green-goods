import type { Route } from "@playwright/test";
import {
  blocked,
  expect,
  profile,
  type QaCase,
  signInHub,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

test.use({ identity: "steward" });

async function workspace(qa: QaCase) {
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  return hub;
}

function workspaceUrl(path: string) {
  const url = new URL(path, profile.hubOrigin);
  if (profile.gardenAddress) url.searchParams.set("gardenId", profile.gardenAddress);
  return url.href;
}

test("ADM-008 Coordination, strategies and signal pools lead to a usable workspace or an access gate", async ({
  qa,
}) => {
  const hub = await workspace(qa);
  for (const route of [
    "/community/coordination",
    "/community/coordination/strategies",
    "/community/coordination/signal-pool/hypercert",
    "/community/coordination/signal-pool/action",
  ]) {
    await hub.goto(workspaceUrl(route));
    const gate = hub.getByTestId("unauthorized");
    const pools = hub.locator('[data-component="CommunityPools"]');
    const specific = route.endsWith("/strategies")
      ? hub.getByRole("heading", { name: /strategies/i })
      : hub.getByRole("heading", { name: /signal pool/i });
    await expect(gate.or(pools).or(specific).first()).toBeVisible({ timeout: 30_000 });
    await expect(
      hub.getByRole("heading", { name: /Page not found|Something went wrong/i })
    ).toHaveCount(0);
    if (await gate.isVisible()) {
      await expect(gate).toContainText(/permission|access|authorized/i);
    } else if (new URL(hub.url()).pathname.replace(/\/$/, "") === "/community/coordination") {
      await expect(
        pools.getByRole("button", { name: "Open the Pool Console", exact: true })
      ).toBeVisible();
      await expect(pools.getByRole("heading").first()).toHaveText(/\S/);
    } else {
      await expect(specific.first()).toBeVisible();
    }
  }
});

test("ADM-032 A failed workspace data read shows an error and a retry restores the work queue", async ({
  qa,
}) => {
  const hub = await workspace(qa);
  let interrupted = 0;
  const isWorkRead = (body: string | null) => /\bquery\s+WorkListPage\b/.test(body ?? "");
  const failRead = async (route: Route) => {
    if (!isWorkRead(route.request().postData())) return route.fallback();
    interrupted++;
    await route.abort("internetdisconnected");
  };
  await hub.route("**/*", failRead);
  const error = hub.getByText("Review data could not be loaded", { exact: true }).first();
  try {
    await hub.goto(workspaceUrl("/review/work"));
    await expect(error).toBeVisible({ timeout: 45_000 });
    expect(interrupted).toBeGreaterThan(0);
    await expect(
      hub.getByText("Refresh the workspace and try again.", { exact: true }).first()
    ).toBeVisible();
  } finally {
    await hub.unroute("**/*", failRead);
  }
  const retry = hub
    .getByRole("button", { name: /^(?:Try Again|Retry|Refresh|Show Older Work)$/i })
    .filter({ visible: true })
    .first();
  const read = hub.waitForResponse((res) => res.ok() && isWorkRead(res.request().postData()), {
    timeout: 40_000,
  });
  // The error also explicitly offers refreshing the workspace in the browser.
  const [response] = await Promise.all([
    read,
    (await retry.isVisible()) ? retry.click() : hub.reload(),
  ]);
  const data = await response.json();
  expect(data.errors).toBeUndefined();
  expect(Array.isArray(data.data?.works ?? data.data?.attestations)).toBe(true);
  await expect(error).toBeHidden({ timeout: 30_000 });
  const items = hub.locator("section.review-results-shell li button:visible");
  const empty = hub.getByText(/^(All caught up|Nothing pending in recent work)$/);
  await expect(items.first().or(empty.first())).toBeVisible({ timeout: 30_000 });
});

test("ADM-181 The missing payout jar has the same explanation in both workspace layouts", async ({
  qa,
}) => {
  const hub = await workspace(qa);
  await hub.setViewportSize({ width: 1280, height: 900 });
  await hub.goto(workspaceUrl("/community/payouts"));
  const action = hub
    .getByRole("button", { name: "Fund Cookie Jar", exact: true })
    .filter({ visible: true });
  const reason = "This garden has no payout jar yet.";
  const noJar = hub.getByText(
    "Payout jars are set up when a garden is created. This garden has none yet; ask the Green Goods team about adding one.",
    { exact: true }
  );
  await expect(action).toBeVisible({ timeout: 30_000 });
  if (await action.isEnabled())
    blocked("Needs a garden managed by the QA steward with no payout cookie jar.");
  await expect(noJar).toBeVisible();
  await action.hover();
  await expect(hub.getByRole("tooltip").getByText(reason, { exact: true })).toBeVisible();
  await hub.setViewportSize({ width: 375, height: 800 });
  await hub.getByRole("button", { name: "Open Actions", exact: true }).click();
  const menu = hub.getByRole("menu", { name: "Actions", exact: true });
  const phoneAction = menu.getByRole("menuitem", { name: "Fund Cookie Jar", exact: true });
  await expect(phoneAction).toBeDisabled();
  await expect(phoneAction.getByText(reason, { exact: true })).toBeVisible();
  await hub.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(noJar).toBeVisible();
});

test("ADM-184 What Needs You leads the Health tab, with Garden Status in the desktop rail", async ({
  qa,
}) => {
  const hub = await workspace(qa);
  await hub.setViewportSize({ width: 375, height: 800 });
  await hub.goto(workspaceUrl("/garden/health"));
  const alerts = hub
    .locator('[data-component="GardenAlertsCard"]')
    .filter({ has: hub.getByRole("heading", { name: "What Needs You", exact: true }) });
  const reviewHealth = hub.locator('[data-component="ReviewHealthCard"]');
  const status = hub.getByRole("heading", { name: "Garden Status", exact: true });
  await expect(alerts).toBeVisible({ timeout: 30000 });
  await expect(reviewHealth).toBeVisible();
  await expect(status).toBeVisible();
  if (
    await alerts.getByText("Nothing needs your attention right now.", { exact: true }).isVisible()
  )
    blocked("Needs a QA garden with at least one active health alert.");
  await expect(hub.locator(".garden-tab-main").locator(alerts)).toBeVisible();
  let a = await alerts.boundingBox();
  let r = await reviewHealth.boundingBox();
  let s = await status.boundingBox();
  expect(a && r && a.y + a.height <= r.y, "on a phone the alerts come before Review Health").toBe(
    true
  );
  expect(a && s && a.y + a.height <= s.y, "on a phone the alerts come before Garden Status").toBe(
    true
  );
  await hub.setViewportSize({ width: 1280, height: 900 });
  await expect(hub.locator("aside.garden-tab-rail").locator(status)).toBeVisible();
  a = await alerts.boundingBox();
  r = await reviewHealth.boundingBox();
  s = await status.boundingBox();
  expect(a && r && a.y + a.height <= r.y, "on desktop the alerts still lead").toBe(true);
  expect(a && s && s.x >= a.x + a.width, "on desktop Garden Status sits beside them").toBe(true);
});

test("ADM-036 The Review queue, detail and assessment wizard stay legible in both themes", async ({
  qa,
}) => {
  const hub = await workspace(qa);
  await hub.setViewportSize({ width: 1280, height: 900 });
  const readable = async (locator: import("@playwright/test").Locator, label: string) => {
    await expect(locator, label + " is visible").toBeVisible();
    const paint = await locator.evaluate((node) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      function pixel() {
        return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
      }
      function luminance(rgb: number[]) {
        const [r, g, b] = rgb.map((value) => {
          const n = value / 255;
          return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      const layers: Element[] = [];
      let parent: Element | null = node;
      while (parent) {
        layers.unshift(parent);
        parent = parent.parentElement;
      }
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 1, 1);
      for (const layer of layers) {
        context.fillStyle = getComputedStyle(layer).backgroundColor;
        context.fillRect(0, 0, 1, 1);
      }
      const background = luminance(pixel());
      const style = getComputedStyle(node);
      const fontSize = parseFloat(style.fontSize);
      const large = fontSize >= 24 || (fontSize >= 18.66 && Number(style.fontWeight) >= 700);
      if (style.visibility !== "visible" || Number(style.opacity) === 0) return { ratio: 0, large };
      context.fillStyle = style.color;
      context.fillRect(0, 0, 1, 1);
      const foreground = luminance(pixel());
      return {
        ratio:
          (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05),
        large,
      };
    });
    expect(paint.ratio, label + " contrast against its painted surface").toBeGreaterThanOrEqual(
      paint.large ? 3 : 4.5
    );
  };
  for (const colorScheme of ["light", "dark"] as const) {
    await hub.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await hub.goto(workspaceUrl("/review/work"));
    await expect(hub.locator("html")).toHaveAttribute("data-theme", colorScheme);
    const results = hub.locator("section.review-results-shell");
    const card = results.locator("li button:visible").first();
    const empty = results.getByText(/^(?:All caught up|Nothing pending in recent work)$/).first();
    await expect(card.or(empty)).toBeVisible({ timeout: 30_000 });
    if (await empty.isVisible())
      blocked("Needs a visible Work item in the QA steward review queue.");
    const state = card.getByText(/^(?:Pending|Approved|Rejected|Declined)$/i).first();
    await readable(state, colorScheme + " queue status");
    await card.click();
    const detail = hub.getByRole("dialog").first();
    await readable(detail.getByRole("heading").first(), colorScheme + " work detail heading");
    await readable(
      detail.getByRole("button", { name: "Close", exact: true }),
      colorScheme + " detail close"
    );
    await hub.goto(workspaceUrl("/review/assess/create"));
    const wizard = hub.getByRole("dialog").filter({ hasText: "Create Assessment" });
    await readable(wizard.getByRole("heading").first(), colorScheme + " assessment wizard heading");
    await readable(
      wizard.getByRole("button", { name: "Next", exact: true }),
      colorScheme + " assessment next"
    );
    await readable(
      wizard.getByRole("button", { name: "Cancel", exact: true }),
      colorScheme + " assessment cancel"
    );
    await wizard.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(wizard).toBeHidden();
  }
});

test("ADM-016 Review dates, garden metrics and action descriptions use the selected Hub locale", async ({
  qa,
}) => {
  const hub = await workspace(qa);
  const samples = [
    {
      tag: "pt",
      language: "Português",
      review: "Enviado",
      health: "O que precisa de você",
      waiting: "Aguardando revisão",
      oldest: /^Mais antiga aguardando (?:hoje|há \d+ dias?)$/,
      actions: "Ações",
      field: "campo",
    },
    {
      tag: "es",
      language: "Español",
      review: "Enviado",
      health: "Qué te necesita",
      waiting: "Esperando revisión",
      oldest: /^La más antigua espera (?:desde hoy|hace \d+ días?)$/,
      actions: "Acciones",
      field: "campo",
    },
  ];
  let actionGateSeen = false;
  for (const sample of samples) {
    await hub.setViewportSize({ width: 375, height: 800 });
    await hub.goto(new URL("/profile?tab=settings", hub.url()).href);
    const radio = hub.getByRole("radio", { name: sample.language, exact: true });
    await radio.click();
    await expect(radio).toHaveAttribute("aria-checked", "true");
    await hub.setViewportSize({ width: 1280, height: 900 });
    await hub.goto(workspaceUrl("/review/work"));
    await expect(hub.locator("html")).toHaveAttribute(
      "lang",
      new RegExp("^" + sample.tag + "(?:-|$)", "i")
    );
    const results = hub.locator("section.review-results-shell");
    const row = results.locator("li button:visible").first();
    const empty = results.getByText(/em dia|al día|nenhum trabalho|ningún trabajo/i).first();
    await expect(row.or(empty).first()).toBeVisible({ timeout: 30_000 });
    if (await empty.isVisible()) blocked("Needs dated Work in the QA steward's review queue.");
    const time = row.locator("time[datetime][title]").first();
    await expect(time).toBeVisible();
    const iso = await time.getAttribute("datetime");
    const expected = await hub.evaluate(
      ({ tag, iso }) =>
        new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeStyle: "short" }).format(
          new Date(iso!)
        ),
      { tag: sample.tag, iso }
    );
    const actual = await time.getAttribute("title");
    const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
    expect
      .soft(normalize(actual ?? ""), sample.tag + " absolute submitted date")
      .toBe(normalize(expected));
    await expect.soft(time).toContainText(new RegExp(sample.review, "i"));
    await hub.goto(workspaceUrl("/garden/health"));
    await expect(
      hub.getByRole("heading", { name: sample.health, exact: true }).last()
    ).toBeVisible();
    // The queue above is not empty, so its metric says how long the oldest work has waited.
    await expect(hub.getByText(sample.waiting, { exact: true }).first()).toBeVisible();
    await expect.soft(hub.getByText(sample.oldest).first()).toBeVisible();
    await hub.goto(workspaceUrl("/actions"));
    const actions = hub.getByRole("heading", { name: sample.actions, exact: true }).first();
    const gate = hub.getByTestId("unauthorized");
    await expect(actions.or(gate).first()).toBeVisible();
    if (await gate.isVisible()) {
      actionGateSeen = true;
      continue;
    }
    const descriptions = hub.locator('main [data-component="WorkbenchCard"] p');
    const fieldCounts = hub.getByText(new RegExp("^\\d+ " + sample.field + "s?$", "i"));
    await expect(fieldCounts.first()).toBeVisible({ timeout: 30_000 });
    for (const label of await fieldCounts.allInnerTexts()) {
      const [count, unit] = label.trim().split(/\s+/);
      expect.soft(unit).toBe(sample.field + (Number(count) === 1 ? "" : "s"));
    }
    const copy = await descriptions.allInnerTexts();
    if (!copy.some((text) => /[\u00C0-\u017F]/.test(text)))
      blocked("Needs published action descriptions with diacritics in the selected Hub locale.");
    expect.soft(copy.some((text) => text.includes("\uFFFD"))).toBe(false);
  }
  if (actionGateSeen) {
    const reason = "Needs a Hub QA identity allowed to read published action descriptions.";
    if (test.info().errors.length === 0) blocked(reason);
    test.info().annotations.push({ type: "unverified", description: reason });
  }
});
