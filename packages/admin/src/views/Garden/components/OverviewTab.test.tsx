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
  pendingWorkCount = 0,
  oldestPendingAt = null,
  poolSummary = {
    status: "open" as const,
    hasSeason: true,
    openCount: 14,
    pastDueCount: 1,
    keptCount: 21,
  },
  openJoining = true,
  joinRequestsWaiting,
  mode = "health",
  overviewAlerts = [],
  endowmentPaused = false,
  isLoading = false,
}: {
  activity?: GardenActivityEvent[];
  pendingWorkCount?: number;
  oldestPendingAt?: number | null;
  poolSummary?: {
    status: "open" | "paused" | "not-ready" | "ready" | "closed" | "composted" | "unknown";
    hasSeason: boolean;
    openCount: number;
    pastDueCount: number;
    keptCount: number;
    pendingReviewCount?: number;
    seasonName?: string;
    seasonKeptOfMade?: { kept: number; made: number };
  } | null;
  openJoining?: boolean;
  joinRequestsWaiting?: number;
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
          updateQueryState={vi.fn()}
          overviewAlerts={overviewAlerts}
          gardenHealthLabel="Saudável"
          approvedInRangeCount={1}
          impactVelocityDelta={0}
          oldestPendingAt={oldestPendingAt}
          poolSummary={poolSummary}
          openJoining={openJoining}
          joinRequestsWaiting={joinRequestsWaiting}
          activityFilter="all"
          setActivityFilter={vi.fn()}
          filteredActivityEvents={activity}
          isLoading={isLoading}
          pendingWorkCount={pendingWorkCount}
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
  it("renders a full-width stat strip, expandable What Needs You, latest 5 Recent Activity with Open Activity link, and full Garden Status rows", () => {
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
      pendingWorkCount: 3,
      oldestPendingAt: Date.now() - 2 * DAY_MS,
    });

    // Health stats match the board: Waiting on Review + Open Promises.
    expect(screen.getByText(pt["hub.garden.health.stat.waitingReview"])).toBeInTheDocument();
    expect(screen.getByText(pt["hub.garden.health.stat.openPromises"])).toBeInTheDocument();
    expect(screen.getByText("14")).toBeInTheDocument();

    // Bounded preview shows 5 alerts, then "Show All 7" reveals the rest.
    expect(screen.getByText("Alert 4")).toBeInTheDocument();
    expect(screen.queryByText("Alert 5")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ver todas (7)" }));
    expect(screen.getByText("Alert 5")).toBeInTheDocument();
    expect(screen.getByText("Alert 6")).toBeInTheDocument();

    expect(container.querySelectorAll(".gg-item-row")).toHaveLength(5);
    expect(screen.queryByText("Work 5")).not.toBeInTheDocument();

    const openActivity = screen.getByRole("link", {
      name: pt["hub.garden.health.openActivity"],
    });
    expect(openActivity).toHaveAttribute(
      "href",
      "/garden/activity?gardenId=0x1111111111111111111111111111111111111111"
    );

    // Garden Status holds Endowment (Deposits Paused), Promise Pool pill, Joining, and Karma GAP.
    const statusCard = container.querySelector('[data-component="GardenStatusCard"]');
    expect(statusCard).not.toBeNull();
    expect(statusCard).toHaveTextContent(pt["hub.garden.health.status.depositsPaused"]);
    expect(statusCard).toHaveTextContent(pt["hub.garden.health.status.promisePool"]);
    expect(statusCard).toHaveTextContent(pt["hub.garden.pool.status.open"]);
    expect(statusCard).toHaveTextContent(pt["hub.garden.health.status.joining"]);
    expect(statusCard).toHaveTextContent(pt["hub.garden.health.status.joiningOpen"]);
    expect(statusCard).toHaveTextContent(pt["hub.garden.health.status.karmaGap"]);
    expect(statusCard).toHaveTextContent(pt["hub.garden.karma.status.synced"]);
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
    expect(
      screen.getByText(
        new Intl.DateTimeFormat("pt", { dateStyle: "medium" }).format(activity[0].timestamp)
      )
    ).toBeInTheDocument();
    expect(screen.queryByText("1 month ago")).not.toBeInTheDocument();
  });

  it("shows Waiting on Review oldest age and Open Promises empty-pool fallback", () => {
    renderOverview({
      pendingWorkCount: 4,
      oldestPendingAt: Date.now() - 3 * DAY_MS,
      poolSummary: null,
    });

    expect(screen.getByText("Mais antiga aguardando há 3 dias")).toBeInTheDocument();
    expect(screen.getByText(pt["hub.garden.health.stat.noPool"])).toBeInTheDocument();
  });

  it("renders Health details (pending reviews, active season kept-of-made, and waiting join requests) and hides unloaded details", () => {
    const { container, rerender } = renderOverview({
      poolSummary: {
        status: "open",
        hasSeason: true,
        openCount: 14,
        pastDueCount: 1,
        keptCount: 21,
        pendingReviewCount: 2,
        seasonName: "Inverno 2026",
        seasonKeptOfMade: { kept: 21, made: 30 },
      },
      openJoining: true,
      joinRequestsWaiting: 5,
    });

    expect(screen.getByText("2 para revisar, 1 vencidas")).toBeInTheDocument();
    const statusCard = container.querySelector('[data-component="GardenStatusCard"]');
    expect(statusCard).toHaveTextContent("Inverno 2026, 21 de 30 cumpridas.");
    expect(statusCard).toHaveTextContent(
      `${pt["hub.garden.health.status.joiningOpenDetail"]} 5 estão aguardando.`
    );

    rerender(
      <IntlProvider locale="pt" messages={pt}>
        <MemoryRouter>
          <RouteProbe />
          <OverviewTab
            gardenId="0x1111111111111111111111111111111111111111"
            canManage={false}
            mode="health"
            section={undefined}
            selectedItem={undefined}
            selectedRange="30d"
            clearSection={vi.fn()}
            updateQueryState={vi.fn()}
            overviewAlerts={[]}
            gardenHealthLabel="Saudável"
            approvedInRangeCount={1}
            impactVelocityDelta={0}
            oldestPendingAt={null}
            poolSummary={{
              status: "open",
              hasSeason: true,
              openCount: 14,
              pastDueCount: 1,
              keptCount: 21,
            }}
            openJoining={true}
            activityFilter="all"
            setActivityFilter={vi.fn()}
            filteredActivityEvents={[]}
            isLoading={false}
            pendingWorkCount={0}
            assessmentCount30d={0}
            gardenerCount={1}
            treasuryBalance="0"
            karmaIntegration={karmaIntegration}
            endowmentPaused={false}
          />
        </MemoryRouter>
      </IntlProvider>
    );

    expect(screen.getByText("1 vencidas")).toBeInTheDocument();
    expect(screen.queryByText(/para revisar/)).not.toBeInTheDocument();
    expect(screen.queryByText(/cumpridas/)).not.toBeInTheDocument();
    expect(screen.queryByText(/aguardando\./)).not.toBeInTheDocument();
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
