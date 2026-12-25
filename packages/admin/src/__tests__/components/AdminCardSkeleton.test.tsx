/**
 * @vitest-environment happy-dom
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AdminCardSkeleton,
  AdminSkeletonItemRow,
  AdminSkeletonLine,
} from "@/components/AdminCardSkeleton";
import { render, screen } from "../test-utils";

describe("AdminCardSkeleton (DL-218)", () => {
  it("renders placeholder bars inside boxes matching the four Hub text-line heights", () => {
    const { container } = render(
      <>
        <AdminSkeletonLine size="12/16" />
        <AdminSkeletonLine size="14/20" />
        <AdminSkeletonLine size="16/24" />
        <AdminSkeletonLine size="22/28" />
      </>
    );

    const cases = [
      ["12/16", "h-4", "h-3"],
      ["14/20", "h-5", "h-3.5"],
      ["16/24", "h-6", "h-4"],
      ["22/28", "h-7", "h-[22px]"],
    ] as const;

    for (const [size, boxClass, barClass] of cases) {
      const box = container.querySelector(`[data-skeleton-line="${size}"]`);
      const bar = box?.querySelector('[data-slot="bar"]');
      expect(box).toHaveAttribute("aria-hidden", "true");
      expect(box).toHaveClass(boxClass);
      expect(bar).toHaveClass("admin-skeleton-bar", barClass);
    }
  });

  it("matches the 88px item row geometry with 56px leads and optional amount bars", () => {
    const { container } = render(
      <>
        <AdminSkeletonItemRow lead="icon" />
        <AdminSkeletonItemRow lead="avatar" />
        <AdminSkeletonItemRow lead="photo" showAmount />
      </>
    );

    const rows = container.querySelectorAll('[data-skeleton="admin-item-row"]');
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toHaveClass("gg-card", "gg-item-row");
      expect(row).toHaveAttribute("aria-hidden", "true");
    }
    expect(rows[0].querySelector(".gg-item-row-tile")).toHaveClass("admin-skeleton-bar");
    expect(rows[1].querySelector(".gg-item-row-avatar")).toHaveClass("admin-skeleton-bar");
    expect(rows[2].querySelector(".gg-item-row-photo")).toHaveClass("admin-skeleton-bar");
    expect(rows[2].querySelector(".gg-item-row-amount")).not.toBeNull();
  });

  it("renders inside the real AdminCard frame with one screen-reader status and no spinners", () => {
    const { container } = render(
      <AdminCardSkeleton
        title="Offers and Requests"
        showHeaderAction
        rows={3}
        statusLabel="Loading Promises"
      />
    );

    const root = container.querySelector('[data-skeleton="card"]');
    expect(root).toHaveAttribute("data-component", "AdminCard");
    expect(root).toHaveClass("gg-card");
    expect(root).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("heading", { name: "Offers and Requests" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading Promises");
    expect(container.querySelectorAll('[data-skeleton="admin-item-row"]')).toHaveLength(3);
    expect(container.querySelector(".animate-spin")).toBeNull();
  });

  it("defines the light #ECE9E2 and dark #4A4138 skeleton tokens with a 1.6s reduced-motion-safe pulse", () => {
    const tokensCss = readFileSync(resolve(__dirname, "../../styles/admin-m3-tokens.css"), "utf-8");
    const componentsCss = readFileSync(
      resolve(__dirname, "../../styles/admin-m3-components.css"),
      "utf-8"
    );

    expect(tokensCss).toMatch(/--admin-skeleton-fill:\s*236 233 226;/);
    expect(tokensCss).toMatch(/--admin-skeleton-fill:\s*74 65 56;/);
    expect(tokensCss).toMatch(/--admin-skeleton-pulse-duration:\s*1\.6s;/);
    expect(componentsCss).toContain("@keyframes adminSkeletonPulse");
    expect(componentsCss).toMatch(
      /\.admin-skeleton-bar\s*\{[\s\S]*?var\(--admin-skeleton-fill\)[\s\S]*?adminSkeletonPulse/
    );
    expect(componentsCss).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.admin-skeleton-bar\s*\{\s*animation:\s*none;/
    );
  });
});
