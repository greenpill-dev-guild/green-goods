/**
 * Fund view behavior tests for the editorial public browser refresh.
 *
 * Locks the public-only contract:
 * - Each Garden row exposes Donate and Endow CTAs.
 * - Tapping Donate or Endow opens PublicFundingCard with the selected intent.
 * - `?intent=` mounts the receipt UI.
 * - `?garden=` stale resolution renders a non-blocking message.
 * - The Garden section exposes the public Manage Endowments panel text button.
 *
 * @vitest-environment happy-dom
 */

import en from "@green-goods/shared/i18n/en.json";
import es from "@green-goods/shared/i18n/es.json";
import pt from "@green-goods/shared/i18n/pt.json";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, Fragment, type ReactNode } from "react";
import { IntlProvider } from "react-intl";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import type { Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGardens = [
  {
    id: "0x1111111111111111111111111111111111111111" as Address,
    address: "0x1111111111111111111111111111111111111111" as Address,
    name: "Solar Community Garden",
    slug: "solar-community-garden",
    description: "A solar-powered community garden",
    location: "Austin, TX",
    bannerImage: "https://example.com/banner.jpg",
    gardenerCount: 2,
    actionCount: 1,
    lastActivityAt: 1700000000,
    stewards: [],
    evaluators: [],
  },
  {
    id: "0x2222222222222222222222222222222222222222" as Address,
    address: "0x2222222222222222222222222222222222222222" as Address,
    name: "Urban Composting Hub",
    slug: "urban-composting-hub",
    description: "Turning waste into soil",
    location: "Portland, OR",
    bannerImage: "",
    gardenerCount: 1,
    actionCount: 0,
    lastActivityAt: 1690000000,
    stewards: [],
    evaluators: [],
  },
];

const {
  mockUseInViewReveal,
  mockUsePublicGardens,
  mockUsePublicVaultCatalogSummary,
  mockPrimaryAddress,
  mockLastEndowmentExitComplete,
} = vi.hoisted(() => ({
  mockUseInViewReveal: vi.fn(),
  mockUsePublicGardens: vi.fn(),
  mockUsePublicVaultCatalogSummary: vi.fn(),
  mockPrimaryAddress: { current: null as Address | null },
  mockLastEndowmentExitComplete: { current: null as (() => void) | null },
}));

vi.mock("@green-goods/shared/utils/blockchain/aave", () => ({
  formatApy: (value: number) => `${value.toFixed(2)}%`,
}));

vi.mock("@green-goods/shared/utils/blockchain/vaults", () => {
  const formatMockTokenAmount = (value: bigint, decimals = 18, maximumFractionDigits = 4) => {
    const scale = 10n ** BigInt(decimals);
    const whole = value / scale;
    const remainder = value % scale;
    const normalized = Number(whole) + Number(remainder) / Number(scale);
    return new Intl.NumberFormat("en-US", {
      maximumFractionDigits,
    }).format(normalized);
  };
  return {
    formatTokenAmount: formatMockTokenAmount,
  };
});

vi.mock("@green-goods/shared/components/Display/ImageWithFallback", () => ({
  ImageWithFallback: ({
    alt = "",
    className,
    backgroundFallback,
    src,
  }: {
    alt?: string;
    className?: string;
    backgroundFallback?: ReactNode;
    src?: string;
  }) =>
    src ? (
      <img alt={alt} className={className} src={src} />
    ) : backgroundFallback ? (
      <>{backgroundFallback}</>
    ) : (
      <div aria-hidden="true" className={className} />
    ),
}));

vi.mock("@green-goods/shared/hooks/public/usePublicGardens", () => ({
  publicGardenHelpers: {
    deriveSlug: (name: string, id: string) =>
      name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || id.toLowerCase(),
  },
  usePublicGardens: (...args: unknown[]) => mockUsePublicGardens(...args),
}));

vi.mock("@green-goods/shared/hooks/ui/useInViewReveal", () => ({
  useInViewReveal: (...args: unknown[]) => mockUseInViewReveal(...args),
}));

vi.mock("@green-goods/shared/hooks/public/usePublicVaultCatalogSummary", () => ({
  usePublicVaultCatalogSummary: (...args: unknown[]) => mockUsePublicVaultCatalogSummary(...args),
}));

vi.mock("@green-goods/shared/hooks/auth/useUser", () => ({
  useUser: () => ({ primaryAddress: mockPrimaryAddress.current }),
}));

vi.mock("@/components/Public/PublicFundingCard", () => ({
  PublicFundingCard: ({
    open,
    intent,
    garden,
  }: {
    open: boolean;
    intent: "donate" | "endow";
    garden: { name: string };
  }) =>
    open ? (
      <div data-testid="public-funding-card" data-intent={intent}>
        {garden.name}
      </div>
    ) : null,
}));

vi.mock("@/components/Public/PublicFundingReceipt", () => ({
  PublicFundingReceipt: ({ intentId }: { intentId: string }) => (
    <div data-testid="public-funding-receipt">{intentId}</div>
  ),
}));

vi.mock("@/components/Public/PublicEndowmentPanel", () => ({
  PublicEndowmentPanel: ({
    open,
    onExitComplete,
    onOpenChange,
  }: {
    open: boolean;
    onExitComplete?: () => void;
    onOpenChange: (open: boolean) => void;
  }) => {
    mockLastEndowmentExitComplete.current = onExitComplete ?? null;

    return open ? (
      <div role="dialog" aria-label="Your Endowments" data-testid="public-endowment-panel">
        <button type="button" onClick={() => onOpenChange(false)}>
          Close Endowments
        </button>
      </div>
    ) : null;
  },
}));

vi.mock("@/components/Public/PublicWalletRuntimeProviders", () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

import FundPage from "../../views/Public/Fund";

const messages: Record<string, string> = {
  "public.fund.title": "Fund",
  "public.fund.heroTitle": "A small gesture today, growing over many seasons",
  "public.fund.heroLede": "Endow a Garden Vault so yield can support the Garden over many seasons.",
  "public.fund.dialog.donate.title": "Donate",
  "public.fund.dialog.endow.title": "Endow",
};

function HistoryBackButton() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(-1)}>
      History back
    </button>
  );
}

