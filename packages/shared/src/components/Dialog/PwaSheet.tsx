/**
 * PwaSheet — gesture-capable bottom sheet for the installed Green Goods PWA.
 *
 * Every narrow-viewport dialog in the client renders through this sheet:
 * `DraftSheet` directly, and `ConfirmDialog` / `DialogShell` below
 * `PWA_SHEET_MEDIA_QUERY`. Passing `title` turns on the shared header
 * (`SheetHeader`, DL-028: title, optional description, a 44px close button,
 * and an optional `tabs` rail) above a scrollable body, so those surfaces
 * share one chrome. Without `title` the consumer owns everything inside the
 * panel.
 *
 * Focus returns to the element that opened the sheet when it closes, and
 * the other children of <body> are hidden from assistive tech while it is
 * open, matching the centered Radix surfaces it replaces below 640px.
 *
 * The sheet renders into <body> through a portal, so no page layer can stack
 * it beneath app chrome, and it registers itself as open (`useSheetPresence`)
 * so the installed app's AppBar steps aside for it (DL-015). `size` names one
 * of the shared height tiers (DL-014): `compact` sizes to its content and
 * stops at the half height; `half`, `tall`, and `full` hold a fixed share of
 * the viewport and their content scrolls inside.
 *
 * `actions` pins the shared action bar (`SheetActions`, DL-016) under the
 * body, so the sheet's buttons stay at its bottom edge whatever its height.
 *
 * Layout lives in shared `utilities.css` as `[data-component="PwaSheet"]`
 * attribute rules, not as utility classes on this JSX, so the geometry stays
 * a set of overridable defaults: the rules sit in `@layer components`, where
 * a consumer's `panelClassName` utilities and unlayered package CSS still
 * override them; inline `panelStyle` wins over everything. The surface's
 * material (fill, hairline, top corners, shadow) is the shared
 * `[data-sheet-surface]` rule, which the Hub's dialogs also carry below
 * 640px, and the grip is the shared `SheetGrip`.
 *
 * Open/close uses named CSS keyframes (`dialogSlideInFromBottom` /
 * `dialogSlideOutToBottom` for the panel, `scrimFadeIn` / `scrimFadeOut` for
 * the scrim) applied via attribute selectors on `data-state="open"|"closed"`.
 * Both keyframes and the driving `--spring-spatial-*` / `--spring-effects-*`
 * tokens live in shared (utilities.css + theme.css). The slide is one
 * continuous move with no overshoot: the sheet is anchored to the viewport's
 * bottom edge, so rising past its resting position would show the page
 * underneath. A close from rest accelerates out on `--spring-spatial-exit`; a
 * flicked sheet already has speed and leaves on `--spring-spatial` (DL-033).
 *
 * The scrim keyframes are shared with DialogShell, ConfirmDialog, and
 * ImagePreviewDialog, so all PWA dialog surfaces move with the same rhythm.
 *
 * CSS keyframes run on the browser's compositor and don't depend on
 * requestAnimationFrame, so the animation works even in backgrounded/hidden
 * tabs where RAF is throttled.
 *
 * Drag-to-dismiss starts from the grip or the shared header's title block
 * under it; the gesture itself lives in `sheetDrag`. A tap on the dimmed
 * backdrop closes the sheet, like Escape and the close button, and
 * `preventClose` holds all of them.
 *
 * History: an earlier implementation used react-spring with an imperative
 * api.start in a useEffect. In the `ModalDrawer` consumer pattern (component
 * always mounted, `isOpen` toggles) the api.start raced the conditional
 * `return null` — animated.divs were not in the DOM when api.start fired,
 * so the spring stayed at its initial `y=100`. CSS keyframes sidestep the
 * race entirely.
 *
 * @module components/Dialog/PwaSheet
 */
import { SheetActions, type SheetActionsProps } from "./SheetActions";
import { SheetGrip, SheetHeader } from "./SheetHeader";
import { hideOthers, openSheetLayer } from "./sheetLayers";
import { useSheetDrag } from "./sheetDrag";
import { createPortal } from "react-dom";
import {
  Children,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useMediaQuery } from "../../hooks/ui/useMediaQuery";
