import { createPublicClient, getAddress, http, parseAbi } from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import type { Page } from "@playwright/test";
import { formatTokenAmount } from "../../packages/shared/src/utils/blockchain/vaults";
import { deployedIndexer, query } from "./qa-indexer";
import { root, steward } from "./qa-request-journey";
import { blocked, expect, identityAddress, profile, signInHub, test } from "./qa-test";

test.use({ identity: "steward" });

type Target = {
  commitmentId: string;
  amount: string;
  disbursementId?: string;
  recipient?: string;
  contributors?: string[];
};

const planCases = [
  { id: "ADM-118", label: "Create Payout Plan", action: /^create payout plan/i },
  { id: "ADM-119", label: "Finalize Payout Plan", action: /^finalize payout plan/i },
  { id: "ADM-084", label: "Prepare Garden Payout", action: /^prepare garden payout/i },
  { id: "ADM-109", label: "Prepare Contributor Payout", action: /^prepare payout for /i },
] as const;
const rowCases = [
  {
    id: "ADM-120",
    label: "Dispatch",
    state: "QUEUED",
    action: /^Dispatch…$/,
    review: /over CCIP to Celo/i,
  },
  {
    id: "ADM-086",
    label: "Cancel",
    state: "QUEUED",
    action: /^Cancel…$/,
    review: /cancel disbursement/i,
  },
  {
    id: "ADM-121",
    label: "Resend",
    state: "DISPATCHED",
    action: /^Resend…$/,
    review: /resend the same command/i,
  },
  {
    id: "ADM-122",
    label: "Requeue",
    state: "FAILED",
    action: /^Requeue…$/,
    review: /new attempt for failed disbursement/i,
  },
] as const;

async function planTarget(
  page: Page,
  endpoint: string,
  g: string,
  id: (typeof planCases)[number]["id"]
): Promise<Target> {
  if (id === "ADM-118") {
    const data = await query<{ Commitment: Target[] }>(
      page,
      endpoint,
      `query($g:String!){
      Commitment(where:{chainId:{_eq:42161},payerGarden:{_ilike:$g},state:{_eq:FULFILLED},
        considerationRail:{_eq:CELO_SETTLEMENT},considerationAmount:{_gt:"0"},
        _or:[{payoutPlanId:{_is_null:true}},{payoutPlanId:{_eq:"0"}}]},order_by:{commitmentId:asc},limit:1){
        commitmentId amount:considerationAmount
      }}`,
      { g }
    );
    return (
      data.Commitment[0] ??
      blocked("No fulfilled Aiyeloja commitment with a positive Celo reward and no payout plan")
    );
  }
  const filter =
    id === "ADM-119"
      ? "finalized:{_eq:false},status:{_eq:DRAFT}"
      : id === "ADM-084"
        ? 'finalized:{_eq:true},payoutKind:{_eq:GARDEN_BENEFICIARY},beneficiaryAmount:{_gt:"0"},_or:[{beneficiaryDisbursementId:{_is_null:true}},{beneficiaryDisbursementId:{_eq:"0"}}]'
        : "finalized:{_eq:true},payoutKind:{_eq:CONTRIBUTOR_CONSIDERATION}";
  const plans = await query<{ CommitmentPayoutPlan: (Target & { id: string })[] }>(
    page,
    endpoint,
    `query($g:String!){
    CommitmentPayoutPlan(where:{chainId:{_eq:42161},payerGarden:{_ilike:$g},${filter}},order_by:{payoutPlanId:asc}){
      id commitmentId amount:declaredAmount
    }}`,
    { g }
  );
  for (const plan of plans.CommitmentPayoutPlan) {
    if (id !== "ADM-109") return plan;
    const rows = await query<{ ContributorPayout: { contributor: string }[] }>(
      page,
      endpoint,
      `query($plan:String!){
      ContributorPayout(where:{payoutPlanEntityId:{_eq:$plan},amount:{_gt:"0"},
        _or:[{disbursementId:{_is_null:true}},{disbursementId:{_eq:"0"}}]}){contributor}}`,
      { plan: plan.id }
    );
    // The Hub presents the next contributor in workflow order. Match its button
    // against all payable candidates when more than one is still outstanding.
    if (rows.ContributorPayout.length)
      return { ...plan, contributors: rows.ContributorPayout.map((row) => row.contributor) };
  }
  blocked(
    id === "ADM-119"
      ? "No draft Aiyeloja payout plan to finalize"
      : id === "ADM-084"
        ? "No finalized protocol-pool garden-beneficiary plan with an unprepared positive payout"
        : "No finalized Aiyeloja contributor plan with an unprepared positive payout"
  );
}