function LocationSearchProbe() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

function renderView(
  initialEntries: string[] = ["/fund"],
  options: {
    initialIndex?: number;
    extra?: ReactNode;
    locale?: string;
    catalog?: Record<string, string>;
  } = {}
) {
  return render(
    createElement(
      MemoryRouter,
      { initialEntries, initialIndex: options.initialIndex },
      createElement(
        IntlProvider,
        { locale: options.locale ?? "en", messages: options.catalog ?? messages },
        createElement(Fragment, null, options.extra, createElement(FundPage))
      )
    )
  );
}

/**
 * What the mock Garden rows say in each language: place and members on the first
 * line, then approved submissions and the latest one's date (formatted per locale).
 */
const rowCopy: Array<[string, Record<string, string>, string[], string[], string]> = [
  [
    "en",
    en,
    ["Austin, TX", "2 members", "1 approved submission"],
    ["Portland, OR", "1 member", "0 approved submissions"],
    "Latest",
  ],
  [
    "es",
    es,
    ["Austin, TX", "2 miembros", "1 trabajo aprobado"],
    ["Portland, OR", "1 miembro", "0 trabajos aprobados"],
    "Último trabajo:",
  ],
  [
    "pt",
    pt,
    ["Austin, TX", "2 membros", "1 trabalho aprovado"],
    ["Portland, OR", "1 membro", "0 trabalhos aprovados"],
    "Último trabalho:",
  ],
];

const depositPolicy = vi.hoisted(() => ({ enabled: true }));

vi.mock("@green-goods/shared/config/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/config/app")>()),
  get ENDOWMENT_DEPOSITS_ENABLED() {
    return depositPolicy.enabled;
  },
}));

