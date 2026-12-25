import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { ImpactChartsSection } from "./ImpactChartsSection";
import type { ImpactDerivedMetrics } from "./impactPresentation";

const SAMPLE_METRICS: ImpactDerivedMetrics = {
  approvedCount: 42,
  approvedDelta: 6,
  contributingGardeners: 12,
  keptTotal: 9,
  keptOffers: 6,
  keptRequests: 3,
  monthSpanLabel: "Jul to Dec",
  workMonths: [
    { key: "2026-07", label: "Jul", value: 4, isCurrent: false, heightPct: 40 },
    { key: "2026-08", label: "Aug", value: 7, isCurrent: false, heightPct: 70 },
    { key: "2026-09", label: "Sep", value: 6, isCurrent: false, heightPct: 60 },
    { key: "2026-10", label: "Oct", value: 10, isCurrent: false, heightPct: 100 },
    { key: "2026-11", label: "Nov", value: 9, isCurrent: false, heightPct: 90 },
    { key: "2026-12", label: "Dec", value: 6, isCurrent: true, heightPct: 60 },
  ],
  promiseMonths: [
    {
      key: "2026-07",
      label: "Jul",
      offers: 1,
      requests: 0,
      total: 1,
      offersHeightPx: 24,
      requestsHeightPx: 0,
    },
    {
      key: "2026-08",
      label: "Aug",
      offers: 1,
      requests: 1,
      total: 2,
      offersHeightPx: 24,
      requestsHeightPx: 24,
    },
    {
      key: "2026-09",
      label: "Sep",
      offers: 1,
      requests: 0,
      total: 1,
      offersHeightPx: 24,
      requestsHeightPx: 0,
    },
    {
      key: "2026-10",
      label: "Oct",
      offers: 2,
      requests: 1,
      total: 3,
      offersHeightPx: 48,
      requestsHeightPx: 24,
    },
    {
      key: "2026-11",
      label: "Nov",
      offers: 1,
      requests: 1,
      total: 2,
      offersHeightPx: 24,
      requestsHeightPx: 24,
    },
    {
      key: "2026-12",
      label: "Dec",
      offers: 0,
      requests: 0,
      total: 0,
      offersHeightPx: 0,
      requestsHeightPx: 0,
    },
  ],
  domainGroups: [
    {
      key: "agroforestry",
      label: "Agroforestry",
      total: 26,
      actions: [
        { key: "a-1", title: "Turn Compost Bays", gardeners: 8, count: 16, widthPct: 100 },
        { key: "a-2", title: "Prune Canopy Trees", gardeners: 5, count: 10, widthPct: 63 },
      ],
    },
  ],
  peopleInKeptPromises: { gaveHelp: 4, receivedHelp: 3, didBoth: 2 },
  photoCount: 31,
};

const meta: Meta<typeof ImpactChartsSection> = {
  title: "Admin/Garden/ImpactChartsSection",
  component: ImpactChartsSection,
  tags: ["autodocs", "storybook-ci"],
  parameters: { layout: "padded" },
};

export default meta;
type Story = StoryObj<typeof ImpactChartsSection>;

export const Default: Story = {
  args: {
    metrics: SAMPLE_METRICS,
    approvedDisplayCount: 42,
    domainLabels: ["Agroforestry"],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Approved Work by Month")).toBeVisible();
    await expect(canvas.getByText("Promises Kept by Month")).toBeVisible();
    await expect(canvas.getByText("Turn Compost Bays")).toBeVisible();
  },
};

export const Empty: Story = {
  args: {
    metrics: { ...SAMPLE_METRICS, approvedCount: 0, domainGroups: [] },
    approvedDisplayCount: 0,
    domainLabels: ["Agroforestry", "Water"],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No activity yet")).toBeVisible();
  },
};
