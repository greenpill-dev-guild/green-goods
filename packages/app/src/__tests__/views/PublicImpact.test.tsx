/**
 * Public Impact View Tests
 *
 * Locks the v1 evidence ledger contract:
 * - Confirmed counts come from `usePublicStats` (not `useGardens`).
 * - Evidence cards come from `usePublicImpactEvidence` and open a
 *   source-anchored dialog.
 * - Honest states: loading, empty, EAS error, partialData,
 *   sourceLimitReached.
 *
 * @vitest-environment happy-dom
 */

import { fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { IntlProvider } from "react-intl";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockStats = {
  gardenCount: 5,
  contributorCount: 12,
  fieldNoteCount: 30,
  attestationCount: 7,
};

const mockSliceReady = {
  records: [
    {
      id: "assessment:0xabcd",
      kind: "assessment" as const,
      gardenId: "0x1",
      gardenName: "Solar Garden",
      title: "Q3 Soil Renewal",
      summary: "Restoration of 2 acres of degraded land",
      domain: 1,
      timeWindow: { start: 1700000000, end: 1710000000 },
      easUid: "0xabcd",
      sourceAvailable: true,
      createdAt: 1710000000,
    },
    {
      id: "assessment:0xdef0",
      kind: "assessment" as const,
      gardenId: "0x2",
      gardenName: "Compost Hub",
      title: "Composting Pilot",
      domain: 3,
      sourceAvailable: false,
      createdAt: 1690000000,
    },
  ],
  page: 1,
  pageSize: 12,
  totalFetchedRecords: 2,
  partialData: false,
  sourceLimitReached: false,
  certificateCount: 0,
  status: "ready" as const,
};

const mockUsePublicStats = vi.fn();
const mockUsePublicImpactEvidence = vi.fn();
const mockUsePublicGardens = vi.fn();
const mockUseGardens = vi.fn();
const mockUsePublicCommitmentImpact = vi.fn();

vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", () => ({
  useGardens: () => mockUseGardens(),
}));

vi.mock("@green-goods/shared/hooks/public/usePublicStats", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    usePublicStats: () => mockUsePublicStats(),
  };
});

vi.mock("@green-goods/shared/hooks/public/usePublicImpactEvidence", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    usePublicImpactEvidence: () => mockUsePublicImpactEvidence(),
  };
});

vi.mock("@green-goods/shared/hooks/public/usePublicGardens", async (importOriginal) => {
  return {
    ...(await importOriginal()),
    usePublicGardens: () => mockUsePublicGardens(),
  };
});

vi.mock("@green-goods/shared/hooks/public/usePublicCommitmentImpact", () => ({
  usePublicCommitmentImpact: () => mockUsePublicCommitmentImpact(),
}));

import ImpactPage from "../../views/Public/Impact";

const messages: Record<string, string> = {
  "public.impact.heroTitle": "See how Garden work becomes evidence",
  "public.impact.heroLede":
    "Green Goods turns documented regenerative work into public evidence through Assessments and, when ready, Impact Certificates.",
  "public.impact.totalAssessments": "Assessments",
  "public.impact.totalGardens": "Gardens",
  "public.impact.totalWork": "Work",
  "public.impact.evidence.empty": "Assessment evidence will appear here.",
  "public.impact.evidence.error": "Evidence is temporarily unavailable.",
  "public.impact.evidence.partialData": "Showing partial evidence.",
  "public.impact.evidence.sourceLimitReached": "Capped slice.",
  "public.impact.evidence.viewSource": "View Source",
  "public.impact.evidence.noSource": "Source pending",
  "public.impact.evidence.thumbnailFallback": "no image",
  "public.impact.proof.notPublicYet": "Not public yet",
  "public.impact.kind.all": "All",
  "public.impact.kind.assessment": "Assessment",
  "public.impact.kind.work": "Submission",
  "public.impact.kind.certificate": "Impact Certificate",
  "public.impact.totalCertificates": "Impact Certificates",
  "public.impact.proof.certificatesNote":
    "Approved submissions bundled into a shareable public record.",
  "public.impact.filters.kind": "Kind",
  "public.impact.filters.domain": "Domain",
  "public.impact.pipeline.title": "From plan to public proof, season after season.",
  "public.impact.pipeline.intro":
    "Each Garden moves through three stages of evidence — and starts again.",
  "public.impact.ledger.title": "Recent evidence across Gardens.",
  "public.actions.domain.all": "All",
  "app.domain.tab.solar": "Solar",
  "app.domain.tab.agro": "Agroforestry",
  "app.domain.tab.education": "Education",
  "app.domain.tab.waste": "Waste",
};

