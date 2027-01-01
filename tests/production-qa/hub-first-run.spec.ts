// ADM-033 in the read suite. Its zero-garden branch signs in to the Hub as the QA gardener, after
// checking that the gardener is no deployer and, from the indexer, holds no garden role that opens
// the Hub (operator, owner or evaluator), and reads the honest no-access state with no create
// action, at the Hub's start and at /garden/create. The deployer branch creates a garden, so it
// stays Blocked on a named QA deployer and Afo's scope for one mint.
import type { Page } from "@playwright/test";
import { type Address, getAddress, parseAbi } from "viem";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { deployedIndexer, query } from "./qa-indexer";
import { rpc } from "./qa-local-commitment";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInHub,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

const registry = {
  address: getAddress(deployment.deploymentRegistry),
  abi: parseAbi([
    "function owner() view returns (address)",
    "function isInAllowlist(address) view returns (bool)",
  ]),
} as const;

/** Whether the Hub lets the account create gardens: the registry's owner or on its allowlist. */
async function isDeployer(account: Address) {
  const [owner, allowed] = await Promise.all([
    rpc.readContract({ ...registry, functionName: "owner" }),
    rpc.readContract({ ...registry, functionName: "isInAllowlist", args: [account] }),
  ]);
  return getAddress(owner) === account || allowed;
}

/** The Garden roles that open the Hub to an account (packages/shared useEligibleAdminGardens). */
const HUB_ROLES = ["operators", "owners", "evaluators"] as const;

/** Each garden where the account holds a role that opens the Hub, with the roles it holds there. */
async function hubRoles(hub: Page, account: Address) {
  type Row = { name: string } & Record<(typeof HUB_ROLES)[number], string[]>;
  const who = account.toLowerCase();
  const { Garden: gardens } = await query<{ Garden: Row[] }>(
    hub,
    await deployedIndexer(hub),
    `query($who:[String!]!){Garden(where:{chainId:{_eq:42161},_or:[{operators:{_contains:$who}},{owners:{_contains:$who}},{evaluators:{_contains:$who}}]}){name operators owners evaluators}}`,
    { who: [who] }
  );
  return gardens.map((garden) => {
    const held = HUB_ROLES.filter((role) => garden[role].some((a) => a.toLowerCase() === who));
    return `${garden.name} (${held.join(", ")})`;
  });
}

/** The honest first-run state of a signed-in account that can open no garden, at `path`. */
async function expectNoAccess(hub: Page, path: string) {
  await hub.goto(new URL(path, profile.hubOrigin).href);
  const state = hub.getByTestId("canvas-no-garden-access");
  await expect(state, `the no-access state at ${path}`).toBeVisible({ timeout: 45_000 });
  await expect(state.getByRole("heading", { name: "No garden access yet" })).toBeVisible();
  await expect(state).toContainText(
    "You're not part of a garden yet. Ask a garden's owner or a steward to add you."
  );
  await expect(state.getByRole("button", { name: "Request Steward Access" })).toBeVisible();
  // Creation is deployer-gated: no create action anywhere on the page, and no creation form.
  await expect(hub.getByRole("button", { name: "Create Garden" })).toHaveCount(0);
  await expect(hub.getByRole("link", { name: "Create Garden" })).toHaveCount(0);
  await expect(hub.locator("#create-garden-name")).toHaveCount(0);
  // Never a blank shell: the state is the page's content.
  expect((await hub.getByTestId("main-sheet").innerText()).trim().length).toBeGreaterThan(40);
}

