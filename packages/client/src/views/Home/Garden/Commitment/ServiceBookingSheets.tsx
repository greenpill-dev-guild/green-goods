import {
  type ServiceAccessSnapshot,
  useVoucherVisitReport,
} from "@green-goods/shared/commitment-pooling";
import { useIntl } from "react-intl";
import { type ServiceExchangeQuote, ServiceExchangeSheet } from "./ServiceExchangeSheet";
import { exchangeAvailable, exchangeStateFromPilot } from "./serviceExchange";
import { type ServiceRedeemOutcome, ServiceRedeemSheet } from "./ServiceRedeemSheet";
import { ServiceSplitSheet } from "./ServiceSplitSheet";
import type { ServiceBookingView, ServiceSplit } from "./serviceBookingTypes";

export type ServiceSheet = "redeem" | "split" | "exchange" | null;

export interface ServiceBookingSheetsProps {
  booking: ServiceBookingView;
  snapshot: ServiceAccessSnapshot;
  /** The promise's title, under the split sheet's own. */
  heading: string;
  sheet: ServiceSheet;
  onClose: () => void;
  redeem: {
    reviewed: { revision: bigint; units: bigint } | null;
    outcome: ServiceRedeemOutcome;
    held: bigint | null;
    onAgree: () => void;
    onDeposit: () => void;
    onCheck: () => void;
  };
  /** Confirm Your Visit also confirms the promise was kept, after the split and its transfer. */
  confirms: boolean;
  onApproveSplit: (split: ServiceSplit) => void;
  onReport: (() => void) | null;
  exchange: {
    available?: boolean;
    quote: ServiceExchangeQuote | null;
    reviewing: boolean;
    onOpen: () => void;
    onReview: () => void;
    onExchange: () => void;
    onCheck: () => void;
    onRequote: () => void;
    /** What a short pool can still exchange, and the act that quotes it. */
    smaller: bigint | null;
    onSmaller: (input: bigint) => void;
  };
  isPending: boolean;
}

/** The sheets over a voucher booking's promise page; each act's writes run in the page. */
export function ServiceBookingSheets({
  booking,
  snapshot,
  heading,
  sheet,
  onClose,
  redeem,
  confirms,
  onApproveSplit,
  onReport,
  exchange,
  isPending,
}: ServiceBookingSheetsProps) {
  const intl = useIntl();
  // A hub day's report starts Confirm Your Visit (PRD-1670); it is read once the split is the member's.
  const {
    report: visitReport,
    isLoading: reportLoading,
    unreadable: reportUnreadable,
    retry: retryReport,
  } = useVoucherVisitReport({
    chainId: snapshot.key.sourceChainId,
    commitmentId: snapshot.key.commitmentId,
    enabled: booking.profile === "hubDay" && booking.split !== null,
  });
  const close = (open: boolean) => {
    if (!open) onClose();
  };
  const smaller = exchange.smaller;
  const agreeDeadline =
    snapshot.sourceTimestamp !== null
      ? intl.formatDate(Number(snapshot.sourceTimestamp + 7n * 86_400n) * 1000, {
          month: "short",
          day: "numeric",
        })
      : null;
  return (
    <>
      <ServiceRedeemSheet
        open={sheet === "redeem"}
        onOpenChange={close}
        view={booking}
        reviewed={redeem.reviewed}
        agreeDeadline={agreeDeadline}
        outcome={redeem.outcome}
        held={redeem.held}
        isPending={isPending}
        onAgree={redeem.onAgree}
        onDeposit={redeem.onDeposit}
        onCheck={redeem.onCheck}
        onExchange={exchange.onOpen}
        canExchange={exchange.available ?? exchangeAvailable(snapshot)}
      />
      <ServiceSplitSheet
        open={sheet === "split"}
        onOpenChange={close}
        view={booking}
        title={heading}
        confirms={confirms}
        isPending={isPending}
        onApprove={onApproveSplit}
        report={visitReport}
        reportRead={{ loading: reportLoading, unreadable: reportUnreadable, retry: retryReport }}
        onReport={onReport}
      />
      {exchange.quote ? (
        <ServiceExchangeSheet
          open={sheet === "exchange"}
          onOpenChange={close}
          quote={exchange.quote}
          state={exchangeStateFromPilot(snapshot, exchange.reviewing)}
          isPending={isPending}
          onReview={exchange.onReview}
          onExchange={exchange.onExchange}
          onCheck={exchange.onCheck}
          onRequote={exchange.onRequote}
          onSmaller={smaller !== null ? () => exchange.onSmaller(smaller) : null}
          onBack={onClose}
        />
      ) : null}
    </>
  );
}
