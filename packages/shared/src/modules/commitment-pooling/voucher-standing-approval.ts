import EscrowABI from "@green-goods/contracts/abis/GnosisVoucherEscrow.json";
import {
  type Abi,
  type Hex,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  toBytes,
} from "viem";
import type { Address } from "../../types/domain";
import { compareAddresses, ZERO_ADDRESS } from "../../utils/blockchain/address";
import type { ServiceVoucherAuthorization } from "./service-access-voucher-types";
import { serviceTuple, serviceUint } from "./service-access-chain-values";
import type { VoucherSafeFile } from "./voucher-console-live";
import { context, issuerFor, type Dependencies } from "./voucher-console-live-context";
import type { VoucherAsk } from "./voucher-console";

/**
 * An issuer's standing approval of one voucher offer on the Gnosis escrow (PRD-1598): bookings of the
 * offer's template deposit without a per-booking approval, up to a booking capacity, a per-member
 * limit and an expiry. Capacity counts bookings; the template fixes each booking's vouchers.
 */

/** `VoucherEscrowLib.TEMPLATE_DOMAIN`. */
const TEMPLATE_DOMAIN = keccak256(toBytes("GREEN_GOODS_VOUCHER_OFFER_TEMPLATE_V1"));
const TEMPLATE_COMPONENTS = [
  { name: "sourceChainId", type: "uint256" },
  { name: "sourceModule", type: "address" },
  { name: "coreModule", type: "address" },
  { name: "providerGarden", type: "address" },
  { name: "issuer", type: "address" },
  { name: "token", type: "address" },
  { name: "voucherUnits", type: "uint256" },
  { name: "serviceUnits", type: "uint256" },
  { name: "unitLabelHash", type: "bytes32" },
  { name: "serviceTermsRef", type: "bytes32" },
  { name: "remedyTermsRef", type: "bytes32" },
  { name: "remedyPolicy", type: "uint8" },
] as const;

/** The booking-independent fields of a setup authorization: what one standing approval covers. */
export interface VoucherOfferTemplate {
  sourceChainId: bigint;
  sourceModule: Address;
  coreModule: Address;
  providerGarden: Address;
  issuer: Address;
  token: Address;
  voucherUnits: bigint;
  serviceUnits: bigint;
  unitLabelHash: Hex;
  serviceTermsRef: Hex;
  remedyTermsRef: Hex;
  remedyPolicy: number;
}

export function voucherOfferTemplate(a: ServiceVoucherAuthorization): VoucherOfferTemplate {
  return {
    sourceChainId: BigInt(a.sourceChainId),
    sourceModule: a.sourceModule,
    coreModule: a.coreModule,
    providerGarden: a.providerGarden,
    issuer: a.issuer,
    token: a.token,
    voucherUnits: a.voucherUnits,
    serviceUnits: a.serviceUnits,
    unitLabelHash: a.unitLabelHash,
    serviceTermsRef: a.serviceTermsRef,
    remedyTermsRef: a.remedyTermsRef,
    remedyPolicy: a.remedyPolicy,
  };
}

/** `VoucherEscrowLib.templateId`: keccak256(abi.encode(TEMPLATE_DOMAIN, template)). */
export function voucherOfferTemplateId(template: VoucherOfferTemplate): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "tuple", components: TEMPLATE_COMPONENTS }],
      [TEMPLATE_DOMAIN, template]
    )
  );
}

/** The escrow's standing approval for an offer, as read on Gnosis. */
export interface VoucherStandingApproval {
  templateId: Hex;
  /** False until the issuer has set an approval for this offer. */
  exists: boolean;
  capacity: number;
  used: number;
  remaining: number;
  perBuyerLimit: number;
  /** This member's bookings within it. */
  buyerUsed: number;
  /** Seconds since the epoch, Gnosis time. */
  expiresAt: number;
  revoked: boolean;
}

/** Whether a booking by this member would deposit without a per-booking approval at `now`. */
export function standingApprovalCovers(approval: VoucherStandingApproval | null, now: number) {
  return (
    approval !== null &&
    approval.exists &&
    !approval.revoked &&
    now < approval.expiresAt &&
    approval.remaining > 0 &&
    approval.buyerUsed < approval.perBuyerLimit
  );
}