describe("FundPage", () => {
  beforeEach(() => {
    depositPolicy.enabled = true;
    vi.clearAllMocks();
    mockLastEndowmentExitComplete.current = null;
    mockPrimaryAddress.current = null;
    mockUseInViewReveal.mockReturnValue({ ref: { current: null }, revealed: true });
    mockUsePublicGardens.mockReturnValue({ data: mockGardens, isLoading: false });
    mockUsePublicVaultCatalogSummary.mockReturnValue({
      hasVaults: true,
      isLoading: false,
      isError: false,
      isYieldLoading: false,
      isYieldError: false,
      isAllocationLoading: false,
      isAllocationError: false,
      gardensByAddress: {
        "0x1111111111111111111111111111111111111111": {
          garden: "0x1111111111111111111111111111111111111111",
          hasVaults: true,
          assets: [
            {
              symbol: "DAI",
              asset: "0xda10009cbd5d07dd0cecc66161fc93d7c9000da1",
              chainId: 42161,
              decimals: 18,
              vaultCount: 1,
              depositorCount: 2,

              accruingYield: 5_000_000_000_000_000_000n,
              currentValue: 2_005_000_000_000_000_000_000n,
              allocatedYield: 20_000_000_000_000_000_000n,
              heldYield: 10_000_000_000_000_000_000n,
              apr: 5.1,
              apy: undefined,
              isAprLoading: false,
              isAprError: false,
            },
            {
              symbol: "ETH",
              asset: "0x82af49447d8a07e3bd95bd0d56f35241523fbab1",
              chainId: 42161,
              decimals: 18,
              vaultCount: 1,
              depositorCount: 3,

              accruingYield: 50_000_000_000_000_000n,
              currentValue: 1_250_000_000_000_000_000n,
              allocatedYield: 100_000_000_000_000_000n,
              heldYield: 0n,
              apr: 2.5,
              apy: undefined,
              isAprLoading: false,
              isAprError: false,
            },
          ],
        },
      },
      assets: [
        {
          symbol: "DAI",
          asset: "0xda10009cbd5d07dd0cecc66161fc93d7c9000da1",
          chainId: 42161,
          decimals: 18,
          vaultCount: 1,
          depositorCount: 2,

          accruingYield: 5_000_000_000_000_000_000n,
          currentValue: 2_005_000_000_000_000_000_000n,
          allocatedYield: 20_000_000_000_000_000_000n,
          heldYield: 10_000_000_000_000_000_000n,
          apr: 5.1,
          apy: undefined,
          isAprLoading: false,
          isAprError: false,
        },
        {
          symbol: "ETH",
          asset: "0x82af49447d8a07e3bd95bd0d56f35241523fbab1",
          chainId: 42161,
          decimals: 18,
          vaultCount: 1,
          depositorCount: 3,

          accruingYield: 50_000_000_000_000_000n,
          currentValue: 1_250_000_000_000_000_000n,
          allocatedYield: 100_000_000_000_000_000n,
          heldYield: 0n,
          apr: 2.5,
          apy: undefined,
          isAprLoading: false,
          isAprError: false,
        },
      ],
    });
  });

  it("renders the editorial hero", () => {
    renderView();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(
      /a small gesture today, growing over many seasons/i
    );
  });

  it("each Garden row exposes Donate and Endow CTAs", () => {
    renderView();
    const donateButtons = screen.getAllByRole("button", { name: "Donate" });
    const endowButtons = screen.getAllByRole("button", { name: "Endow" });
    expect(donateButtons).toHaveLength(2);
    expect(endowButtons).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Support" })).toBeNull();
  });

  it.each(
    rowCopy
  )("counts and dates Garden rows in %s", (locale, catalog, solar, composting, latest) => {
    renderView(["/fund"], { locale, catalog });

    const date = new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(mockGardens[0].lastActivityAt * 1000);
    const solarRow = screen.getByRole("group", { name: /Solar Community Garden/ });
    for (const label of [...solar, `${latest} ${date}`]) {
      expect(within(solarRow).getByText(label)).toBeVisible();
    }
    const compostingRow = screen.getByRole("group", { name: /Urban Composting Hub/ });
    for (const label of composting) expect(within(compostingRow).getByText(label)).toBeVisible();
  });

  it("explains Donate and Endow once in Ways to support, with Donate leading", () => {
    renderView();

    const donatePath = screen.getByRole("heading", { level: 3, name: "Donate" });
    const endowPath = screen.getByRole("heading", { level: 3, name: "Endow" });
    expect(
      donatePath.compareDocumentPosition(endowPath) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    expect(screen.getAllByText(/Garden's shared fund/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Garden's Vault endowment/i).length).toBeGreaterThan(0);

    // The rows keep bare CTAs — the two paths are explained once in § 01,
    // not restated as helper captions under every card.
    expect(screen.queryByText("Shared fund support")).toBeNull();
    expect(screen.queryByText("Garden Vault endowment")).toBeNull();

    for (const garden of mockGardens) {
      const row = screen.getByRole("group", {
        name: `${garden.name} funding options`,
      });

      expect(within(row).getByRole("button", { name: "Donate" })).toBeEnabled();
      expect(within(row).getByRole("button", { name: "Endow" })).toBeEnabled();
    }
  });

  it("clicking Donate opens PublicFundingCard with intent=donate", async () => {
    const user = userEvent.setup();
    renderView();
    await user.click(screen.getAllByRole("button", { name: "Donate" })[0]);
    const card = await screen.findByTestId("public-funding-card");
    expect(card).toHaveAttribute("data-intent", "donate");
    expect(card).toHaveTextContent("Solar Community Garden");
  });

  it("clicking Endow opens PublicFundingCard with intent=endow", async () => {
    const user = userEvent.setup();
    renderView();
    await user.click(screen.getAllByRole("button", { name: "Endow" })[1]);
    const card = await screen.findByTestId("public-funding-card");
    expect(card).toHaveAttribute("data-intent", "endow");
    expect(card).toHaveTextContent("Urban Composting Hub");
  });

  it("?intent= mounts the receipt UI", () => {
    renderView(["/fund?intent=fi_abc"]);
    expect(screen.getByTestId("public-funding-receipt")).toHaveTextContent("fi_abc");
  });

  it("scrolls to and highlights a curated Garden before its first approved submission", async () => {
    const dignity = {
      ...mockGardens[1],
      name: "The Dignity Project in Vrygrond",
      slug: "the-dignity-project-in-vrygrond",
    };
    mockUsePublicGardens.mockReturnValue({ data: [mockGardens[0], dignity], isLoading: false });
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    try {
      renderView([`/fund?garden=${dignity.slug}`]);
      expect(mockUsePublicGardens).toHaveBeenCalledWith(undefined, {
        includeEditorialListings: true,
      });
      const grid = screen.getByTestId("public-fund-garden-grid");
      const row = within(grid).getByRole("group", { name: `${dignity.name} funding options` });
      expect(row).toHaveTextContent("0 approved submissions");
      expect(row).not.toHaveTextContent(/Latest /);
      expect(row.parentElement).toBe(grid.firstElementChild);
      expect(row.parentElement).toHaveClass("ring-primary-action");
      await waitFor(() => expect(scroll.mock.contexts).toContain(row.parentElement));
    } finally {
      scroll.mockRestore();
    }
  });

  it("renders a stale-query message for /fund?garden=missing", () => {
    renderView(["/fund?garden=missing"]);
    expect(screen.getByText(/garden matching "missing"/)).toBeInTheDocument();
  });

  it("places Manage Endowments as a text button in the Garden selection section", () => {
    renderView();
    const gardenSection = screen
      .getByRole("heading", { name: /Find a Garden to support/i })
      .closest("section");

    expect(gardenSection).not.toBeNull();
    const manageButton = within(gardenSection as HTMLElement).getByRole("button", {
      name: "Manage Endowments",
    });

    expect(manageButton).toBeInTheDocument();
    expect(manageButton).toHaveAttribute("type", "button");
    expect(manageButton).toHaveAttribute("aria-haspopup", "dialog");
    expect(manageButton).not.toHaveAttribute("href");
  });

  it("opens the endowment panel from the Garden section text button", async () => {
    const user = userEvent.setup();
    renderView();

    await user.click(screen.getByRole("button", { name: "Manage Endowments" }));

    expect(await screen.findByTestId("public-endowment-panel")).toBeInTheDocument();
  });

  it("keeps Garden selection cards in a max two-column equal-row grid", () => {
    renderView();

    const grid = screen.getByTestId("public-fund-garden-grid");
    expect(grid).toHaveClass("sm:grid-cols-2");
    expect(grid).toHaveClass("sm:auto-rows-fr");
    expect(grid.className).not.toContain("grid-cols-3");

    const gardenCard = screen.getByRole("group", {
      name: "Solar Community Garden funding options",
    });
    expect(gardenCard).toHaveAttribute("data-component", "PublicGardenRow");
    expect(gardenCard).toHaveClass("h-full");
    expect(gardenCard).toHaveClass("min-w-0");
    expect(gardenCard.parentElement).toHaveClass("h-full");
    expect(gardenCard.parentElement).toHaveClass("min-w-0");
  });

  it("keeps compact Garden media rectangular with fitted fallback initials", () => {
    renderView();

    const imageCard = screen.getByRole("group", {
      name: "Solar Community Garden funding options",
    });
    const imageMedia = imageCard.querySelector('[data-component="PublicGardenRowMedia"]');
    expect(imageMedia).toHaveClass("h-20");
    expect(imageMedia).toHaveClass("w-28");
    expect(imageMedia).toHaveClass("sm:h-24");
    expect(imageMedia).toHaveClass("sm:w-36");
    expect(imageMedia?.className).not.toContain("w-20");

    const fallbackCard = screen.getByRole("group", {
      name: "Urban Composting Hub funding options",
    });
    const fallbackInitial = fallbackCard.querySelector(
      '[data-component="GardenCoverFallbackInitial"]'
    );
    expect(fallbackInitial).toHaveTextContent("UC");
    expect(fallbackInitial).toHaveClass("text-3xl");
    expect(fallbackInitial).toHaveClass("sm:text-4xl");
    expect(fallbackInitial).toHaveClass("lg:text-4xl");
  });

  it("explains the pause before the locale catalogue loads and keeps Donate available", async () => {
    depositPolicy.enabled = false;
    const user = userEvent.setup();
    renderView(["/fund"], { catalog: {} });

    expect(screen.getAllByText("New endowment deposits are paused")).toHaveLength(1);
    expect(
      screen.getByText(/You can still review your existing endowments and withdraw/)
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Endow" })).toBeNull();
    await user.click(screen.getAllByRole("button", { name: "Donate" })[0]);
    expect(await screen.findByTestId("public-funding-card")).toHaveAttribute(
      "data-intent",
      "donate"
    );
  });

  it("opens the endowment panel from /fund?manage=endowments", () => {
    depositPolicy.enabled = false;
    renderView(["/fund?manage=endowments"]);

    expect(screen.getByTestId("public-endowment-panel")).toBeInTheDocument();
  });

  it("keeps the manage query until the endowment panel exit completes", async () => {
    const user = userEvent.setup();
    renderView(["/fund?manage=endowments"], { extra: createElement(LocationSearchProbe) });

    expect(screen.getByTestId("location-search")).toHaveTextContent("?manage=endowments");

    await user.click(screen.getByRole("button", { name: "Close Endowments" }));

    expect(screen.queryByTestId("public-endowment-panel")).toBeNull();
    expect(screen.getByTestId("location-search")).toHaveTextContent("?manage=endowments");

    act(() => {
      mockLastEndowmentExitComplete.current?.();
    });

    await waitFor(() => {
      expect(screen.getByTestId("location-search")).toHaveTextContent("");
    });
  });

  it("closes the endowment panel when navigation removes the manage query", async () => {
    const user = userEvent.setup();
    renderView(["/fund", "/fund?manage=endowments"], {
      initialIndex: 1,
      extra: createElement(HistoryBackButton),
    });

    expect(screen.getByTestId("public-endowment-panel")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "History back" }));

    await waitFor(() => {
      expect(screen.queryByTestId("public-endowment-panel")).toBeNull();
    });
  });

  // The pause once took this section down with the Endow action; a visitor still needs the
  // two paths explained, so it stays and the Endow column says the path is paused.
  it("keeps Ways to support while new endowments are paused, and says Endow is paused", () => {
    depositPolicy.enabled = false;
    renderView();

    const paths = screen
      .getByRole("heading", { name: /Choose how your support helps/i })
      .closest("section") as HTMLElement;
    expect(within(paths).getByRole("heading", { level: 3, name: "Donate" })).toBeVisible();
    const endow = within(paths)
      .getByRole("heading", { level: 3, name: "Endow" })
      .closest("article") as HTMLElement;
    expect(within(endow).getByText("New deposits paused")).toBeVisible();
    const donate = within(paths)
      .getByRole("heading", { level: 3, name: "Donate" })
      .closest("article") as HTMLElement;
    expect(within(donate).queryByText("New deposits paused")).toBeNull();
  });

  // Oct 7 put the list first and folded the endowment totals into a toggle at the foot;
  // the QA review (2026-10-12/13) restored the earlier order with every figure open.
  it("opens with the endowment totals, then the ways to support, then the Gardens, with nothing behind a toggle", () => {
    const { container } = renderView();

    const hero = screen.getByRole("heading", { level: 1 });
    const paths = screen.getByRole("heading", { name: /Choose how your support helps/i });
    const gardens = screen.getByRole("heading", { name: /Find a Garden to support/i });
    const vaults = screen.getByRole("heading", {
      name: /Endowment capital already supporting Gardens/i,
    });

    expect(hero.compareDocumentPosition(vaults) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(vaults.compareDocumentPosition(paths) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(paths.compareDocumentPosition(gardens) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector("details")).toBeNull();
    // Sections carry no numbered eyebrow above their heading.
    expect(container.textContent).not.toContain("§");
  });

  it("wires the vault stats section into the reveal lifecycle", () => {
    renderView();

    const vaultSection = screen
      .getByRole("heading", { name: /Endowment capital already supporting Gardens/i })
      .closest("section");

    expect(vaultSection).toHaveAttribute("data-revealed", "true");
  });

  it("shows aggregate DAI and ETH current balance, APR, harvestable yield, routing, vaults, and positions", () => {
    renderView();

    const daiCard = screen.getByText("DAI endowment balance").closest("article");
    expect(daiCard).toHaveTextContent("Current balance");
    expect(daiCard).toHaveTextContent("2,005 DAI");
    expect(daiCard).toHaveTextContent("APR");
    expect(daiCard).toHaveTextContent("5.10%");
    expect(daiCard).toHaveTextContent("Yield awaiting harvest");
    expect(daiCard).toHaveTextContent("5 DAI");
    expect(daiCard).toHaveTextContent("Yield allocated to date");
    expect(daiCard).toHaveTextContent("20 DAI");
    expect(daiCard).toHaveTextContent("Harvested yield held in vaults10 DAI");
    expect(daiCard).toHaveTextContent("Vaults");
    expect(daiCard).toHaveTextContent("1 vault");
    expect(daiCard).toHaveTextContent("Funding positions");
    expect(daiCard).toHaveTextContent("2 funding positions");

    const ethCard = screen.getByText("ETH endowment balance").closest("article");
    expect(ethCard).toHaveTextContent("Current balance");
    expect(ethCard).toHaveTextContent("1.25 ETH");
    expect(ethCard).toHaveTextContent("APR");
    expect(ethCard).toHaveTextContent("2.50%");
    expect(ethCard).toHaveTextContent("Yield awaiting harvest");
    expect(ethCard).toHaveTextContent("0.05 ETH");
    expect(ethCard).toHaveTextContent("Yield allocated to date");
    expect(ethCard).toHaveTextContent("0.1 ETH");
    expect(ethCard).toHaveTextContent("Vaults");
    expect(ethCard).toHaveTextContent("1 vault");
    expect(ethCard).toHaveTextContent("Funding positions");
    expect(ethCard).toHaveTextContent("3 funding positions");
  });

  it("shows live yield unavailable instead of a false zero", () => {
    const defaultSummary = mockUsePublicVaultCatalogSummary();
    mockUsePublicVaultCatalogSummary.mockReturnValue({
      ...defaultSummary,
      assets: defaultSummary.assets.map((asset: (typeof defaultSummary.assets)[number]) =>
        asset.symbol === "DAI"
          ? {
              ...asset,
              currentValue: undefined,
              accruingYield: undefined,
              apr: undefined,
              isAprError: true,
            }
          : asset
      ),
    });

    renderView();

    const daiCard = screen.getByText("DAI endowment balance").closest("article");
    expect(daiCard).toHaveTextContent("Balance unavailable");
    expect(daiCard).toHaveTextContent("Live yield unavailable");
    expect(daiCard).toHaveTextContent("APR unavailable");
    expect(daiCard).not.toHaveTextContent("Yield ready 0 DAI");
    expect(screen.queryByText("Accruing now 0 DAI")).toBeNull();
  });

  it("withholds balances while live values load", () => {
    const summary = mockUsePublicVaultCatalogSummary();
    mockUsePublicVaultCatalogSummary.mockReturnValue({
      ...summary,
      isYieldLoading: true,
      assets: summary.assets.map((asset: Record<string, unknown>) => ({
        ...asset,
        accruingYield: undefined,
        apr: undefined,
        isAprLoading: true,
      })),
    });
    renderView();
    const card = screen.getByText("DAI endowment balance").closest("article")!;
    expect(within(card).getAllByText("Loading...")).toHaveLength(4);
    expect(card).not.toHaveTextContent("2,005 DAI");
    expect(card).not.toHaveTextContent("unavailable");
  });

  it.each([
    true,
    false,
  ])("distinguishes a pending garden balance from a failed read (loading: %s)", (isYieldLoading) => {
    const summary = mockUsePublicVaultCatalogSummary();
    const garden = mockGardens[0].address;
    const row = summary.gardensByAddress[garden];
    mockUsePublicVaultCatalogSummary.mockReturnValue({
      ...summary,
      isYieldLoading,
      gardensByAddress: {
        [garden]: {
          ...row,
          assets: [{ ...row.assets[0], currentValue: undefined, accruingYield: undefined }],
        },
      },
    });
    renderView();
    const card = screen.getByRole("group", { name: "Solar Community Garden funding options" });
    expect(card).toHaveTextContent(isYieldLoading ? "Loading..." : "DAI balance unavailable");
    expect(card).not.toHaveTextContent(isYieldLoading ? "unavailable" : "Loading...");
  });

  it("shows DAI, ETH, and yield awaiting harvest inside Garden cards", () => {
    renderView();

    const gardenCard = screen.getByRole("group", {
      name: "Solar Community Garden funding options",
    });
    const endowment = within(gardenCard).getByText("Endowment").parentElement as HTMLElement;
    for (const figure of ["2,005 DAI", "1.25 ETH", "Yield awaiting harvest 5 DAI / 0.05 ETH"]) {
      expect(within(endowment).getByText(figure)).toBeVisible();
    }
  });

  // Most Gardens' Vaults hold nothing yet; a row of zeros read as noise once the line was visible.
  it("says None yet for a Garden whose Vaults hold nothing, instead of listing zeros", () => {
    // The summary beforeEach set up, with the first Garden's Vaults emptied.
    const summary = mockUsePublicVaultCatalogSummary();
    const emptyAssets = summary.assets.map((asset: Record<string, unknown>) => ({
      ...asset,
      currentValue: 0n,
      accruingYield: 0n,
    }));
    mockUsePublicVaultCatalogSummary.mockReturnValue({
      ...summary,
      gardensByAddress: {
        "0x1111111111111111111111111111111111111111": {
          garden: "0x1111111111111111111111111111111111111111",
          hasVaults: true,
          assets: emptyAssets,
        },
      },
    });
    renderView();

    const gardenCard = screen.getByRole("group", {
      name: "Solar Community Garden funding options",
    });
    const endowment = within(gardenCard).getByText("Endowment").parentElement as HTMLElement;
    expect(within(endowment).getByText("None yet")).toBeVisible();
    expect(endowment).not.toHaveTextContent(/\b0 (DAI|ETH)\b|Yield awaiting harvest/);
  });

  it("keeps DAI and ETH endowment cards visible (empty state) when no indexed vaults exist", () => {
    mockUsePublicVaultCatalogSummary.mockReturnValue({
      hasVaults: false,
      isLoading: false,
      isError: false,
      isYieldLoading: false,
      isYieldError: false,
      isAllocationLoading: false,
      isAllocationError: false,
      gardensByAddress: {},
      assets: [],
    });

    renderView();

    // Never a blank section — the section and both asset cards stay visible.
    expect(
      screen.getByRole("heading", { name: /Endowment capital already supporting Gardens/i })
    ).toBeInTheDocument();
    expect(screen.getByText("DAI endowment balance")).toBeInTheDocument();
    expect(screen.getByText("ETH endowment balance")).toBeInTheDocument();
    // The cards explain the absence of live figures rather than rendering blank.
    expect(screen.getAllByText(/No endowment activity on this network yet/i)).toHaveLength(2);
    // A Garden without Vaults has no endowment to report, so its row leaves the line out.
    const gardenCard = screen.getByRole("group", {
      name: "Solar Community Garden funding options",
    });
    expect(within(gardenCard).queryByText("Endowment")).toBeNull();
  });

  it("uses editorial skeletons while endowment metrics load", () => {
    mockUsePublicVaultCatalogSummary.mockReturnValue({
      hasVaults: false,
      isLoading: true,
      isError: false,
      isYieldLoading: true,
      isYieldError: false,
      isAllocationLoading: true,
      isAllocationError: false,
      gardensByAddress: {},
      assets: [],
    });

    const { container } = renderView();

    expect(container.querySelectorAll("[data-editorial-skeleton]").length).toBeGreaterThanOrEqual(
      2
    );
    expect(container.querySelector(".animate-pulse")).toBeNull();
    const cards = container.querySelectorAll("[data-editorial-skeleton-layout='vault-asset']");
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card.querySelectorAll("dl > div")).toHaveLength(5);
    }
  });

  it("reserves both Donate and Endow actions while funding destinations load", () => {
    mockUsePublicGardens.mockReturnValue({ data: [], isLoading: true });
    const { container } = renderView();

    const rows = container.querySelectorAll("[data-editorial-skeleton-layout='list-row']");
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.querySelectorAll("[data-skeleton-action]")).toHaveLength(2);
    }
    expect(screen.queryByRole("button", { name: "Donate" })).toBeNull();
  });

  it("says the endowment is unavailable, in the cards and on each row, when the metrics fetch fails", () => {
    mockUsePublicVaultCatalogSummary.mockReturnValue({
      hasVaults: false,
      isLoading: false,
      isError: true,
      isYieldLoading: false,
      isYieldError: false,
      isAllocationLoading: false,
      isAllocationError: false,
      gardensByAddress: {},
      assets: [],
    });

    renderView();

    expect(screen.getByText("DAI endowment balance")).toBeInTheDocument();
    expect(screen.getByText("ETH endowment balance")).toBeInTheDocument();
    expect(screen.getAllByText(/couldn't load these endowment metrics/i)).toHaveLength(2);
    // A failed read must not look like a Garden without Vaults: the row says so.
    const gardenCard = screen.getByRole("group", {
      name: "Solar Community Garden funding options",
    });
    const endowment = within(gardenCard).getByText("Endowment").parentElement as HTMLElement;
    expect(within(endowment).getByText("Not available right now")).toBeVisible();
  });
});
