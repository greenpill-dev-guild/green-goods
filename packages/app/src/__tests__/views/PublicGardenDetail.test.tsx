/**
 * Public Garden Detail View Tests
 *
 * Locks the page that replaced the modal at `/gardens/:id`:
 * - Slug-or-id resolution via `publicGardenHelpers.deriveSlug`.
 * - Field notes → Commitments → Certificates → Stewards section order, all
 *   four always rendered so the ordinals stay stable. The commitments section
 *   has its own suite (`commitment-editorial.test.tsx`); here it is pinned to
 *   the pre-launch state so the page contract stays the subject.
 * - A failed EAS read renders an em dash, never `0` — the page may not publish
 *   "we don't know" as zero.
 * - Local paging over the full note set (the query key carries no page size).
 * - Support CTA links to `/fund?garden=<slug>`.
 * - Localized not-found state.
 *
 * @vitest-environment happy-dom
 */

import pt from "@green-goods/shared/i18n/pt";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { IntlProvider } from "react-intl";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { Address } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const GARDEN_ID = "0x1111111111111111111111111111111111111111" as Address;
const GARDENER = "0x2222222222222222222222222222222222222222" as Address;

const mockGardens = [
  {
    id: GARDEN_ID,
    address: GARDEN_ID,
    name: "Solar Community Garden",
    slug: "solar-community-garden",
    description: "A solar-powered community garden in downtown Austin",
    location: "Austin, TX",
    bannerImage: "https://example.com/banner.jpg",
    gardenerCount: 2,
    actionCount: 2,
    lastActivityAt: 1710000000,
    stewards: [GARDENER],
    evaluators: [],
  },
];

function makeNote(index: number) {
  return {
    id: `0xnote${index}`,
    title: `Field note ${index}`,
    feedback: `What happened on day ${index}`,
    metadata: JSON.stringify({
      schemaVersion: "work_metadata_v2",
      timeSpentMinutes: 90,
      details: { seedlingsPlanted: 12 },
      tags: ["community"],
    }),
    media: index % 2 === 0 ? [`https://example.com/photo-${index}.jpg`] : [],
    gardenerAddress: GARDENER,
    gardenAddress: GARDEN_ID,
    actionUID: 1,
    createdAt: 1710000000 - index * 86_400,
  };
}

const mockUsePublicGardens = vi.fn();
const mockUsePublicGardenDetail = vi.fn();
const mockUseHypercerts = vi.fn();
const mockUseAction = vi.fn();
const mockUseWorkMetadata = vi.fn((raw?: string) => ({
  metadata: raw ? JSON.parse(raw) : null,
  status: "success",
  retryFetch: vi.fn(),
}));
const mockUsePublicGardenPool = vi.fn();
const mockUseApp = vi.fn();

vi.mock("@green-goods/shared/hooks/public/usePublicGardens", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    usePublicGardens: (...args: unknown[]) => mockUsePublicGardens(...args),
  };
});

vi.mock("@green-goods/shared/hooks/work/useWorkMetadata", () => ({
  useWorkMetadata: (raw?: string) => mockUseWorkMetadata(raw),
}));

vi.mock("@green-goods/shared/hooks/action/useAction", () => ({
  useAction: (...args: unknown[]) => mockUseAction(...args),
}));

vi.mock("@green-goods/shared/hooks/public/usePublicGardenDetail", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    usePublicGardenDetail: (...args: unknown[]) => mockUsePublicGardenDetail(...args),
  };
});

vi.mock("@green-goods/shared/hooks/public/usePublicGardenHypercerts", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    usePublicGardenHypercerts: (...args: unknown[]) => mockUseHypercerts(...args),
  };
});

vi.mock("@green-goods/shared/providers/App", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useApp: () => mockUseApp(),
  };
});

vi.mock("@green-goods/shared/components/AddressDisplay", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    AddressDisplay: ({
      address,
      interactive = true,
    }: {
      address: Address;
      interactive?: boolean;
    }) => createElement(interactive ? "button" : "span", { "data-testid": "address" }, address),
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useEnsName", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useEnsName: () => ({ data: null }),
  };
});

vi.mock("@green-goods/shared/utils/app/text", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    formatAddress: (address: string) => `${address.slice(0, 4)}…${address.slice(-3)}`,
  };
});

vi.mock("@green-goods/shared/utils/eas/explorers", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    getEASExplorerUrl: (chainId: number, uid: string) =>
      `https://explorer.example/${chainId}/${uid}`,
  };
});

