import assert from "node:assert/strict";
import { cosmoId } from "../src/handlers/cosmo-local-projections";
import { projectStandingApproval } from "../src/handlers/voucher-standing-approvals";
import { createTestIndexer } from "./v3";
import {
  CORE,
  ESCROW,
  HOLDER,
  ISSUER,
  SETUP,
  SOURCE,
  TOKEN,
  event,
  hash,
} from "./voucherServiceFixtures";

const TEMPLATE = hash(40);
const approvalId = cosmoId(100, ESCROW, TEMPLATE);
const useId = cosmoId(100, ESCROW, SETUP);

function template() {
  return {
    sourceChainId: 42161n,
    sourceModule: SOURCE,
    coreModule: CORE,
    providerGarden: ISSUER,
    issuer: ISSUER,
    token: TOKEN,
    voucherUnits: 10_000_000n,
    serviceUnits: 1n,
    unitLabelHash: hash(9),
    serviceTermsRef: hash(10),
    remedyTermsRef: hash(11),
    remedyPolicy: 1n,
  };
}

const set = (block = 1, capacity = 12n) =>
  event(
    "StandingApprovalSet",
    {
      templateId: TEMPLATE,
      issuer: ISSUER,
      token: TOKEN,
      capacity,
      perBuyerLimit: 2n,
      expiresAt: 1_800_000_000n,
      template: template(),
    },
    block
  );
const use = (name: string, used: bigint, buyerUsed: bigint, block: number) =>
  event(name, { templateId: TEMPLATE, buyer: HOLDER, used, buyerUsed }, block);

describe("voucher standing approvals", () => {
  it("reads capacity, use and an abort's return from the escrow events", async () => {
    const db = createTestIndexer();
    await projectStandingApproval(set(), db);
    let approval = await db.VoucherStandingApproval.get(approvalId);
    assert.equal(approval?.capacity, 12n);
    assert.equal(approval?.perBuyerLimit, 2n);
    assert.equal(approval?.used, 0n);
    assert.equal(approval?.voucherUnits, 10_000_000n);
    assert.equal(approval?.providerGarden, ISSUER);
    assert.equal(approval?.setSeen, true);

    await projectStandingApproval(use("StandingApprovalUsed", 1n, 1n, 2), db);
    assert.equal((await db.VoucherStandingApproval.get(approvalId))?.used, 1n);
    let hold = await db.VoucherStandingApprovalUse.get(useId);
    assert.equal(hold?.returned, false);
    assert.equal(hold?.buyer, HOLDER);
    assert.equal(hold?.usedBlockNumber, 2n);

    await projectStandingApproval(use("StandingApprovalReturned", 0n, 0n, 3), db);
    approval = await db.VoucherStandingApproval.get(approvalId);
    assert.equal(approval?.used, 0n);
    hold = await db.VoucherStandingApprovalUse.get(useId);
    assert.equal(hold?.returned, true);
    assert.equal(hold?.usedBlockNumber, 2n, "the original hold keeps its block");
    assert.equal(hold?.returnedBlockNumber, 3n);
  });

  it("marks a revocation and lifts it when the issuer sets the approval again", async () => {
    const db = createTestIndexer();
    await projectStandingApproval(set(), db);
    await projectStandingApproval(use("StandingApprovalUsed", 1n, 1n, 2), db);
    await projectStandingApproval(
      event("StandingApprovalRevoked", { templateId: TEMPLATE, issuer: ISSUER }, 3),
      db
    );
    assert.equal((await db.VoucherStandingApproval.get(approvalId))?.revoked, true);
    await projectStandingApproval(set(4, 20n), db);
    const approval = await db.VoucherStandingApproval.get(approvalId);
    assert.equal(approval?.revoked, false);
    assert.equal(approval?.capacity, 20n);
    assert.equal(approval?.used, 1n, "setting again keeps bookings already counted");
  });
  it("keeps a use seen before its approval, and fills the template in when the approval arrives", async () => {
    const db = createTestIndexer();
    await projectStandingApproval(use("StandingApprovalUsed", 1n, 1n, 2), db);
    let approval = await db.VoucherStandingApproval.get(approvalId);
    assert.equal(approval?.used, 1n);
    assert.equal(approval?.setSeen, false);
    assert.equal(approval?.voucherUnits, undefined);
    await projectStandingApproval(set(3), db);
    approval = await db.VoucherStandingApproval.get(approvalId);
    assert.equal(approval?.setSeen, true);
    assert.equal(approval?.voucherUnits, 10_000_000n);
    assert.equal(approval?.used, 1n, "the approval's arrival keeps the use already counted");
  });

  it("keeps the same template on two chains or escrows apart", async () => {
    const db = createTestIndexer();
    await projectStandingApproval(set(), db);
    const other = { ...set(), chainId: 42161 };
    await projectStandingApproval(other, db);
    assert.ok(await db.VoucherStandingApproval.get(approvalId));
    assert.ok(await db.VoucherStandingApproval.get(cosmoId(42161, ESCROW, TEMPLATE)));
    await projectStandingApproval(use("StandingApprovalUsed", 1n, 1n, 2), db);
    assert.equal(
      (await db.VoucherStandingApproval.get(cosmoId(42161, ESCROW, TEMPLATE)))?.used,
      0n
    );
  });
});
