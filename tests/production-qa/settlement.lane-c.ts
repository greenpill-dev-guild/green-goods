import { canonicalReceipt } from "./qa-receipt";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { deployedIndexer, query } from "./qa-indexer";
import {
  createPublicClient,
  erc20Abi,
  erc4626Abi,
  zeroAddress,
  encodeEventTopics,
  type Abi,
  getAddress,
  http,
  isHash,
  parseAbi,
  parseEventLogs,
  type Address,
  type Hash,
} from "viem";
import { arbitrum, celo, gnosis } from "viem/chains";
import settlementAbi from "../../packages/contracts/abis/ISettlementModule.json";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { blocked, expect, identityAddress, profile, test } from "./qa-test";

test.use({ identity: "visitor" });

function transfer(
  receipt: Awaited<ReturnType<typeof canonicalReceipt>>,
  asset: Address,
  from: Address,
  to: Address
) {
  const events = parseEventLogs({
    abi: erc20Abi,
    eventName: "Transfer",
    logs: receipt.logs,
  }).filter(
    (e) =>
      getAddress(e.address) === getAddress(asset) &&
      getAddress(e.args.from) === getAddress(from) &&
      getAddress(e.args.to) === getAddress(to)
  );
  expect(events, "one transfer of the specified asset between the two accounts").toHaveLength(1);
  return events[0].args.value;
}

type Payment = {
  executionKey: Hash;
  commandMessageId: Hash;
  acknowledgmentMessageId: Hash;
  recipient: Address;
  source: Address;
  token: Address;
  amount: string;
  commitmentId: string | null;
};
type Message = {
  chainId: number;
  messageId: Hash;
  direction: string;
  status: string;
  txHash: Hash;
};

async function reconcilePayment(
  page: Page,
  endpoint: string,
  payment: Payment,
  attachment: string
) {
  const history = await query<{
    SettlementMessage: Message[];
    SettlementExecution: { txHash: Hash; commandMessageId: Hash }[];
  }>(
    page,
    endpoint,
    `query($k:String!){
      SettlementMessage(where:{executionKey:{_eq:$k}}){chainId messageId direction status txHash}
      SettlementExecution(where:{executionKey:{_eq:$k},chainId:{_eq:42220},status:{_eq:SUCCESS}}){txHash commandMessageId}
    }`,
    { k: payment.executionKey }
  );
  const command = history.SettlementMessage.find(
    (m) =>
      m.chainId === arbitrum.id &&
      m.direction === "COMMAND" &&
      m.status === "SENT" &&
      m.messageId === payment.commandMessageId
  );
  const ack = history.SettlementMessage.find(
    (m) =>
      m.chainId === arbitrum.id &&
      m.direction === "ACKNOWLEDGMENT" &&
      m.status === "ACKNOWLEDGED" &&
      m.messageId === payment.acknowledgmentMessageId
  );
  expect(command, "the source dispatch").toBeDefined();
  expect(ack, "the source acknowledgment").toBeDefined();
  expect(history.SettlementExecution).toHaveLength(1);
  const execution = history.SettlementExecution[0];
  expect(execution.commandMessageId).toBe(payment.commandMessageId);
  await test.step("Confirm dispatch, payment and acknowledgment against their canonical blocks", async () => {
    const [dispatch, receipt, acknowledgment] = await Promise.all([
      canonicalReceipt(arbitrum, command!.txHash),
      canonicalReceipt(celo, execution.txHash),
      canonicalReceipt(arbitrum, ack!.txHash),
    ]);
    const moduleLogs = (r: typeof receipt) =>
      r.logs.filter((l) => getAddress(l.address) === getAddress(deployment.settlementModule));
    const topic = (name: string) =>
      encodeEventTopics({ abi: settlementAbi as Abi, eventName: name })[0];
    expect(
      moduleLogs(dispatch).some(
        (l) =>
          (l.topics[0] === topic("SettlementCommandDispatched") ||
            l.topics[0] === topic("SettlementCommandRetried")) &&
          l.topics[1] === payment.executionKey &&
          l.topics[2] === payment.commandMessageId
      )
    ).toBe(true);
    expect(
      moduleLogs(acknowledgment).some(
        (l) =>
          l.topics[0] === topic("SettlementAcknowledged") &&
          l.topics[1] === payment.executionKey &&
          l.topics[2] === payment.acknowledgmentMessageId &&
          l.topics[3] === payment.commandMessageId
      )
    ).toBe(true);
    const value = transfer(receipt, payment.token, payment.source, payment.recipient);
    expect(value).toBeGreaterThan(0n);
    expect(value).toBe(BigInt(payment.amount));
    await test.info().attach(attachment, {
      contentType: "application/json",
      body: Buffer.from(
        JSON.stringify({
          dispatch: command!.txHash,
          payment: execution.txHash,
          acknowledgment: ack!.txHash,
          value: value.toString(),
        })
      ),
    });
  });
}