import { useDocumentScrollLock } from "../../hooks/ui/useDocumentScrollLock";
import { useSheetPresence } from "../../hooks/ui/useSheetPresence";
import { useScrollRegionFocus } from "../../hooks/utils/useElementHeight";
import { useFocusTrap } from "../../hooks/utils/useFocusTrap";
import { useOpenerFocus } from "../../hooks/utils/useOpenerFocus";

const DEFAULT_CLOSE_DURATION_MS = 300;

/**
 * Viewport width below which the shared dialogs (`ConfirmDialog`,
 * `DialogShell`) render as this sheet. Matches Tailwind's `sm` breakpoint so
 * the centered surfaces and the sheet never overlap.
 */
export const PWA_SHEET_MEDIA_QUERY = "(max-width: 639px)";

/**
 * Shared bottom-sheet height tiers (DL-014). `compact` sizes to its content up
 * to the half height; `half`, `tall`, and `full` hold 50%, 70%, and 85% of the
 * viewport. The rules live in shared `utilities.css` under `[data-sheet-size]`.
 */
export type SheetSize = "compact" | "half" | "tall" | "full";

interface PwaSheetBaseProps {
  /** Whether the sheet is open. */
  open: boolean;
  /** Called when the sheet should close (drag dismiss, Escape, backdrop, X). */
  onClose: () => void;
  /** Keep an open workspace mounted but inactive beneath an inspected record. */
  covered?: boolean;
  /** A restored sheet is already in place; a normal opening slides up. */
  entryMotion?: "slide" | "instant";
  /** Names the whole overlay, so a route snapshot keeps it above the page. */
  viewTransitionName?: string;
  /**
   * Sheet contents. Rendered inside the shared scrollable body when `title`
   * is set; otherwise the consumer owns the header and body chrome.
   */
  children?: ReactNode;
  /** Accessible label for the dialog when no `title` is rendered. */
  ariaLabel?: string;
  /** Secondary line under the title; becomes the dialog's accessible description. */
  description?: ReactNode;
  /** A rail directly under the shared header, typically tabs (DL-028). */
  tabs?: ReactNode;
  /** Classes on the shared body, e.g. to hand scrolling to a tab's own content. */
  bodyClassName?: string;
  /** Attributes on the shared body, e.g. an id for a scroll target or a tabpanel role. */
  bodyProps?: HTMLAttributes<HTMLDivElement>;
  /** Test id of the shared header's close button. Defaults to `pwa-sheet-close`. */
  closeTestId?: string;
  /**
   * When true, Escape, the scrim, drag, and the close button stop dismissing
   * the sheet — use during in-flight work.
   */
  preventClose?: boolean;
  /**
   * The sheet's actions, rendered as the shared action bar pinned under the
   * body (DL-016). A consumer that owns its body marks its scroller with
   * `data-scroll-edge="bottom"` to get the bar's divider.
   */
  actions?: SheetActionsProps;
  /** Dialog role. Use `alertdialog` for destructive confirmations. */
  role?: "dialog" | "alertdialog";
  /** Height tier (DL-014). Defaults to `compact`. */
  size?: SheetSize;
  /** Additional class name on the panel surface. */
  panelClassName?: string;
  /** Optional inline style on the panel. Heights come from `size`, not from here. */
  panelStyle?: CSSProperties;
  /** Auto-focus selector on open. Defaults to the shared header's close button. */
  autoFocusSelector?: string;
  /** When true, render the drag handle. Default `true`. */
  showDragHandle?: boolean;
  /** Override the data-testid (panel, overlay, and drag handle inherit). */
  testId?: string;
  /** Optional class for the overlay (typically not needed). */
  overlayClassName?: string;
  /** When false, dragging the sheet down does not dismiss it. */
  dragToDismiss?: boolean;
}

/**
 * `title` renders the shared header (title, optional description, close
 * button) above a scrollable body, and the title labels the dialog. The
 * header's close button needs an accessible name, so a titled sheet passes
 * `closeLabel` unless it sets `hideCloseButton`.
 */
type PwaSheetHeaderProps =
  | { title?: undefined; closeLabel?: string; hideCloseButton?: boolean }
  | { title: ReactNode; closeLabel: string; hideCloseButton?: boolean }
  | { title: ReactNode; closeLabel?: string; hideCloseButton: true };

export type PwaSheetProps = PwaSheetBaseProps & PwaSheetHeaderProps;

