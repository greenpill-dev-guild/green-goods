import { expect, test } from "@playwright/test";
import {
  encodeAbiParameters,
  encodeFunctionData,
  parseAbi,
  parseAbiParameters,
  zeroHash,
} from "viem";
import deployment from "../../packages/contracts/deployments/11155111-latest.json" with {
  type: "json",
};
import { MOCK_CLIENT_ACTION, MOCK_CLIENT_GARDEN } from "../helpers/mock-backend";
import { setupAuthenticatedClient, TEST_URLS } from "../helpers/test-utils";

const CLIENT_URL = TEST_URLS.app;
const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mNk+M/wHwAF/gL+ZSkdJwAAAABJRU5ErkJggg==",
  "base64"
);
// The reconnect prepares this exact work but may never send a transaction.
// This independent ABI encoding checks the application's preparation payload.
const dummyCid = "QmSimulationDummyHashForValidation000000000000";
const workPreparationRead = {
  name: "offline work preparation",
  to: deployment.eas.address,
  from: MOCK_CLIENT_GARDEN.gardeners[0],
  data: encodeFunctionData({
    abi: parseAbi([
      "function attest((bytes32 schema, (address recipient, uint64 expirationTime, bool revocable, bytes32 refUID, bytes data, uint256 value) data) request) payable returns (bytes32)",
    ]),
    functionName: "attest",
    args: [
      {
        schema: deployment.schemas.workSchemaUID as `0x${string}`,
        data: {
          recipient: MOCK_CLIENT_GARDEN.id as `0x${string}`,
          expirationTime: 0n,
          revocable: false,
          refUID: zeroHash,
          value: 0n,
          data: encodeAbiParameters(parseAbiParameters(deployment.schemas.workSchema), [
            1n,
            MOCK_CLIENT_ACTION.title,
            "",
            dummyCid,
            [dummyCid],
          ]),
        },
      },
    ],
  }),
  result: zeroHash,
};
const OFFLINE_STATUS = { name: "App is in offline mode" };

async function attachScreenshot(page: import("@playwright/test").Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot(), contentType: "image/png" });
}

