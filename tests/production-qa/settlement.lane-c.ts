import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import {
  createPublicClient,
  erc20Abi,
  erc4626Abi,
  zeroAddress,
  encodeEventTopics,
  type Abi,
  TransactionReceiptNotFoundError,
  getAddress,
  http,
  isHash,
  parseEventLogs,
  type Address,
  type Chain,
  type Hash,
} from "viem";
import { arbitrum, celo, gnosis } from "viem/chains";
import settlementAbi from "../../packages/contracts/abis/ISettlementModule.json";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { blocked, expect, profile, test } from "./qa-test";

test.use({ identity: "visitor" });

async function canonicalReceipt(chain: Chain, hash: Hash) {
  // Historic Arbitrum receipts require an archive reader. The default sequencer
  // endpoint can return a legacy receipt decoding error for these blocks.
  const readers =
    chain.id === arbitrum.id
      ? ["https://arbitrum.drpc.org"]
      : chain.id === celo.id
        ? ["https://celo-rpc.publicnode.com", ...chain.rpcUrls.default.http]
        : chain.rpcUrls.default.http;
  for (const url of readers) {
    const client = createPublicClient({ chain, transport: http(url) });
    expect(await client.getChainId()).toBe(chain.id);
    const receipt = await client.getTransactionReceipt({ hash }).catch((error) => {
      if (error instanceof TransactionReceiptNotFoundError) return null;
      throw error;
    });
    if (!receipt) continue;
    const block = await client.getBlock({ blockNumber: receipt.blockNumber });
    expect(receipt.transactionHash).toBe(hash);
    expect(receipt.status).toBe("success");
    expect(receipt.blockHash).toBe(block.hash);
    expect(block.transactions).toContain(hash);
    return receipt;
  }
  return blocked(
    `The configured ${chain.name} readers have no receipt for the indexed transaction`
  );
}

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

async function deployedIndexer(page: Page) {
  const endpoint = () =>
    page.evaluate(
      () =>
        performance
          .getEntriesByType("resource")
          .map((r) => new URL(r.name))
          .find(
            (u) =>
              u.protocol === "https:" &&
              u.hostname === "indexer.hyperindex.xyz" &&
              u.pathname.endsWith("/v1/graphql")
          )?.href
    );
  await expect
    .poll(endpoint, { message: "the deployed website's indexer", timeout: 30_000 })
    .toBeTruthy();
  return (await endpoint())!;
}

async function query<T>(
  page: Page,
  endpoint: string,
  document: string,
  variables: Record<string, string>
): Promise<T> {
  const response = await page.request.post(endpoint, { data: { query: document, variables } });
  expect(response.ok()).toBe(true);
  const result = await response.json();
  expect(result.errors).toBeUndefined();
  return result.data;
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
    await test.info().attach("Historical top-up receipts", {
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