// Campaign jars use the Team Hat. Being able to deploy a garden is a separate permission.
// Check the supplied identity only and never turn one role's evidence into a complete pass.
test("QA-PREVIEW-ADM-218 Campaign jar links enforce protocol access and stay in the protocol garden", async ({
  qa,
}, info) => {
  const address = identityAddress("steward");
  if (profile.chainId !== 42161 || !address || !profile.gardenAddress)
    blocked("Needs the Arbitrum QA steward and a designated garden.");
  const account = getAddress(address);
  const team = await rpc.readContract({
    address: getAddress(deployment.hatsModule),
    abi: parseAbi(["function isProtocolTeam(address) view returns (bool)"]),
    functionName: "isProtocolTeam",
    args: [account],
  });
  const deployer = await isDeployer(account);
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  const gate = hub.getByTestId("unauthorized");
  const jars = hub.getByRole("region", { name: "Campaign Cookie Jars" });
  const create = hub.getByRole("dialog", { name: "Create Cookie Jar" });
  const root = deployment.rootGarden.address.toLowerCase();

  for (const path of ["/cookies", "/cookies/deploy"]) {
    await hub.goto(new URL(path, profile.hubOrigin).href);
    if (!team) {
      await expect(gate).toBeVisible({ timeout: 45_000 });
      await expect(gate).toContainText("You don't have permission to access this area.");
      await expect(hub.locator('[data-region="campaign-cookie-jars"]')).toHaveCount(0);
      await expect(create).toHaveCount(0);
    } else {
      await expect(hub).toHaveURL(
        (url) =>
          url.pathname === "/community/payouts" &&
          url.searchParams.get("gardenId")?.toLowerCase() === root,
        { timeout: 45_000 }
      );
      if (path === "/cookies") {
        await expect(jars).toBeInViewport();
        await expect(jars.getByRole("button", { name: "Create Cookie Jar" })).toBeVisible();
        await expect(create).toHaveCount(0);
      } else {
        await expect(create).toBeVisible();
      }
    }
    await info.attach(path === "/cookies" ? "campaigns" : "campaign-creator", {
      body: await hub.screenshot(),
      contentType: "image/png",
    });
  }

  if (!team) {
    info.annotations.push({
      type: "access branch",
      description: deployer
        ? "Garden deployer without Team saw both gates."
        : "A non-team account saw both gates. Team access remains unverified.",
    });
    return;
  }
  if (profile.gardenAddress === root)
    blocked("Needs a second, non-protocol garden for the negative check.");
  const other = new URL("/community/payouts", profile.hubOrigin);
  other.searchParams.set("gardenId", profile.gardenAddress);
  await hub.goto(other.href);
  await expect(hub.getByRole("tab", { name: "Payouts", exact: true })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(hub).toHaveURL(
    (url) => url.searchParams.get("gardenId")?.toLowerCase() === profile.gardenAddress
  );
  await expect(hub.locator('[data-region="campaign-cookie-jars"]')).toHaveCount(0);
  await expect(create).toHaveCount(0);
  info.annotations.push({
    type: "access branch",
    description:
      "Team access and garden scoping verified. Non-team and unconfigured factory checks require separate fixtures.",
  });
});

test.describe("First run in the Hub", () => {
  test.use({ identity: "gardener" });

  test("ADM-033 First-run: zero-garden steward sees an honest no-access state; a deployer gets the create funnel (zero-garden branch)", async ({
    qa,
  }) => {
    const address = identityAddress("gardener");
    if (profile.chainId !== 42161 || !address) blocked("Needs the Arbitrum QA gardener wallet.");
    if (!qa.canSignInWithOpenfort)
      blocked(
        "This run holds no QA gardener key, so the gardener cannot sign in to the Hub (Sign-In with Ethereum needs it)."
      );
    const gardener = getAddress(address);
    if (await isDeployer(gardener))
      blocked("The QA gardener is a deployer, so the Hub offers it the create funnel instead.");
    const hub = await qa.openHub("/");
    await skipTermsWhenAsked(hub);
    await signInHub(hub);
    // Judged only on an account that manages no garden: any role that opens the Hub blocks it.
    const roles = await hubRoles(hub, gardener);
    if (roles.length)
      blocked(
        `The QA gardener holds a garden role that opens the Hub: ${roles.join("; ")}. The zero-garden branch needs an account with none.`
      );
    await expectNoAccess(hub, "/");
    const path = test.info().outputPath("adm-033-empty-state.png");
    await hub.screenshot({ path });
    await test.info().attach("adm-033-empty-state", { path, contentType: "image/png" });
    await expectNoAccess(hub, "/garden/create");
  });

  test("ADM-033 First-run: zero-garden steward sees an honest no-access state; a deployer gets the create funnel (deployer branch)", () =>
    blocked(
      "The deployer branch creates a garden, so it needs a named QA deployer (the DeploymentRegistry owner or on its allowlist) and Afo's scope for one GardenToken.mintGarden."
    ));
});
