import { Button } from "@green-goods/shared/components/Button";
import { SheetBody } from "@green-goods/shared/components/Canvas/SheetBody";
import { SheetFooter } from "@green-goods/shared/components/Canvas/SheetFooter";
import type { Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { withAdminPrimitiveFrame } from "../../../shared/.storybook/decorators";
import { AdminSideSheet } from "./AdminSideSheet";

const meta: Meta<typeof AdminSideSheet> = {
  title: "Admin/Primitives/AdminSideSheet",
  component: AdminSideSheet,
  tags: ["autodocs"],
  decorators: [withAdminPrimitiveFrame],
  parameters: {
    docs: {
      description: {
        component: [
          "**AdminSideSheet** - M3 modal side sheet reserved for the three",
          "global AppBar surfaces (Profile, Settings, Notifications).",
          "AdminDialog's sibling: same scrim, hairline header, close button,",
          "tone re-establishment, and instant-exit handling - only the",
          "geometry differs.",
          "",
          "**Responsive**: right-docked canvas-embedded panel at >= 640px,",
          "full-width bottom sheet below (the mobile notification",
          "bell keeps its glance-and-dismiss behavior).",
          "",
          "**Scope**: workspace action/detail/creation overlays stay centered",
          "`AdminDialog`s - enforced by AdminSideSheetStandard.guard.test.ts.",
        ].join("\n"),
      },
    },
    a11y: {
      config: {
        rules: [
          { id: "aria-dialog-name", enabled: true },
          { id: "color-contrast", enabled: true },
          { id: "button-name", enabled: true },
          { id: "focus-order-semantics", enabled: true },
        ],
      },
    },
  },
};

export default meta;
type Story = StoryObj<typeof AdminSideSheet>;

const SM_BREAKPOINT_PX = 640;
const EDGE_TOLERANCE_PX = 2;

const SAMPLE_ROWS = (
  <ul className="flex flex-col gap-2">
    {Array.from({ length: 12 }, (_, i) => (
      <li
        key={i}
        className="rounded-md border border-stroke-soft bg-bg-white-0 p-3 type-body text-text-sub"
      >
        {`Row ${i + 1} — the panel content owns scrolling via SheetBody.`}
      </li>
    ))}
  </ul>
);

/**
 * Wait for the sheet's enter animation to finish so geometry is measured at
 * rest (the admin-owned keyframes animate transform + opacity).
 */
async function waitForSheetSettled(surface: HTMLElement) {
  await Promise.all(
    surface.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {}))
  );
}

function getOpenSurface(): HTMLElement {
  const surface = document.querySelector<HTMLElement>(
    '[data-component="AdminSideSheet"][data-slot="surface"][data-state="open"]'
  );
  if (!surface) throw new Error("AdminSideSheet surface not found");
  return surface;
}

/** Renders an already-open sheet so geometry assertions are deterministic. */
function OpenSideSheet({ children }: { children?: ReactNode }) {
  return (
    <div className="flex min-h-56 items-center justify-center rounded-[var(--m3-shape-lg)] border border-[rgb(var(--m3-outline-variant))] bg-[rgb(var(--m3-surface-container-lowest))] p-6 type-meta text-[rgb(var(--m3-on-surface-variant))]">
      Side sheet renders open (portaled to the document body).
      <AdminSideSheet open onOpenChange={() => undefined} title="Notifications" tone="review">
        {children ?? <SheetBody padded>{SAMPLE_ROWS}</SheetBody>}
      </AdminSideSheet>
    </div>
  );
}

export const Default: Story = {
  tags: ["storybook-ci"],
  render: () => <OpenSideSheet />,
  play: async () => {
    const body = within(document.body);
    const sheet = await body.findByRole("dialog");
    await expect(within(sheet).getByRole("heading", { name: "Notifications" })).toBeVisible();
    await expect(within(sheet).getByRole("button", { name: "Close" })).toBeVisible();

    const surface = getOpenSurface();
    await waitForSheetSettled(surface);
    const rect = surface.getBoundingClientRect();
    // A fixed element with right:0 / bottom:0 docks to the layout viewport
    // (documentElement.clientWidth/clientHeight) — NOT innerWidth/innerHeight,
    // which include the scrollbar and would read ~15px off whenever the story
    // canvas scrolls, failing a correct component.
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;

    if (vw >= SM_BREAKPOINT_PX) {
      // Right-docked within the canvas chrome bounds, not full viewport height.
      await expect(rect.right).toBeGreaterThan(vw - 48);
      await expect(rect.right).toBeLessThanOrEqual(vw);
      await expect(rect.top).toBeGreaterThan(0);
      await expect(rect.bottom).toBeLessThan(vh);
      await expect(rect.height).toBeLessThan(vh);
      // One shared width token, never wider than 560px + tolerance.
      await expect(rect.width).toBeLessThanOrEqual(560 + EDGE_TOLERANCE_PX);
    } else {
      // Bottom sheet below the sm breakpoint.
      await expect(Math.abs(rect.bottom - vh)).toBeLessThanOrEqual(EDGE_TOLERANCE_PX);
      await expect(rect.top).toBeGreaterThan(0);
      await expect(Math.abs(rect.left)).toBeLessThanOrEqual(EDGE_TOLERANCE_PX);
      await expect(Math.abs(rect.right - vw)).toBeLessThanOrEqual(EDGE_TOLERANCE_PX);
    }
  },
};

