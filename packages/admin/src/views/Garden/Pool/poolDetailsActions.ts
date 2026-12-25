import type { SheetActionsProps } from "@green-goods/shared/components/Dialog/SheetActions";
import type { GoodDollarPriceReader } from "@green-goods/shared/hooks/blockchain/useGoodDollarPrice";
import type { PoolConsoleModel } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import { goodDollarWeiToUsdCents } from "@green-goods/shared/modules/wallet/good-dollar-price";
import type { IntlShape } from "react-intl";
import { formatGdollar } from "./poolFundingPresentation";
import { formatGoodDollarsCompact, formatUsdSummary } from "./poolPresentation";

function formatPoolDetailsAmount(
  wei: bigint | null | undefined,
  priceState: GoodDollarPriceReader["state"],
  locale: string
): string {
  if (wei === null || wei === undefined) return formatGdollar(null, locale);
  if (priceState.status === "ready") {
    const usd = formatUsdSummary(goodDollarWeiToUsdCents(wei, priceState.price), locale);
    return `${usd} (${formatGoodDollarsCompact(wei, locale)} G$)`;
  }
  return formatGdollar(wei, locale);
}

export function buildPoolFundingFacts(params: {
  available: bigint | null | undefined;
  balance: bigint | null | undefined;
  committed: bigint | null | undefined;
  settlementReady: boolean;
  derivedUnavailable: boolean;
  priceState: GoodDollarPriceReader["state"];
  intl: IntlShape;
}): Array<{ id: string; label: string; value: string }> {
  const { available, balance, committed, settlementReady, derivedUnavailable, priceState, intl } =
    params;
  const { formatMessage, locale } = intl;
  const amount = (wei: bigint | null | undefined) =>
    formatPoolDetailsAmount(wei, priceState, locale);
  return [
    {
      id: "available",
      label: formatMessage({
        id: "hub.garden.pool.funding.availablePromises",
        defaultMessage: "Available for new promises",
      }),
      value: amount(derivedUnavailable ? null : available),
    },
    {
      id: "inSafe",
      label: formatMessage({ id: "hub.garden.pool.details.inSafe", defaultMessage: "In the Safe" }),
      value: amount(balance),
    },
    {
      id: "committed",
      label: formatMessage({
        id: "hub.garden.pool.details.committed",
        defaultMessage: "Committed",
      }),
      value: amount(derivedUnavailable ? null : committed),
    },
    {
      id: "settlement",
      label: formatMessage({
        id: "hub.garden.pool.details.settlement",
        defaultMessage: "Settlement",
      }),
      value: settlementReady
        ? formatMessage({ id: "hub.garden.pool.status.readyShort", defaultMessage: "Ready" })
        : formatMessage({
            id: "hub.garden.pool.funding.settlementUnavailable",
            defaultMessage: "Settlement unavailable",
          }),
    },
  ];
}

export function buildPoolDetailsActions(params: {
  status: PoolConsoleModel["status"];
  actDisabled: boolean;
  resumeHeld: boolean;
  formatMessage: IntlShape["formatMessage"];
  onEditSettings: () => void;
  onPause: () => void;
  onResume: () => void;
  onCompostPool: () => void;
  onReopenPool: () => void;
}): SheetActionsProps | undefined {
  const {
    status,
    actDisabled,
    resumeHeld,
    formatMessage,
    onEditSettings,
    onPause,
    onResume,
    onCompostPool,
    onReopenPool,
  } = params;
  const editAction = {
    label: formatMessage({ id: "hub.garden.pool.act.editPool", defaultMessage: "Edit Pool" }),
    onClick: onEditSettings,
    disabled: actDisabled,
  };
  if (status === "open") {
    return {
      secondary: [
        {
          label: formatMessage({ id: "hub.garden.pool.act.pause", defaultMessage: "Pause…" }),
          onClick: onPause,
          disabled: actDisabled,
        },
        editAction,
      ],
    };
  }
  if (status === "paused") {
    return {
      primary: {
        label: formatMessage({
          id: "hub.garden.pool.act.resume",
          defaultMessage: "Resume Pool",
        }),
        onClick: onResume,
        disabled: actDisabled || resumeHeld,
      },
      secondary: editAction,
    };
  }
  if (status === "ready") return { secondary: editAction };
  if (status === "closed") {
    return {
      secondary: {
        label: formatMessage({
          id: "hub.garden.pool.act.compostPool",
          defaultMessage: "Archive Pool…",
        }),
        onClick: onCompostPool,
        disabled: actDisabled,
      },
    };
  }
  if (status === "composted") {
    return {
      primary: {
        label: formatMessage({
          id: "hub.garden.pool.act.reopenPool",
          defaultMessage: "Reopen Pool…",
        }),
        onClick: onReopenPool,
        disabled: actDisabled,
      },
    };
  }
  return undefined;
}
