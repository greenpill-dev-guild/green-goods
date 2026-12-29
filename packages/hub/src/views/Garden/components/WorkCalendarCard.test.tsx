/**
 * @vitest-environment happy-dom
 */

import type { GardenWorkCalendar } from "@green-goods/shared/hooks/admin-ui/garden/useGardenWorkspaceController";
import type { ActivityFilter, GardenActivityEvent } from "@green-goods/shared/types/garden-detail";
import enMessages from "@green-goods/shared/i18n/en";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { IntlProvider } from "react-intl";
import { describe, expect, it, vi } from "vitest";
import { WorkCalendarCard } from "./WorkCalendarCard";

vi.mock("@green-goods/shared/hooks/ens/useAddressDisplayName", () => ({
  useAddressDisplayName: () => ({ display: "Marta Silva", preferredName: "Marta Silva" }),
}));
vi.mock("@green-goods/shared/hooks/action/useAction", () => ({
  useActionsByUID: () => [],
}));

const DAY_5_SEC = Math.floor(new Date(2026, 11, 5, 11, 5).getTime() / 1000);
const DAY_4_SEC = Math.floor(new Date(2026, 11, 4, 9, 15).getTime() / 1000);

function makeCalendar(): GardenWorkCalendar {
  const day = (
    dateStr: string,
    overrides: Partial<GardenWorkCalendar["weeks"][number][number]> = {}
  ) => ({
    day: dateStr,
    inMonth: true,
    isToday: dateStr === "2026-12-05",
    isFuture: false,
    counts: { total: 0, approved: 0, pending: 0, rejected: 0, unknown: 0 },
    works: [],
    coverage: "whole" as const,
    ...overrides,
  });

  const dec5Work = {
    id: "w-1",
    title: "Compost turned at the north beds",
    actionUID: 1,
    gardenerAddress: "0x1111111111111111111111111111111111111111" as const,
    gardenAddress: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const,
    feedback: "",
    metadata: "",
    media: [],
    createdAt: DAY_5_SEC,
    status: "approved" as const,
  };

  return {
    month: "2026-12",
    monthDate: new Date(2026, 11, 1),
    isCurrentMonth: true,
    state: "ready",
    stale: false,
    refreshFailed: false,
    isFetching: false,
    complete: true,
    counts: { total: 1, approved: 1, pending: 0, rejected: 0, unknown: 0 },
    daysWithWork: 1,
    openDay: null,
    openDayWorkHref: null,
    weeks: [
      [
        day("2026-11-30", { inMonth: false }),
        day("2026-12-01"),
        day("2026-12-02"),
        day("2026-12-03"),
        day("2026-12-04"),
        day("2026-12-05", {
          counts: { total: 1, approved: 1, pending: 0, rejected: 0, unknown: 0 },
          works: [dec5Work],
        }),
        day("2026-12-06", { isFuture: true }),
      ],
    ],
    statusOf: () => "approved",
    showPreviousMonth: vi.fn(),
    showNextMonth: vi.fn(),
    showCurrentMonth: vi.fn(),
    handleOpenDay: vi.fn(),
    handleCloseDay: vi.fn(),
    retry: vi.fn() as unknown as GardenWorkCalendar["retry"],
  };
}

const EVENTS: GardenActivityEvent[] = [
  {
    id: "impact-1",
    category: "impact",
    title: "Canopy Assessment",
    description: "Assessment created",
    timestamp: DAY_5_SEC * 1000,
    href: "/garden/impact?section=assessments&item=impact-1",
  },
  {
    id: "community-1",
    category: "community",
    title: "Yield allocated",
    description: "500 USDC distributed",
    timestamp: DAY_4_SEC * 1000,
    href: "/community/payouts",
  },
];

function ActivityHarness({
  calendar = makeCalendar(),
  onOpenEvent,
}: {
  calendar?: GardenWorkCalendar;
  onOpenEvent?: (href: string) => void;
}) {
  const [filter, setFilter] = useState<ActivityFilter>("all");
  return (
    <IntlProvider locale="en" messages={enMessages}>
      <WorkCalendarCard
        calendar={calendar}
        activityEvents={EVENTS}
        activityFilter={filter}
        onActivityFilterChange={setFilter}
        onOpenEvent={onOpenEvent}
        gardenId="0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        chainId={42161}
      />
    </IntlProvider>
  );
}

describe("WorkCalendarCard (Activity tab)", () => {
  it("applies kind filter chips to both the calendar marks and the selected day rail", () => {
    render(<ActivityHarness />);
    const rail = screen.getByLabelText("Selected day");
    expect(within(rail).getByText("Compost turned at the north beds")).toBeInTheDocument();
    expect(within(rail).getByText("Canopy Assessment")).toBeInTheDocument();

    // Filtering to Impact hides work from both the day rail and the calendar summary.
    fireEvent.click(screen.getByRole("button", { name: "Impact" }));
    expect(within(rail).queryByText("Compost turned at the north beds")).not.toBeInTheDocument();
    expect(within(rail).getByText("Canopy Assessment")).toBeInTheDocument();
    expect(screen.getByText(/1 impact event on 1 day/i)).toBeInTheDocument();

    // Selecting Dec 4 under Community filter shows Dec 4's community event in the rail.
    fireEvent.click(screen.getByRole("button", { name: "Community" }));
    fireEvent.click(screen.getByRole("button", { name: /December 4/ }));
    expect(within(rail).getByText("Yield allocated")).toBeInTheDocument();
  });

  it("shows the quiet-day empty state in the rail when selecting a day without matching events", () => {
    render(<ActivityHarness />);
    const rail = screen.getByLabelText("Selected day");

    fireEvent.click(screen.getByRole("button", { name: /December 2/ }));
    expect(within(rail).getByText("Nothing happened this day")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Impact" }));
    expect(within(rail).getByText("No impact events this day")).toBeInTheDocument();
  });

  it("calls onOpenEvent when opening an activity row from the selected day rail", () => {
    const onOpenEvent = vi.fn();
    render(<ActivityHarness onOpenEvent={onOpenEvent} />);
    const rail = screen.getByLabelText("Selected day");

    fireEvent.click(within(rail).getByRole("button", { name: /Canopy Assessment/ }));
    expect(onOpenEvent).toHaveBeenCalledWith("/garden/impact?section=assessments&item=impact-1");
  });

  it("invokes month navigation handlers from the calendar header", () => {
    const calendar = makeCalendar();
    render(<ActivityHarness calendar={calendar} />);

    fireEvent.click(screen.getByRole("button", { name: /Previous month/i }));
    expect(calendar.showPreviousMonth).toHaveBeenCalledOnce();
  });
});