test("ADM-045 Reconcile a queued top-up with the garden Safe's received tokens", async ({ qa }) => {
  if (!profile.gardenAddress) blocked("No test garden in the private profile");
  const page = await qa.openSite("/fund");
  const endpoint = await deployedIndexer(page);
  const garden = profile.gardenAddress;
  const rows = await query<{ Disbursement: Payment[]; SettlementAccount: { account: Address }[] }>(
    page,
    endpoint,
    `query($g:String!){
      Disbursement(where:{chainId:{_eq:42161},garden:{_ilike:$g},kind:{_eq:FUNDING},state:{_eq:CONFIRMED}},
        order_by:{confirmedAt:desc},limit:1){executionKey commandMessageId acknowledgmentMessageId recipient source token amount commitmentId}
      SettlementAccount(where:{chainId:{_eq:42161},garden:{_ilike:$g},accountChainId:{_eq:"42220"},active:{_eq:true}}){account}
    }`,
    { g: garden }
  );
  const payment = rows.Disbursement[0];
  if (!payment || !rows.SettlementAccount.length)
    blocked("No confirmed top-up and active receiving Safe for this garden");
  expect(rows.SettlementAccount).toHaveLength(1);
  expect(getAddress(payment.recipient)).toBe(getAddress(rows.SettlementAccount[0].account));
  expect(payment.commitmentId, "a discretionary transfer has no commitment").toBeNull();
  await reconcilePayment(page, endpoint, payment, "Historical top-up receipts");
  blocked(
    "Historical top-up reconciled. Queueing a new protocol transfer requires live value authority"
  );
});

test("ADM-206 Reconcile the issuer reserve before the supervised listing walk", async () => {
  const file = process.env.GREEN_GOODS_QA_POOL_MANIFEST;
  const hash = process.env.GREEN_GOODS_QA_RESERVE_TX;
  if (!file || !hash || !profile.gardenAddress)
    blocked("Supply the test garden pool manifest and its previous reserve-funding receipt");
  if (!isHash(hash)) throw new Error("Invalid reserve receipt hash");
  const pin = JSON.parse(readFileSync(file, "utf8")) as {
    chainId: number;
    testOnly: boolean;
    garden: Address;
    safe: Address;
    contracts: { component: string; address: Address }[];
  };
  expect(pin.chainId).toBe(gnosis.id);
  expect(pin.testOnly).toBe(true);
  expect(getAddress(pin.garden)).toBe(getAddress(profile.gardenAddress));
  const asset = pin.contracts.find((c) => c.component === "fixture:garden");
  const pool = pin.contracts.find((c) => c.component === "pool");
  if (!asset || !pool) blocked("The manifest names no garden voucher or pool");
  await test.step("Verify one positive reserve transfer from the garden Safe to its Gnosis pool", async () => {
    const receipt = await canonicalReceipt(gnosis, hash);
    const value = transfer(receipt, asset.address, pin.safe, pool.address);
    expect(value).toBeGreaterThan(0n);
    await test.info().attach("Historical reserve receipt", {
      contentType: "application/json",
      body: Buffer.from(
        JSON.stringify({ hash, block: receipt.blockHash, value: value.toString() })
      ),
    });
  });
  blocked(
    "Historical reserve funding reconciled. The catalog also needs a disposable issuer, a Safe proposer and executor, and an independently authorized listing change"
  );
});