vi.mock("@green-goods/shared/config/default-chain", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    DEFAULT_CHAIN_ID: 42161,
  };
});

vi.mock("@green-goods/shared/hooks/app/useInstallGuidance", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useInstallGuidance: () => ({
      scenario: "desktop",
      primaryAction: { type: "continue-in-browser", label: "Open on Mobile" },
      secondaryAction: null,
      browserInfo: { browser: "unknown" },
      showBrowserOption: false,
      manualInstructions: null,
      browserSwitchReason: null,
      openInBrowserUrl: null,
    }),
  };
});

vi.mock("@green-goods/shared/commitment-pooling/public", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/commitment-pooling/public")>()),
  usePublicGardenPool: (...args: unknown[]) => mockUsePublicGardenPool(...args),
}));

import GardenDetail from "../../views/Public/GardenDetail";

const messages: Record<string, string> = {
  "public.gardenDetail.notFound": "Garden not found",
  "public.gardenDetail.unavailable": "This garden could not be loaded",
  "public.gardenDetail.unavailableHelp": "Could not read it right now.",
  "public.gardenDetail.retry": "Try Again",
  "public.gardenDetail.notFoundHelp": "The link may be stale.",
  "public.gardenDetail.backToGardens": "Browse Gardens",
  "public.gardenDetail.backToArchive": "All Gardens",
  "public.gardenDetail.description.heading": "About this garden",
  "public.gardenDetail.place.empty": "Garden narrative will appear here.",
  "public.gardenDetail.support": "Support This Garden",
  "public.gardenDetail.unlisted": "This garden is not in the public lists.",
  "public.gardenDetail.evidence.cta": "View Public Evidence",
  "public.gardenDetail.stats.entries": "Approved submissions",
  "public.gardenDetail.stats.handsAtWork": "Garden members",
  "public.gardenDetail.stats.assessments": "Assessments",
  "public.gardenDetail.stats.certificates": "Certificates",
  "public.gardenDetail.stats.unknown": "Not available",
  "public.pool.garden.heading.preparing": "This garden is preparing its pool",
  "public.pool.garden.state.notReady": "Offers and requests open once the pool is ready.",
  "public.gardenDetail.notes.heading": "Recent approved submissions",
  "public.gardenDetail.notes.helper":
    "Photos, notes, and details submitted by participants and approved by this garden’s stewards. Approval records a local review; it does not by itself measure environmental outcomes.",
  "public.gardenDetail.notes.empty": "No approved submissions yet.",
  "public.gardenDetail.notes.untitled": "Untitled entry",
  "public.gardenDetail.notes.showing": "Showing {shown} of {total}",
  "public.gardenDetail.notes.loadMore": "Show more submissions",
  "public.gardenDetail.notes.unavailable": "Field notes could not be loaded right now.",
  "public.gardenDetail.notes.mediaAlt": "Photo logged with {title}",
  "public.gardenDetail.notes.noDescription": "No description was logged.",
  "public.gardenDetail.notes.detail.seedlingsPlanted": "Seedlings planted",
  "public.gardenDetail.notes.detail.soilType": "Soil type",
  "public.gardenDetail.notes.details": "Recorded details",
  "public.gardenDetail.notes.timeSpent": "Time spent",
  "public.gardenDetail.notes.tags": "Tags",
  "public.gardenDetail.notes.plantTypes": "Plant types",
  "public.gardenDetail.notes.plantCount": "Plant count",
  "public.gardenDetail.notes.sourceLabel": "View Source Record",
  "public.gardenDetail.certificates.heading": "Impact Certificates",
  "public.gardenDetail.certificates.helper":
    "Shareable records bringing together approved work and the assessments supporting its claims.",
  "public.gardenDetail.certificates.empty": "No impact certificates yet.",
  "public.gardenDetail.certificates.untitled": "Untitled certificate",
  "public.gardenDetail.certificates.attestations":
    "{count, plural, one {# source record} other {# source records}}",
  "public.gardenDetail.stewards.heading": "Stewards",
  "public.gardenDetail.stewards.helper":
    "The local coordinators who review submissions and care for this garden.",
  "public.gardenDetail.stewards.empty": "No stewards are listed for this garden yet.",
  "public.source.close": "Close",
  "public.nav.installApp": "Install App",
  "public.nav.openApp": "Open App",
  "public.home.install.title": "Bring the field with you",
  "public.home.install.description": "Install the app.",
};