export function parseStandingApproval(templateId: Hex, value: unknown): VoucherStandingApproval {
  const [approval, buyerUsed] = value as readonly [unknown, bigint];
  const fields = serviceTuple(approval, [
    "issuer",
    "capacity",
    "used",
    "perBuyerLimit",
    "expiresAt",
    "revoked",
  ]);
  const capacity = Number(serviceUint(fields.capacity as bigint));
  const used = Number(serviceUint(fields.used as bigint));
  return {
    templateId,
    exists: (fields.issuer as string).toLowerCase() !== ZERO_ADDRESS,
    capacity,
    used,
    remaining: Math.max(capacity - used, 0),
    perBuyerLimit: Number(serviceUint(fields.perBuyerLimit as bigint)),
    buyerUsed: Number(serviceUint(buyerUsed)),
    expiresAt: Number(serviceUint(fields.expiresAt as bigint)),
    revoked: fields.revoked === true,
  };
}

/** The standing approval covering this ask's offer, read fresh from the escrow. */
export async function readVoucherStandingApproval(
  input: { chainId: number; garden: Address },
  ask: VoucherAsk,
  deps: Dependencies = {}
): Promise<VoucherStandingApproval> {
  const ctx = await context(input, deps);
  if (!ctx) throw new Error("Voucher route unavailable");
  const { setup } = await ctx.booking(ask.commitmentId, ask.buyer);
  const templateId = voucherOfferTemplateId(voucherOfferTemplate(setup.authorization));
  const value = await ctx.chain.read({
    chainId: 100,
    address: ctx.route.destination.address,
    abi: EscrowABI as Abi,
    functionName: "getStandingApproval",
    args: [templateId, setup.authorization.buyer],
  });
  return parseStandingApproval(templateId, value);
}

/** What the issuer approves for an offer: bookings in all, per member, and until when. */
export interface StandingApprovalTerms {
  capacity: number;
  perBuyerLimit: number;
  /** Seconds since the epoch. */
  expiresAt: number;
}

export function validStandingApprovalTerms(terms: StandingApprovalTerms, now: number): boolean {
  const whole = (n: number) => Number.isSafeInteger(n) && n > 0;
  return (
    whole(terms.capacity) &&
    whole(terms.perBuyerLimit) &&
    terms.perBuyerLimit <= terms.capacity &&
    whole(terms.expiresAt) &&
    terms.expiresAt > now
  );
}

/**
 * The issuer Safe's `setStandingApproval` for this ask's offer, re-read before export. Setting it
 * again replaces capacity, limit and expiry; bookings already counted stay counted.
 */
export async function prepareStandingApprovalSafeFile(
  input: { chainId: number; garden: Address },
  ask: VoucherAsk,
  terms: StandingApprovalTerms,
  deps: Dependencies = {}
): Promise<VoucherSafeFile> {
  const now = deps.now ?? Math.floor(Date.now() / 1_000);
  if (!validStandingApprovalTerms(terms, now)) throw new Error("Invalid standing approval terms");
  if (ask.issuer.kind !== "collective") throw new Error("Member issuers do not use Safe files");
  const ctx = await context(input, deps);
  if (!ctx) throw new Error("Voucher route unavailable");
  const { snapshot, setup } = await ctx.booking(ask.commitmentId, ask.buyer);
  const issuer = issuerFor(ctx.route, setup);
  const a = setup.authorization;
  if (
    !compareAddresses(issuer.safe, ask.issuer.safe) ||
    issuer.chainId !== ask.issuer.chainId ||
    snapshot.offer?.termsHash !== ask.current.termsHash ||
    snapshot.offer.revision !== ask.current.revision ||
    a.termsHash !== snapshot.offer.termsHash
  )
    throw new Error("Voucher issuer or offer terms changed");
  const template = voucherOfferTemplate(a);
  return {
    version: "1.0",
    chainId: "100",
    createdAt: Date.now(),
    meta: {
      name: "Voucher standing approval",
      createdFromSafeAddress: issuer.safe,
      description: `Review in Safe before execution. Approves up to ${terms.capacity} bookings of this offer, at most ${terms.perBuyerLimit} per member, until ${new Date(terms.expiresAt * 1_000).toISOString()}. Each booking deposits ${a.voucherUnits} voucher units of ${a.token} for ${a.serviceUnits} service units; provider garden ${a.providerGarden}; service terms ${a.serviceTermsRef}; remedy terms ${a.remedyTermsRef}. Offer template ${voucherOfferTemplateId(template)}. No transaction has been submitted.`,
    },
    transactions: [
      {
        to: ctx.route.destination.address,
        value: "0",
        data: encodeFunctionData({
          abi: EscrowABI as Abi,
          functionName: "setStandingApproval",
          args: [
            template,
            BigInt(terms.capacity),
            BigInt(terms.perBuyerLimit),
            BigInt(terms.expiresAt),
          ],
        }),
      },
    ],
  };
}
