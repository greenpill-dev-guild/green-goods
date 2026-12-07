import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { withAdminPrimitiveFrame } from "../../../shared/.storybook/decorators";
import {
  AdminCardSkeleton,
  AdminSkeletonItemRow,
  AdminSkeletonLine,
  type AdminSkeletonLineSize,
} from "./AdminCardSkeleton";

const meta: Meta<typeof AdminCardSkeleton> = {
  title: "Admin/Primitives/AdminCardSkeleton",
  component: AdminCardSkeleton,
  tags: ["autodocs"],
  decorators: [withAdminPrimitiveFrame],
  parameters: {
    docs: {
      description: {
        component: [
          "**AdminCardSkeleton** — draws a Hub card's loading skeleton inside its real",
          "`AdminCard` frame at its loaded size (DL-218). Placeholder bars sit in boxes",
          "matching the text line they replace (`12/16`, `14/20`, `16/24`, `22/28`),",
          "item rows match the 88px shared `ItemRow` with 56px leads, and bars use",
          "`--admin-skeleton-fill` (light and dark Well tokens) with a 1.6s opacity",
          "pulse that stops under `prefers-reduced-motion`. No spinners.",
        ].join("\n"),
      },
    },
  },
};

export default meta;
type Story = StoryObj<typeof AdminCardSkeleton>;

/** List card loading inside its real frame with 88px item rows and one status announcement. */
export const ItemRows: Story = {
  tags: ["storybook-ci"],
  args: {
    title: "Offers and Requests",
    showHeaderAction: true,
    rows: 4,
    rowLead: "icon",
    statusLabel: "Loading Promises",
  },
  render: (args) => (
    <div className="max-w-xl">
      <AdminCardSkeleton {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent("Loading Promises");
    const rows = [
      ...canvasElement.querySelectorAll<HTMLElement>('[data-skeleton="admin-item-row"]'),
    ];
    await expect(rows).toHaveLength(4);
    for (const row of rows) {
      await expect(Math.round(row.getBoundingClientRect().height)).toBe(88);
    }
    const bar = canvasElement.querySelector<HTMLElement>(".admin-skeleton-bar");
    await expect(bar).not.toBeNull();
    if (bar) {
      const style = getComputedStyle(bar);
      await expect(style.animationName).toBe("adminSkeletonPulse");
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        await expect(style.animationDuration).toBe("1.6s");
      }
    }
  },
};

const LINE_TIERS: Array<{ size: AdminSkeletonLineSize; boxPx: number; barPx: number }> = [
  { size: "12/16", boxPx: 16, barPx: 12 },
  { size: "14/20", boxPx: 20, barPx: 14 },
  { size: "16/24", boxPx: 24, barPx: 16 },
  { size: "22/28", boxPx: 28, barPx: 22 },
];

/** All four text-line tiers: each bar sits in a box matching the line height it replaces. */
export const LineScale: Story = {
  tags: ["storybook-ci"],
  render: () => (
    <AdminCardSkeleton title="Line Scale" className="max-w-md">
      <div className="space-y-3">
        {LINE_TIERS.map(({ size }) => (
          <div key={size} className="space-y-1">
            <p className="type-meta text-text-sub">{size}</p>
            <AdminSkeletonLine size={size} className="w-2/3" />
          </div>
        ))}
      </div>
    </AdminCardSkeleton>
  ),
  play: async ({ canvasElement }) => {
    for (const { size, boxPx, barPx } of LINE_TIERS) {
      const line = canvasElement.querySelector<HTMLElement>(`[data-skeleton-line="${size}"]`);
      const bar = line?.querySelector<HTMLElement>('[data-slot="bar"]');
      await expect(line).not.toBeNull();
      await expect(bar).not.toBeNull();
      if (line && bar) {
        await expect(Math.round(line.getBoundingClientRect().height)).toBe(boxPx);
        await expect(Math.round(bar.getBoundingClientRect().height)).toBe(barPx);
      }
    }
  },
};

/** Stat tiles and detail cards using 22/28 values and 12/16 labels inside real card frames. */
export const StatAndTextCards: Story = {
  render: () => (
    <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
      <AdminCardSkeleton
        showHeader={false}
        lines={[
          { size: "12/16", className: "w-24" },
          { size: "22/28", className: "w-20" },
          { size: "12/16", className: "w-40" },
        ]}
      />
      <AdminCardSkeleton
        showHeaderAction
        lines={[
          { size: "14/20", className: "w-full" },
          { size: "14/20", className: "w-5/6" },
          { size: "12/16", className: "w-1/2" },
        ]}
      />
    </div>
  ),
};

/** Side-by-side catalog of lead types (icon tile, round avatar, square photo, right amount). */
export const StateCatalog: Story = {
  render: () => (
    <div className="grid max-w-4xl gap-4 md:grid-cols-2">
      <AdminCardSkeleton title="Supporters (avatars)" rows={3} rowLead="avatar" />
      <AdminCardSkeleton title="Endowment (amounts)" rows={3} rowLead="icon" rowAmount />
      <AdminCardSkeleton title="Work photos">
        <div className="space-y-3">
          <AdminSkeletonItemRow lead="photo" />
          <AdminSkeletonItemRow lead="photo" />
        </div>
      </AdminCardSkeleton>
      <AdminCardSkeleton showHeader={false} lines={["16/24", "14/20", "12/16"]} />
    </div>
  ),
};
