import EscrowABI from "@green-goods/contracts/abis/GnosisVoucherEscrow.json";
import { type Abi, decodeFunctionData, type Hex, keccak256, toBytes } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceVoucherAuthorization } from "../modules/commitment-pooling/service-access-voucher-types";
import type { VoucherAsk } from "../modules/commitment-pooling/voucher-console";
import {
  parseStandingApproval,
  prepareStandingApprovalSafeFile,
  readVoucherStandingApproval,
  standingApprovalCovers,
  validStandingApprovalTerms,
  voucherOfferTemplate,
  voucherOfferTemplateId,
} from "../modules/commitment-pooling/voucher-standing-approval";
import type { Address } from "../types/domain";

const ESCROW = "0x742c8935d314363e8c16df5b0791525109fb9387" as Address;
const SAFE = "0x1b9ac97ea62f69521a14cbe6f45eb24ad6612c19" as Address;
const GARDEN = "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address;
const NOW = 1_800_000_000;

const authorization: ServiceVoucherAuthorization = {
  version: 2,
  sourceChainId: 42161,
  sourceModule: "0x0000000000000000000000000000000000006000",
  coreModule: "0x0000000000000000000000000000000000007000",
  commitmentId: 7n,
  termsRevision: 3n,
  termsHash: `0x${"11".repeat(32)}`,
  claimHash: `0x${"22".repeat(32)}`,
  requestNonce: 1n,
  buyer: "0x0000000000000000000000000000000000004000",
  holder: "0x0000000000000000000000000000000000005000",
  buyerGarden: "0x0000000000000000000000000000000000008000",
  providerGarden: "0x0000000000000000000000000000000000009000",
  destinationChainId: 100,
  destinationEscrow: ESCROW,
  issuer: "0x0000000000000000000000000000000000003000",
  token: "0x000000000000000000000000000000000000e001",
  voucherUnits: 100n,
  serviceUnits: 10n,
  unitLabelHash: keccak256(toBytes("fictional lessons")),
  serviceTermsRef: keccak256(toBytes("fictional ten lesson terms")),
  remedyTermsRef: keccak256(toBytes("fictional mutual return")),
  acceptanceDeadline: 200n,
  remedyPolicy: 1,
};

const read = vi.fn();
const booking = vi.fn();
vi.mock("../modules/commitment-pooling/voucher-console-live-context", async (actual) => ({
  ...(await actual<typeof import("../modules/commitment-pooling/voucher-console-live-context")>()),
  context: async () => ({
    route: { destination: { address: ESCROW } },
    chain: { read },
    booking,
  }),
  issuerFor: () => ({
    kind: "collective",
    name: "Green Goods",
    safe: SAFE,
    decimals: 6,
    chainId: 100,
  }),
}));

const ask = {
  commitmentId: 7n,
  buyer: authorization.buyer,
  issuer: {
    kind: "collective",
    name: "Green Goods",
    safe: SAFE,
    decimals: 6,
    chainId: 100,
    execution: "safe-file",
  },
  current: { termsHash: authorization.termsHash, revision: 3n },
  setup: { setupId: `0x${"33".repeat(32)}` as Hex },
} as unknown as VoucherAsk;

beforeEach(() => {
  read.mockReset();
  booking.mockReset();
  booking.mockResolvedValue({
    snapshot: { offer: { termsHash: authorization.termsHash, revision: 3n } },
    setup: { authorization },
  });
});

describe("voucher standing approval (PRD-1598)", () => {
  it("derives the escrow's offer template id from the booking-independent fields", () => {
    // The same vector is pinned in VoucherStandingApproval.t.sol.
    expect(voucherOfferTemplateId(voucherOfferTemplate(authorization))).toBe(
      "0xbf485999dcb4d3d9444e63fa4919d2701a4ab0ec3aa044bc1aae4e6c6577631d"
    );
    const otherBooking = { ...authorization, commitmentId: 8n, buyer: authorization.holder };
    expect(voucherOfferTemplateId(voucherOfferTemplate(otherBooking))).toBe(
      voucherOfferTemplateId(voucherOfferTemplate(authorization))
    );
  });

  it("reads used and remaining capacity and this member's share", async () => {
    read.mockResolvedValue([
      {
        issuer: SAFE,
        capacity: 12n,
        used: 9n,
        perBuyerLimit: 2n,
        expiresAt: BigInt(NOW + 60),
        revoked: false,
      },
      1n,
    ]);
    const approval = await readVoucherStandingApproval({ chainId: 42161, garden: GARDEN }, ask);
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        chainId: 100,
        address: ESCROW,
        functionName: "getStandingApproval",
      })
    );
    expect(approval).toMatchObject({
      exists: true,
      capacity: 12,
      used: 9,
      remaining: 3,
      buyerUsed: 1,
    });
    expect(standingApprovalCovers(approval, NOW)).toBe(true);
    expect(standingApprovalCovers({ ...approval, buyerUsed: 2 }, NOW)).toBe(false);
    expect(standingApprovalCovers({ ...approval, remaining: 0 }, NOW)).toBe(false);
    expect(standingApprovalCovers({ ...approval, revoked: true }, NOW)).toBe(false);
    expect(standingApprovalCovers(approval, NOW + 60)).toBe(false);
  });

  it("treats an unset approval as covering nothing", () => {
    const approval = parseStandingApproval(`0x${"00".repeat(32)}`, [
      ["0x0000000000000000000000000000000000000000", 0n, 0n, 0n, 0n, false],
      0n,
    ]);
    expect(approval.exists).toBe(false);
    expect(standingApprovalCovers(approval, NOW)).toBe(false);
  });

  it("exports the issuer Safe's setStandingApproval for the offer, and refuses bad terms", async () => {
    const terms = { capacity: 12, perBuyerLimit: 2, expiresAt: NOW + 30 * 86_400 };
    const file = await prepareStandingApprovalSafeFile(
      { chainId: 42161, garden: GARDEN },
      ask,
      terms,
      { now: NOW }
    );
    expect(file).toMatchObject({
      chainId: "100",
      meta: { createdFromSafeAddress: SAFE },
      transactions: [{ to: ESCROW, value: "0" }],
    });
    const decoded = decodeFunctionData({ abi: EscrowABI as Abi, data: file.transactions[0]!.data });
    expect(decoded.functionName).toBe("setStandingApproval");
    expect(decoded.args).toEqual([
      voucherOfferTemplate(authorization),
      12n,
      2n,
      BigInt(terms.expiresAt),
    ]);
    expect(validStandingApprovalTerms({ ...terms, perBuyerLimit: 13 }, NOW)).toBe(false);
    expect(validStandingApprovalTerms({ ...terms, expiresAt: NOW }, NOW)).toBe(false);
    await expect(
      prepareStandingApprovalSafeFile(
        { chainId: 42161, garden: GARDEN },
        ask,
        { ...terms, capacity: 0 },
        { now: NOW }
      )
    ).rejects.toThrow("Invalid standing approval terms");
  });

  it("refuses a Safe file once the offer's terms moved", async () => {
    booking.mockResolvedValue({
      snapshot: { offer: { termsHash: `0x${"99".repeat(32)}`, revision: 4n } },
      setup: { authorization },
    });
    await expect(
      prepareStandingApprovalSafeFile(
        { chainId: 42161, garden: GARDEN },
        ask,
        { capacity: 12, perBuyerLimit: 2, expiresAt: NOW + 60 },
        { now: NOW }
      )
    ).rejects.toThrow("offer terms changed");
  });
});
