import type { Meta, StoryObj } from "@storybook/react";
import { RiCloseLine } from "@remixicon/react";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { Button } from "../Button";
import { PwaSheet, type PwaSheetProps } from "./PwaSheet";

type PwaSheetStoryArgs = Omit<PwaSheetProps, "children"> & {
  eyebrow: string;
  title: string;
  description: string;
  sections?: string[];
};

const DEFAULT_SHEET_SECTIONS = ["Photo evidence", "Garden context", "Draft notes"];
const LONG_SHEET_SECTIONS = Array.from({ length: 14 }, (_, index) => `Review section ${index + 1}`);

const CENTER_TOLERANCE_PX = 2;
const VIEWPORT_EDGE_TOLERANCE_PX = 1;
const MIN_TOUCH_TARGET_PX = 44;

async function waitForSurfaceSettled(surface: HTMLElement) {
  await Promise.all(
    (surface.getAnimations?.() ?? []).map((animation) => animation.finished.catch(() => undefined))
  );
}

async function expectRealEnterAnimation(surface: HTMLElement, keyframe: RegExp) {
  const style = getComputedStyle(surface);
  await expect(style.animationName).toMatch(keyframe);
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    await expect(style.animationDuration).not.toBe("0s");
  }
}

async function expectTouchTarget(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  await expect(rect.width).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
  await expect(rect.height).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
}

