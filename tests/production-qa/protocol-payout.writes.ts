// ADM-118, ADM-119 and ADM-084 on a garden-beneficiary plan in the protocol pool, sent as the QA
// steward, who stewards the protocol root garden. A garden-beneficiary plan exists only there: a
// Garden claim needs the protocol pool (CreationChecksLib) and only a Garden-claim Request makes one
// (Settlement PlanLib), with the root garden as payer. Lane B's protocol Request chain (ADM-217 then
// PWA-047, ADM-040, PWA-048, ADM-041 and ADM-042) leaves such a Request kept with a one-cent G$
// reward on the Celo settlement rail. Each case here is one transaction on the settlement module,
// zero value, and moves no token: creating a plan (ADM-118), finalizing it (ADM-119) and preparing
// its garden payout (ADM-084) write records only. The queued payout ADM-084 leaves moves G$ only if
// someone dispatches it (ADM-120), which nothing does on its own.
//
// Each case finds its target in the indexer, opens the commitment's settlement section in the Hub,
// presses the step's button, checks its review and sends it under Afo's approval, then reloads until
// the section offers the next step. With no target it is Blocked, naming the earlier step it needs;
// hub-protocol-payout.spec.ts previews ADM-084 read-only.
import type { Page } from "@playwright/test";
import {
  createPublicClient,
  decodeFunctionData,
  getAddress,
  http,
  parseAbi,
  type Address,
} from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { untilIndexed } from "../fixtures/qa-write-safety";
import { deployedIndexer, query } from "./qa-indexer";
import { blocked, expect, identityAddress, profile, type QaCase, signInHub, test } from "./qa-test";

test.use({ identity: "steward", writes: true });

const rpc = createPublicClient({ chain: arbitrum, transport: http() });
const pooling = getAddress(deployment.commitmentPoolingModule);
const settlement = getAddress(deployment.settlementModule);
const steps = parseAbi([
  "function createCommitmentPayoutPlan(uint256 commitmentId,(address contributor,uint16 recognitionWeightBps)[] recognitionEntries,bytes32 recognitionSnapshotHash) returns (uint256)",
  "function finalizeCommitmentPayoutPlan(uint256 payoutPlanId)",
  "function prepareGardenBeneficiaryPayout(uint256 payoutPlanId) returns (uint256)",
]);
const ZERO_HASH = `0x${"0".repeat(64)}`;

async function rootGarden(): Promise<Address> {
  if (profile.chainId !== arbitrum.id) blocked("Needs the Arbitrum QA profile.");
  if (!identityAddress("steward")) blocked("Needs the QA steward.");
  return rpc.readContract({
    address: pooling,
    abi: parseAbi(["function rootGarden() view returns (address)"]),
    functionName: "rootGarden",
  });
}

async function indexer(qa: QaCase) {
  const site = await qa.openSite("/fund");
  return { site, endpoint: await deployedIndexer(site) };
}

interface Plan {
  payoutPlanId: string;
  commitmentId: string;
  declaredAmount: string;
  beneficiaryAmount: string;
}

/** The commitment's settlement section in the Hub, as the protocol root garden's steward. */
async function settlementSection(qa: QaCase, root: Address, commitmentId: string) {
  const hub = await qa.openHub();
  await signInHub(hub);
  await hub.goto(
    new URL(`/garden/pool/${BigInt(commitmentId)}?gardenId=${root}`, profile.hubOrigin).href
  );
  const panel = hub.locator('[data-component="CommitmentSettlement"]');
  await expect(panel, "the commitment's settlement section").toBeVisible({ timeout: 45_000 });
  return { hub, panel };
}

/**
 * Presses `action`, checks its review, sends it with the one approved call, and reloads until the
 * section offers `next`.
 */
async function sendStep(
  qa: QaCase,
  root: Address,
  hub: Page,
  action: RegExp,
  call: {
    functionName:
      | "createCommitmentPayoutPlan"
      | "finalizeCommitmentPayoutPlan"
      | "prepareGardenBeneficiaryPayout";
    id: bigint;
  },
  next: (page: Page) => Promise<unknown>
) {
  const panel = hub.locator('[data-component="CommitmentSettlement"]');
  const button = panel.getByRole("button", { name: action });
  const reason = panel.getByTestId("settlement-blockers");
  await expect(button.or(reason).first()).toBeVisible({ timeout: 45_000 });
  if (!(await button.isVisible())) blocked(await reason.innerText());
  await button.click();
  const review = hub.getByRole("alertdialog", { name: /review before sending/i });
  await expect(review).toBeVisible();
  await expect(review).toContainText(/one transaction/i);
  await qa.authorizeWrite(hub, root, {
    requests: [],
    contracts: [settlement],
    acceptsCall: (data) => {
      const decoded = decodeFunctionData({ abi: steps, data });
      if (decoded.functionName !== call.functionName || decoded.args[0] !== call.id) return false;
      // A garden-beneficiary plan carries no recognition entries and a zero snapshot hash.
      if (decoded.functionName === "createCommitmentPayoutPlan")
        return decoded.args[1].length === 0 && decoded.args[2] === ZERO_HASH;
      return true;
    },
  });
  await review.getByRole("button", { name: "Send Transaction" }).click();
  await expect.poll(() => qa.broadcasts.length, { timeout: 180_000 }).toBe(1);
  await qa.confirmBroadcasts();
  await untilIndexed(hub, next, { label: `the settlement section after ${call.functionName}` });
}

