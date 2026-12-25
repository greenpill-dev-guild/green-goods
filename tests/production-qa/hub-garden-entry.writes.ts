// Lane B: garden creation in the Hub (ADM-017). Creating a garden needs a deployer (the
// DeploymentRegistry owner or on its allowlist) and mints a GardenToken, so the preview reads the
// refusal a non-deployer gets, and the write runs only with a named deployer and Afo's approval.
// ADM-033's zero-garden branch is a read case on develop (hub-first-run.spec.ts).
import { decodeFunctionData, getAddress, parseAbi, type Address } from "viem";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { rpc } from "./qa-hub-acts";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInHub,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

const registry = getAddress(deployment.deploymentRegistry);
const gardenToken = getAddress(deployment.gardenToken);
const registryAbi = parseAbi([
  "function owner() view returns (address)",
  "function isInAllowlist(address) view returns (bool)",
]);
const mintAbi = parseAbi([
  "struct GardenConfig { string name; string slug; string description; string location; string bannerImage; string metadata; bool openJoining; uint8 weightScheme; uint8 domainMask; address[] gardeners; address[] stewards; }",
  "function mintGarden(GardenConfig config) payable returns (address)",
]);

async function canDeploy(account: Address) {
  const [owner, allowed] = await Promise.all([
    rpc.readContract({ address: registry, abi: registryAbi, functionName: "owner" }),
    rpc.readContract({
      address: registry,
      abi: registryAbi,
      functionName: "isInAllowlist",
      args: [account],
    }),
  ]);
  return getAddress(owner) === account || allowed;
}

function account(identity: "steward") {
  const address = identityAddress(identity);
  if (profile.chainId !== 42161 || !address)
    return blocked(`Needs the Arbitrum QA ${identity} wallet.`);
  return getAddress(address);
}

/** Opens /garden/create as the steward, or stops Blocked when the steward is not a deployer. */
async function createForm(qa: QaCase) {
  const steward = account("steward");
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  await hub.goto(new URL("/garden/create", profile.hubOrigin).href);
  const form = hub.locator("#create-garden-name");
  const refused = hub.getByTestId("unauthorized");
  await expect(form.or(refused).first()).toBeVisible({ timeout: 45_000 });
  if (!(await canDeploy(steward))) {
    await expect(refused).toContainText("You don't have permission to access this area.");
    return blocked(
      "Needs a deployer: the QA steward is neither the DeploymentRegistry owner nor on its allowlist, and the Hub refuses /garden/create. Afo would name the deployer and approve one GardenToken.mintGarden."
    );
  }
  await expect(form).toBeVisible();
  return { hub, steward };
}

async function createGarden(qa: QaCase, mode: "preview" | "write") {
  const { hub, steward } = await createForm(qa);
  const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
  const tag =
    job
      .replace(/[^a-z0-9]/gi, "")
      .toLowerCase()
      .slice(-8) || "preview";
  const name = "SYNTHETIC QA ONLY garden " + tag;
  const slug = "qa-synthetic-" + tag;
  // Invalid values are caught before review.
  await hub.getByRole("button", { name: "Create Garden", exact: true }).click();
  await expect(hub.getByText("Garden name is required")).toBeVisible();
  await hub.locator("#create-garden-name").fill(name);
  await hub.locator("#create-garden-slug").fill("-" + slug);
  await expect(hub.getByText("Cannot start or end with hyphen")).toBeVisible();
  await hub.locator("#create-garden-slug").fill(slug);
  await hub.locator("#create-garden-location").fill("QA test location");
  await hub.locator("#create-garden-description").fill("A disposable QA garden. " + name);
  await hub.getByText("Education", { exact: true }).first().click();
  const review = hub.getByRole("heading", { name: "Review and Create" });
  await review.scrollIntoViewIfNeeded();
  for (const row of ["Garden name", "Web name", "Description", "Domains", "Open joining"])
    await expect(hub.getByText(row, { exact: true }).first()).toBeVisible();
  await expect(hub.getByText(name).last()).toBeVisible();
  const create = hub.getByRole("button", { name: "Create Garden", exact: true });
  if (mode === "preview") {
    await hub.getByRole("button", { name: "Cancel", exact: true }).click();
    const discard = hub.getByRole("alertdialog", { name: "Discard this garden?" });
    await discard.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(hub).toHaveURL(/\/garden(?:\?|$)/);
    return;
  }
  await qa.authorizeWrite(hub, profile.gardenAddress ?? steward, {
    contracts: [gardenToken],
    requests: [],
    acceptsCall: (data) => {
      const call = decodeFunctionData({ abi: mintAbi, data });
      const config = call.args[0];
      return (
        qa.broadcasts.length === 0 &&
        config.name === name &&
        config.slug === slug &&
        config.gardeners.length === 0 &&
        config.stewards.every((s) => getAddress(s) === steward)
      );
    },
  });
  await create.click();
  await expect(hub.getByText("Garden created")).toBeVisible({ timeout: 180_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  await expect(hub).toHaveURL(/gardenId=0x[0-9a-fA-F]{40}/, { timeout: 60_000 });
}

test.describe("Garden creation", () => {
  test.use({ identity: "steward" });
  test("QA-CREATE-GARDEN Reach the creation review and cancel before any transaction", async ({
    qa,
  }) => createGarden(qa, "preview"));
  test.describe("guarded", () => {
    test.use({ writes: true });
    test("ADM-017 Garden creation reviews before submit and lands usable", async ({ qa }) =>
      createGarden(qa, "write"));
  });
});
