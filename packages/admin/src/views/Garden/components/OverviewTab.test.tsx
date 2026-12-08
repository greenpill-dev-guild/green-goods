/**
 * @vitest-environment happy-dom
 */

import type { GardenActivityEvent } from "@green-goods/shared/types/garden-detail";
import type { KarmaIntegrationController } from "@green-goods/shared/hooks/garden/useKarmaIntegration";
import pt from "@green-goods/shared/i18n/pt.json";
import { render, screen, fireEvent } from "@testing-library/react";
import { IntlProvider } from "react-intl";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { OverviewTab } from "./OverviewTab";

vi.mock("@green-goods/shared/hooks/ens/useAddressDisplayName", () => ({
  useAddressDisplayName: () => ({ display: "", preferredName: null }),
}));
vi.mock("./GardenSetupCard", () => ({ GardenSetupPanel: () => null }));
vi.mock("@green-goods/shared/hooks/action/useAction", () => ({
  useActionsByUID: () => [
    { id: "42161-7", slug: "agro.harvest_yield", title: "Harvest & Yield Record", inputs: [] },
  ],
}));

const karmaIntegration = {
  status: {
    status: "synced",
    chainId: 42161,
    gardenAddress: "0x0000000000000000000000000000000000000001",
    projectUID: null,
    profileUrl: "https://www.karmahq.org/project/test-garden",
    syncVersion: 1,
    requiredSyncVersion: 1,
    reason: null,
  },
  profileUrl: "https://www.karmahq.org/project/test-garden",
  canReconcile: true,
  isLoading: false,
  isFetching: false,
  isReconciling: false,
  isPending: false,
  error: null,
  reconcile: vi.fn(async () => undefined),
  signatures: 1,
  progress: null,
  hold: null,
  isSettlingHold: false,
  checkHoldAgain: vi.fn(async () => undefined),
  moveOnFromHold: vi.fn(async () => undefined),
} satisfies KarmaIntegrationController;

const DAY_MS = 24 * 60 * 60 * 1000;

function RouteProbe() {
  return <output aria-label="Route">{useLocation().pathname}</output>;
}

function renderOverview({
  activity = [],
  medianReviewLatencyMs = null,
  mode = "health",
  overviewAlerts = [],
  endowmentPaused = false,
  isLoading = false,
}: {
  activity?: GardenActivityEvent[];
  medianReviewLatencyMs?: number | null;
  mode?: "health" | "activity";
  overviewAlerts?: Array<{
    key: string;
    severity: "warn" | "critical";
    label: string;
    onAction: () => void;
  }>;
  endowmentPaused?: boolean;
  isLoading?: boolean;
}) {
  return render(
    <IntlProvider locale="pt" messages={pt}>
      <MemoryRouter>
        <RouteProbe />
        <OverviewTab
          gardenId="0x1111111111111111111111111111111111111111"
          canManage={false}
          mode={mode}
          section={undefined}
          selectedItem={undefined}
          selectedRange="30d"
          clearSection={vi.fn()}
          openSection={vi.fn()}
          updateQueryState={vi.fn()}
          overviewAlerts={overviewAlerts}
          gardenHealthLabel="Saudável"
          approvedInRangeCount={1}
          impactVelocityDelta={0}
          medianReviewLatencyMs={medianReviewLatencyMs}
          activityFilter="all"
          setActivityFilter={vi.fn()}
          filteredActivityEvents={activity}
          isLoading={isLoading}
          pendingWorkCount={0}
          assessmentCount30d={0}
          gardenerCount={1}
          treasuryBalance="0"
          karmaIntegration={karmaIntegration}
          endowmentPaused={endowmentPaused}
        />
      </MemoryRouter>
    </IntlProvider>
  );
}

