import { useEffect, useLayoutEffect, useRef } from "react";
import { DeferredLauncher } from "../DeferredLauncher";
import { CommitmentsSheetLauncher } from "../DeferredSurfaces";
import { CommitmentsSheetIcon } from "./Icon";

/**
 * The Promises launcher in Home's header, which gives focus back to itself when its sheet closes
 * (PRD-1800).
 *
 * The sheet hands focus back to the element that opened it, but Home swaps the placeholder button
 * for the launcher with its reads at an idle moment (`DeferredLauncher`). When that moment comes
 * while the sheet is open, the opener the sheet remembered is gone, and Escape, the close button
 * or the backdrop leave focus on the page or in the closing sheet. Then the button now in its
 * place takes it.
 */
export function CommitmentsSheetLauncherSlot({
  open,
  onOpen,
}: {
  open: boolean;
  onOpen: () => void;
}) {
  const slotRef = useRef<HTMLSpanElement>(null);
  const openedHere = useRef(false);

  // Read as the sheet opens, before it moves focus into itself.
  useLayoutEffect(() => {
    if (open) openedHere.current = slotRef.current?.contains(document.activeElement) ?? false;
  }, [open]);

  // Passive, so it runs after the sheet's own attempt to hand focus back.
  useEffect(() => {
    if (open || !openedHere.current) return;
    openedHere.current = false;
    const slot = slotRef.current;
    const focused = document.activeElement;
    if (!slot || (focused && slot.contains(focused))) return;
    // Focus left on the page or in the closing sheet (its surface, or its backdrop after a tap)
    // is lost; focus that moved on to anything else went there on purpose.
    const lost =
      !focused ||
      focused === document.body ||
      focused.closest('[data-component="PwaSheet"][data-state="closed"]');
    if (lost) slot.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [open]);

  return (
    <span ref={slotRef} className="contents">
      <DeferredLauncher placeholder={<CommitmentsSheetIcon onClick={onOpen} actCount={0} />}>
        <CommitmentsSheetLauncher onClick={onOpen} />
      </DeferredLauncher>
    </span>
  );
}