function readCssDurationMs(varName: string): number {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return DEFAULT_CLOSE_DURATION_MS;
  }
  const value = window.getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  const numeric = Number.parseFloat(value);
  if (!Number.isFinite(numeric)) return DEFAULT_CLOSE_DURATION_MS;
  if (value.endsWith("ms")) return numeric;
  if (value.endsWith("s")) return numeric * 1000;
  return numeric || DEFAULT_CLOSE_DURATION_MS;
}

/**
 * Sheet primitive. With `title`, the sheet renders the shared header and body;
 * without it, consumers compose their own header / tabs / footer inside
 * `children` and call `onClose` from any surface that triggers dismissal.
 */
export function PwaSheet({
  open,
  onClose,
  covered = false,
  entryMotion = "slide",
  viewTransitionName,
  children,
  actions,
  ariaLabel,
  title,
  description,
  tabs,
  bodyClassName,
  bodyProps,
  closeTestId = "pwa-sheet-close",
  closeLabel,
  hideCloseButton = false,
  preventClose = false,
  role = "dialog",
  size = "compact",
  panelClassName,
  panelStyle,
  autoFocusSelector,
  showDragHandle = true,
  testId = "pwa-sheet",
  overlayClassName,
  dragToDismiss = true,
}: PwaSheetProps) {
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [mounted, setMounted] = useState(open);
  const dialogRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const dragDimRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // The shared body takes the title as its name while it scrolls, unless the caller
  // gives the body a role or a name of its own (a tab panel, a labelled region).
  const callerNamesBody = Boolean(
    bodyProps?.role || bodyProps?.["aria-label"] || bodyProps?.["aria-labelledby"]
  );
  const [measureBody, bodyRegion] = useScrollRegionFocus(
    callerNamesBody ? null : { labelledBy: titleId }
  );
  const descriptionId = useId();
  const hasHeader = title !== undefined && title !== null;
  const hasBody = Children.toArray(children).length > 0;
  const canDrag = dragToDismiss && !preventClose;

  const sheetState = open ? "open" : "closed";

  useFocusTrap(dialogRef, {
    enabled: mounted && open && !covered,
    autoFocusSelector: autoFocusSelector ?? `[data-testid="${closeTestId}"]`,
  });
  useDocumentScrollLock((open || mounted) && !covered);
  useSheetPresence(open && !covered);

  // Remember who opened the sheet and hand focus back when it closes, the way
  // the centered Radix surfaces do.
  useOpenerFocus(open);

  // Hide the rest of the page from assistive tech while the sheet is open;
  // overlapping sheets compose because the manager reference-counts what it
  // hides and restores each branch only when the last sheet releases it.
  useEffect(() => {
    if (!open || !mounted || covered) return;
    const overlay = overlayRef.current;
    if (!overlay) return;
    return hideOthers(overlay);
  }, [open, mounted, covered]);

  // Every dismissal comes through here, so this is where the exit takes its
  // character: a flicked sheet already has speed and leaves on the decelerating
  // token, and every other close accelerates out from rest (the closed-state
  // rules in utilities.css).
  const requestClose = useCallback(
    (release?: "flick") => {
      if (preventClose) return;
      overlayRef.current?.toggleAttribute("data-flicked", release === "flick");
      onClose();
    },
    [onClose, preventClose]
  );

  // Mount on open, keep mounted during the close keyframe so the slide-out
  // animation can play, then unmount after the animation completes.
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }

    const finishClose = () => setMounted(false);
    if (prefersReducedMotion || document.visibilityState === "hidden") {
      finishClose();
      return;
    }

    const handlePageHide = () => finishClose();
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") finishClose();
    };
    const duration = readCssDurationMs("--spring-spatial-duration");
    const timer = window.setTimeout(finishClose, duration + 40);

    window.addEventListener("pagehide", handlePageHide);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [open, prefersReducedMotion]);

  // Escape closes the topmost sheet only. The sheet joins the stack when it
  // opens and leaves when it closes; a parent re-render must not move it up,
  // so the handler reads the latest close request through a ref.
  const requestCloseRef = useRef(requestClose);
  useEffect(() => {
    requestCloseRef.current = requestClose;
  }, [requestClose]);

  useEffect(() => {
    if (!mounted || !open || covered) return;
    const layer = openSheetLayer();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !layer.isTopmost()) return;
      // A centered dialog opened over the sheet handles its own Escape.
      const dialog =
        event.target instanceof Element
          ? event.target.closest('[role="dialog"],[role="alertdialog"]')
          : null;
      if (dialog && dialogRef.current && !dialogRef.current.contains(dialog)) return;
      event.preventDefault();
      requestCloseRef.current();
    };
    document.addEventListener("keydown", handleKey, true);
    return () => {
      document.removeEventListener("keydown", handleKey, true);
      layer.close();
    };
  }, [mounted, open, covered]);

  // A tap on the dimmed area closes the sheet, and a tap is a press that began
  // there. A click alone is not enough: the browser dispatches the click that
  // ends a press begun inside the sheet (a text selection, a drag that
  // overshot) on their common ancestor, this overlay, and a sheet that opens
  // under a finger already down would catch that finger's click.
  const backdropPressRef = useRef(false);
  const handleOverlayPointerDown = useCallback((event: React.PointerEvent) => {
    backdropPressRef.current =
      event.target instanceof Node && !dialogRef.current?.contains(event.target);
  }, []);
  const handleOverlayClick = useCallback(() => {
    if (backdropPressRef.current) requestClose();
    backdropPressRef.current = false;
  }, [requestClose]);

  const bind = useSheetDrag({
    overlayRef,
    surfaceRef: dialogRef,
    dragDimRef,
    enabled: canDrag && open && !covered,
    onDismiss: requestClose,
  });

  if (!mounted) return null;

  return createPortal(
    <div
      ref={overlayRef}
      role="presentation"
      data-component="PwaSheet"
      data-slot="overlay"
      data-state={sheetState}
      data-testid={`${testId}-overlay`}
      hidden={covered}
      inert={covered}
      data-view-transition-name={viewTransitionName}
      className={overlayClassName}
      style={{ pointerEvents: "auto", viewTransitionName }}
      onPointerDown={handleOverlayPointerDown}
      onClick={handleOverlayClick}
      tabIndex={-1}
    >
      <div ref={dragDimRef} aria-hidden="true" data-component="PwaSheet" data-slot="drag-dim">
        <div
          data-component="PwaSheet"
          data-slot="scrim"
          data-state={sheetState}
          data-entry-motion={entryMotion}
          style={{ backgroundColor: "var(--color-scrim)" }}
        />
      </div>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-static-element-interactions -- dialog surface (role is a prop, so the linter cannot see it); handlers only stop propagation, Escape is handled on document */}
      <div
        ref={dialogRef}
        role={role}
        aria-modal="true"
        aria-label={hasHeader ? undefined : ariaLabel}
        aria-labelledby={hasHeader ? titleId : undefined}
        aria-describedby={hasHeader && description ? descriptionId : undefined}
        data-component="PwaSheet"
        data-slot="surface"
        data-sheet-surface=""
        data-sheet-size={size}
        data-state={sheetState}
        data-entry-motion={entryMotion}
        data-testid={testId}
        className={panelClassName}
        style={{
          paddingBottom: "var(--safe-area-bottom)",
          ...panelStyle,
        }}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {showDragHandle && (
          <SheetGrip testId={`${testId}-drag-handle`} dragHandlers={canDrag ? bind() : undefined} />
        )}
        {hasHeader && (
          <SheetHeader
            title={title}
            titleId={titleId}
            description={description}
            descriptionId={descriptionId}
            // PwaSheetHeaderProps requires closeLabel whenever the close button shows.
            closeLabel={closeLabel ?? ""}
            onClose={() => requestClose()}
            closeDisabled={preventClose}
            hideCloseButton={hideCloseButton}
            closeTestId={closeTestId}
            // The grip stays the affordance; the title block widens its grab area.
            dragHandlers={showDragHandle && canDrag ? bind() : undefined}
          >
            {tabs}
          </SheetHeader>
        )}
        {hasHeader ? (
          hasBody ? (
            <div
              {...bodyRegion}
              {...bodyProps}
              ref={measureBody}
              data-component="PwaSheet"
              data-slot="body"
              data-scroll-edge={actions ? "both" : "top"}
              className={bodyClassName}
            >
              {children}
            </div>
          ) : null
        ) : (
          children
        )}
        {actions ? <SheetActions {...actions} /> : null}
      </div>
    </div>,
    document.body
  );
}