function renderView() {
  return render(
    createElement(
      MemoryRouter,
      null,
      createElement(IntlProvider, { locale: "en", messages }, createElement(ImpactPage))
    )
  );
}

describe("ImpactPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUsePublicStats.mockReturnValue({ data: mockStats, isLoading: false });
    mockUsePublicImpactEvidence.mockReturnValue({ data: mockSliceReady, isLoading: false });
    mockUsePublicGardens.mockReturnValue({ data: [], isLoading: false });
    mockUseGardens.mockReturnValue({ data: [] });
    // § 02 commitments band has its own suite (`commitment-editorial.test.tsx`);
    // here it is pinned to a still-loading read so its figures cannot collide
    // with the proof-marker counts this suite asserts on.
    mockUsePublicCommitmentImpact.mockReturnValue({ data: undefined, isLoading: true });
  });

  it("renders the editorial hero", () => {
    renderView();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /see how garden work becomes evidence/i
    );
  });

  it("renders confirmed proof markers from usePublicStats, and no figure it cannot read", () => {
    renderView();
    const proof = document.querySelector(
      'section[aria-labelledby="public-impact-proof-title"]'
    ) as HTMLElement;
    expect(within(proof).getByRole("link", { name: /How we count/ })).toHaveAttribute(
      "href",
      "https://docs.greengoods.app/community/public-metrics"
    );
    expect(within(proof).getByRole("link", { name: /See endowment/ })).toHaveAttribute(
      "href",
      "/fund"
    );
    const markers = Array.from(proof.querySelectorAll("dl > div")).map((marker) => [
      marker.querySelector("dt")?.textContent,
      marker.querySelector("dd")?.textContent,
    ]);
    expect(markers).toEqual([
      ["Garden members", "12"],
      ["Approved submissions", "30"],
      ["Assessments", "7"],
    ]);
    // The garden count closes the strip as a sentence, not as a figure of its own.
    expect(within(proof).getByText("Across 5 gardens with approved work.")).toBeInTheDocument();
    // No certificate count exists to read yet, so the row does not carry one.
    expect(within(proof).queryByText(/Impact Certificates/)).toBeNull();
  });

  // The row carries the certificate figure once one is public, from the slice's count, which
  // runs past the ledger's record cap.
  it("adds Impact Certificates to the proof row once the evidence holds one", () => {
    const certificate = {
      id: "certificate:1",
      kind: "certificate" as const,
      gardenId: "0x1",
      gardenName: "Solar Garden",
      title: "First harvest",
      sourceAvailable: true,
      createdAt: 1715000000,
    };
    mockUsePublicImpactEvidence.mockReturnValue({
      data: {
        ...mockSliceReady,
        records: [...mockSliceReady.records, certificate],
        certificateCount: 1,
      },
      isLoading: false,
    });
    renderView();
    const proof = document.querySelector(
      'section[aria-labelledby="public-impact-proof-title"]'
    ) as HTMLElement;
    const last = Array.from(proof.querySelectorAll("dl > div")).at(-1) as HTMLElement;
    expect(last.querySelector("dt")).toHaveTextContent("Impact Certificates");
    expect(last.querySelector("dd")).toHaveTextContent("1");
  });

  it("renders a stats read that settled without data as unavailable, never as zero", () => {
    mockUsePublicStats.mockReturnValue({ data: undefined, isLoading: false });
    renderView();
    const proof = document.querySelector(
      'section[aria-labelledby="public-impact-proof-title"]'
    ) as HTMLElement;
    expect(within(proof).getAllByText("Not available right now")).toHaveLength(3);
    expect(within(proof).queryByText("Not public yet")).toBeNull();
    expect(within(proof).queryByText("0")).toBeNull();
  });

  it("dashes out only the count the stats read could not establish", () => {
    mockUsePublicStats.mockReturnValue({
      data: { ...mockStats, fieldNoteCount: null },
      isLoading: false,
    });
    renderView();
    const proof = document.querySelector(
      'section[aria-labelledby="public-impact-proof-title"]'
    ) as HTMLElement;
    expect(within(proof).getAllByText("Not available right now")).toHaveLength(1);
    expect(within(proof).getByText("7")).toBeInTheDocument();
    expect(within(proof).queryByText("30")).toBeNull();
  });

  it("renders evidence cards with their titles in an image-forward grid", () => {
    renderView();
    expect(screen.getByText("Q3 Soil Renewal")).toBeInTheDocument();
    expect(screen.getByText("Composting Pilot")).toBeInTheDocument();
    // Each card is an accessible button labelled by record.title.
    expect(screen.getByRole("button", { name: "Q3 Soil Renewal" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Composting Pilot" })).toBeInTheDocument();
  });

  it("titles a work record without the timestamps its stored title carries, and no other kind", () => {
    const stamps = " - 2026-04-23T18:44:24.803Z - 2026-04-23T18:44:25.160Z";
    const base = { gardenId: "0x1", gardenName: "Solar Garden", sourceAvailable: true };
    const work = { ...base, id: "work:0x9", kind: "work" as const, createdAt: 1720000000 };
    const certificate = { ...base, id: "certificate:0x7", kind: "certificate" as const };
    mockUsePublicImpactEvidence.mockReturnValue({
      data: {
        ...mockSliceReady,
        records: [
          { ...work, title: `Cleanup Event${stamps}`, easUid: "0x9" },
          { ...certificate, title: `Harvest Record${stamps}`, createdAt: 1715000000 },
          ...mockSliceReady.records,
        ],
      },
      isLoading: false,
    });
    renderView();

    const card = screen.getByRole("button", { name: "Cleanup Event" });
    expect(within(card).getByRole("heading", { level: 3 })).toHaveTextContent(/^Cleanup Event$/);
    // A certificate keeps the title it was minted with, whatever it ends in.
    expect(screen.getByRole("button", { name: `Harvest Record${stamps}` })).toBeInTheDocument();

    fireEvent.click(card);
    expect(screen.getByRole("dialog", { name: "Cleanup Event" })).toBeInTheDocument();
  });

  it("returns focus to the evidence card when its record closes", () => {
    renderView();
    const card = screen.getByRole("button", { name: "Composting Pilot" });
    // A bare click moves no focus, as a click or tap on a button moves none in Safari.
    fireEvent.click(card);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(card).toHaveFocus();
  });

  // Prev and Next sit under the last card; staying there after a page turn left the
  // visitor looking at the bottom of a list they had not seen (QA review, 2026-10-12).
  it("brings the visitor to the ledger's top, with focus on its heading, when the page turns", () => {
    const records = Array.from({ length: 13 }, (_, index) => ({
      id: `work:${index}`,
      kind: "work" as const,
      gardenId: "0x1",
      gardenName: "Solar Garden",
      title: `Record ${index + 1}`,
      domain: 0,
      sourceAvailable: true,
      createdAt: 1710000000 - index,
    }));
    mockUsePublicImpactEvidence.mockReturnValue({
      data: { ...mockSliceReady, records, totalFetchedRecords: records.length },
      isLoading: false,
    });
    const scrollIntoView = vi.fn();
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    try {
      renderView();
      const heading = screen.getByRole("heading", {
        level: 2,
        name: "Recent evidence across Gardens.",
      });

      fireEvent.click(screen.getByRole("button", { name: /Next/ }));

      expect(screen.getByText("Record 13")).toBeInTheDocument();
      expect(scrollIntoView).toHaveBeenCalledOnce();
      expect(scrollIntoView.mock.contexts[0]).toBe(heading.closest("header"));
      expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
      expect(heading).toHaveFocus();
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", original);
      else delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  // PUB-047: a kind's count is what choosing it would show, under the domain and garden in force.
  it("counts each record kind within the chosen domain", () => {
    renderView();
    const filters = screen.getByRole("navigation", {
      name: "Filter evidence by record kind, domain, and garden",
    });
    const kindChip = (label: string | RegExp) =>
      within(filters).getAllByRole("button", { name: label })[0];
    expect(kindChip(/^All/)).toHaveTextContent("2");
    expect(kindChip(/^Assessment/)).toHaveTextContent("2");

    fireEvent.click(within(filters).getByRole("button", { name: /^Waste/ }));
    expect(kindChip(/^All/)).toHaveTextContent("1");
    expect(kindChip(/^Assessment/)).toHaveTextContent("1");
  });

  it("offers indexed gardens before their first approved work and omits editorial exclusions", () => {
    mockUseGardens.mockReturnValue({
      data: [
        { id: "0x1", name: "Solar Garden" },
        { id: "0x3", name: "Dignity" },
        { id: "0x4", name: "New Community Garden" },
        { id: "0x5", name: "Unnamed Garden", location: "Unknown Location" },
        { id: "0x26c32e54f23af9f9fcc757414c76e56e3fb176e2", name: "Vida Verde" },
        { id: "0xd1f8e787a325f91f5d4be2d30ea1e67b19e28b30", name: "Growecosystems" },
        { id: "0x1121218d5e017b57c6df3b5a001a991bdb910338", name: "DeCleanup" },
        { id: "0x35077caf6fbef1d5677d318a198c9c47c61bb976", name: "Mama Gardens" },
      ],
    });

    renderView();
    const [picker] = screen.getAllByRole("combobox", { name: "Garden" });
    expect(
      within(picker)
        .getAllByRole("option")
        .map((option) => option.textContent)
    ).toEqual(["All gardens", "Dignity", "New Community Garden", "Solar Garden"]);

    fireEvent.change(picker, { target: { value: "0x3" } });
    expect(screen.getByText("Assessment evidence will appear here.")).toBeInTheDocument();
  });

  it("shows loading skeletons while evidence is loading", () => {
    mockUsePublicImpactEvidence.mockReturnValue({ data: undefined, isLoading: true });
    const { container } = renderView();
    expect(container.querySelectorAll("[data-editorial-skeleton]").length).toBeGreaterThanOrEqual(
      3
    );
    expect(container.querySelector(".animate-pulse")).toBeNull();
  });

  it("shows the empty evidence state when no records load", () => {
    mockUsePublicImpactEvidence.mockReturnValue({
      data: { ...mockSliceReady, records: [], status: "empty" },
      isLoading: false,
    });
    renderView();
    expect(screen.getByText("Assessment evidence will appear here.")).toBeInTheDocument();
  });

  it("shows the EAS-failure state when the slice reports `error`", () => {
    mockUsePublicImpactEvidence.mockReturnValue({
      data: { ...mockSliceReady, status: "error", errorCode: "eas_unavailable" },
      isLoading: false,
    });
    renderView();
    expect(screen.getByText("Evidence is temporarily unavailable.")).toBeInTheDocument();
  });

  it("keeps the records it has when a refresh fails, and fails without any", () => {
    mockUsePublicImpactEvidence.mockReturnValue({
      data: mockSliceReady,
      isLoading: false,
      isError: true,
    });
    const { unmount } = renderView();
    expect(screen.queryByText("Evidence is temporarily unavailable.")).not.toBeInTheDocument();
    expect(screen.getByText(mockSliceReady.records[0].title)).toBeInTheDocument();
    unmount();

    mockUsePublicImpactEvidence.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    });
    renderView();
    expect(screen.getByText("Evidence is temporarily unavailable.")).toBeInTheDocument();
  });

  it("surfaces partialData and sourceLimitReached banners", () => {
    mockUsePublicImpactEvidence.mockReturnValue({
      data: {
        ...mockSliceReady,
        partialData: true,
        sourceLimitReached: true,
        status: "partial",
        totalFetchedRecords: 100,
      },
      isLoading: false,
    });
    renderView();
    expect(screen.getByText("Showing partial evidence.")).toBeInTheDocument();
    expect(screen.getByText("Capped slice.")).toBeInTheDocument();
  });
});
