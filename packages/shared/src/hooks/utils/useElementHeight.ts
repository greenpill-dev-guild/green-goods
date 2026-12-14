import { useCallback, useState } from "react";

/**
 * Measures an element's height and keeps it current, for content that has to
 * start below a `position: fixed` header whose height depends on its content.
 *
 * Returns a callback ref and the height in pixels (`null` until measured, so
 * the caller can hold a static fallback for the first frame). Each element gets
 * its own observer, disconnected before the element leaves: a removed element
 * reports a height of 0, which would slide the content under a header that
 * only renders on some routes.
 */
export function useElementHeight<T extends HTMLElement = HTMLDivElement>(): [
  (element: T | null) => (() => void) | undefined,
  number | null,
] {
  const [height, setHeight] = useState<number | null>(null);
  const measure = useCallback((element: T | null) => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) setHeight(entry.contentRect.height);
    });
    observer.observe(element);
    setHeight(element.getBoundingClientRect().height);
    return () => observer.disconnect();
  }, []);
  return [measure, height];
}

/**
 * What names a scroll region while it scrolls: the id of a visible title, a label
 * of its own, the first heading of the container a selector finds (a card), `"dialog"`
 * to take the name of the dialog it sits in, or `"own"` when the element already
 * carries a role and a name. `null` means the caller has no name to give, so the
 * body never becomes a region.
 */
export type ScrollRegionName =
  | { labelledBy: string }
  | { label: string }
  | { headingOf: string }
  | "dialog"
  | "own";

/** Attributes a scroll body carries while its content overflows; none while it fits. */
export interface ScrollRegionProps {
  tabIndex?: 0;
  role?: "region";
  "aria-labelledby"?: string;
  "aria-label"?: string;
  "data-scroll-region"?: "";
}

// Something the keyboard can already reach inside the body scrolls it into view,
// so a body holding one needs no stop of its own (axe passes it too).
const FOCUSABLE_CANDIDATES =
  'a[href], button, input:not([type="hidden"]), select, textarea, [contenteditable="true"], [tabindex]';

// The attributes that move a control in or out of the tab order.
const FOCUS_ATTRIBUTES = ["disabled", "tabindex", "inert", "hidden"];

function holdsReachableControl(element: HTMLElement): boolean {
  for (const candidate of element.querySelectorAll<HTMLElement>(FOCUSABLE_CANDIDATES)) {
    if (candidate.matches(":disabled") || candidate.tabIndex < 0) continue;
    // A control inside a disabled fieldset carries no disabled attribute of its own.
    if (candidate.closest("fieldset[disabled], [inert], [hidden]")) continue;
    return true;
  }
  return false;
}

function regionName(element: HTMLElement, name: ScrollRegionName): ScrollRegionProps | null {
  if (name === "own") return {};
  if (name !== "dialog") {
    if ("labelledBy" in name) return { role: "region", "aria-labelledby": name.labelledBy };
    if ("label" in name) return { role: "region", "aria-label": name.label };
    const heading = element
      .closest(name.headingOf)
      ?.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]')
      ?.textContent?.trim();
    return heading ? { role: "region", "aria-label": heading } : null;
  }
  const dialog = element.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  const labelledBy = dialog?.getAttribute("aria-labelledby");
  if (labelledBy) return { role: "region", "aria-labelledby": labelledBy };
  const label = dialog?.getAttribute("aria-label");
  if (label) return { role: "region", "aria-label": label };
  return null;
}

/**
 * Makes a scroll body reachable by keyboard only while it scrolls (WCAG 2.1.1,
 * axe `scrollable-region-focusable`). A body whose content overflows becomes a
 * named region with a tab stop, so the arrow keys and Page Up/Down scroll it; a
 * body that fits stays out of the tab order, since a tab stop that does nothing
 * is noise (the accessibility guidance: no tabindex on static content). A body
 * with no name to take stays as it is: a focusable region without a name would
 * be announced as nothing. A body that already holds a focusable control needs
 * no stop either: tabbing to the control scrolls it into view, and a stop before
 * every field would only lengthen the tab order.
 *
 * Returns a callback ref and the attributes to spread on the same element. The
 * body, its direct children and any change in its subtree are watched, including a
 * control turning disabled or enabled, so content that grows or shrinks after the
 * first frame moves the answer. The focus ring is drawn by
 * `[data-scroll-region]:focus-visible` in the shared theme.
 */
export function useScrollRegionFocus<T extends HTMLElement = HTMLDivElement>(
  name: ScrollRegionName | null
): [(element: T | null) => (() => void) | undefined, ScrollRegionProps] {
  const [region, setRegion] = useState<ScrollRegionProps | null>(null);
  // The name as a string, so a caller's inline object does not remeasure every render.
  const nameKey = typeof name === "string" ? name : JSON.stringify(name);
  const measure = useCallback(
    (element: T | null) => {
      if (!element) return;
      const resolved: ScrollRegionName | null =
        nameKey === "dialog" || nameKey === "own" ? nameKey : JSON.parse(nameKey);
      const check = () => {
        // Only a scroll container counts: content spilling out of a visible-overflow
        // box is not something the keyboard can scroll.
        const { overflowX, overflowY } = getComputedStyle(element);
        const overflows =
          (/auto|scroll/.test(overflowY) && element.scrollHeight > element.clientHeight + 1) ||
          (/auto|scroll/.test(overflowX) && element.scrollWidth > element.clientWidth + 1);
        const named =
          overflows && resolved && !holdsReachableControl(element)
            ? regionName(element, resolved)
            : null;
        setRegion((current) =>
          JSON.stringify(current) === JSON.stringify(named) ? current : named
        );
      };
      check();
      if (typeof ResizeObserver === "undefined") return;
      const sizes = new ResizeObserver(check);
      const observeChildren = () => {
        sizes.disconnect();
        sizes.observe(element);
        for (const child of Array.from(element.children)) sizes.observe(child);
        check();
      };
      observeChildren();
      // Content can grow inside a child whose own box keeps its size (a flex child
      // that stretches), and a control inside can be disabled or enabled (a send in
      // flight), so any change in the subtree measures again too. The hook's own
      // writes land on the body itself and are skipped, so they cannot loop it.
      const content =
        typeof MutationObserver === "undefined"
          ? null
          : new MutationObserver((records) => {
              if (records.every((r) => r.type === "attributes" && r.target === element)) return;
              observeChildren();
            });
      content?.observe(element, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: FOCUS_ATTRIBUTES,
      });
      return () => {
        sizes.disconnect();
        content?.disconnect();
      };
    },
    [nameKey]
  );
  if (!region) return [measure, {}];
  return [measure, { tabIndex: 0, ...region, "data-scroll-region": "" }];
}
