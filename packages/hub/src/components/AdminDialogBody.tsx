import { useScrollRegionFocus } from "@green-goods/shared/hooks/utils/useElementHeight";
import { cn } from "@green-goods/shared/utils/styles/cn";
import type { ReactNode } from "react";

interface AdminDialogBodyProps {
  /** Under the shared header, a hairline shows only while the body scrolls under it (DL-028). */
  scrollEdge: boolean;
  /** Palette and flow bodies bring their own padding. */
  padded: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * AdminDialog's scrolling body. While its content overflows it is a region named by the
 * dialog's title, with a tab stop, so the keyboard can scroll it (useScrollRegionFocus).
 */
export function AdminDialogBody({ scrollEdge, padded, className, children }: AdminDialogBodyProps) {
  const [measureBody, bodyRegion] = useScrollRegionFocus("dialog");
  return (
    <div
      {...bodyRegion}
      ref={measureBody}
      data-slot="body"
      data-testid="admin-dialog-body"
      data-scroll-edge={scrollEdge ? "top" : undefined}
      className={cn(
        "min-h-0 flex-1 overflow-y-auto type-body",
        "text-[rgb(var(--m3-on-surface-variant))]",
        padded && "px-4 py-4 sm:px-6",
        className
      )}
    >
      {children}
    </div>
  );
}