/** Computed color a CSS color value resolves to inside the same theme scope as `element`. */
function resolveBackground(element: HTMLElement, cssColor: string): string {
  const probe = document.createElement("div");
  probe.style.backgroundColor = cssColor;
  (element.parentElement ?? document.body).appendChild(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
}

function hasReducedMotionRule(componentName: string): boolean {
  return Array.from(document.styleSheets).some((sheet) => {
    let rules: CSSRule[];
    try {
      rules = Array.from(sheet.cssRules ?? []);
    } catch {
      return false;
    }
    return rules.some(
      (rule) =>
        rule instanceof CSSMediaRule &&
        rule.conditionText.includes("prefers-reduced-motion") &&
        rule.cssText.includes(`[data-component="${componentName}"]`) &&
        /animation-duration:\s*0/.test(rule.cssText)
    );
  });
}

function SheetBody({
  eyebrow,
  title,
  description,
  sections = DEFAULT_SHEET_SECTIONS,
  onClose,
}: Pick<PwaSheetStoryArgs, "eyebrow" | "title" | "description" | "sections" | "onClose">) {
  return (
    <>
      <header className="border-b border-stroke-soft-200 px-5 pb-4 pt-2">
        <p className="type-label-sm font-semibold uppercase text-text-soft-400">{eyebrow}</p>
        <div className="mt-1 flex items-start justify-between gap-3">
          <div>
            <h2 className="type-title-md text-text-strong-950">{title}</h2>
            <p className="mt-1 type-label-sm text-text-sub-600">{description}</p>
          </div>
          <button
            type="button"
            data-testid="pwa-sheet-close"
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-bg-soft-200 text-text-sub-600 transition-colors hover:bg-bg-sub-300 hover:text-text-strong-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-base"
            aria-label="Close sheet"
          >
            <RiCloseLine className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </header>
      <div
        data-testid="pwa-sheet-body"
        data-scroll-edge="bottom"
        className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4"
      >
        {sections.map((label) => (
          <div
            key={label}
            className="rounded-[var(--radius-lg)] border border-stroke-soft-200 bg-bg-weak-50 p-4"
          >
            <p className="type-label font-medium text-text-strong-950">{label}</p>
            <p className="mt-1 type-label-sm text-text-sub-600">
              Review this section without leaving the active field workflow.
            </p>
          </div>
        ))}
      </div>
    </>
  );
}

/**
 * Consumer-owned chrome: the fixture composes its own header inside the sheet,
 * so the story's `title` / `description` feed `SheetBody`, never the sheet's
 * shared header (the `SharedHeader` story covers that mode).
 */
function PwaSheetFixture({
  eyebrow,
  title,
  description,
  sections,
  ...sheetProps
}: PwaSheetStoryArgs) {
  return (
    <div className="min-h-[720px] bg-bg-white-0 text-text-strong-950">
      <div className="mx-auto flex min-h-[720px] max-w-[430px] items-center justify-center px-6 text-center">
        <p className="type-label-sm text-text-sub-600">
          The sheet is fixed to the viewport bottom, matching the installed PWA runtime.
        </p>
      </div>
      <PwaSheet {...sheetProps} actions={{ primary: { label: "Keep Editing" } }}>
        <SheetBody
          eyebrow={eyebrow}
          title={title}
          description={description}
          sections={sections}
          onClose={sheetProps.onClose}
        />
      </PwaSheet>
    </div>
  );
}

const meta = {
  title: "Shared/Feedback/PwaSheet",
  component: PwaSheetFixture,
  tags: ["autodocs", "storybook-ci"],
  parameters: {
    viewport: { defaultViewport: "mobile1" },
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "Gesture-capable bottom sheet for installed PWA flows. Uses shared dialog keyframes, safe-area padding, focus trapping, Escape close, overlay click, and optional drag-to-dismiss. Pass `title` for the shared header that ConfirmDialog, DialogShell, and DraftSheet render through below 640px; the layout is attribute-driven CSS in the components layer, so `panelClassName` utilities override it.",
      },
    },
  },
  args: {
    open: true,
    onClose: fn(),
    ariaLabel: "Work draft sheet",
    eyebrow: "Draft work",
    title: "Finish documenting this work",
    description: "Use this bottom sheet for focused PWA tasks without changing route context.",
    showDragHandle: true,
    dragToDismiss: true,
    size: "compact",
  },
  argTypes: {
    open: { control: "boolean" },
    size: {
      control: "select",
      options: ["compact", "half", "tall", "full"],
      description:
        "Height tier (DL-014): compact sizes to its content up to the half height; half, tall, and full hold 50%, 70%, and 85% of the viewport.",
    },
    showDragHandle: { control: "boolean" },
    dragToDismiss: { control: "boolean" },
    ariaLabel: { control: "text" },
    panelClassName: { control: false },
    panelStyle: { control: false },
    overlayClassName: { control: false },
    sections: { control: false },
    onClose: { action: "onClose" },
  },
} satisfies Meta<typeof PwaSheetFixture>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  parameters: { a11y: { test: "todo" } },
  play: async ({ args }) => {
    const canvas = within(document.body);
    const dialog = canvas.getByRole("dialog", { name: "Work draft sheet" });
    const surface = canvas.getByTestId("pwa-sheet");
    const scrim = document.body.querySelector<HTMLElement>(
      '[data-component="PwaSheet"][data-slot="scrim"]'
    );

    await expect(dialog).toBeVisible();
    await expect(surface).toHaveAttribute("data-state", "open");
    await expect(canvas.getByTestId("pwa-sheet-overlay")).toHaveAttribute("data-state", "open");
    await expect(canvas.getByTestId("pwa-sheet-drag-handle")).toBeVisible();
    await expect(scrim).not.toBeNull();
    await expect(scrim?.getAttribute("style")).toContain("--color-scrim");
    await expectRealEnterAnimation(surface, /dialogSlideInFromBottom/);
    await waitForSurfaceSettled(surface);

    await waitFor(async () => {
      const rect = surface.getBoundingClientRect();
      await expect(rect.width).toBeGreaterThan(0);
      await expect(rect.height).toBeGreaterThan(0);
      await expect(Math.abs(rect.bottom - window.innerHeight)).toBeLessThanOrEqual(
        CENTER_TOLERANCE_PX
      );
      await expect(rect.left).toBeGreaterThanOrEqual(-VIEWPORT_EDGE_TOLERANCE_PX);
      await expect(rect.right).toBeLessThanOrEqual(window.innerWidth + VIEWPORT_EDGE_TOLERANCE_PX);
    });

    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      window.innerWidth + VIEWPORT_EDGE_TOLERANCE_PX
    );
    await expectTouchTarget(canvas.getByRole("button", { name: "Close sheet" }));

    await userEvent.click(canvas.getByRole("button", { name: "Close sheet" }));
    await expect(args.onClose).toHaveBeenCalled();
  },
};

