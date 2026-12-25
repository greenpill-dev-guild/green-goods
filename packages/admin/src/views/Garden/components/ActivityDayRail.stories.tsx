import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { ActivityDayRail } from "./ActivityDayRail";

const meta: Meta<typeof ActivityDayRail> = {
  title: "Admin/Garden/ActivityDayRail",
  component: ActivityDayRail,
  tags: ["autodocs", "storybook-ci"],
  args: {
    selectedDay: "2026-12-05",
    filter: "all",
    daySummary: {
      day: "2026-12-05",
      cell: {
        day: "2026-12-05",
        inMonth: true,
        isToday: true,
        isFuture: false,
        counts: { total: 2, approved: 1, pending: 1, rejected: 0, unknown: 0 },
        works: [],
        coverage: "whole",
      },
      countsByKind: { work: 2, impact: 1, community: 0 },
      events: [
        {
          id: "work-1",
          kind: "work",
          title: "Compost turned at the north beds",
          description: "Submitted work",
          statusLabel: "Approved",
          statusTone: "success",
          timestamp: Date.UTC(2026, 11, 5, 11, 5),
        },
        {
          id: "impact-1",
          kind: "impact",
          title: "Autumn Canopy Assessment",
          description: "Assessment created",
          timestamp: Date.UTC(2026, 11, 5, 9, 30),
        },
      ],
    },
  },
};

export default meta;
type Story = StoryObj<typeof ActivityDayRail>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Compost turned at the north beds")).toBeVisible();
  },
};

export const Empty: Story = {
  args: {
    daySummary: {
      day: "2026-12-05",
      cell: {
        day: "2026-12-05",
        inMonth: true,
        isToday: true,
        isFuture: false,
        counts: { total: 0, approved: 0, pending: 0, rejected: 0, unknown: 0 },
        works: [],
        coverage: "whole",
      },
      countsByKind: { work: 0, impact: 0, community: 0 },
      events: [],
    },
  },
};