test.describe("Offline Work Submission CI Tests", () => {
  test.use({ baseURL: CLIENT_URL });

  test("completes every wizard step offline, queues the work, and leaves sending to Upload all", async ({
    page,
    context,
  }) => {
    const helper = await setupAuthenticatedClient(page, "user", {
      rpcReads: [workPreparationRead],
      required: ["rpc: offline work preparation"],
    });

    // Load the signed-in shell online first. Production precaches these route
    // modules in the offline shell; the Vite dev server can only serve them on
    // demand, so the dashboard launcher must have finished its preload.
    await page.goto("/home?presentation=pwa", { waitUntil: "domcontentloaded" });
    await helper.waitForPageLoad();
    await expect(page.getByTestId("work-dashboard-button")).toBeEnabled({ timeout: 15000 });
    await page.getByRole("link", { name: "Garden" }).click();

    // The account's one garden is active, with one action and nothing owed, so the flow skips
    // Start and opens on Media with that action.
    const steps = page.getByRole("list", { name: "Steps" }).getByRole("listitem");
    // A cold dev server transforms the wizard route on first request.
    await expect(steps.nth(1)).toHaveAttribute("aria-current", "step", { timeout: 15000 });
    await expect(page.getByRole("button", { name: "Start Gardening" })).toHaveCount(0);

    // Warm the on-demand image compressor once while online for the same
    // reason, then take the photo off again so every step below runs offline.
    const mediaInput = page.locator("#work-media-upload");
    await mediaInput.setInputFiles({
      name: "warm-up.png",
      mimeType: "image/png",
      buffer: ONE_PIXEL_PNG,
    });
    const detailsButton = page.getByRole("button", { name: "Details", exact: true });
    await expect(detailsButton).toBeEnabled({ timeout: 15000 });
    await page.getByRole("button", { name: "Remove media 1" }).click();
    await expect(detailsButton).toBeDisabled();

    await context.setOffline(true);
    await expect(page.getByRole("status", OFFLINE_STATUS)).toBeVisible({ timeout: 10000 });

    await mediaInput.setInputFiles({
      name: "planting-proof.png",
      mimeType: "image/png",
      buffer: ONE_PIXEL_PNG,
    });
    await expect(detailsButton).toBeEnabled({ timeout: 15000 });
    await detailsButton.click();

    // The planting action requires both counts and a species.
    await page.getByRole("textbox", { name: /^Seedlings Planted/ }).fill("3");
    await page.getByRole("textbox", { name: /^Participants/ }).fill("2");
    await page.getByRole("button", { name: "Fruit tree" }).click();
    // Typed key by key in an English browser, where a number input would drop the comma.
    await page.getByRole("textbox", { name: "Time Spent (hours)" }).pressSequentially("1,5");
    const reviewButton = page.getByRole("button", { name: "Review Work" });
    await expect(reviewButton).toBeEnabled();
    await reviewButton.click();

    await expect(
      page.getByText(
        "You're offline. Your work stays on this device until you upload it from Your Work."
      )
    ).toBeVisible();
    const uploadButton = page.getByRole("button", { name: "Upload Work" });
    await expect(uploadButton).toBeEnabled();
    await expect(page.getByText("1h 30m", { exact: true })).toBeVisible();
    await attachScreenshot(page, "review-step-offline");
    await uploadButton.click();

    const dashboard = page.getByRole("dialog");
    await expect(dashboard).toBeVisible({ timeout: 15000 });
    // Offline, the header reads "Offline · {time}" once any read is saved, so count the
    // Pending upload rows instead.
    const queued = dashboard.locator('[data-component="PendingCard"][data-kind="upload"]');
    await expect(queued).toHaveCount(1, { timeout: 15000 });
    await expect(queued.getByText("To upload", { exact: true })).toBeVisible();
    await expect(queued).toContainText("Uploads when you're connected");
    // The dashboard is a modal sheet: while it is open the page, the offline bar
    // included, is hidden from assistive tech, so look for the bar itself.
    await expect(
      page.getByRole("status", { ...OFFLINE_STATUS, includeHidden: true })
    ).toBeVisible();

    await expect(dashboard.getByTestId("upload-all")).toHaveCount(0);
    await attachScreenshot(page, "queued-in-dashboard-offline");
    await dashboard.getByTestId("tab-completed").click();
    await expect(dashboard.getByTestId("upload-all")).toHaveCount(0);
    await dashboard.getByTestId("tab-pending").click();

    await dashboard.getByTestId("app-sheet-close").click();
    await expect(dashboard).toBeHidden();
    await page.getByRole("link", { name: /Home/ }).click();
    const yourWork = page.getByTestId("work-dashboard-button");
    await expect(yourWork).toBeEnabled();
    await expect(page.getByRole("link", { name: /Home/ })).toContainText("1");

    await context.setOffline(false);
    await expect(page.getByRole("status", { name: "App is back online" })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByRole("link", { name: /Home/ })).toContainText("1");
    await yourWork.click();
    await expect(dashboard).toBeVisible({ timeout: 15000 });
    await expect(queued).toHaveCount(1, { timeout: 15000 });
    await expect(queued.getByText("To upload", { exact: true })).toBeVisible();
    // Background preparation starts once the connection is confirmed. The fixture has
    // no media-upload service, so the work remains queued with the preparation action.
    await expect(page.getByTestId("upload-all")).toHaveText("Upload all");
    await attachScreenshot(page, "reconnect-review-uploads");
    // Reconnection renders the button before background preparation finishes.
    await expect
      .poll(() => helper.backend.requests.has("rpc: offline work preparation"))
      .toBe(true);
    helper.backend.assertSatisfied();
  });
});
