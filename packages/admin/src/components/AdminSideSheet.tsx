import { RiCloseLine } from "@remixicon/react";
import * as Dialog from "@radix-ui/react-dialog";
import { type KeyboardEventHandler, type ReactNode, useEffect, useRef, useState } from "react";
import { useIntl } from "react-intl";
import type { SheetSize } from "@green-goods/shared/components/Dialog/PwaSheet";
import { SheetGrip } from "@green-goods/shared/components/Dialog/SheetHeader";
import { useFocusAfterFlip, useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { AdminDialogHeader } from "./AdminDialogHeader";

// ============================================================================
// Types
// ============================================================================

export interface AdminSideSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  preventClose?: boolean;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  /** Shared mobile sheet tier (DL-014); defaults to `"full"` (85%) below 640px. */
  sheetSize?: SheetSize;
  className?: string;
  /**
   * Workspace tone for the portaled surface. The sheet portals to <body>,
   * escaping CanvasLayout's `[data-tone]` scope, so the per-view accent
   * (`--tone-*`) is otherwise unset inside the sheet. The three global
   * surfaces are account chrome, not workspace content — they pass the
   * neutral steward "review" accent.
   */
  tone?: "review" | "garden" | "community" | "actions" | "home";
}

const closeButtonClasses = cn(
  // Centered on the compact header title row (py-3 + the 28px title-large line) —
  // identical anatomy to the AdminDialog close button.
  "absolute right-3 top-1.5 z-10",
  "flex h-10 w-10 items-center justify-center",
  "rounded-full",
  // 44px finger box on the 40px circle (DL-030).
  "m3-state-layer admin-hit-target-lg",
  "[--state-layer-color:var(--m3-on-surface)]",
  "text-[rgb(var(--m3-on-surface-variant))]",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgb(var(--tone-focus-ring,var(--m3-primary)))]"
);

// ============================================================================
// Component
// ============================================================================

/**
 * AdminSideSheet — M3 modal side sheet for the three global AppBar surfaces
 * (Profile, Settings, Notifications). AdminDialog's sibling, not the retired
 * canvas-sheet system's revival: it shares the dialog's chrome (scrim,
 * hairline header, absolute close button, tone re-establishment, instant-exit
 * hidden-tab handling) and swaps only the geometry.
 *
 * - ≥640px: right-docked below AppBar and extended to the viewport bottom,
 *   rounded all around, and slides in from the right edge.
 *   Width reuses the `--canvas-right-sheet-width` token (one width for every
 *   sheet — per-content widths read as inconsistent chrome).
 * - <640px: full-width bottom sheet, with padding owned by its content, in the
 *   phone dialog's look (F5): the shared sheet material, the grip (visual
 *   only) and the shared `SheetHeader`.
 *
 * Content contract: children own the body — panels compose `SheetBody`
 * (scrolling middle) and optionally `SheetFooter` (pinned bottom bar) inside
 * the sheet's flex column. The sheet itself does not pad or scroll, so panel
 * padding never compounds with shell padding.
 *
 * Scope contract: workspace action/detail/inspection overlays stay in
 * `AdminDialog`s. Side sheets are reserved for the three global surfaces —
 * enforced by AdminSideSheetStandard.guard.test.ts.
 */
