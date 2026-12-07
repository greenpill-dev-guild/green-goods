import { cn } from "@green-goods/shared/utils/styles/cn";
import type * as React from "react";
import {
  AdminCard,
  AdminCardBody,
  AdminCardHeader,
  type AdminCardProps,
  AdminCardTitle,
} from "./AdminCard";

// ============================================================================
// Line scale (DL-218)
// ============================================================================

/**
 * Text-line skeleton tiers matching the Hub's four type line boxes:
 * - `12/16`: meta / small labels (`type-meta`, `type-label-sm`)
 * - `14/20`: body / compact titles (`type-body`, `type-title-sm`)
 * - `16/24`: card / section / route titles (`type-title-md`)
 * - `22/28`: stat headline values / dialog titles (`type-title-lg`)
 *
 * Each bar sits inside a box the exact height of the line it replaces so
 * loaded text lands where the placeholder stood with zero layout shift.
 */
export type AdminSkeletonLineSize = "12/16" | "14/20" | "16/24" | "22/28";

const LINE_SPECS: Record<AdminSkeletonLineSize, { box: string; bar: string }> = {
  "12/16": { box: "h-4", bar: "h-3" },
  "14/20": { box: "h-5", bar: "h-3.5" },
  "16/24": { box: "h-6", bar: "h-4" },
  "22/28": { box: "h-7", bar: "h-[22px]" },
};

export interface AdminSkeletonLineProps {
  size?: AdminSkeletonLineSize;
  /** Width utility for the bar (e.g. `w-2/3`, `w-32`). Defaults to `w-full`. */
  className?: string;
  barClassName?: string;
}

/**
 * Single placeholder bar centered inside a box the exact height of the text
 * line it replaces (12/16, 14/20, 16/24, 22/28; DL-218).
 */
export function AdminSkeletonLine({
  size = "14/20",
  className,
  barClassName,
}: AdminSkeletonLineProps) {
  const spec = LINE_SPECS[size];
  return (
    <span
      aria-hidden="true"
      data-skeleton-line={size}
      className={cn("flex w-full items-center", spec.box, className)}
    >
      <span
        data-slot="bar"
        className={cn("admin-skeleton-bar block w-full rounded-xs", spec.bar, barClassName)}
      />
    </span>
  );
}

AdminSkeletonLine.displayName = "AdminSkeletonLine";

// ============================================================================
// 88px item row skeleton
// ============================================================================

export interface AdminSkeletonItemRowProps {
  /** Match the loaded row's 56px lead: icon tile, circular avatar, or square photo. */
  lead?: "icon" | "avatar" | "photo";
  /** Draw right-slot amount bars when the loaded row carries an amount. */
  showAmount?: boolean;
  className?: string;
}

/**
 * Hub skeleton matching the 88px shared `ItemRow` geometry (`--gg-item-row-height`,
 * 56px lead, 14/20 title box, pill, 12/16 detail box) with the Hub's skeleton
 * fill and 1.6s opacity pulse (DL-218).
 */
export function AdminSkeletonItemRow({
  lead = "icon",
  showAmount = false,
  className,
}: AdminSkeletonItemRowProps) {
  return (
    <div
      aria-hidden="true"
      data-skeleton="admin-item-row"
      data-lead={lead}
      className={cn("gg-card gg-item-row", className)}
    >
      {lead === "photo" ? (
        <span className="gg-item-row-photo admin-skeleton-bar" />
      ) : (
        <span className="gg-item-row-lead">
          <span
            className={cn(
              lead === "avatar" ? "gg-item-row-avatar" : "gg-item-row-tile",
              "admin-skeleton-bar"
            )}
          />
        </span>
      )}
      <span className="gg-item-row-body">
        <AdminSkeletonLine size="14/20" barClassName="w-2/3" />
        <span className="admin-skeleton-bar block h-[22px] w-16 rounded-full" />
        <AdminSkeletonLine size="12/16" barClassName="w-1/2" />
      </span>
      {showAmount ? (
        <span className="gg-item-row-amount">
          <AdminSkeletonLine size="14/20" className="w-16" />
          <AdminSkeletonLine size="12/16" className="w-12" />
        </span>
      ) : null}
    </div>
  );
}

