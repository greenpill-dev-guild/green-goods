import type { Locator, Page } from "@playwright/test";
import { blocked, expect, type QaCase, signInApp, skipTermsWhenAsked, test } from "./qa-test";

const guideRoot = "https://docs.greengoods.app/community/gardener-guide/";
test.use({ identity: "gardener" });

async function openWork(qa: QaCase, guidePath: string) {
  const guide = await qa.browser.context.newPage();
  await guide.goto(guideRoot + guidePath);
  const article = guide.locator("article");
  await expect(article).toContainText("Your Work");
  const app = await qa.openApp();
  await app.setViewportSize({ width: 390, height: 844 });
  await app.emulateMedia({ colorScheme: "light" });
  await skipTermsWhenAsked(app);
  await signInApp(app);
  // On a phone-sized window a toast from signing in can lie over Your Work until it goes.
  await expect(app.locator("[data-rht-toaster] > *"))
    .toHaveCount(0, { timeout: 20_000 })
    .catch(() => undefined);
  await app.getByTestId("work-dashboard-button").click();
  const sheet = app.getByRole("dialog").filter({ hasText: "Your Work" });
  await expect(sheet.getByTestId("tab-pending")).toContainText("Pending");
  await expect(sheet.getByTestId("tab-completed")).toContainText("Completed");
  return { guide, sheet, app };
}

// Compare the two-tab selection indicator across the published phone screenshot and the live tab bar.
// Sample away from text, icons and counts. Search vertically so the sheet can move or change height.
async function checkTabImage(
  guide: Page,
  sheet: Locator,
  image: string,
  active: "pending" | "completed"
) {
  const tab = sheet.getByTestId(`tab-${active}`);
  await expect(tab).toBeVisible();
  const bar = tab.locator("..");
  const live = await bar.screenshot({ animations: "disabled", scale: "css" });
  const reference = guide.locator(`article img[src$="/${image}"]`);
  await expect(reference).toHaveCount(1);
  await reference.scrollIntoViewIfNeeded();
  const result = await reference.evaluate(
    async (node, input) => {
      const ref = node as HTMLImageElement;
      await ref.decode();
      const liveImage = new Image();
      liveImage.src = "data:image/png;base64," + input.live;
      await liveImage.decode();
      function hasIndicator(img: HTMLImageElement) {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const green = (x: number, y: number) => {
          const p = (y * canvas.width + Math.floor(x * canvas.width)) * 4;
          return data[p + 1] - Math.max(data[p], data[p + 2]);
        };
        const selected = input.active === "pending" ? [0.04, 0.46] : [0.54, 0.96];
        const idle = input.active === "pending" ? [0.54, 0.96] : [0.04, 0.46];
        for (let y = 8; y < canvas.height; y++) {
          if (
            selected.every((x) => green(x, y) > 20 && green(x, y - 8) > 5) &&
            idle.every((x) => Math.abs(green(x, y)) < 8 && Math.abs(green(x, y - 8)) < 8)
          )
            return true;
        }
        return false;
      }
      return { reference: hasIndicator(ref), live: hasIndicator(liveImage) };
    },
    { live: live.toString("base64"), active }
  );
  expect(result, `The guide and App underline the ${active} half of the two-tab bar`).toEqual({
    reference: true,
    live: true,
  });
}

// Supporting checks have their own names so the recorder cannot credit a partial guide walk.
test("QA-GUIDE-RECOVERY DOCS-016 open Pending and inspect the pictured upload queue", async ({
  qa,
}) => {
  const { guide, sheet } = await openWork(qa, "recovery-and-sync");
  await checkTabImage(guide, sheet, "client-work-recovery-rich.png", "pending");
  const count = sheet.getByText(/^\d+ items?$/);
  await expect(count).toBeVisible({ timeout: 45000 });
  if (/^0 items$/.test(await count.innerText()))
    blocked(
      "The signed-in device needs Work already waiting to upload to inspect the recovery example."
    );
  const filter = sheet.getByRole("combobox", { name: "Pending work filter" });
  await expect(filter).toBeVisible();
  if (!(await filter.locator('option[value="upload"]').count()))
    blocked("The signed-in device has pending items but none waiting to upload.");
  await filter.selectOption({ label: "To upload" });
  await expect(sheet.getByRole("button", { name: /^Upload all$/i })).toBeVisible();
  await expect(
    sheet
      .getByRole("button")
      .filter({ hasText: /To upload/ })
      .first()
  ).toBeVisible();
});

test("QA-GUIDE-TRACKING DOCS-017 follow a reviewed Work record from Home to its decision", async ({
  qa,
}) => {
  const { guide, app, sheet } = await openWork(qa, "track-status-and-attestations");
  await checkTabImage(guide, sheet, "client-work-pending-rich.png", "pending");
  await sheet.getByTestId("tab-completed").click();
  await checkTabImage(guide, sheet, "client-work-completed-rich.png", "completed");
  const period = sheet.getByRole("combobox", { name: "Time period" });
  await expect(period).toHaveValue("month");
  await sheet
    .getByRole("combobox", { name: "Completed work filter" })
    .selectOption({ label: "My work" });
  await period.selectOption({ label: "Year" });
  const cards = sheet.locator('button[data-component="WorkCard"],button.cv-work-card');
  const empty = sheet.getByText("Approved and rejected work will appear here", { exact: true });
  await expect(cards.first().or(empty)).toBeVisible({ timeout: 45000 });
  if (await empty.isVisible())
    blocked("A reviewed submission belonging to the gardener within the last year is required.");
  const card = cards.first();
  await expect(card).toContainText(/Approved|Rejected/);
  const approved = /\bApproved\b/.test(await card.innerText());
  await card.click();
  await expect(app).toHaveURL(/\/work\/0x[\da-f]{64}$/i);
  await expect(
    app.getByText(approved ? "Your submission has been approved" : "Not yet approved", {
      exact: true,
    })
  ).toBeVisible();
  await expect(app.getByText("Review feedback", { exact: true })).toBeVisible();
});
