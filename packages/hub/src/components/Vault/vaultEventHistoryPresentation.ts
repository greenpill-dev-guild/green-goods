import type { VaultEvent, VaultEventType } from "@green-goods/shared/types/vaults";
import {
  formatTokenAmount,
  getVaultAssetDecimals,
  getVaultAssetSymbol,
} from "@green-goods/shared/utils/blockchain/vaults";
import { formatDateTime, normalizeTimestamp } from "@green-goods/shared/utils/time";
import type { IntlShape } from "react-intl";

const EVENT_TYPE_I18N: Record<VaultEventType, string> = {
  DEPOSIT: "app.treasury.eventType.DEPOSIT",
  WITHDRAW: "app.treasury.eventType.WITHDRAW",
  HARVEST: "app.treasury.eventType.HARVEST",
  EMERGENCY_PAUSED: "app.treasury.eventType.EMERGENCY_PAUSED",
};

export function vaultEventKindLabel(
  eventType: VaultEventType | string,
  formatMessage: IntlShape["formatMessage"]
): string {
  const key = EVENT_TYPE_I18N[eventType as VaultEventType];
  return key ? formatMessage({ id: key }) : eventType;
}

/**
 * Signed token amount with its asset symbol for Endowment History rows.
 * Returns null when the event carries no amount (for example Emergency Paused)
 * so callers render an explicit N/A marker instead of zero.
 */
export function formatVaultEventSignedAmount(
  event: Pick<VaultEvent, "eventType" | "amount" | "asset" | "chainId">,
  locale?: string
): string | null {
  if (event.amount === null) return null;
  const absolute = event.amount < 0n ? -event.amount : event.amount;
  const decimals = getVaultAssetDecimals(event.asset, event.chainId);
  const symbol = getVaultAssetSymbol(event.asset, event.chainId);
  const formatted = formatTokenAmount(absolute, decimals, 4, locale);
  const sign =
    absolute === 0n
      ? ""
      : event.eventType === "WITHDRAW"
        ? "-"
        : event.eventType === "DEPOSIT" || event.eventType === "HARVEST"
          ? "+"
          : "";
  return `${sign}${formatted} ${symbol}`;
}

/**
 * Leading label for a compact phone row. Events with a signed amount already
 * carry their asset symbol on the right; events without an amount (such as
 * Paused) keep the asset on the left so the row still says which vault changed.
 */
export function vaultEventPhoneHeadline(
  kindLabel: string,
  assetSymbol: string,
  hasAmount: boolean
): string {
  return hasAmount ? kindLabel : `${kindLabel} · ${assetSymbol}`;
}

export interface VaultEventWhen {
  label: string;
  dateTime?: string;
  title?: string;
}

export function formatVaultEventWhen(
  timestamp: number,
  locale: string,
  formatEventTime: (timestamp: number) => string | undefined
): VaultEventWhen {
  const ms = normalizeTimestamp(timestamp);
  const date = timestamp && !Number.isNaN(ms) ? new Date(ms) : null;
  const validDate = date && !Number.isNaN(date.getTime()) ? date : null;
  const label = formatEventTime(timestamp) ?? formatDateTime(timestamp, { locale });
  if (!validDate) return { label };
  return {
    label,
    dateTime: validDate.toISOString(),
    title: new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(validDate),
  };
}