// storybook-quality-allow dark-mode: verifies dark token inheritance for the fixed sheet surface.
// The sheet renders into <body>, so the theme is set on the document root, as the app does.
export const DarkMode: Story = {
  globals: { theme: "dark" },
  play: async () => {
    const canvas = within(document.body);
    const surface = await canvas.findByTestId("pwa-sheet");

    await expect(surface).toHaveAttribute("data-state", "open");
    await expect(getComputedStyle(surface).backgroundColor).toBe(
      resolveBackground(surface, "var(--color-material-solid)")
    );
  },
  parameters: { a11y: { test: "todo" } },
};

export const LongContentGeometry: Story = {
  parameters: { a11y: { test: "todo" } },
  args: {
    title: "Review a long work draft",
    description: "Long mobile sheet content stays inside the fixed surface.",
    sections: LONG_SHEET_SECTIONS,
    size: "full",
  },
  play: async () => {
    const canvas = within(document.body);
    const surface = await canvas.findByTestId("pwa-sheet");
    await waitForSurfaceSettled(surface);

    await waitFor(async () => {
      const rect = surface.getBoundingClientRect();
      await expect(rect.height).toBeLessThanOrEqual(
        window.innerHeight + VIEWPORT_EDGE_TOLERANCE_PX
      );
      await expect(Math.abs(rect.bottom - window.innerHeight)).toBeLessThanOrEqual(
        CENTER_TOLERANCE_PX
      );
      await expect(rect.left).toBeGreaterThanOrEqual(-VIEWPORT_EDGE_TOLERANCE_PX);
      await expect(rect.right).toBeLessThanOrEqual(window.innerWidth + VIEWPORT_EDGE_TOLERANCE_PX);
    });

    const body = canvas.getByTestId("pwa-sheet-body");
    await expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
    await expect(body.scrollWidth).toBeLessThanOrEqual(
      body.clientWidth + VIEWPORT_EDGE_TOLERANCE_PX
    );

    // The action bar stays pinned under the scrolling body (DL-016).
    const actions = surface.querySelector<HTMLElement>('[data-component="SheetActions"]');
    await expect(actions).not.toBeNull();
    await expect(actions).toBeVisible();
    await expect(actions?.getBoundingClientRect().bottom ?? Infinity).toBeLessThanOrEqual(
      surface.getBoundingClientRect().bottom + VIEWPORT_EDGE_TOLERANCE_PX
    );
    await expect(actions?.getBoundingClientRect().top ?? 0).toBeGreaterThanOrEqual(
      body.getBoundingClientRect().bottom - VIEWPORT_EDGE_TOLERANCE_PX
    );
  },
};

export const ReducedMotionContract: Story = {
  play: async () => {
    const canvas = within(document.body);
    const surface = await canvas.findByTestId("pwa-sheet");

    await waitFor(async () => {
      await expect(getComputedStyle(surface).animationName).toMatch(/dialogSlideInFromBottom/);
    });
    await expect(hasReducedMotionRule("PwaSheet")).toBe(true);
  },
  parameters: { a11y: { test: "todo" } },
};

export const WithoutDragDismiss: Story = {
  args: {
    showDragHandle: false,
    dragToDismiss: false,
    title: "Review sync settings",
    description: "Use this variant when accidental drag dismissal would interrupt a critical flow.",
  },
  play: async () => {
    const canvas = within(document.body);
    await expect(canvas.getByRole("dialog", { name: "Work draft sheet" })).toBeVisible();
    expect(canvas.queryByTestId("pwa-sheet-drag-handle")).not.toBeInTheDocument();
  },
  parameters: { a11y: { test: "todo" } },
};

