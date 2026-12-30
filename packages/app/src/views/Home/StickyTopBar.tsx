import { useEventListener } from "@green-goods/shared/hooks/utils/useEventListener";
import { useElementHeight } from "@green-goods/shared/hooks/utils/useElementHeight";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { type ReactNode, useCallback, useEffect, useState } from "react";

interface StickyTopBarProps {
  /** Names the bar for tests and stories (`data-component`). */
  component: string;
  className?: string;
  children: ReactNode;
}

/**
 * A top bar held at the top of the screen over the app's scroller (`#app-scroll`) that draws a
 * hairline once content passes under it, as Home's header does (DL-127). Its controls start 16px
 * below the status bar's safe area, where the offline strip shows.
 *
 * The bar is fixed, as Profile's header is, not sticky: iOS stretches everything inside an
 * overscrolled scroller, a sticky bar included, so a fast scroll past the end bounced it. A
 * spacer keeps the content starting under the bar. It takes the bar's measured height; before
 * the first measure, and while a hidden page (Home under the page it opened) reports 0, it holds
 * the one-row height, so Home's restored place lands where it was.
 */
export function StickyTopBar({ component, className, children }: StickyTopBarProps) {
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [measureBar, barHeight] = useElementHeight();
  const attach = useCallback((node: HTMLDivElement | null) => {
    setScroller(node?.closest<HTMLElement>("#app-scroll") ?? null);
  }, []);
  const read = useCallback(() => setScrolled((scroller?.scrollTop ?? 0) > 0), [scroller]);
  useEffect(read, [read]);
  useEventListener(scroller, "scroll", read, { passive: true });
  const measured = barHeight !== null && barHeight > 0;

  return (
    <>
      <div
        ref={attach}
        aria-hidden="true"
        data-component={`${component}Spacer`}
        // One row: the offset, the 48px row, 8px below it and the 1px hairline.
        className={measured ? undefined : "h-[calc(var(--app-top-offset)+3.5rem+1px)]"}
        style={measured ? { height: barHeight } : undefined}
      />
      {/* The measured box has no padding or border of its own: the observer reports the content
          box, so they sit on the row inside it. */}
      <div
        ref={measureBar}
        data-component={component}
        data-scrolled={scrolled ? "true" : undefined}
        className="group fixed inset-x-0 top-0 z-sticky"
      >
        <div
          className={cn(
            "flex w-full items-center border-b border-transparent bg-bg-canvas px-4 pt-[var(--app-top-offset)] pb-2 sm:px-6 md:px-12",
            "transition-[border-color] duration-[var(--spring-effects-fast-duration)] ease-[var(--spring-effects-fast-easing)] motion-reduce:transition-none",
            "group-data-[scrolled=true]:border-stroke-soft-200",
            className
          )}
        >
          {children}
        </div>
      </div>
    </>
  );
}
