/**
 * PublicFeaturedGardens — featured Gardens section on the public homepage.
 *
 * Tests the homepage masonry contract:
 * - Renders four cards (not three) when enough gardens are available.
 * - Prefers image-backed gardens over placeholder-only ones.
 * - Avoids fake stagger offsets while keeping varied card sizes.
 * - Falls back gracefully when fewer than four are available.
 *
 * @vitest-environment happy-dom
 */

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { IntlProvider } from "react-intl";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PLACEHOLDER_BANNER = "/images/no-image-placeholder.png";

const { mockUsePublicGardens } = vi.hoisted(() => ({
  mockUsePublicGardens: vi.fn(),
}));

vi.mock("@green-goods/shared/utils/styles/cn", () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
}));

vi.mock("@green-goods/shared/hooks/public/usePublicGardens", () => ({
  usePublicGardens: mockUsePublicGardens,
}));

vi.mock("@green-goods/shared/hooks/ui/useInViewReveal", () => ({
  useInViewReveal: () => ({ ref: () => undefined, revealed: true }),
}));

vi.mock("@/components/Display", () => ({
  ImageWithFallback: ({ alt, onErrorCallback }: { alt: string; onErrorCallback?: () => void }) =>
    createElement("img", {
      alt,
      "data-testid": "garden-image",
      onError: () => onErrorCallback?.(),
    }),
}));

import { publicCuration } from "../../content/publicCuration";
import { PublicFeaturedGardens } from "../../components/Public/PublicFeaturedGardens";

const messages: Record<string, string> = {
  "public.home.featured.title": "Tended places, openly recorded.",
  "public.home.featured.cta": "Browse All Gardens",
  "public.home.featured.empty": "Featured gardens will appear here as they come online.",
  "public.surface.error": "This public record is temporarily unavailable. Please try again.",
  "public.surface.retry": "Try Again",
  "public.gardens.gardeners": "{count} gardeners",
  "public.gardens.works": "{count} entries",
};

interface MakeGardenOptions {
  id: string;
  bannerImage?: string;
  lastActivityAt?: number;
  name?: string;
}

function makeGarden({
  id,
  bannerImage = "https://example.test/banner.jpg",
  lastActivityAt = 1_700_000_000,
  name,
}: MakeGardenOptions) {
  return {
    id,
    address: id,
    name: name ?? `Garden ${id}`,
    slug: `garden-${id}`,
    location: "Anywhere",
    bannerImage,
    description: "A test garden",
    lastActivityAt,
    actionCount: 5,
    gardenerCount: 3,
    stewards: [],
    evaluators: [],
  };
}

function renderSection() {
  return render(
    createElement(
      MemoryRouter,
      null,
      createElement(IntlProvider, { locale: "en", messages }, createElement(PublicFeaturedGardens))
    )
  );
}