test("ADM-118 Create the payout plan for a kept protocol Garden Request with a Celo reward", async ({
  qa,
}) => {
  test.setTimeout(600_000);
  const root = await rootGarden();
  const { site, endpoint } = await indexer(qa);
  const { Commitment: kept } = await query<{ Commitment: { commitmentId: string }[] }>(
    site,
    endpoint,
    `query($g:String!){
      Commitment(where:{chainId:{_eq:42161},payerGarden:{_ilike:$g},state:{_eq:FULFILLED},
        counterpartyKind:{_eq:GARDEN},considerationRail:{_eq:CELO_SETTLEMENT},considerationAmount:{_gt:"0"},
        _or:[{payoutPlanId:{_is_null:true}},{payoutPlanId:{_eq:"0"}}]},order_by:{commitmentId:desc},limit:1){
        commitmentId
      }}`,
    { g: root }
  );
  if (!kept.length)
    blocked(
      "Needs a kept Garden-claim Request in the protocol pool with a Celo reward and no plan: Lane B's ADM-217 through ADM-042 chain makes one."
    );
  const id = kept[0].commitmentId;
  const { hub, panel } = await settlementSection(qa, root, id);
  await expect(panel.getByText("Not created yet")).toBeVisible();
  await sendStep(
    qa,
    root,
    hub,
    /^create payout plan/i,
    { functionName: "createCommitmentPayoutPlan", id: BigInt(id) },
    async (page) =>
      expect(
        page.locator('[data-component="CommitmentSettlement"]').getByRole("button", {
          name: /^finalize payout plan/i,
        })
      ).toBeVisible({ timeout: 15_000 })
  );
});

test("ADM-119 Finalize the protocol pool's draft garden-beneficiary payout plan", async ({
  qa,
}) => {
  test.setTimeout(600_000);
  const root = await rootGarden();
  const { site, endpoint } = await indexer(qa);
  const { CommitmentPayoutPlan: drafts } = await query<{ CommitmentPayoutPlan: Plan[] }>(
    site,
    endpoint,
    `query($g:String!){
      CommitmentPayoutPlan(where:{chainId:{_eq:42161},payerGarden:{_ilike:$g},payoutKind:{_eq:GARDEN_BENEFICIARY},
        finalized:{_eq:false},status:{_eq:DRAFT}},order_by:{payoutPlanId:desc},limit:1){
        payoutPlanId commitmentId declaredAmount beneficiaryAmount
      }}`,
    { g: root }
  );
  if (!drafts.length)
    blocked("Needs a draft garden-beneficiary plan in the protocol pool: ADM-118 creates one.");
  const plan = drafts[0];
  const { hub } = await settlementSection(qa, root, plan.commitmentId);
  await sendStep(
    qa,
    root,
    hub,
    /^finalize payout plan/i,
    { functionName: "finalizeCommitmentPayoutPlan", id: BigInt(plan.payoutPlanId) },
    async (page) =>
      expect(
        page.locator('[data-component="CommitmentSettlement"]').getByRole("button", {
          name: /^prepare garden payout/i,
        })
      ).toBeVisible({ timeout: 15_000 })
  );
});

test("ADM-084 Prepare the garden payout on the protocol pool's finalized garden-beneficiary plan", async ({
  qa,
}) => {
  test.setTimeout(600_000);
  const root = await rootGarden();
  const { site, endpoint } = await indexer(qa);
  const { CommitmentPayoutPlan: ready } = await query<{ CommitmentPayoutPlan: Plan[] }>(
    site,
    endpoint,
    `query($g:String!){
      CommitmentPayoutPlan(where:{chainId:{_eq:42161},payerGarden:{_ilike:$g},payoutKind:{_eq:GARDEN_BENEFICIARY},
        finalized:{_eq:true},beneficiaryAmount:{_gt:"0"},
        _or:[{beneficiaryDisbursementId:{_is_null:true}},{beneficiaryDisbursementId:{_eq:"0"}}]},
        order_by:{payoutPlanId:desc},limit:1){
        payoutPlanId commitmentId declaredAmount beneficiaryAmount
      }}`,
    { g: root }
  );
  if (!ready.length)
    blocked(
      "Needs a finalized garden-beneficiary plan in the protocol pool with its payout unprepared: ADM-119 finalizes one."
    );
  const plan = ready[0];
  const { hub, panel } = await settlementSection(qa, root, plan.commitmentId);
  // The catalog: no contributor action is offered on this plan kind.
  await expect(panel.getByRole("button", { name: /^prepare payout for /i })).toHaveCount(0);
  await sendStep(
    qa,
    root,
    hub,
    /^prepare garden payout/i,
    { functionName: "prepareGardenBeneficiaryPayout", id: BigInt(plan.payoutPlanId) },
    async (page) =>
      expect(
        page.locator('[data-component="CommitmentSettlement"]').locator("[data-disbursement]")
      ).toHaveCount(1, { timeout: 15_000 })
  );
  await expect(panel.getByRole("button", { name: /^prepare payout for /i })).toHaveCount(0);
});