AdminSkeletonItemRow.displayName = "AdminSkeletonItemRow";

// ============================================================================
// Card skeleton helper
// ============================================================================

export type AdminSkeletonLineEntry =
  | AdminSkeletonLineSize
  | { size: AdminSkeletonLineSize; className?: string; barClassName?: string };

export interface AdminCardSkeletonProps {
  /** Real card title when known; omit to render a 16/24 skeleton bar in the header. */
  title?: React.ReactNode;
  /** Render the card header row. Defaults to `true`. */
  showHeader?: boolean;
  /** Render a pill-shaped placeholder action in the header. */
  showHeaderAction?: boolean;
  /** Number of 88px item rows to draw inside the card body. */
  rows?: number;
  /** Lead style for `rows`: icon tile, round avatar, or square photo. */
  rowLead?: AdminSkeletonItemRowProps["lead"];
  /** Draw right-slot amount bars on each item row. */
  rowAmount?: boolean;
  /** Text-line placeholders when the card body holds stats or text instead of item rows. */
  lines?: AdminSkeletonLineEntry[];
  /** Optional screen-reader status announced once for the loading region (e.g. "Loading Promises"). */
  statusLabel?: string;
  /** Custom skeleton body inside the real card frame. */
  children?: React.ReactNode;
  variant?: AdminCardProps["variant"];
  className?: string;
  bodyClassName?: string;
}

/**
 * AdminCardSkeleton — renders a card's loading skeleton inside its real
 * `AdminCard` frame at its loaded size: same header, padding, 88px item rows,
 * 56px leads, and line-height-matched bars so loaded content arrives with zero
 * layout shift (DL-218). No spinners.
 */
export function AdminCardSkeleton({
  title,
  showHeader = true,
  showHeaderAction = false,
  rows,
  rowLead = "icon",
  rowAmount = false,
  lines,
  statusLabel,
  children,
  variant = "elevated",
  className,
  bodyClassName,
}: AdminCardSkeletonProps) {
  const rowCount = rows ?? 0;

  return (
    <AdminCard
      variant={variant}
      density="none"
      data-skeleton="card"
      aria-busy="true"
      className={className}
    >
      {statusLabel ? (
        <span role="status" className="sr-only">
          {statusLabel}
        </span>
      ) : null}

      {showHeader ? (
        <AdminCardHeader>
          {title ? (
            <AdminCardTitle>{title}</AdminCardTitle>
          ) : (
            <AdminSkeletonLine size="16/24" className="max-w-44" />
          )}
          {showHeaderAction ? (
            <span
              aria-hidden="true"
              className="admin-skeleton-bar block h-8 w-24 shrink-0 rounded-full"
            />
          ) : null}
        </AdminCardHeader>
      ) : null}

      <AdminCardBody className={cn("space-y-3", bodyClassName)}>
        {rowCount > 0 ? (
          <div className="space-y-3">
            {Array.from({ length: rowCount }, (_, index) => (
              <AdminSkeletonItemRow
                key={`skeleton-row-${index}`}
                lead={rowLead}
                showAmount={rowAmount}
              />
            ))}
          </div>
        ) : null}

        {lines && lines.length > 0 ? (
          <div className="space-y-2">
            {lines.map((entry, index) => {
              const spec = typeof entry === "string" ? { size: entry } : entry;
              return (
                <AdminSkeletonLine
                  key={`skeleton-line-${index}`}
                  size={spec.size}
                  className={spec.className}
                  barClassName={spec.barClassName}
                />
              );
            })}
          </div>
        ) : null}

        {children}
      </AdminCardBody>
    </AdminCard>
  );
}

AdminCardSkeleton.displayName = "AdminCardSkeleton";