async function rowTarget(
  page: Page,
  endpoint: string,
  g: string,
  state: (typeof rowCases)[number]["state"]
): Promise<Target> {
  const data = await query<{ Disbursement: Target[] }>(
    page,
    endpoint,
    `query($g:String!){
    Disbursement(where:{chainId:{_eq:42161},executorGarden:{_ilike:$g},commitmentId:{_gt:"0"},payoutPlanId:{_gt:"0"},
      kind:{_in:[GARDEN_BENEFICIARY,CONTRIBUTOR_CONSIDERATION]},amount:{_gt:"0"},state:{_eq:${state}}},
      order_by:{disbursementId:desc},limit:1){commitmentId amount disbursementId recipient}}`,
    { g }
  );
  return (
    data.Disbursement[0] ?? blocked(`No ${state} earned payout for the Aiyeloja executor garden`)
  );
}

for (const spec of [...planCases, ...rowCases]) {
  const protocol = spec.id === "ADM-084";
  const poolScope = protocol ? "protocol-pool" : "garden";
  const title = `${spec.id} Review ${spec.label} for an eligible ${poolScope} commitment`;
  test(title, async ({ qa }) => {
    const garden = protocol ? root : profile.gardenAddress;
    if (profile.chainId !== arbitrum.id || !garden)
      blocked(`An Arbitrum ${protocol ? "QA" : "garden"} profile is required`);
    if (protocol) {
      const signer = identityAddress(qa.identity);
      if (!signer || !(await steward(root, getAddress(signer))))
        blocked("The garden payout review needs an existing protocol garden steward or owner");
    }
    const site = await qa.openSite("/fund");
    const endpoint = await deployedIndexer(site);
    const target =
      "state" in spec
        ? await rowTarget(site, endpoint, garden, spec.state)
        : await planTarget(site, endpoint, garden, spec.id);
    const hub = await qa.openHub();
    await signInHub(hub);
    await hub.goto(
      new URL(`/garden/pool/${BigInt(target.commitmentId)}?gardenId=${garden}`, profile.hubOrigin)
        .href
    );
    const panel = hub.locator('[data-component="CommitmentSettlement"]');
    await expect(panel).toBeVisible();
    const scope = target.disbursementId
      ? panel.locator(`[data-disbursement="${BigInt(target.disbursementId)}"]`)
      : panel;
    const action = scope.getByRole("button", { name: spec.action });
    const reason = panel
      .getByTestId("settlement-blockers")
      .or(scope.getByTestId("settlement-resend-block"))
      .first();
    await expect(action.or(reason).first()).toBeVisible();
    if (!(await action.isVisible()) && (await reason.isVisible()))
      blocked(await reason.innerText());
    let contributorLabel: string | undefined;
    if (target.contributors) {
      const label = (await action.innerText()).toLowerCase();
      contributorLabel = target.contributors
        .map((address) => `${address.slice(0, 6)}…${address.slice(-4)}`.toLowerCase())
        .find((address) => label.includes(address));
      expect(
        contributorLabel,
        "the button identifies an unprepared payable contributor"
      ).toBeDefined();
    }
    await action.click();
    const cancel = spec.id === "ADM-086";
    const dialog = hub.getByRole(cancel ? "dialog" : "alertdialog", {
      name: cancel ? /cancel disbursement/i : /review before sending/i,
    });
    await expect(dialog).toBeVisible();
    if (target.disbursementId) await expect(dialog).toContainText(`#${target.disbursementId}`);
    if (cancel) {
      const confirm = dialog.getByRole("button", { name: "Cancel Disbursement", exact: true });
      await expect(confirm).toBeDisabled();
      await dialog.getByRole("textbox", { name: /reason/i }).fill("QA review only");
      await expect(confirm).toBeEnabled();
    } else {
      await expect(dialog).toContainText("review" in spec ? spec.review : /one transaction/i);
      await expect(dialog).toContainText(
        `${formatTokenAmount(BigInt(target.amount), 18, 2, "en-US", true)} G$`
      );
      if (target.recipient)
        await expect(dialog).toContainText(
          new RegExp(`${target.recipient.slice(0, 6)}…${target.recipient.slice(-4)}`, "i")
        );
      if (contributorLabel) await expect(dialog).toContainText(new RegExp(contributorLabel, "i"));
      await expect(dialog.getByRole("button", { name: "Send Transaction" })).toBeEnabled();
    }
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(qa.broadcasts).toEqual([]);
    blocked(
      "Steward review and dismissal verified. A signed transition and its indexed outcome still require a supervised run"
    );
  });
}