export const MobileBottomSheet: Story = {
  tags: ["storybook-ci"],
  globals: { viewport: { value: "mobile" } },
  parameters: {
    a11y: { test: "todo" },
    docs: {
      description: {
        story:
          "Below 640px the side sheet spans the full viewport width — this is how the mobile notification bell renders.",
      },
    },
  },
  render: () => <OpenSideSheet />,
  play: async () => {
    const body = within(document.body);
    const sheet = await body.findByRole("dialog");
    await expect(within(sheet).getByRole("heading", { name: "Notifications" })).toBeVisible();

    const surface = getOpenSurface();
    await waitForSheetSettled(surface);
    const rect = surface.getBoundingClientRect();
    // Measure against the layout viewport (excludes scrollbar) — see Default.
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;

    await expect(vw).toBeLessThan(SM_BREAKPOINT_PX);
    await expect(Math.abs(rect.bottom - vh)).toBeLessThanOrEqual(EDGE_TOLERANCE_PX);
    await expect(Math.abs(rect.left)).toBeLessThanOrEqual(EDGE_TOLERANCE_PX);
    await expect(Math.abs(rect.right - vw)).toBeLessThanOrEqual(EDGE_TOLERANCE_PX);
    // The phone dialog's look (F5): the grip, and the close in the shared header.
    await expect(surface.querySelector('[data-component="SheetGrip"]')).not.toBeNull();
    await expect(
      within(sheet).getByRole("button", { name: "Close" }).closest('[data-component="SheetHeader"]')
    ).not.toBeNull();
    // The panel's SheetBody carries the header's scroll edge: a hairline that
    // shows only while the body scrolls under it (DL-028).
    const panelBody = surface.querySelector<HTMLElement>('[data-component="SheetBody"]');
    if (!panelBody) throw new Error("SheetBody not found");
    await expect(getComputedStyle(panelBody).backgroundAttachment).toBe("local, scroll");
  },
};

export const WithPinnedFooter: Story = {
  tags: ["visual-harness", "storybook-ci"],
  parameters: {
    docs: {
      description: {
        story:
          "Panels compose SheetBody (scrolling middle) with an optional SheetFooter pinned outside the scroll region — shell padding and panel padding never stack. Docked (≥640px) the sheet sets both slots' inset to the header's 24px through `--gg-sheet-body-padding` and `--gg-sheet-footer-padding`; the phone sheet keeps 16px.",
      },
    },
  },
  render: () => (
    <OpenSideSheet>
      <>
        <SheetBody padded>{SAMPLE_ROWS}</SheetBody>
        <SheetFooter>
          <Button type="button" emphasis="tertiary" size="sm" onClick={() => undefined}>
            Secondary
          </Button>
          <Button type="button" emphasis="primary" size="sm" onClick={() => undefined}>
            Primary
          </Button>
        </SheetFooter>
      </>
    </OpenSideSheet>
  ),
  play: async () => {
    const body = within(document.body);
    const sheet = await body.findByRole("dialog");
    await expect(within(sheet).getByRole("heading", { name: "Notifications" })).toBeVisible();

    const surface = getOpenSurface();
    await waitForSheetSettled(surface);
    const panelBody = surface.querySelector<HTMLElement>('[data-component="SheetBody"]');
    const footer = surface.querySelector<HTMLElement>('[data-component="SheetFooter"]');
    if (!panelBody || !footer) throw new Error("SheetBody or SheetFooter not found");
    // Docked, the body and the footer share the header's 24px inset; below the
    // sm breakpoint the phone sheet keeps the handoff's 16px throughout.
    const docked = document.documentElement.clientWidth >= SM_BREAKPOINT_PX;
    await expect(getComputedStyle(panelBody).padding).toBe(docked ? "20px 24px" : "20px 16px");
    await expect(getComputedStyle(footer).padding).toBe(docked ? "12px 24px" : "12px 16px");
  },
};

// storybook-quality-allow state-harness: owns open state to exercise the real open/close cycle.
function SideSheetPreview() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-56 items-center justify-center">
      <Button type="button" emphasis="primary" size="sm" onClick={() => setOpen(true)}>
        Open side sheet
      </Button>
      <AdminSideSheet open={open} onOpenChange={setOpen} title="Settings" tone="review">
        <SheetBody padded>
          <p className="type-body text-text-sub">
            Escape, the scrim, and the close button all close the sheet.
          </p>
        </SheetBody>
      </AdminSideSheet>
    </div>
  );
}

export const OpenCloseCycle: Story = {
  tags: ["storybook-ci"],
  render: () => <SideSheetPreview />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(document.body);

    await userEvent.click(canvas.getByRole("button", { name: "Open side sheet" }));
    const sheet = await body.findByRole("dialog");
    await expect(within(sheet).getByRole("heading", { name: "Settings" })).toBeVisible();

    await userEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(async () => {
      await expect(body.queryByRole("dialog")).not.toBeInTheDocument();
    });
  },
};
