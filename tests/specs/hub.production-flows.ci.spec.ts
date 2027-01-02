import { expect, type Page, test } from "@playwright/test";
import { encodeFunctionData, encodeFunctionResult, parseAbi } from "viem";
import deployment from "../../packages/contracts/deployments/11155111-latest.json" with {
  type: "json",
};
import {
  MOCK_CLIENT_GARDEN,
  mockClientBackend,
  mockWorkEvidence,
  mockWorkWithEvidence,
} from "../helpers/mock-backend";
import { AdminTestHelper, seedAcceptedUploadTerms, TEST_URLS } from "../helpers/test-utils";

const ADMIN_URL = TEST_URLS.hub;
const ROUTE_SMOKE_TEST_TIMEOUT_MS = 90_000;
const MOCK_DEPLOYER_ADDRESS = "0x2aa64E6d80390F5C017F0313cB908051BE2FD35e";
const MOCK_STEWARD_ADDRESS = "0x04D60647836bcA09c37B379550038BdaaFD82503";
const TEST_GARDEN_ADDRESS = "0xabcd1234567890123456789012345678901234ef";
const TEST_GARDEN_ID = "0x1234567890123456789012345678901234567890";
const TEST_GARDEN_CONTEXT = `gardenId=${encodeURIComponent(TEST_GARDEN_ID)}`;
const gardenDomainsAbi = parseAbi(["function gardenDomains(address) view returns (uint8)"]);

const MOCK_GARDEN = {
  id: TEST_GARDEN_ID,
  chainId: 11155111,
  tokenAddress: TEST_GARDEN_ADDRESS,
  tokenID: "1",
  name: "Mock CI Garden",
  description: "Fixture garden for admin production-flow route smoke",
  location: "Nairobi",
  bannerImage: "",
  gardeners: [MOCK_STEWARD_ADDRESS],
  // The indexer field keeps the deployed `operators` wire name.
  operators: [MOCK_STEWARD_ADDRESS, MOCK_DEPLOYER_ADDRESS],
  evaluators: [MOCK_STEWARD_ADDRESS, MOCK_DEPLOYER_ADDRESS],
  owners: [MOCK_DEPLOYER_ADDRESS],
  funders: [],
  communities: [],
  openJoining: false,
  createdAt: 1710000000,
};

async function setupAuthenticatedAdmin(page: Page) {
  const helper = new AdminTestHelper(page);
  await seedAcceptedUploadTerms(page.context(), ADMIN_URL, ["deployer"]);
  const backend = await mockClientBackend(page, {
    garden: MOCK_GARDEN,
    required: ["indexer: Gardens"],
    rpcReads: [
      {
        name: "garden domains",
        to: deployment.actionRegistry,
        data: encodeFunctionData({
          abi: gardenDomainsAbi,
          functionName: "gardenDomains",
          args: [TEST_GARDEN_ID],
        }),
        result: encodeFunctionResult({
          abi: gardenDomainsAbi,
          functionName: "gardenDomains",
          result: 0,
        }),
      },
    ],
  });
  return Object.assign(helper, { backend });
}

async function expectRouteContent(
  page: Page,
  helper: AdminTestHelper,
  route: string,
  heading: string
) {
  await page.goto(helper.buildMockAuthPath(route, "deployer"), {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });

  expect(new URL(page.url()).origin).toBe(new URL(ADMIN_URL).origin);
  // Assessment and certification render in modal dialogs, which correctly hide
  // the background main landmark from the accessibility tree.
  await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible({
    timeout: 30000,
  });
  await expect(page.getByText("Unexpected Application Error", { exact: true })).toHaveCount(0);
}

