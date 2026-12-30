/**
 * VaultEventHistory renders the 5-column desktop table (Event, By, When, Amount, Receipt),
 * switches to compact receipt-linked rows on phones, filters by kind with filters pinned while
 * rows scroll inside the card, pages with Show More on phones, and marks missing amounts as N/A.
 */

import type { VaultEvent } from "@green-goods/shared/types/vaults";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fireEvent, renderWithProviders, screen, within } from "../test-utils";

const vaultEvents = vi.hoisted(() => ({
  current: { events: [] as VaultEvent[], isLoading: false },
}));

vi.mock("@green-goods/shared/hooks/vault/useVaultEvents", () => ({
  useVaultEvents: () => vaultEvents.current,
}));
vi.mock("@green-goods/shared/hooks/blockchain/useChainConfig", () => ({
  useCurrentChain: () => 11155111,
}));
vi.mock("@green-goods/shared/config/blockchain", () => ({
  getNetworkConfig: () => ({ blockExplorer: "https://explorer.example" }),
}));
vi.mock("@/components/PersonName", () => ({
  PersonName: ({
    address,
    children,
  }: {
    address: string;
    children?: (name: string) => ReactNode;
  }) => {
    const label = address.endsWith("5555") ? "Rui Almeida" : "0x6666…6666";
    return children ? <>{children(label)}</> : <span>{label}</span>;
  },
}));

import { VaultEventHistory } from "@/components/Vault/VaultEventHistory";

const GARDEN = "0x2222222222222222222222222222222222222222";
const DAI_SEPOLIA = "0x68194a729c2450ad26072b3d33adacbcef39d574";
const WETH_SEPOLIA = "0x7b79995e5f793a07bc00c21412e50ecae098e7f9";

function vaultEvent(index: number, overrides: Partial<VaultEvent> = {}): VaultEvent {
  return {
    id: `event-${index}`,
    chainId: 11155111,
    garden: GARDEN,
    asset: DAI_SEPOLIA,
    vaultAddress: "0x4444444444444444444444444444444444444444",
    eventType: "DEPOSIT",
    actor: "0x5555555555555555555555555555555555555555",
    amount: 1_000_000_000_000_000_000n,
    shares: null,
    txHash: `0x${String(index).padStart(64, "0")}`,
    timestamp: 1_760_000_000 + index,
    ...overrides,
  };
}

function tableRows() {
  return within(screen.getByRole("table")).getAllByRole("row").slice(1);
}

beforeEach(() => {
  vaultEvents.current = { events: [], isLoading: false };
});