export function AdminSideSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  preventClose = false,
  onKeyDown,
  sheetSize = "full",
  className,
  tone = "review",
}: AdminSideSheetProps) {
  const { formatMessage } = useIntl();
  const closeLabel = formatMessage({ id: "app.common.close" });
  // A caller that clears its title as it closes (the AppBar's sheet registry
  // drops its descriptor) would leave the sheet unnamed for its exit; the
  // sheet keeps the last text title it showed (an element title is new every
  // render, so only text is remembered).
  const [shownTitle, setShownTitle] = useState(title);
  if (typeof title === "string" && title && title !== shownTitle) setShownTitle(title);
  const sheetTitle = title || shownTitle;
  const rendersAsSheet = useMediaQuery("(max-width: 639px)");
  const mobileSheetSize = rendersAsSheet ? sheetSize : undefined;
  // The phone and docked layouts render different Close buttons.
  const surfaceRef = useRef<HTMLDivElement>(null);
  useFocusAfterFlip(rendersAsSheet, surfaceRef, '[data-slot="close"]');
  // Hidden tabs freeze CSS animations, so a close that happens while the tab
  // is backgrounded would never fire animationend — Radix Presence would keep
  // the exit node (and its body pointer-events lock) forever. Closing with
  // data-instant-exit set drops the exit animation entirely so Radix unmounts
  // synchronously. Reset on the next open. (Same mechanism as AdminDialog.)
  const [instantExit, setInstantExit] = useState(false);
  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && preventClose) return;
    setInstantExit(!nextOpen && document.visibilityState === "hidden");
    onOpenChange(nextOpen);
  };
  useEffect(() => {
    if (open) {
      setInstantExit(false);
    } else if (document.visibilityState === "hidden") {
      setInstantExit(true);
    }
  }, [open]);
  // The AppBar opens these sheets through the sheet registry, not a Radix trigger, so Radix has
  // nothing to hand focus back to. Remember the opener, as AdminDialog does (DL-117).
  const openedFrom = useRef<HTMLElement | null>(null);

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        {/* Scrim — same dim layer as AdminDialog */}
        <Dialog.Overlay
          data-component="AdminSideSheet"
          data-slot="overlay"
          data-instant-exit={instantExit || undefined}
          style={{ background: "var(--admin-modal-scrim, rgb(0 0 0 / 0.32))" }}
          className={cn(
            "fixed inset-0 z-overlay"
            // Scrim fade is driven by the [data-component="AdminSideSheet"]
            // [data-slot="overlay"] rules in admin-m3-components.css (keyed off
            // Radix's data-state) — same convention as AdminDialog.
          )}
        />

        {/* Sheet panel */}
        <Dialog.Content
          ref={surfaceRef}
          data-component="AdminSideSheet"
          data-slot="surface"
          data-tone={tone}
          data-mobile="sheet"
          data-sheet-surface={rendersAsSheet ? "" : undefined}
          data-sheet-size={mobileSheetSize}
          data-instant-exit={instantExit || undefined}
          className={cn(
            // Mobile: full-width bottom sheet using shared DL-014 height tiers.
            // Desktop ≥640px: right-docked below AppBar to above the dock.
            "fixed bottom-0 left-1/2 z-modal flex w-full max-w-none -translate-x-1/2 flex-col",
            !mobileSheetSize && "max-h-[calc(100dvh-1rem)]",
            "sm:top-[var(--admin-sheet-top)] sm:right-[var(--admin-sheet-side-inset)] sm:bottom-[var(--admin-sheet-bottom)] sm:left-auto sm:h-auto sm:max-h-none sm:max-w-none sm:translate-x-0",
            "sm:w-[var(--admin-side-sheet-width)]",
            // Docked, the body and footer share the header's 24px inset: the
            // panels' SheetBody and SheetFooter read these (qa-session
            // 2026-10-30 OBS-16). The phone sheet keeps 16px throughout.
            "sm:[--gg-sheet-body-padding:20px_24px] sm:[--gg-sheet-footer-padding:12px_24px]",
            // Solid surface + elevation 2 — dense surfaces stay solid; glass
            // remains Navigation/FAB-only. Below 640px the shared sheet
            // material paints the surface instead.
            !rendersAsSheet &&
              cn(
                "rounded-t-[var(--m3-shape-lg)] sm:rounded-[var(--m3-shape-lg)]",
                "bg-[rgb(var(--m3-surface-container-high))]",
                "shadow-[var(--m3-elevation-2)]"
              ),
            // Enter/exit motion (mobile slide-up, desktop slide-in-from-right)
            // is driven by the [data-component="AdminSideSheet"][data-slot="surface"]
            // [data-state] rules in admin-m3-components.css.
            "focus:outline-none",
            // Structured regions own their padding; panels bring SheetBody /
            // SheetFooter. overflow-hidden clips them to the rounded corners.
            "overflow-hidden p-0",
            className
          )}
          onPointerDownOutside={(event) => {
            if (preventClose) event.preventDefault();
          }}
          onEscapeKeyDown={(event) => {
            if (preventClose) event.preventDefault();
          }}
          onKeyDown={onKeyDown}
          onOpenAutoFocus={() => {
            const active = document.activeElement;
            openedFrom.current =
              active instanceof HTMLElement && active !== document.body ? active : null;
          }}
          onCloseAutoFocus={(event) => {
            const target = openedFrom.current;
            openedFrom.current = null;
            if (!target?.isConnected) return;
            event.preventDefault();
            target.focus();
          }}
        >
          {rendersAsSheet ? (
            <>
              {/* The phone sheet's grip (visual only) and the phone dialog's
                  header, which carries the close button. */}
              <SheetGrip />
              <AdminDialogHeader
                title={sheetTitle}
                description={description}
                rendersAsSheet
                closeLabel={closeLabel}
                onClose={() => handleOpenChange(false)}
                closeDisabled={preventClose}
                closeTestId="admin-side-sheet-close"
              />
            </>
          ) : (
            <>
              {/* Close button - absolute top-right */}
              <Dialog.Close
                data-slot="close"
                className={closeButtonClasses}
                aria-label={closeLabel}
                disabled={preventClose}
              >
                <RiCloseLine className="h-6 w-6" aria-hidden />
              </Dialog.Close>

              <header
                data-slot="header"
                className="shrink-0 border-b border-stroke-soft px-4 py-3 pr-14 sm:px-6 sm:pr-14"
              >
                <div className="min-w-0">
                  <Dialog.Title className="type-title-lg font-semibold text-[rgb(var(--m3-on-surface))]">
                    {sheetTitle}
                  </Dialog.Title>
                  <Dialog.Description
                    className={cn(
                      description ? "mt-0.5 type-body" : "sr-only",
                      "text-[rgb(var(--m3-on-surface-variant))]"
                    )}
                  >
                    {description ?? sheetTitle}
                  </Dialog.Description>
                </div>
              </header>
            </>
          )}

          {/* Content column — panels own scrolling (SheetBody) and any pinned
              footer (SheetFooter), so shell and panel padding never stack.
              Under the phone's shared header, the panel's SheetBody shows a
              hairline only while it scrolls (DL-028). */}
          <div
            data-slot="content"
            data-body-scroll-edge={rendersAsSheet ? "top" : undefined}
            data-testid="admin-side-sheet-content"
            className="flex min-h-0 flex-1 flex-col type-body text-[rgb(var(--m3-on-surface-variant))]"
          >
            {children}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

AdminSideSheet.displayName = "AdminSideSheet";