export const SharedHeader: Story = {
  args: {
    title: "Delete Draft?",
    description: "This permanently deletes your draft and all associated images.",
  },
  render: (args) => (
    <div className="min-h-[720px] bg-bg-white-0 text-text-strong-950">
      <PwaSheet
        open={args.open}
        onClose={args.onClose}
        title={args.title}
        description={args.description}
        closeLabel="Close"
        role="alertdialog"
        showDragHandle={args.showDragHandle}
        dragToDismiss={args.dragToDismiss}
        actions={{
          primary: { label: "Delete", tone: "danger" },
          secondary: { label: "Cancel", onClick: args.onClose },
        }}
      />
    </div>
  ),
  parameters: {
    docs: {
      description: {
        story:
          "The shared header every confirm-style sheet uses: drag handle, title, description, 44px close button, and the shared action bar (DL-016) stacking the actions full width with the primary on top, anchored to the viewport bottom.",
      },
    },
  },
  play: async ({ args }) => {
    const canvas = within(document.body);
    const dialog = canvas.getByRole("alertdialog", { name: "Delete Draft?" });
    await expect(dialog).toHaveAccessibleDescription(
      "This permanently deletes your draft and all associated images."
    );
    const surface = canvas.getByTestId("pwa-sheet");
    await expectRealEnterAnimation(surface, /dialogSlideInFromBottom/);
    await waitForSurfaceSettled(surface);

    const closeButton = canvas.getByTestId("pwa-sheet-close");
    await expectTouchTarget(closeButton);
    const grip = surface.querySelector<HTMLElement>('[data-slot="grip"]');
    await expect(grip).not.toBeNull();
    await expect(getComputedStyle(grip as HTMLElement).backgroundColor).not.toBe(
      resolveBackground(surface, "transparent")
    );

    const deleteRect = canvas.getByRole("button", { name: "Delete" }).getBoundingClientRect();
    const cancelRect = canvas.getByRole("button", { name: "Cancel" }).getBoundingClientRect();
    await expect(deleteRect.bottom).toBeLessThanOrEqual(cancelRect.top);
    await expect(Math.abs(deleteRect.width - cancelRect.width)).toBeLessThanOrEqual(
      VIEWPORT_EDGE_TOLERANCE_PX
    );
    await expectTouchTarget(canvas.getByRole("button", { name: "Delete" }));

    await waitFor(async () => {
      const rect = surface.getBoundingClientRect();
      await expect(Math.abs(rect.bottom - window.innerHeight)).toBeLessThanOrEqual(
        CENTER_TOLERANCE_PX
      );
      await expect(rect.height).toBeLessThan(window.innerHeight * 0.6);
      await expect(rect.left).toBeLessThanOrEqual(VIEWPORT_EDGE_TOLERANCE_PX);
      await expect(rect.right).toBeGreaterThanOrEqual(
        window.innerWidth - VIEWPORT_EDGE_TOLERANCE_PX
      );
    });

    await userEvent.click(closeButton);
    await expect(args.onClose).toHaveBeenCalled();
  },
};

const DRAG_TOLERANCE_PX = 1;
/** use-gesture starts a drag once the pointer has travelled this far, and measures from there. */
const DRAG_START_THRESHOLD_PX = 3;

/** A mouse pointer pressed on `target`, dispatched as the pointer events use-gesture listens to. */
function pointerOn(target: HTMLElement) {
  const rect = target.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const fire = (type: string, dy: number, buttons: number) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        clientX: x,
        clientY: y + dy,
        button: type === "pointermove" ? -1 : 0,
        buttons,
      })
    );
  return {
    down: () => fire("pointerdown", 0, 1),
    moveTo: (dy: number) => fire("pointermove", dy, 1),
    up: (dy: number) => fire("pointerup", dy, 0),
  };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A CSS time value ("0.2s", "200ms") in milliseconds. */
function toMs(cssTime: string): number {
  const value = Number.parseFloat(cssTime);
  return cssTime.trim().endsWith("ms") ? value : value * 1000;
}

function DismissibleSheet({ onClose }: Pick<PwaSheetProps, "onClose">) {
  const [open, setOpen] = useState(true);
  return (
    <div className="flex min-h-[720px] flex-col justify-between bg-bg-white-0 text-text-strong-950">
      <div className="p-6">
        <Button emphasis="secondary" onClick={() => setOpen(true)}>
          Open Sheet
        </Button>
      </div>
      <p className="bg-primary-base p-6 text-center type-label-sm text-static-white">
        Page content at the bottom edge of the viewport. It never shows under the open sheet.
      </p>
      <PwaSheet
        open={open}
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        size="half"
        title="Drag To Dismiss"
        description="Drag the grip or this title down and let go, flick it, or tap outside."
        closeLabel="Close"
        actions={{ primary: { label: "Done", onClick: () => setOpen(false) } }}
      >
        <p className="type-label-sm text-text-sub-600">
          The sheet follows the finger one to one and the scrim lifts with it. Letting go under a
          quarter of its height settles it back; past that, or with a flick, it closes from where
          the finger left it. A close from rest accelerates out; a flick keeps its speed.
        </p>
      </PwaSheet>
    </div>
  );
}