describe("VaultEventHistory", () => {
  it("renders the 5 desktop columns inside a scroll-inside card with kind filters pinned", () => {
    vaultEvents.current.events = [
      vaultEvent(1, { eventType: "DEPOSIT", amount: 1_000_000_000_000_000_000_000n }),
      vaultEvent(2, { eventType: "HARVEST", amount: 44_000_000_000_000_000_000n }),
      vaultEvent(3, {
        eventType: "WITHDRAW",
        asset: WETH_SEPOLIA,
        amount: 100_000_000_000_000_000n,
      }),
      vaultEvent(4, { eventType: "DEPOSIT", amount: 250_000_000_000_000_000_000n }),
    ];
    const { container } = renderWithProviders(
      <VaultEventHistory gardenAddress={GARDEN} initialVisibleCount={2} />
    );

    expect(
      container.querySelector('[data-component="AdminCard"][data-scrollable="true"]')
    ).toBeInTheDocument();
    const cardBody = container.querySelector(
      '[data-component="AdminCardBody"][data-scrollable="true"]'
    );
    expect(cardBody).toBeInTheDocument();
    expect(cardBody).toHaveClass("sm:overflow-x-auto");
    // Table sits directly inside AdminCardBody (no nested overflow-x-auto wrapper) so thead stays pinned.
    const table = screen.getByRole("table");
    expect(table.parentElement).toBe(cardBody);
    expect(table.querySelector("thead")).toHaveClass("sticky", "top-0");

    // Five board columns: Event, By, When, Amount, Receipt.
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent?.trim());
    expect(headers).toEqual(["Event", "By", "When", "Amount", "Receipt"]);

    // Verify cell content on desktop: event + asset, actor name, <time>, signed amount, View link.
    const rows = tableRows();
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText("Deposit")).toBeInTheDocument();
    expect(within(rows[0]).getByText("DAI")).toBeInTheDocument();
    expect(within(rows[0]).getByText("Rui Almeida")).toBeInTheDocument();
    expect(rows[0].querySelector("time")).toHaveAttribute("datetime");
    expect(within(rows[0]).getByText("+1,000 DAI")).toBeInTheDocument();
    expect(within(rows[0]).getByRole("link", { name: "View" })).toHaveAttribute(
      "href",
      `https://explorer.example/tx/0x${"1".padStart(64, "0")}`
    );
    expect(within(rows[1]).getByText("+44 DAI")).toBeInTheDocument();
    expect(within(rows[2]).getByText("-0.1 WETH")).toBeInTheDocument();

    // Desktop scrolls all rows inside the card without a pager.
    expect(screen.queryByRole("button", { name: "Show More" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Deposits" }));
    expect(tableRows()).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Harvests" }));
    expect(tableRows()).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(tableRows()).toHaveLength(4);
  });

  it("renders the compact phone row layout linking each row to the explorer", () => {
    vaultEvents.current.events = [
      vaultEvent(7, {
        eventType: "WITHDRAW",
        asset: WETH_SEPOLIA,
        amount: 100_000_000_000_000_000n,
      }),
    ];
    renderWithProviders(<VaultEventHistory gardenAddress={GARDEN} />);

    const phoneList = screen.getByTestId("vault-history-phone");
    const phoneLink = within(phoneList).getByRole("link");
    expect(phoneLink).toHaveAttribute(
      "href",
      `https://explorer.example/tx/0x${"7".padStart(64, "0")}`
    );
    expect(within(phoneLink).getByText("Withdraw · Rui Almeida")).toBeInTheDocument();
    expect(within(phoneLink).getByText("-0.1 WETH")).toBeInTheDocument();
    expect(phoneLink.querySelector("time")).toHaveAttribute("datetime");
  });

  it.each([
    { total: 5, shownAfterEachPage: [2, 4, 5] },
    { total: 4, shownAfterEachPage: [2, 4] },
  ])("shows one page of $total events at a time on phones and drops Show More once all are shown", ({
    total,
    shownAfterEachPage: [firstPage, ...laterPages],
  }) => {
    const originalMatchMedia = window.matchMedia;
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 639px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    try {
      vaultEvents.current.events = Array.from({ length: total }, (_, index) => vaultEvent(index));
      renderWithProviders(<VaultEventHistory gardenAddress={GARDEN} initialVisibleCount={2} />);

      expect(tableRows()).toHaveLength(firstPage);
      for (const shown of laterPages) {
        fireEvent.click(screen.getByRole("button", { name: "Show More" }));
        expect(tableRows()).toHaveLength(shown);
      }
      expect(screen.queryByRole("button", { name: "Show More" })).toBeNull();
    } finally {
      vi.stubGlobal("matchMedia", originalMatchMedia);
    }
  });

  it("links each transaction to the chain's block explorer", () => {
    vaultEvents.current.events = [vaultEvent(7)];
    renderWithProviders(<VaultEventHistory gardenAddress={GARDEN} />);

    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      `https://explorer.example/tx/0x${"7".padStart(64, "0")}`,
      `https://explorer.example/tx/0x${"7".padStart(64, "0")}`,
    ]);
  });

  it("says when the garden's vaults have no activity yet", () => {
    renderWithProviders(<VaultEventHistory gardenAddress={GARDEN} />);

    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("No endowment events yet")).toBeInTheDocument();
  });

  it("marks an event without an amount instead of showing zero", () => {
    vaultEvents.current.events = [vaultEvent(1, { eventType: "EMERGENCY_PAUSED", amount: null })];
    renderWithProviders(<VaultEventHistory gardenAddress={GARDEN} />);

    const [row] = tableRows();
    expect(within(row).getByText("N/A")).toBeInTheDocument();
    expect(within(row).queryByText(/^0(\.0+)?$/)).toBeNull();

    const phoneList = screen.getByTestId("vault-history-phone");
    expect(within(phoneList).getByText("Paused · DAI · Rui Almeida")).toBeInTheDocument();
    expect(within(phoneList).getByText("N/A")).toBeInTheDocument();
  });
});
