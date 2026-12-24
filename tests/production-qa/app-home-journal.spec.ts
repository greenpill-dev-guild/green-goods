import type { Locator, Page, Route } from "@playwright/test";
import {
  blocked,
  chooseQaGardenWhenAsked,
  expect,
  profile,
  signInApp,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

const section = (app: Page, name: string) => app.locator('[data-component="' + name + '"]:visible');
const workRead = (route: Route, garden: string) => {
  const request = route.request();
  if (!/\bquery\s+WorkListPage\b/.test(request.postData() ?? "")) return false;
  return request.postDataJSON()?.variables?.where?.recipient?.equals?.toLowerCase() === garden;
};

async function returnHome(app: Page, section: Locator) {
  await app.getByRole("button", { name: "Go back", exact: true }).click();
  await expect(app).toHaveURL(/\/home\/?(?:\?.*)?$/);
  await expect(section).toBeVisible();
}

for (const role of ["gardener", "steward"] as const) {
  test.describe(role + " journal", () => {
    test.use({ identity: role });
    test(
      "PWA-148 Home recovers its journal without losing local work (" + role + ")",
      async ({ qa }) => {
        test.setTimeout(240_000);
        const app = await qa.openApp();
        await skipTermsWhenAsked(app);
        await signInApp(app);
        const garden = profile.gardenAddress;
        if (!garden || !profile.gardenName)
          blocked("Needs a named, active QA garden for this identity.");
        const home = new URL("/home", app.url());
        await chooseQaGardenWhenAsked(app);
        const chip = app.locator('[data-component="GardenChip"]:visible').first();
        await expect(chip).toContainText(profile.gardenName);
        const cycle = section(app, "HighlightsCarousel");
        const duties = section(app, "HomeNeedsYourAttention");
        const work = section(app, "RecentActivity");
        const pending = section(app, "HomeContinue");
        const promises = section(app, "TakePart");
        const about = section(app, "AboutGarden");
        for (const heading of ["Recent Activity", "Continue", "Take Part", "About This Garden"])
          await expect(app.getByRole("heading", { name: heading, exact: true })).toBeVisible();
        // Check document order rather than which section is on screen.
        const order = await app.evaluate(() => {
          const names = [
            "HighlightsCarousel",
            "HomeNeedsYourAttention",
            "RecentActivity",
            "HomeContinue",
            "TakePart",
            "AboutGarden",
          ];
          return [...document.querySelectorAll("[data-component]")]
            .map((node) => names.indexOf(node.getAttribute("data-component") ?? ""))
            .filter((index) => index >= 0);
        });
        expect(order).toEqual([...order].sort((a, b) => a - b));
        if (role === "gardener") await expect(duties).toHaveCount(0);
        const workRow = work.locator("li button[data-pressable]:visible").first();
        const openWork = workRow.or(work.getByText("No work yet", { exact: true }));
        await expect(openWork.first()).toBeVisible({ timeout: 45_000 });
        const promise = promises.locator("li button[data-direction]:visible").first();
        const emptyPromises = promises.getByText(
          /^(?:No open promises right now|Promises aren't available yet|Nothing new to take up)$/
        );
        await expect(promise.or(emptyPromises).first()).toBeVisible({ timeout: 45_000 });
        if (
          !(await workRow.isVisible()) ||
          !(await promise.isVisible()) ||
          !(await cycle.isVisible())
        )
          blocked(
            "Needs a QA garden with recent work, a current cycle and an open promise available to this account."
          );
        if (role === "steward" && !(await duties.isVisible()))
          blocked("Needs at least one open steward duty in the garden.");
        // The work's page is titled for its reader: a steward reads the action's name, which the
        // row shows too, and a gardener reads their own submission under its own title.
        const workTitle = (
          await workRow.locator(".gg-item-row-title").first().innerText({ timeout: 10_000 })
        ).trim();
        await workRow.click();
        // The App links a garden by its checksummed address; the profile keeps it lowercase.
        await expect(app).toHaveURL((url) =>
          url.pathname.toLowerCase().startsWith("/home/" + garden + "/work/")
        );
        await expect(
          app.getByRole(
            "heading",
            role === "steward"
              ? { name: workTitle, exact: true }
              : { name: /^(?:View Work|Your work submission|Your submission has been approved)$/ }
          )
        ).toBeVisible();
        await returnHome(app, work);
        await promise.click();
        await expect(app).toHaveURL((url) =>
          url.pathname.toLowerCase().startsWith("/home/" + garden + "/commitments/")
        );
        await returnHome(app, promises);
        await about.getByRole("button", { name: /^Insights/ }).click();
        // The sheet names its garden under the title, as "In <garden>" (app.common.inGarden).
        await expect(
          app.getByRole("dialog").getByText("In " + profile.gardenName, { exact: true })
        ).toBeVisible();
        await app.keyboard.press("Escape");
        await expect(app.getByRole("dialog")).toBeHidden();

        const draft = "QA journal draft";
        await app.goto(new URL("/home/garden", home).href);
        const desired = app.getByRole("option", { name: /Learning Reflection/i }).first();
        const actions = app.getByRole("option").first();
        // A member with promises in progress is first asked which promise the work is for. The
        // draft is Work on its own, so take that row to reach the actions.
        const onItsOwn = app.getByRole("button", { name: /^Log Work on Its Own\b/ });
        await expect(actions.or(onItsOwn).first()).toBeVisible({ timeout: 45_000 });
        if (await onItsOwn.isVisible()) await onItsOwn.click();
        await expect(actions).toBeVisible({ timeout: 45_000 });
        if (!(await desired.isVisible()))
          blocked("Needs the Learning Reflection action for a device-local Work draft.");
        await desired.click();
        await app.getByRole("button", { name: "Details", exact: true }).click();
        await app.locator("textarea").last().fill(draft);
        // The App writes the draft 500 ms after typing stops and says "Saving…" to screen readers
        // until it has; Home lists the draft only once it is written.
        const saving = app.getByRole("status").filter({ hasText: /^Saving…$/ });
        await expect(saving).toHaveCount(1);
        await expect(saving).toHaveCount(0, { timeout: 15_000 });
        await app.goto(home.href);
        await expect(pending.getByText(/Learning Reflection/).first()).toBeVisible({
          timeout: 30_000,
        });
        await app.context().setOffline(true);
        try {
          await expect(work.getByText(/^Offline · Saved/)).toBeVisible();
          await expect(workRow).toBeVisible();
          await expect(pending.getByText(/Learning Reflection/).first()).toBeVisible();
        } finally {
          await app.context().setOffline(false);
        }

        // Empty and failed responses are scoped to the browser's request for this garden.
        let replaced = 0;
        let fail = false;
        const replacement = async (route: Route) => {
          if (!workRead(route, garden)) return route.fallback();
          replaced++;
          if (fail)
            return route.fulfill({
              status: 503,
              json: { errors: [{ message: "QA garden work read unavailable" }] },
            });
          await route.fulfill({ json: { data: { attestations: [] } } });
        };
        await app.route("**/*", replacement);
        try {
          await app.reload();
          await expect.poll(() => replaced, { timeout: 45_000 }).toBeGreaterThan(0);
          await expect(work.getByText("No work yet", { exact: true })).toBeVisible({
            timeout: 45_000,
          });
          fail = true;
          const count = replaced;
          await app.reload();
          await expect.poll(() => replaced, { timeout: 45_000 }).toBeGreaterThan(count);
          await expect(work.getByText("Couldn't load the work", { exact: true })).toBeVisible({
            timeout: 45_000,
          });
          await expect(work.getByText("No work yet", { exact: true })).toHaveCount(0);
          await expect(pending.getByText(/Learning Reflection/).first()).toBeVisible();
          await expect(promise).toBeVisible();
        } finally {
          await app.unroute("**/*", replacement);
        }
        await work.getByRole("button", { name: "Try Again", exact: true }).click();
        await expect(workRow).toBeVisible({ timeout: 45_000 });
      }
    );
  });
}