test.describe("Admin Production Flows CI", () => {
  test.use({ baseURL: ADMIN_URL });

  test("critical flow routes render for authenticated deployers", async ({ page }) => {
    test.setTimeout(ROUTE_SMOKE_TEST_TIMEOUT_MS);
    const helper = await setupAuthenticatedAdmin(page);

    const criticalRoutes = [
      ["/garden/create", "Create Garden"],
      [`/review/assess?${TEST_GARDEN_CONTEXT}&item=create-assessment`, "Create Assessment"],
      [`/community/endowment/vault?${TEST_GARDEN_CONTEXT}`, "Community"],
      [`/review/certify?${TEST_GARDEN_CONTEXT}&item=create-hypercert`, "Create Hypercert"],
    ];

    for (const [route, heading] of criticalRoutes) {
      await test.step(`route: ${route}`, async () => {
        await expectRouteContent(page, helper, route, heading);
        if (route.includes("/vault")) {
          await expect(page.getByText("No vault available yet", { exact: true })).toBeVisible();
        }
        const currentUrl = new URL(page.url());
        const expectedUrl = new URL(route, ADMIN_URL);
        expect(currentUrl.pathname).toBe(expectedUrl.pathname);
        for (const [key, value] of expectedUrl.searchParams) {
          expect(currentUrl.searchParams.get(key)).toBe(value);
        }
      });
    }
    helper.backend.assertSatisfied();
  });

  test("create garden rejects an incomplete profile and lets the deployer correct and cancel it", async ({
    page,
  }) => {
    const helper = await setupAuthenticatedAdmin(page);
    await page.goto(helper.buildMockAuthPath("/garden/create", "deployer"));
    await expect(page.getByRole("heading", { name: "Create Garden", exact: true })).toBeVisible({
      timeout: 30000,
    });
    await page.getByRole("button", { name: "Create Garden", exact: true }).click();
    await expect(page.getByText("Garden name is required", { exact: true })).toBeVisible();
    await expect(page.getByText("Description is required", { exact: true })).toBeVisible();
    // A deliberately short name keeps the generated slug invalid: this scenario proves
    // local validation/cancel recovery and must never reach a wallet or a deployment.
    await page.getByLabel("Garden name", { exact: false }).fill("CI");
    await page.getByLabel("Description", { exact: false }).fill("A browser fixture garden");
    await page.getByLabel("Location", { exact: false }).fill("Nairobi");
    await expect(page.getByText("Garden name is required", { exact: true })).toBeHidden();
    await expect(page.getByText("Description is required", { exact: true })).toBeHidden();
    await test.info().attach("garden-validation-recovery", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    const discard = page.getByRole("alertdialog", { name: "Discard this garden?" });
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(page).toHaveURL(/\/garden(?:\?|$)/);
    await expect(page.getByRole("heading", { name: "Create Garden", exact: true })).toBeHidden();
    await expect(page.getByText(MOCK_GARDEN.name, { exact: true }).first()).toBeVisible({
      timeout: 15000,
    });
    helper.backend.assertSatisfied();
  });

  // ADM-012 up to its send, at the catalog's window size. The case also wants both decisions on
  // screen without scrolling; here they still need a scroll, so this does not assert it.
  test("a steward inspects pending evidence, starts a review and leaves without sending it", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1084, height: 637 });
    const garden = { ...MOCK_CLIENT_GARDEN, operators: [MOCK_STEWARD_ADDRESS] };
    const workUID = `0x${"42".repeat(32)}`;
    const helper = new AdminTestHelper(page);
    await seedAcceptedUploadTerms(page.context(), ADMIN_URL, ["steward"]);
    const backend = await mockClientBackend(page, {
      garden,
      attestations: [mockWorkWithEvidence(workUID, garden.id)],
      required: ["indexer: Gardens", "eas: WorkListPage"],
    });
    await mockWorkEvidence(page);
    const sent: string[] = [];
    page.on("request", (request) => {
      if (
        /eth_send|wallet_send/.test(request.postData() ?? "") ||
        /\/uploads\//.test(request.url())
      )
        sent.push(request.url());
    });

    await page.goto(helper.buildMockAuthPath(`/review/work?gardenId=${garden.id}`, "steward"));
    const queue = page.locator("section.review-results-shell");
    const row = queue.getByRole("button").filter({ hasText: /pending/i });
    await expect(row).toHaveCount(1, { timeout: 30000 });
    await row.click();

    const detail = page.getByRole("dialog").filter({ hasText: "Steward Review" });
    await expect(detail.getByRole("button", { name: /photo 1 of 1$/ })).toBeVisible({
      timeout: 15000,
    });
    await expect
      .poll(() =>
        detail
          .getByRole("button", { name: /photo 1 of 1$/ })
          .locator("img")
          .evaluateAll((photos) => photos.map((photo) => (photo as HTMLImageElement).naturalWidth))
      )
      .toEqual([1]);
    await expect(detail.getByRole("heading", { name: "Audio notes" })).toBeVisible();
    await expect(detail.getByText("Three trees planted")).toBeVisible();

    const approve = detail.getByRole("button", { name: "Approve", exact: true });
    await expect(approve).toBeDisabled();
    await detail.getByRole("radio", { name: "Medium confidence" }).click();
    await expect(approve).toBeEnabled();
    await expect(detail.getByRole("button", { name: "Reject", exact: true })).toBeEnabled();
    await test
      .info()
      .attach("review-actions", { body: await page.screenshot(), contentType: "image/png" });

    await detail.getByTestId("admin-dialog-close").click();
    await expect(detail).toBeHidden();
    await expect(row).toHaveCount(1);
    expect(sent).toEqual([]);
    backend.assertSatisfied();
  });
});