test("ADM-067 Match a garden vault withdrawal to its burned shares and asset payment", async ({
  qa,
}) => {
  if (!profile.gardenAddress) blocked("No test garden in the private profile");
  const page = await qa.openSite("/fund");
  const endpoint = await deployedIndexer(page);
  const data = await query<{
    VaultEvent: {
      vaultAddress: Address;
      asset: Address;
      amount: string;
      shares: string;
      actor: Address;
      txHash: Hash;
      id: string;
    }[];
  }>(
    page,
    endpoint,
    `query($g:String!){
      VaultEvent(where:{garden:{_ilike:$g},chainId:{_eq:42161},eventType:{_eq:WITHDRAW}},order_by:{timestamp:desc},limit:1){
        vaultAddress asset amount shares actor txHash id
      }
    }`,
    { g: profile.gardenAddress }
  );
  const row = data.VaultEvent[0];
  if (!row) blocked("No indexed withdrawal for the test garden");
  await test.step("Compare the indexed withdrawal with the mined ERC-4626 and token events", async () => {
    const receipt = await canonicalReceipt(arbitrum, row.txHash);
    const withdrawals = parseEventLogs({
      abi: erc4626Abi,
      eventName: "Withdraw",
      logs: receipt.logs,
    }).filter(
      (l) =>
        getAddress(l.address) === getAddress(row.vaultAddress) &&
        row.id === `${arbitrum.id}-${row.txHash}-${l.logIndex}`
    );
    expect(withdrawals).toHaveLength(1);
    const { assets, shares, sender, receiver, owner } = withdrawals[0].args;
    expect(getAddress(sender)).toBe(getAddress(row.actor));
    expect(assets).toBe(BigInt(row.amount));
    expect(shares).toBe(BigInt(row.shares));
    expect(assets).toBeGreaterThan(0n);
    expect(shares).toBeGreaterThan(0n);
    expect(transfer(receipt, row.vaultAddress, owner, zeroAddress)).toBe(shares);
    expect(transfer(receipt, row.asset, row.vaultAddress, receiver)).toBe(assets);
    await test.info().attach("Historical withdrawal", {
      contentType: "application/json",
      body: Buffer.from(
        JSON.stringify({
          hash: row.txHash,
          block: receipt.blockHash,
          assets: row.amount,
          shares: row.shares,
        })
      ),
    });
  });
  blocked(
    "Historical withdrawal reconciled. A new steward share preview and live redemption require an authorized owner and amount"
  );
});