describe("OverviewTab", () => {
  it("renders a full-width stat strip, bounded What Needs You, latest 5 Recent Activity with Open Activity link, and Deposits Paused in Garden Status", () => {
    const activity = Array.from({ length: 8 }, (_, index) => ({
      id: `event-${index}`,
      category: "work" as const,
      title: `Work ${index}`,
      description: "Submitted work",
      statusLabel: "Pending",
      href: `/review/work/event-${index}`,
      timestamp: Date.now() - index * DAY_MS,
    }));
    const alerts = Array.from({ length: 7 }, (_, index) => ({
      key: `alert-${index}`,
      severity: "warn" as const,
      label: `Alert ${index}`,
      onAction: vi.fn(),
    }));
    const { container } = renderOverview({
      activity,
      overviewAlerts: alerts,
      endowmentPaused: true,
    });

    // Bounded previews: at most 5 alerts and latest 5 activity rows.
    expect(screen.getByText("Alert 4")).toBeInTheDocument();
    expect(screen.queryByText("Alert 5")).not.toBeInTheDocument();
    expect(container.querySelectorAll(".gg-item-row")).toHaveLength(5);
    expect(screen.queryByText("Work 5")).not.toBeInTheDocument();

    const openActivity = screen.getByRole("link", {
      name: pt["hub.garden.health.openActivity"],
    });
    expect(openActivity).toHaveAttribute(
      "href",
      "/garden/activity?gardenId=0x1111111111111111111111111111111111111111"
    );

    // Deposits Paused notice lives inside the Garden Status card in the rail.
    const statusCard = container.querySelector('[data-component="GardenStatusCard"]');
    expect(statusCard).not.toBeNull();
    expect(statusCard).toHaveTextContent(pt["hub.garden.health.status.depositsPaused"]);
  });

  it("renders GardenTabSkeleton when loading without spinners", () => {
    renderOverview({ isLoading: true });
    expect(screen.getByText(pt["hub.garden.loading.health"])).toHaveAttribute("role", "status");
  });

  it.each([
    false,
    true,
  ])("localizes work titles and relative times, generated title: %s", (hasGeneratedTitle) => {
    const activity: GardenActivityEvent[] = [
      {
        id: "work-harvest",
        category: "work",
        actionUID: 7,
        title: hasGeneratedTitle
          ? "Trabalho sem título"
          : "Harvest & Yield Record - 2026-07-08T12:34:00.000Z",
        hasGeneratedTitle,
        description: "Aprovado · 8 de jul. de 2026",
        timestamp: Date.now() - 31 * DAY_MS,
        itemId: "work-harvest",
      },
    ];

    renderOverview({ activity });

    expect(screen.getByText(/^Registro de colheita/)).toBeInTheDocument();
    expect(screen.queryByText(/^Harvest & Yield Record/)).not.toBeInTheDocument();
    // Last Activity reads as an age; an activity row older than a week reads as its date.
    expect(screen.getAllByText("há 1 mês")).toHaveLength(1);
    expect(
      screen.getByText(
        new Intl.DateTimeFormat("pt", { dateStyle: "medium" }).format(activity[0].timestamp)
      )
    ).toBeInTheDocument();
    expect(screen.queryByText("1 month ago")).not.toBeInTheDocument();
  });

  it.each([
    [null, "Não disponível"],
    [5 * 60 * 60 * 1000, "Menos de um dia"],
    [3 * DAY_MS, "3 dias"],
    [21 * DAY_MS, "3 semanas"],
  ])("shows a %s ms median review time as %s", (medianReviewLatencyMs, label) => {
    renderOverview({ medianReviewLatencyMs });

    expect(screen.getByText(label)).toBeInTheDocument();
  });
  it("shows twenty ItemRows under day labels before Show More reveals the rest", () => {
    const activity = Array.from({ length: 23 }, (_, index) => ({
      id: `event-${index}`,
      category: "work" as const,
      title: `Work ${index}`,
      description: "Submitted work",
      statusLabel: "Pending",
      href: `/review/work/event-${index}`,
      timestamp: 1_790_000_000_000 - index * DAY_MS,
    }));
    const { container } = renderOverview({ activity, mode: "activity" });
    expect(container.querySelectorAll(".gg-item-row")).toHaveLength(20);
    expect(screen.queryByText("Work 20")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: new Intl.DateTimeFormat("pt", { dateStyle: "full" }).format(activity[0].timestamp),
      })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: pt["app.common.showMore"] }));
    expect(container.querySelectorAll(".gg-item-row")).toHaveLength(23);
    expect(
      screen.queryByRole("button", { name: pt["app.common.showMore"] })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Work 22/ }));
    expect(screen.getByLabelText("Route")).toHaveTextContent("/review/work/event-22");
  });
});