test("ADM-087 Compare the delivery switch with the on-chain setting as the QA steward", async ({
  qa,
}) => {
  const steward = identityAddress("steward");
  if (!steward || profile.chainId !== arbitrum.id) blocked("An Arbitrum QA steward is required");
  const rpc = createPublicClient({ chain: arbitrum, transport: http() });
  expect(await rpc.getChainId()).toBe(arbitrum.id);
  const blockNumber = await rpc.getBlockNumber();
  const at = {
    blockNumber,
    abi: parseAbi([
      "function owner() view returns(address)",
      "function gardenerDeliveryEnabled() view returns(bool)",
      "function rootGarden() view returns(address)",
    ]),
  } as const;
  const module = getAddress(deployment.settlementModule);
  const [owner, enabled, root] = await Promise.all([
    rpc.readContract({ ...at, address: module, functionName: "owner" }),
    rpc.readContract({ ...at, address: module, functionName: "gardenerDeliveryEnabled" }),
    rpc.readContract({
      ...at,
      address: getAddress(deployment.commitmentPoolingModule),
      functionName: "rootGarden",
    }),
  ]);
  const ownsModule = getAddress(steward) === getAddress(owner);
  await test.info().attach("Module delivery read", {
    body: JSON.stringify({ block: String(blockNumber), enabled, ownsModule }),
  });
  const page = await qa.openHub();
  await signInHub(page);
  await page.goto(new URL(`/community/coordination?gardenId=${root}`, profile.hubOrigin).href);
  await expect(page.getByTestId("main-sheet")).toBeVisible();
  const card = page.locator('[data-component="SettlementOperationsCard"]');
  const visible = await card.waitFor({ state: "visible", timeout: 15_000 }).then(
    () => true,
    () => false
  );
  if (!visible)
    blocked(
      "Module state and steward ownership checked. The deployed protocol coordination view exposes no settlement operations card for this identity"
    );
  await expect(card.getByTestId("gardener-delivery-state")).toHaveText(enabled ? "On" : "Off");
  await card.getByText("Delivery Settings", { exact: true }).click();
  const toggle = card.getByRole("button", { name: /^(enable|disable) gardener delivery/i });
  if (!ownsModule) {
    await expect(toggle).toHaveCount(0);
    await expect(card.getByTestId("gardener-delivery-owner-only")).toBeVisible();
    blocked(
      "Verified the ordinary steward's owner-only gate. The module owner must exercise both changes in a supervised session"
    );
  }
  await toggle.click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(/every garden/i);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
  blocked(
    "The owner review closed. The ordinary-steward comparison and confirmed switch changes remain supervised"
  );
});
