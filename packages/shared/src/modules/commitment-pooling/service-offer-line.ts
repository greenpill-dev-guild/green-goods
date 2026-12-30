/**
 * A service offer on a garden's list of promises (PRD-1299, surface 5): what a booking takes,
 * what booking takes first, and who promises delivery, for the shared commitment row's detail
 * line (DL-110).
 *
 * A garden's voucher offer and a member's own service read alike: the issuer's name says who
 * delivers, a garden or a person. Anything the reads cannot establish leaves the row an ordinary
 * offer, never an error: a promise with no voucher route, an issuer the reader's wallet does not
 * name, holdings or token precision that could not be read. Until the deployment is adopted the
 * live reads answer "unavailable", so every row reads as an ordinary offer.
 *
 * @module modules/commitment-pooling/service-offer-line
 */

import { compareAddresses } from "../../utils/blockchain/address";
import type { ServiceAccessSnapshot } from "./service-access-types";
import type {
  VoucherIssuer,
  VoucherIssuerStanding,
  VoucherWalletSnapshot,
} from "./service-access-wallet-types";

export interface ServiceOfferLine {
  /** The issuer's name from its reviewed metadata: who promises delivery. */
  promisedBy: string;
  /** The issuer's gender, for a language whose voucher phrase agrees with it. */
  gender: VoucherIssuer["gender"];
  /** What one booking takes, in the issuer's vouchers: the price a row names first. */
  takes: { units: bigint; decimals: number };
  /**
   * What booking takes first: the reader holds enough of the issuer's vouchers, or exchanges for
   * them. A paused issuer takes no new bookings, whatever the reader holds; a delisted issuer's
   * vouchers can't be exchanged for, though a holder still books with theirs.
   */
  booking:
    | { kind: "hold"; held: bigint; decimals: number }
    | { kind: "exchange" }
    | { kind: "paused" }
    | { kind: "delisted" }
    | { kind: "setup" };
}

/** One account can issue several vouchers: an issuer's token is its account, chain and token. */
const sameIssuerToken = (left: VoucherIssuer, right: VoucherIssuer) =>
  compareAddresses(left.account, right.account) &&
  left.asset.chainId === right.asset.chainId &&
  compareAddresses(left.asset.token, right.asset.token);

function offerBooking(
  standing: VoucherIssuerStanding,
  held: bigint,
  units: bigint,
  decimals: number
): ServiceOfferLine["booking"] | null {
  if (standing.bookings === "paused") return { kind: "paused" };
  if (held > 0n && held >= units) return { kind: "hold", held, decimals };
  if (standing.exchange === "unavailable") return null;
  return standing.exchange === "listed" ? { kind: "exchange" } : { kind: standing.exchange };
}

export function serviceOfferLine(
  snapshot: Pick<ServiceAccessSnapshot, "mode" | "offer"> | null | undefined,
  wallet: Pick<VoucherWalletSnapshot, "evidence" | "issuers" | "holdings"> | null | undefined
): ServiceOfferLine | null {
  const voucher = snapshot?.mode === "voucher" ? snapshot.offer?.voucher : null;
  if (!voucher || !wallet || wallet.evidence === "unavailable") return null;
  const issuer = wallet.issuers.find(
    (each) =>
      compareAddresses(each.account, voucher.issuer) &&
      compareAddresses(each.asset.token, voucher.asset.token)
  );
  const decimals = voucher.asset.decimals ?? issuer?.asset.decimals ?? null;
  if (!issuer || decimals === null) return null;
  const held =
    wallet.holdings.find((holding) => sameIssuerToken(holding.issuer, issuer))?.available ?? 0n;
  const booking = offerBooking(issuer.standing, held, voucher.units, decimals);
  if (!booking) return null;
  return {
    promisedBy: issuer.name,
    gender: issuer.gender,
    takes: { units: voucher.units, decimals },
    booking,
  };
}
