/**
 * @vitest-environment happy-dom
 */

import enMessages from "@green-goods/shared/i18n/en";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { IntlProvider } from "react-intl";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ImpactTab, type ImpactTabProps } from "./ImpactTab";

const GARDEN_ID = "0x0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";

function renderImpact(overrides: Partial<ImpactTabProps> = {}) {
  render(
    <IntlProvider locale="en" messages={enMessages}>
      <MemoryRouter>
        <ImpactTab
          garden={{ id: GARDEN_ID, chainId: 42161 }}
          gardenId={GARDEN_ID}
          canManage={false}
          canReview
          canCertify
          section={undefined}
          selectedItem={undefined}
          clearSection={vi.fn()}
          openSection={vi.fn()}
          assessments={[]}
          fetchingAssessments={false}
          assessmentsError={null}
          hypercerts={[]}
          hypercertsLoading={false}
          hypercertsError={null}
          domainLabels={[]}
          approvedInLastThirtyDays={0}
          {...overrides}
        />
      </MemoryRouter>
    </IntlProvider>
  );
}

describe("ImpactTab", () => {
  it("offers no View All for empty lists and points to where each is made", () => {
    renderImpact();

    expect(screen.queryByRole("link", { name: "View All" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create Hypercert" })).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/review\/certify\?.*item=create-hypercert/)
    );
    expect(screen.getByRole("link", { name: "Create Assessment" })).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/review\/assess\?.*item=create-assessment/)
    );
  });

  it("keeps the Review links from viewers who cannot create", () => {
    renderImpact({ canReview: false, canCertify: false });

    expect(screen.queryByRole("link", { name: "Create Hypercert" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Create Assessment" })).not.toBeInTheDocument();
  });

  it("opens a recent assessment from its row and marks it current only while it is open", () => {
    const openSection = vi.fn();
    const assessments = [
      { id: "a-1", title: "Canopy baseline", createdAt: 1_700_000_000 },
      { id: "a-2", title: "Soil health check", createdAt: 1_700_000_000 },
    ];
    // An activity-feed link names the item without opening the assessments section.
    renderImpact({ openSection, selectedItem: "a-1", assessments });
    expect(screen.getByRole("button", { name: /Canopy baseline/ })).not.toHaveAttribute(
      "aria-current"
    );
    cleanup();

    renderImpact({ openSection, section: "assessments", selectedItem: "a-1", assessments });
    // The opened list marks the selected record without duplicating the recent list.
    const picked = screen.getAllByText("Canopy baseline");
    expect(picked).toHaveLength(1);
    for (const title of picked) {
      expect(title.closest("[aria-current]")).toHaveAttribute("aria-current", "true");
    }
    expect(screen.getByText("Soil health check").closest("[aria-current]")).toBeNull();
    cleanup();
    renderImpact({ openSection, assessments });
    fireEvent.click(screen.getByRole("button", { name: /Soil health check/ }));
    expect(openSection).toHaveBeenCalledWith("impact", "assessments", "a-2");
  });

  it("identifies assessment domains in recent rows and the opened list without guessing unknown domains", () => {
    renderImpact({
      section: "assessments",
      assessments: [
        { id: "a-solar", title: "Energy access", domain: 0, createdAt: 1_700_000_000 },
        { id: "a-edu", title: "Garden learning", domain: 2, createdAt: 1_700_000_000 },
        { id: "a-unknown", title: "Imported assessment", domain: 9, createdAt: 1_700_000_000 },
      ],
    });

    expect(screen.getAllByText("Solar")).toHaveLength(1);
    expect(screen.getAllByText("Education")).toHaveLength(1);
    expect(screen.queryByText("Agroforestry")).not.toBeInTheDocument();
    expect(screen.getAllByText("Imported assessment")).toHaveLength(1);
  });

  it("says a failed assessments read failed, rather than reading as an empty list", () => {
    renderImpact({ assessmentsError: new Error("indexer unavailable") });

    expect(screen.getByRole("alert")).toHaveTextContent("Failed to load assessments");
    expect(screen.queryByText("No assessments found")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Create Assessment" })).not.toBeInTheDocument();
    // The summary does not count a list it could not read.
    expect(
      screen.getByText("Total Assessments").closest('[data-component="FactRow"]')
    ).toHaveTextContent("—");
  });

  it("says so in the Hypercerts section too, where the panel lists them all", () => {
    renderImpact({ section: "hypercerts", hypercertsError: new Error("indexer unavailable") });

    expect(screen.getByRole("alert")).toHaveTextContent("Failed to load hypercerts");
    expect(screen.queryByText("No hypercerts yet")).not.toBeInTheDocument();
  });

  it("says a failed hypercerts read failed, rather than reading as an empty list", () => {
    renderImpact({ hypercertsError: new Error("indexer unavailable") });

    expect(screen.getByRole("alert")).toHaveTextContent("Failed to load hypercerts");
    expect(screen.queryByRole("link", { name: "Create Hypercert" })).not.toBeInTheDocument();
    expect(
      screen.getByText("Total Hypercerts").closest('[data-component="FactRow"]')
    ).toHaveTextContent("—");
  });

  it("shows View All once a list has items", () => {
    renderImpact({
      assessments: [{ id: "a-1", title: "Canopy baseline", createdAt: 1_700_000_000 }],
    });

    expect(screen.getAllByRole("link", { name: "View All" })).toHaveLength(1);
  });

  it("dates a recent assessment by when EAS recorded it, in Unix seconds", () => {
    // Noon local time reads as Sep 23 in every time zone.
    const recordedAtSeconds = new Date(2026, 8, 23, 12).getTime() / 1000;
    renderImpact({
      assessments: [{ id: "a-1", title: "Canopy baseline", createdAt: recordedAtSeconds }],
    });

    expect(screen.getByText("Sep 23, 2026")).toBeInTheDocument();
  });

  it("groups approved work by domain and action inside one card with domain totals", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    renderImpact({
      approvedWorks: [
        {
          id: "w-1",
          actionUID: 1,
          createdAt: nowSec - 86_400,
          gardenerAddress: "0x1111111111111111111111111111111111111111",
          media: ["ipfs://a", "ipfs://b"],
        },
        {
          id: "w-2",
          actionUID: 1,
          createdAt: nowSec - 86_400,
          gardenerAddress: "0x2222222222222222222222222222222222222222",
          media: ["ipfs://c"],
        },
        {
          id: "w-3",
          actionUID: 2,
          createdAt: nowSec - 86_400,
          gardenerAddress: "0x1111111111111111111111111111111111111111",
          media: [],
        },
      ],
      actions: [
        { id: "42161-1", title: "Tree and shrub planting", domain: 1 },
        { id: "42161-2", title: "Seedling care", domain: 1 },
      ],
    });

    const card = screen.getByTestId("impact-work-by-domain-action");
    expect(card).toHaveTextContent("Work by Domain and Action");
    expect(card).toHaveTextContent("Agroforestry");
    expect(card).toHaveTextContent("Tree and shrub planting");
    expect(card).toHaveTextContent("Seedling care");
    expect(card).toHaveTextContent("2 gardeners");
    expect(card).toHaveTextContent("1 gardener");
  });
});