describe("PublicFeaturedGardens", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders four garden cards in the masonry grid when enough gardens are available", () => {
    mockUsePublicGardens.mockReturnValue({
      data: [
        makeGarden({ id: "0x1" }),
        makeGarden({ id: "0x2" }),
        makeGarden({ id: "0x3" }),
        makeGarden({ id: "0x4" }),
        makeGarden({ id: "0x5" }),
      ],
      isLoading: false,
    });

    renderSection();

    const grid = screen.getByTestId("public-featured-grid");
    expect(grid.querySelectorAll("a").length).toBe(4);
  });

  it("keeps the four editorial selections in order even when a banner fails", () => {
    const names = ["TAS HUB", "GreenSofa", "Rifai Sicilia", "The Dignity Project in Vrygrond"];
    const selected = publicCuration.featuredGardens
      .slice(0, 3)
      .map((id, index) => makeGarden({ id: id.toLowerCase(), name: names[index] }));
    selected.push({
      ...makeGarden({ id: "0x9422a799e04d70e23335730f8c61dc4cf682f84e", name: names[3] }),
      actionCount: 0,
    });
    mockUsePublicGardens.mockReturnValue({
      data: [makeGarden({ id: "0xextra", lastActivityAt: 9_999_999_999 }), ...selected.reverse()],
      isLoading: false,
    });
    renderSection();
    fireEvent.error(screen.getByAltText("TAS HUB"));
    const labels = Array.from(screen.getByTestId("public-featured-grid").querySelectorAll("a")).map(
      (node) => node.getAttribute("aria-label")
    );
    expect(labels).toEqual(names);
  });

  it("uses natural masonry columns without artificial stagger offsets", () => {
    mockUsePublicGardens.mockReturnValue({
      data: [
        makeGarden({ id: "0x1" }),
        makeGarden({ id: "0x2" }),
        makeGarden({ id: "0x3" }),
        makeGarden({ id: "0x4" }),
      ],
      isLoading: false,
    });

    renderSection();

    const grid = screen.getByTestId("public-featured-grid");
    const wrappers = Array.from(grid.children);
    expect(wrappers.length).toBe(4);
    expect(wrappers.every((node) => !node.className.includes("sm:pt-12"))).toBe(true);
    expect(wrappers.every((node) => !node.className.includes("sm:-mt-6"))).toBe(true);
  });

  it("prefers image-backed gardens over placeholder-only gardens", () => {
    mockUsePublicGardens.mockReturnValue({
      data: [
        makeGarden({ id: "0xa", bannerImage: PLACEHOLDER_BANNER, name: "Placeholder One" }),
        makeGarden({ id: "0xb", bannerImage: PLACEHOLDER_BANNER, name: "Placeholder Two" }),
        makeGarden({ id: "0xc", bannerImage: "https://example.test/c.jpg", name: "Imaged C" }),
        makeGarden({ id: "0xd", bannerImage: "https://example.test/d.jpg", name: "Imaged D" }),
        makeGarden({ id: "0xe", bannerImage: "https://example.test/e.jpg", name: "Imaged E" }),
        makeGarden({ id: "0xf", bannerImage: "https://example.test/f.jpg", name: "Imaged F" }),
      ],
      isLoading: false,
    });

    renderSection();

    const grid = screen.getByTestId("public-featured-grid");
    const labels = Array.from(grid.querySelectorAll("a")).map((node) =>
      node.getAttribute("aria-label")
    );
    expect(labels).toEqual(
      expect.arrayContaining(["Imaged C", "Imaged D", "Imaged E", "Imaged F"])
    );
    expect(labels).not.toContain("Placeholder One");
    expect(labels).not.toContain("Placeholder Two");
  });

  it("does not pad the featured grid with placeholder-only gardens", () => {
    mockUsePublicGardens.mockReturnValue({
      data: [
        makeGarden({ id: "0xa", bannerImage: PLACEHOLDER_BANNER, name: "Placeholder One" }),
        makeGarden({ id: "0xb", bannerImage: "", name: "Missing Image" }),
        makeGarden({ id: "0xc", bannerImage: "https://example.test/c.jpg", name: "Imaged C" }),
        makeGarden({ id: "0xd", bannerImage: "https://example.test/d.jpg", name: "Imaged D" }),
      ],
      isLoading: false,
    });

    renderSection();

    const grid = screen.getByTestId("public-featured-grid");
    const labels = Array.from(grid.querySelectorAll("a")).map((node) =>
      node.getAttribute("aria-label")
    );
    expect(labels).toEqual(["Imaged C", "Imaged D"]);
  });

  it("replaces a featured garden when its banner fails to load", async () => {
    mockUsePublicGardens.mockReturnValue({
      data: [
        makeGarden({
          id: "0xa",
          bannerImage: "https://example.test/broken.jpg",
          lastActivityAt: 600,
          name: "Broken Featured",
        }),
        makeGarden({
          id: "0xb",
          bannerImage: "https://example.test/b.jpg",
          lastActivityAt: 500,
          name: "Imaged B",
        }),
        makeGarden({
          id: "0xc",
          bannerImage: "https://example.test/c.jpg",
          lastActivityAt: 400,
          name: "Imaged C",
        }),
        makeGarden({
          id: "0xd",
          bannerImage: "https://example.test/d.jpg",
          lastActivityAt: 300,
          name: "Imaged D",
        }),
        makeGarden({
          id: "0xe",
          bannerImage: "https://example.test/e.jpg",
          lastActivityAt: 200,
          name: "Replacement E",
        }),
      ],
      isLoading: false,
    });

    renderSection();

    expect(screen.getByLabelText("Broken Featured")).toBeInTheDocument();

    fireEvent.error(screen.getByAltText("Broken Featured"));

    await waitFor(() => {
      const grid = screen.getByTestId("public-featured-grid");
      const labels = Array.from(grid.querySelectorAll("a")).map((node) =>
        node.getAttribute("aria-label")
      );
      expect(labels).toEqual(["Imaged B", "Imaged C", "Imaged D", "Replacement E"]);
    });
  });

  it("renders fewer cards (no padding) when the data set is small", () => {
    mockUsePublicGardens.mockReturnValue({
      data: [makeGarden({ id: "0x1" }), makeGarden({ id: "0x2" })],
      isLoading: false,
    });

    renderSection();

    const grid = screen.getByTestId("public-featured-grid");
    expect(grid.querySelectorAll("a").length).toBe(2);
  });

  it("renders the empty state when no gardens are available", () => {
    mockUsePublicGardens.mockReturnValue({ data: [], isLoading: false });

    renderSection();

    expect(screen.queryByTestId("public-featured-grid")).toBeNull();
    expect(
      screen.getByText("Featured gardens will appear here as they come online.")
    ).toBeInTheDocument();
  });

  it("says a failed read is unavailable, not empty, and offers the read again", () => {
    const refetch = vi.fn();
    mockUsePublicGardens.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch,
    });

    renderSection();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This public record is temporarily unavailable. Please try again."
    );
    expect(screen.queryByText("Featured gardens will appear here as they come online.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("renders four loading skeletons while data is loading", () => {
    mockUsePublicGardens.mockReturnValue({ data: undefined, isLoading: true });

    renderSection();

    const skeleton = screen.getByTestId("public-featured-loading");
    expect(skeleton.children.length).toBe(4);
    expect(skeleton.querySelectorAll("[data-editorial-skeleton]").length).toBeGreaterThanOrEqual(4);
    expect(skeleton.querySelector(".animate-pulse")).toBeNull();
  });
});