for (const id of ["ADM-043", "ADM-044"] as const) {
  test(`${id} Reconcile earned G$ received by the ${id === "ADM-043" ? "garden Safe" : "garden contributor"}`, async ({
    qa,
  }) => {
    if (!profile.gardenAddress || profile.chainId !== arbitrum.id)
      blocked("The private Arbitrum garden profile is required");
    const page = await qa.openSite("/fund");
    const endpoint = await deployedIndexer(page);
    const gardenPayment = id === "ADM-043";
    const destination = await query<{ SettlementAccount: { account: Address }[] }>(
      page,
      endpoint,
      `query($g:String!){
      SettlementAccount(where:{chainId:{_eq:42161},garden:{_ilike:$g},accountChainId:{_eq:"42220"},active:{_eq:true}}){account}}`,
      { g: profile.gardenAddress }
    );
    if (!destination.SettlementAccount.length)
      blocked("No active Celo settlement Safe for the test garden");
    expect(destination.SettlementAccount).toHaveLength(1);
    const safe = getAddress(destination.SettlementAccount[0].account);
    const recipient = gardenPayment ? safe : identityAddress("gardener");
    if (!recipient) blocked("The QA contributor receiving identity is missing");
    const criteria = gardenPayment
      ? "kind:{_eq:GARDEN_BENEFICIARY},settlementFlow:{_eq:PROTOCOL_TO_GARDEN}"
      : "kind:{_eq:CONTRIBUTOR_CONSIDERATION},settlementFlow:{_eq:INTERNAL},source:{_ilike:$safe}";
    const record = await query<{
      Disbursement: (Payment & { payoutPlanEntityId: string; disbursementId: string })[];
    }>(
      page,
      endpoint,
      `query($r:String!${gardenPayment ? "" : ",$safe:String!"}){
        Disbursement(where:{chainId:{_eq:42161},state:{_eq:CONFIRMED},${criteria},
          recipient:{_ilike:$r},payoutPlanId:{_gt:"0"},commitmentId:{_gt:"0"}},order_by:{confirmedAt:desc},limit:1){
          payoutPlanEntityId disbursementId commitmentId commandMessageId acknowledgmentMessageId executionKey source recipient token amount
        }}`,
      gardenPayment ? { r: recipient } : { r: recipient, safe }
    );
    const payment = record.Disbursement[0];
    if (!payment)
      blocked(
        `No confirmed earned payout to the QA ${gardenPayment ? "garden Safe" : "contributor"} on the requested settlement flow`
      );
    const plan = await query<{
      CommitmentPayoutPlan: {
        commitmentId: string;
        beneficiaryGarden: Address | null;
        beneficiaryDisbursementId: string | null;
        payerGarden: Address;
        token: Address;
      }[];
    }>(
      page,
      endpoint,
      `query($id:String!){CommitmentPayoutPlan(where:{id:{_eq:$id},finalized:{_eq:true}}){
        commitmentId payerGarden beneficiaryGarden beneficiaryDisbursementId token}}`,
      { id: payment.payoutPlanEntityId }
    );
    expect(plan.CommitmentPayoutPlan).toHaveLength(1);
    const parent = plan.CommitmentPayoutPlan[0];
    expect(parent.commitmentId).toBe(payment.commitmentId);
    const rpc = createPublicClient({ chain: arbitrum, transport: http() });
    expect(await rpc.getChainId()).toBe(arbitrum.id);
    const gdollar = await rpc.readContract({
      address: getAddress(deployment.settlementModule),
      abi: parseAbi(["function gDollarToken() view returns (address)"]),
      functionName: "gDollarToken",
    });
    expect(getAddress(payment.token)).toBe(getAddress(gdollar));
    expect(getAddress(parent.token)).toBe(getAddress(payment.token));
    expect(getAddress(gardenPayment ? parent.beneficiaryGarden! : parent.payerGarden)).toBe(
      getAddress(profile.gardenAddress)
    );
    if (gardenPayment) expect(parent.beneficiaryDisbursementId).toBe(payment.disbursementId);
    else {
      const members = await query<{
        ContributorPayout: { recipient: string; amount: string; contributor: string }[];
      }>(
        page,
        endpoint,
        `query($id:String!,$dis: numeric!){ContributorPayout(where:{payoutPlanEntityId:{_eq:$id},disbursementId:{_eq:$dis}}){recipient amount contributor}}`,
        { id: payment.payoutPlanEntityId, dis: payment.disbursementId }
      );
      expect(members.ContributorPayout).toHaveLength(1);
      const member = members.ContributorPayout[0];
      expect(getAddress(member.contributor)).toBe(getAddress(recipient));
      expect(getAddress(member.recipient)).toBe(getAddress(recipient));
      expect(member.amount).toBe(payment.amount);
    }
    await reconcilePayment(page, endpoint, payment, "Historical earned payout receipts");
    blocked(
      "The earned payout receipts reconcile. A new steward settlement and independent recipient check remain supervised"
    );
  });
}