function detailResult(
  overrides: Partial<{
    fieldNotes: ReturnType<typeof makeNote>[];
    gardenerCount: number;
    assessmentCount: number;
    works: boolean;
    assessments: boolean;
    isLoading: boolean;
    unlisted: boolean;
  }> = {}
) {
  const fieldNotes = overrides.fieldNotes ?? [makeNote(0), makeNote(1)];
  return {
    data: {
      garden: {
        id: GARDEN_ID,
        name: "Solar Community Garden",
        location: "Austin, TX",
        description: "A solar-powered community garden in downtown Austin",
        bannerImage: "https://example.com/banner.jpg",
        stewards: [GARDENER],
      },
      fieldNotes,
      gardenerCount: overrides.gardenerCount ?? 4,
      assessmentCount: overrides.assessmentCount ?? 3,
      totalFieldNotes: fieldNotes.length,
      partialData: Boolean(overrides.works || overrides.assessments),
      unavailableSources: {
        works: Boolean(overrides.works),
        assessments: Boolean(overrides.assessments),
      },
      unlisted: Boolean(overrides.unlisted),
    },
    isLoading: Boolean(overrides.isLoading),
  };
}

function renderView(route = "/gardens/solar-community-garden", locale: "en" | "pt" = "en") {
  return render(
    createElement(
      MemoryRouter,
      { initialEntries: [route] },
      createElement(
        IntlProvider,
        { locale, messages: locale === "pt" ? pt : messages },
        createElement(
          Routes,
          null,
          createElement(Route, { path: "/gardens/:id", element: createElement(GardenDetail) })
        )
      )
    )
  );
}

