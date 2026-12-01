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
  expect(Array.isArray(data.data?.works)).toBe(true);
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

test("ADM-184 Attention Needed leads on mobile and returns to the desktop rail", async ({ qa }) => {
  const hub = await workspace(qa);
  await hub.setViewportSize({ width: 375, height: 800 });
  await hub.goto(workspaceUrl("/garden/health"));
  const alerts = hub
    .locator('[data-component="AdminCard"]')
    .filter({ has: hub.getByRole("heading", { name: "Attention Needed", exact: true }) });
  const health = hub.getByRole("heading", { name: "Garden Health", exact: true }).last();
  await expect(alerts).toBeVisible({ timeout: 30000 });
  await expect(health).toBeVisible();
  if (await alerts.getByText("No active alerts.", { exact: true }).isVisible())
    blocked("Needs a QA garden with at least one active health alert.");
  await expect(hub.locator(".garden-tab-main").locator(alerts)).toBeVisible();
  let a = await alerts.boundingBox();
  let h = await health.boundingBox();
  expect(a && h && a.y + a.height <= h.y).toBeTruthy();
  await hub.setViewportSize({ width: 1280, height: 900 });
  await expect(hub.locator("aside.garden-tab-rail").locator(alerts)).toBeVisible();
  a = await alerts.boundingBox();
  h = await health.boundingBox();
  expect(a && h && a.x > h.x).toBeTruthy();
});
