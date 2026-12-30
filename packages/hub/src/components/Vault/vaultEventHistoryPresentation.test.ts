import en from "@green-goods/shared/i18n/en.json";
import { createIntl, createIntlCache } from "react-intl";
import { describe, expect, it } from "vitest";
import {
  formatVaultEventSignedAmount,
  formatVaultEventWhen,
  vaultEventKindLabel,
  vaultEventPhoneHeadline,
} from "./vaultEventHistoryPresentation";

const intl = createIntl({ locale: "en-US", messages: en }, createIntlCache());
const DAI_SEPOLIA = "0x68194a729c2450ad26072b3d33adacbcef39d574" as const;
const WETH_SEPOLIA = "0x7b79995e5f793a07bc00c21412e50ecae098e7f9" as const;

describe("vaultEventHistoryPresentation", () => {
  it("signs Deposit and Harvest positive, Withdraw negative, leaves zero unsigned, and returns null for missing amounts", () => {
    expect(
      formatVaultEventSignedAmount(
        {
          eventType: "DEPOSIT",
          amount: 1_000_000_000_000_000_000_000n,
          asset: DAI_SEPOLIA,
          chainId: 11155111,
        },
        "en-US"
      )
    ).toBe("+1,000 DAI");

    expect(
      formatVaultEventSignedAmount(
        {
          eventType: "HARVEST",
          amount: 44_000_000_000_000_000_000n,
          asset: DAI_SEPOLIA,
          chainId: 11155111,
        },
        "en-US"
      )
    ).toBe("+44 DAI");

    expect(
      formatVaultEventSignedAmount(
        {
          eventType: "WITHDRAW",
          amount: 100_000_000_000_000_000n,
          asset: WETH_SEPOLIA,
          chainId: 11155111,
        },
        "en-US"
      )
    ).toBe("-0.1 WETH");

    expect(
      formatVaultEventSignedAmount(
        {
          eventType: "WITHDRAW",
          amount: 0n,
          asset: WETH_SEPOLIA,
          chainId: 11155111,
        },
        "en-US"
      )
    ).toBe("0 WETH");

    expect(
      formatVaultEventSignedAmount(
        {
          eventType: "EMERGENCY_PAUSED",
          amount: null,
          asset: DAI_SEPOLIA,
          chainId: 11155111,
        },
        "en-US"
      )
    ).toBeNull();
  });

  it("localizes known event kinds and keeps the asset on amountless phone headlines", () => {
    expect(vaultEventKindLabel("DEPOSIT", intl.formatMessage)).toBe("Deposit");
    expect(vaultEventKindLabel("WITHDRAW", intl.formatMessage)).toBe("Withdraw");
    expect(vaultEventKindLabel("HARVEST", intl.formatMessage)).toBe("Harvest");
    expect(vaultEventKindLabel("EMERGENCY_PAUSED", intl.formatMessage)).toBe("Paused");
    expect(vaultEventKindLabel("CUSTOM", intl.formatMessage)).toBe("CUSTOM");

    expect(vaultEventPhoneHeadline("Deposit", "DAI", true)).toBe("Deposit");
    expect(vaultEventPhoneHeadline("Paused", "DAI", false)).toBe("Paused · DAI");
  });

  it("formats Unix second timestamps with an ISO dateTime and hover title", () => {
    const unixSeconds = 1_760_000_000;
    const when = formatVaultEventWhen(unixSeconds, "en-US", () => "2 days ago");
    expect(when.label).toBe("2 days ago");
    expect(when.dateTime).toBe(new Date(unixSeconds * 1000).toISOString());
    expect(when.title).toBeTruthy();
  });

  it("omits dateTime and hover title when the event timestamp is missing or invalid", () => {
    const missing = formatVaultEventWhen(0, "en-US", () => undefined);
    expect(missing.dateTime).toBeUndefined();
    expect(missing.title).toBeUndefined();
    expect(missing.label).toBeTruthy();
  });
});