describe("GardenDetail", () => {
  afterEach(() => vi.restoreAllMocks());
  beforeEach(() => {
    vi.clearAllMocks();
    mockUsePublicGardens.mockReturnValue({ data: mockGardens, isLoading: false });
    mockUsePublicGardenDetail.mockReturnValue(detailResult());
    mockUseHypercerts.mockReturnValue({ hypercerts: [], isLoading: false });
    mockUseAction.mockReturnValue({
      data: {
        inputs: [
          { key: "seedlingsPlanted", title: "Seedlings planted", type: "number", options: [] },
        ],
        instructions: "ipfs://action-fixture",
      },
      refetch: vi.fn(),
    });
    // Pre-launch: no pool registered for this Garden.
    mockUsePublicGardenPool.mockReturnValue({
      data: {
        pool: null,
        openSeason: null,
        openCampaigns: [],
        finishedCycles: [],
        poolUnitSummaries: [],
        cycleUnitSummaries: [],
        partialData: false,
        unavailableSources: { commitmentPool: false, cycleMetadata: false },
      },
      isLoading: false,
      refetch: vi.fn(),
    });
    mockUseApp.mockReturnValue({
      isMobile: false,
      isInstalled: false,
      platform: "unknown",
      deferredPrompt: null,
    });
  });

  it("renders the Garden name as the editorial h1", () => {
    renderView();
    const title = screen.getByRole("heading", { level: 1 });
    expect(title).toHaveTextContent("Solar Community Garden");
    const location = screen.getByText("Austin, TX");
    expect(title.compareDocumentPosition(location) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A listed Garden says nothing about lists, and crawlers may index it.
    expect(screen.queryByText("This garden is not in the public lists.")).toBeNull();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it("offers no Support link until it knows the Garden is listed", () => {
    // Opened by its own link on a slow connection: the archive has no card for it yet.
    mockUsePublicGardens.mockReturnValue({ data: [], isLoading: false });
    mockUsePublicGardenDetail.mockReturnValue({ data: undefined, isLoading: true });
    renderView();
    expect(screen.queryByRole("link", { name: "Support This Garden" })).toBeNull();
  });

  it("says an unlisted Garden is not in the public lists, and keeps crawlers off it", async () => {
    mockUsePublicGardenDetail.mockReturnValue(detailResult({ unlisted: true }));
    renderView();

    expect(screen.getByText("This garden is not in the public lists.")).toBeInTheDocument();
    // The funding list leaves it out, so the page offers no way into it.
    expect(screen.queryByRole("link", { name: "Support This Garden" })).toBeNull();
    await waitFor(() => {
      expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute(
        "content",
        "noindex"
      );
    });
  });

  it("resolves the Garden by slug", () => {
    renderView("/gardens/solar-community-garden");
    expect(screen.getAllByText(/solar-powered community garden/i).length).toBeGreaterThanOrEqual(1);
  });

  // PUB-032: the page names its garden in the head, not the Gardens list it was served as.
  it("titles the page, its canonical URL and its sharing image by the Garden", () => {
    const canonical = document.createElement("link");
    canonical.rel = "canonical";
    canonical.href = "https://www.greengoods.app/gardens";
    document.head.append(canonical);
    const { unmount } = renderView("/gardens/solar-community-garden");
    expect(document.title).toBe("Solar Community Garden | Green Goods");
    expect(canonical.getAttribute("href")).toBe(
      "https://www.greengoods.app/gardens/solar-community-garden"
    );
    unmount();
    expect(canonical.getAttribute("href")).toBe("https://www.greengoods.app/gardens");
    canonical.remove();
  });

  it("still renders the Garden when its banner is not a readable URL", () => {
    const result = detailResult();
    result.data.garden.bannerImage = "http://[not a url";
    mockUsePublicGardenDetail.mockReturnValue(result);
    renderView("/gardens/solar-community-garden");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Solar Community Garden");
    expect(document.title).toBe("Solar Community Garden | Green Goods");
  });

  it("resolves the Garden by raw id/address", () => {
    renderView(`/gardens/${GARDEN_ID}`);
    expect(screen.getAllByText(/solar-powered community garden/i).length).toBeGreaterThanOrEqual(1);
  });

  it("keeps every record section in place and says which are empty", () => {
    mockUsePublicGardenDetail.mockReturnValue(detailResult({ fieldNotes: [] }));
    const { container } = renderView();
    // Scoped to the record ladder: PublicInstallCta is a labelled section with
    // an h2 of its own, and it is not part of it.
    const headings = Array.from(
      container.querySelectorAll('section[aria-labelledby^="public-garden-detail-"] h2')
    ).map((h) => h.textContent ?? "");
    expect(headings).toEqual(["Recent approved submissions", "Impact Certificates", "Stewards"]);
    const expectedSections = [
      ["public-garden-description-title", "About this garden"],
      ["public-garden-detail-notes", "Recent approved submissions"],
      ["public-garden-detail-certificates", "Impact Certificates"],
      ["public-garden-detail-stewards", "Stewards"],
    ];
    for (const [id, title] of expectedSections) {
      const section = container.querySelector(`section[aria-labelledby="${id}"]`);
      expect(section?.querySelector(`h2#${id}`)).toHaveTextContent(title);
      expect(container.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
    }
    expect(screen.queryByText("This garden is preparing its pool")).not.toBeInTheDocument();
    // An absent thing says it is absent, so § 03 never drops out of the ladder.
    expect(screen.getByText("No approved submissions yet.")).toBeInTheDocument();
    expect(screen.getByText("No impact certificates yet.")).toBeInTheDocument();
  });

  it("renders an em dash rather than 0 when the works read failed", () => {
    mockUsePublicGardenDetail.mockReturnValue(detailResult({ fieldNotes: [], works: true }));
    renderView();

    const entries = screen.getByText("Approved submissions").closest("div") as HTMLElement;
    expect(within(entries).getByText("—")).toBeInTheDocument();
    expect(within(entries).queryByText("0")).not.toBeInTheDocument();
    expect(within(entries).getByText("Not available")).toBeInTheDocument();

    // Hands at work is read from the Garden's roles, so the failed work read does not hide it.
    const hands = screen.getByText("Garden members").closest("div") as HTMLElement;
    expect(within(hands).getByText("4")).toBeInTheDocument();

    // The section says it could not load; it does not claim the Garden is empty.
    expect(screen.getByText(/could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText("No approved submissions yet.")).not.toBeInTheDocument();
  });

  it("dashes only the failed source", () => {
    mockUsePublicGardenDetail.mockReturnValue(detailResult({ assessments: true }));
    renderView();

    const assessments = screen.getByText("Assessments").closest("div") as HTMLElement;
    expect(within(assessments).getByText("—")).toBeInTheDocument();

    const entries = screen.getByText("Approved submissions").closest("div") as HTMLElement;
    expect(within(entries).getByText("2")).toBeInTheDocument();
  });

  it.each([
    "A neighborhood garden.",
    "A long garden narrative with field context. ".repeat(30).trim(),
  ])("shows the full description once in the body without hero controls: %s", (description) => {
    mockUsePublicGardenDetail.mockReturnValue({
      ...detailResult(),
      data: { ...detailResult().data, garden: { ...detailResult().data.garden, description } },
    });
    renderView();

    const hero = screen.getByRole("region", { name: "Solar Community Garden" });
    expect(within(hero).getByText("Austin, TX")).toBeVisible();
    expect(within(hero).queryByText(description)).not.toBeInTheDocument();
    expect(within(hero).queryByRole("button")).not.toBeInTheDocument();
    expect(within(hero).queryByRole("link")).not.toBeInTheDocument();
    const about = screen.getByRole("region", { name: "About this garden" });
    expect(within(about).getByText(description)).toBeVisible();
    expect(screen.getAllByText(description)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /See more|Show less/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /All Gardens/ })).toHaveAttribute("href", "/gardens");
  });

  it("keeps the missing-description message in the body", () => {
    mockUsePublicGardenDetail.mockReturnValue({
      ...detailResult(),
      data: { ...detailResult().data, garden: { ...detailResult().data.garden, description: "" } },
    });
    renderView();
    const about = screen.getByRole("region", { name: "About this garden" });
    expect(within(about).getByText("Garden narrative will appear here.")).toBeVisible();
  });

  it("pages the note grid locally without asking the hook for more", () => {
    const notes = Array.from({ length: 14 }, (_, i) => makeNote(i));
    mockUsePublicGardenDetail.mockReturnValue(detailResult({ fieldNotes: notes }));
    renderView();

    expect(screen.getByText("Showing 12 of 14")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show more submissions" }));

    expect(screen.getByText("Showing 14 of 14")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more submissions" })).not.toBeInTheDocument();
    // Paging is local. Asking the hook for a bigger page would be silently
    // useless: `queryKeys.public.gardenDetail` carries no page size, so the
    // cached result would come back unchanged.
    for (const call of mockUsePublicGardenDetail.mock.calls) {
      expect(call).toEqual(["solar-community-garden", { chainId: 42161 }]);
    }
  });

  it("does not load note metadata or actions until a note opens", () => {
    renderView();
    expect(mockUseWorkMetadata).not.toHaveBeenCalled();
    expect(mockUseAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Field note 0/ }));
    expect(mockUseWorkMetadata).toHaveBeenCalledWith(makeNote(0).metadata);
    expect(mockUseAction).toHaveBeenCalledWith(1, 42161, makeNote(0).id);
  });

  it("uses the exact action’s Portuguese labels even when it is outside the recent catalog", () => {
    mockUseAction.mockReturnValue({
      data: {
        id: "42161-1",
        instructions: "ipfs://action-fixture",
        title: "Planting",
        inputs: [
          { key: "seedlingsPlanted", title: "Seedlings Planted", options: [] },
          { key: "soilType", title: "Soil Type", options: ["clay"] },
        ],
        translations: {
          pt: {
            status: "reviewed",
            data: {
              title: "Plantio",
              uiConfig: {
                details: {
                  inputs: [
                    { key: "seedlingsPlanted", title: "Mudas registradas" },
                    { key: "soilType", title: "Solo observado", options: { clay: "Argila" } },
                  ],
                },
              },
            },
          },
        },
      },
    });
    const note = makeNote(0);
    note.metadata = JSON.stringify({
      details: { seedlingsPlanted: 12, soilType: "clay" },
    });
    mockUsePublicGardenDetail.mockReturnValue(detailResult({ fieldNotes: [note] }));
    renderView("/gardens/solar-community-garden", "pt");

    fireEvent.click(screen.getByRole("button", { name: /Field note 0/ }));
    expect(mockUseAction).toHaveBeenCalledWith(note.actionUID, 42161, note.id);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Mudas registradas")).toBeInTheDocument();
    expect(within(dialog).getByText("Solo observado")).toBeInTheDocument();
    expect(within(dialog).getByText("Argila")).toBeInTheDocument();
    expect(within(dialog).queryByText("Seedlings Planted")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("clay")).not.toBeInTheDocument();
  });

  it("renders repeater rows with translated child labels and options", () => {
    mockUseAction.mockReturnValue({
      data: {
        id: "42161-1",
        instructions: "ipfs://action-fixture",
        title: "Waste Sorting",
        inputs: [
          {
            key: "categoryBreakdown",
            title: "Category Breakdown",
            type: "repeater",
            repeaterFields: [
              { key: "category", title: "Category", options: ["Plastic", "Glass"] },
              { key: "weightKg", title: "Weight (kg)", options: [] },
            ],
          },
        ],
        translations: {
          pt: {
            status: "reviewed",
            data: {
              title: "Triagem de resíduos",
              uiConfig: {
                details: {
                  inputs: [
                    {
                      key: "categoryBreakdown",
                      title: "Separação por categoria",
                      repeaterFields: [
                        {
                          key: "category",
                          title: "Categoria",
                          options: { Plastic: "Plástico", Glass: "Vidro" },
                        },
                        { key: "weightKg", title: "Peso (kg)" },
                      ],
                    },
                  ],
                },
              },
            },
          },
        },
      },
    });
    const note = makeNote(0);
    note.metadata = JSON.stringify({
      details: {
        categoryBreakdown: [
          { category: "Plastic", weightKg: 15 },
          { category: "Glass", weightKg: 8 },
        ],
      },
    });
    mockUsePublicGardenDetail.mockReturnValue(detailResult({ fieldNotes: [note] }));
    renderView("/gardens/solar-community-garden", "pt");

    fireEvent.click(screen.getByRole("button", { name: /Field note 0/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Separação por categoria")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Categoria: Plástico, Peso (kg): 15; Categoria: Vidro, Peso (kg): 8")
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/\{"category"/)).not.toBeInTheDocument();
  });

  it("withholds detail keys absent from the historical action", () => {
    const note = makeNote(0);
    note.metadata = JSON.stringify({ details: { seedlingsPlanted: 12, soilType: "clay" } });
    mockUsePublicGardenDetail.mockReturnValue(detailResult({ fieldNotes: [note] }));
    renderView("/gardens/solar-community-garden", "pt");

    fireEvent.click(screen.getByRole("button", { name: /Field note 0/ }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(pt["public.gardenDetail.notes.detailsUnavailable"])
    ).toBeInTheDocument();
    expect(within(dialog).queryByText("clay")).not.toBeInTheDocument();
  });

  it.each([
    ["pending", { data: undefined, isPending: true, fetchStatus: "fetching" }],
    ["failed", { data: undefined, isError: true }],
    ["missing", { data: null }],
    ["missing instructions", { data: { inputs: [] } }],
    [
      "missing reviewed translation",
      {
        data: {
          instructions: "ipfs://action-fixture",
          inputs: [{ key: "soilType", title: "Soil", options: ["clay"] }],
        },
      },
    ],
    [
      "missing option translation",
      {
        data: {
          instructions: "ipfs://action-fixture",
          inputs: [{ key: "soilType", title: "Soil", options: ["clay"] }],
          translations: {
            pt: {
              status: "reviewed",
              data: { uiConfig: { details: { inputs: [{ key: "soilType", title: "Solo" }] } } },
            },
          },
        },
      },
    ],
    [
      "instruction fallback",
      { data: { inputs: [], instructions: "ipfs://action-fixture", instructionsFallback: true } },
    ],
  ])("withholds untranslated action-specific values when lookup is %s", (_, query) => {
    const refetch = vi.fn();
    mockUseAction.mockReturnValue({ ...query, refetch });
    const note = makeNote(0);
    note.metadata = JSON.stringify({ timeSpentMinutes: 90, details: { soilType: "clay" } });
    mockUsePublicGardenDetail.mockReturnValue(detailResult({ fieldNotes: [note] }));
    renderView("/gardens/solar-community-garden", "pt");
    fireEvent.click(screen.getByRole("button", { name: /Field note 0/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("1h 30m")).toBeInTheDocument();
    expect(within(dialog).queryByText("clay")).not.toBeInTheDocument();
    expect(
      within(dialog).getByText(
        pt[
          "isPending" in query
            ? "public.gardenDetail.notes.detailsLoading"
            : "public.gardenDetail.notes.detailsUnavailable"
        ]
      )
    ).toBeInTheDocument();
    if ("isError" in query) {
      fireEvent.click(
        within(dialog).getByRole("button", { name: pt["public.gardenDetail.retry"] })
      );
      expect(refetch).toHaveBeenCalledOnce();
    } else {
      expect(
        within(dialog).queryByRole("button", { name: pt["public.gardenDetail.retry"] })
      ).not.toBeInTheDocument();
      expect(refetch).not.toHaveBeenCalled();
    }
  });

  it("preserves numeric units in both top-level and repeater details", () => {
    mockUseAction.mockReturnValue({
      data: {
        instructions: "ipfs://action-fixture",
        inputs: [
          { key: "amount", title: "Amount", type: "number", unit: "kg" },
          {
            key: "rows",
            title: "Rows",
            type: "repeater",
            repeaterFields: [{ key: "amount", title: "Amount", type: "number", unit: "kg" }],
          },
        ],
      },
    });
    const note = makeNote(0);
    note.metadata = JSON.stringify({ details: { amount: 2, rows: [{ amount: 3 }] } });
    mockUsePublicGardenDetail.mockReturnValue(detailResult({ fieldNotes: [note] }));
    renderView();
    fireEvent.click(screen.getByRole("button", { name: /Field note 0/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Amount (kg)")).toBeInTheDocument();
    expect(within(dialog).getByText("Amount (kg): 3")).toBeInTheDocument();
  });

  it("opens a note in the source dialog and returns focus to its tile", () => {
    renderView();
    const tile = screen.getByRole("button", { name: /Field note 0/ });
    fireEvent.click(tile);

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("What happened on day 0")).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: "Recorded details" })).toBeInTheDocument();
    expect(within(dialog).getByText("1h 30m")).toBeInTheDocument();
    expect(within(dialog).getByText("Seedlings planted")).toBeInTheDocument();
    expect(within(dialog).getByText("12")).toBeInTheDocument();
    expect(within(dialog).getByText("community")).toBeInTheDocument();
    // Chain-aware: the link resolves against the same chain the notes came from.
    expect(within(dialog).getByRole("link", { name: "View Source Record" })).toHaveAttribute(
      "href",
      "https://explorer.example/42161/0xnote0"
    );

    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" })[0]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(tile).toHaveFocus();
  });

  it("titles a field note without the timestamps its stored title carries", () => {
    const stamped = "Planting Event - 2026-03-04T22:38:24.283Z - 2026-03-04T22:38:24.331Z";
    mockUsePublicGardenDetail.mockReturnValue(
      detailResult({ fieldNotes: [{ ...makeNote(0), title: stamped }] })
    );
    renderView();

    const tile = screen.getByRole("button", { name: /Planting Event/ });
    expect(within(tile).getByRole("heading", { level: 3 })).toHaveTextContent(/^Planting Event$/);
    expect(within(tile).getByAltText("Photo logged with Planting Event")).toBeInTheDocument();

    fireEvent.click(tile);
    expect(screen.getByRole("dialog", { name: "Planting Event" })).toBeInTheDocument();
  });

  it("does not publish a certificate count before the garden resolves", () => {
    // useHypercerts is disabled without a gardenId, so it reports isLoading
    // false with an empty list — which must not render as a confident 0.
    mockUsePublicGardenDetail.mockReturnValue({
      data: undefined,
      isLoading: true,
    });
    mockUseHypercerts.mockReturnValue({ hypercerts: [], isLoading: false });
    renderView();

    const certificates = screen.getByText("Certificates").closest("div") as HTMLElement;
    expect(within(certificates).queryByText("0")).not.toBeInTheDocument();
    expect(certificates.querySelector("[data-editorial-skeleton]")).toBeInTheDocument();
    expect(certificates.querySelector(".animate-pulse")).toBeNull();
  });

  it("renders the note dialog outside the transformed section", () => {
    // `.editorial-section-reveal` applies a transform, and a transformed
    // ancestor becomes the containing block for `position: fixed`. Rendered
    // in place, the dialog's overlay sizes and scrolls against the section
    // instead of the viewport.
    const { container } = renderView();
    fireEvent.click(screen.getByRole("button", { name: /Field note 0/ }));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(container.contains(dialog)).toBe(false);
    expect(dialog.closest(".editorial-section-reveal")).toBeNull();
  });

  it("never nests an interactive element inside a note tile", () => {
    const { container } = renderView();
    // The tile is itself a button. Its author uses AddressDisplay's plain variant.
    expect(container.querySelectorAll("button button")).toHaveLength(0);
    expect(container.querySelectorAll("a button, button a")).toHaveLength(0);
  });

  it("links the Support CTA to /fund?garden=<slug>", () => {
    renderView();
    expect(screen.getByRole("link", { name: "Support This Garden" })).toHaveAttribute(
      "href",
      "/fund?garden=solar-community-garden"
    );
  });

  it("offers a way back to the archive", () => {
    renderView();
    expect(screen.getByRole("link", { name: /all gardens/i })).toHaveAttribute("href", "/gardens");
  });

  it("renders Install App CTA when not installed", () => {
    renderView();
    expect(screen.getAllByText("Install App").length).toBeGreaterThanOrEqual(1);
  });

  it("shows the not-found state for unknown Gardens", () => {
    mockUsePublicGardenDetail.mockReturnValue({
      data: {
        garden: null,
        fieldNotes: [],
        gardenerCount: 0,
        assessmentCount: 0,
        totalFieldNotes: 0,
        partialData: false,
        unavailableSources: { works: false, assessments: false },
      },
      isLoading: false,
    });
    renderView("/gardens/missing-garden", "pt");
    expect(screen.getByRole("heading", { name: "Jardim não encontrado" })).toBeInTheDocument();
    expect(screen.getByText(pt["public.sharedLink.unavailableHelp"])).toBeInTheDocument();
    const hero = screen.getByRole("region", { name: "Jardim não encontrado" });
    expect(within(hero).getByText(pt["public.sharedLink.unavailableHelp"])).toBeInTheDocument();
    expect(within(hero).queryByRole("link")).not.toBeInTheDocument();
    const explore = screen.getByRole("region", { name: pt["public.gardenDetail.explore.title"] });
    expect(within(explore).getByRole("link", { name: "Explorar jardins" })).toHaveAttribute(
      "href",
      "/gardens"
    );
    expect(within(explore).getByRole("link", { name: "Solar Community Garden" })).toHaveAttribute(
      "href",
      "/gardens/solar-community-garden"
    );
    expect(screen.queryByText(pt["public.home.install.title"])).not.toBeInTheDocument();
  });
  it("distinguishes a failed read from a missing Garden", () => {
    // `getGardens` times out in production. Falling through to not-found told
    // the reader their Garden does not exist, which the page cannot know.
    const refetch = vi.fn();
    mockUsePublicGardenDetail.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch,
    });
    mockUsePublicGardens.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    renderView("/gardens/solar-community-garden");

    expect(screen.getByText("This garden could not be loaded")).toBeInTheDocument();
    expect(screen.queryByText("Garden not found")).not.toBeInTheDocument();
    const hero = screen.getByRole("region", { name: "This garden could not be loaded" });
    expect(within(hero).queryByRole("link")).not.toBeInTheDocument();
    const explore = screen.getByRole("region", { name: "Find a garden to explore" });
    expect(within(explore).getByRole("link", { name: "Browse Gardens" })).toHaveAttribute(
      "href",
      "/gardens"
    );
    expect(within(explore).getByRole("link", { name: "View Public Evidence" })).toHaveAttribute(
      "href",
      "/impact"
    );
    fireEvent.click(within(hero).getByRole("button", { name: "Try Again" }));
    expect(refetch).toHaveBeenCalled();
  });

  const refreshNotice = () => screen.queryByText(/record could not be refreshed/);

  it("keeps the record a failed refresh left, says it is not current, and reads it again", () => {
    const refetch = vi.fn();
    const failed = { ...detailResult(), isError: true, refetch };
    mockUsePublicGardenDetail.mockReturnValue(failed);
    const { unmount } = renderView();

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Solar Community Garden");
    expect(screen.queryByText("This garden could not be loaded")).not.toBeInTheDocument();
    const entries = screen.getByText("Approved submissions").closest("div") as HTMLElement;
    expect(within(entries).getByText("2")).toBeInTheDocument();
    expect(refreshNotice()).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
    unmount();

    // The read is running: the record and the notice stay, and a second press starts nothing.
    mockUsePublicGardenDetail.mockReturnValue({ ...failed, isFetching: true });
    renderView();
    expect(refreshNotice()).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("says nothing about a refresh when the record is current", () => {
    renderView();
    expect(refreshNotice()).not.toBeInTheDocument();
  });

  it("reads approved submissions again in place, without reloading the page", () => {
    const refetch = vi.fn();
    mockUsePublicGardenDetail.mockReturnValue({
      ...detailResult({ fieldNotes: [], works: true }),
      refetch,
    });
    renderView();

    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("dashes the certificate count after a failed first read, and keeps a held one", () => {
    const refetch = vi.fn();
    const certificateCount = () =>
      within(screen.getByText("Certificates").closest("div") as HTMLElement);
    mockUseHypercerts.mockReturnValue({
      hypercerts: [],
      isLoading: false,
      hasError: true,
      refetch,
    });
    const { unmount } = renderView();
    expect(certificateCount().getByText("—")).toBeInTheDocument();
    expect(certificateCount().queryByText("0")).not.toBeInTheDocument();
    expect(refreshNotice()).not.toBeInTheDocument();
    unmount();

    mockUseHypercerts.mockReturnValue({
      hypercerts: [{ id: "certificate-1", title: "Canopy survey", attestationCount: 2 }],
      isLoading: false,
      hasError: true,
      refetch,
    });
    renderView();
    expect(certificateCount().getByText("1")).toBeInTheDocument();
    expect(screen.getByText("Canopy survey")).toBeInTheDocument();
    expect(refreshNotice()).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