export const DragToDismiss: Story = {
  render: (args) => <DismissibleSheet onClose={args.onClose} />,
  parameters: {
    a11y: { test: "todo" },
    docs: {
      description: {
        story:
          "Native sheet behavior (DL-033). The drag starts from the grip or the title block under it and moves the sheet on `translate` while the open and close keyframes own `transform`, so the sheet follows the pointer even after the enter animation has finished. Dragging up stops at the resting position, so the page never shows under the sheet. A tap on the dimmed backdrop closes it, and a close from rest accelerates out on `--spring-spatial-exit`.",
      },
    },
  },
  play: async ({ args }) => {
    const canvas = within(document.body);
    const surface = await canvas.findByTestId("pwa-sheet");
    await waitForSurfaceSettled(surface);

    const rest = surface.getBoundingClientRect();
    const travelled = () => surface.getBoundingClientRect().top - rest.top;

    // The title block is part of the grab area: a drag on the title moves the
    // sheet one to one, and the scrim lifts with it.
    const onTitle = pointerOn(canvas.getByRole("heading", { name: "Drag To Dismiss" }));
    onTitle.down();
    onTitle.moveTo(DRAG_START_THRESHOLD_PX);
    onTitle.moveTo(DRAG_START_THRESHOLD_PX + 60);
    await expect(Math.abs(travelled() - 60)).toBeLessThanOrEqual(DRAG_TOLERANCE_PX);
    const dragDim = document.body.querySelector<HTMLElement>('[data-slot="drag-dim"]');
    await expect(Number(getComputedStyle(dragDim as HTMLElement).opacity)).toBeLessThan(1);

    // Dragging up stops at rest: the sheet never lifts off the viewport's bottom edge.
    onTitle.moveTo(-80);
    await expect(Math.abs(travelled())).toBeLessThanOrEqual(DRAG_TOLERANCE_PX);
    await expect(
      Math.abs(surface.getBoundingClientRect().bottom - rest.bottom)
    ).toBeLessThanOrEqual(DRAG_TOLERANCE_PX);
    onTitle.up(-80);
    await expect(args.onClose).not.toHaveBeenCalled();

    // From the grip, a slow release past a quarter of the height closes the sheet.
    const onGrip = pointerOn(canvas.getByTestId("pwa-sheet-drag-handle"));
    onGrip.down();
    onGrip.moveTo(DRAG_START_THRESHOLD_PX);
    onGrip.moveTo(DRAG_START_THRESHOLD_PX + rest.height / 2);
    await pause(60);
    onGrip.moveTo(DRAG_START_THRESHOLD_PX + rest.height / 2);
    onGrip.up(DRAG_START_THRESHOLD_PX + rest.height / 2);
    await expect(args.onClose).toHaveBeenCalledOnce();
    await waitFor(() => expect(canvas.queryByTestId("pwa-sheet")).not.toBeInTheDocument());

    // A tap on the dimmed backdrop closes it too. The target comes from a real
    // hit test above the sheet, so whatever covers the backdrop is what gets tapped.
    await userEvent.click(canvas.getByRole("button", { name: "Open Sheet" }));
    const reopened = await canvas.findByTestId("pwa-sheet");
    await waitForSurfaceSettled(reopened);
    const backdrop = document.elementFromPoint(window.innerWidth / 2, 24);
    await expect(backdrop?.closest('[data-component="PwaSheet"]')).not.toBeNull();
    await expect(reopened.contains(backdrop)).toBe(false);
    await userEvent.click(backdrop as HTMLElement);
    await expect(args.onClose).toHaveBeenCalledTimes(2);

    // Closed from rest, the sheet accelerates out on the exit token.
    const closing = getComputedStyle(reopened);
    await expect(closing.animationName).toMatch(/dialogSlideOutToBottom/);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const exitToken = getComputedStyle(document.documentElement).getPropertyValue(
        "--spring-spatial-exit-duration"
      );
      await expect(toMs(closing.animationDuration)).toBe(toMs(exitToken));
    }
    await waitFor(() => expect(canvas.queryByTestId("pwa-sheet")).not.toBeInTheDocument());
  },
};
