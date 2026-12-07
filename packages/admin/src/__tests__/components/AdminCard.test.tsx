/**
 * @vitest-environment happy-dom
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";
import { render, screen } from "../test-utils";

describe("AdminCard scroll-inside list pattern (DL-217)", () => {
  it("pins header and toolbar while making the body scroll inside with scrollbar hidden", () => {
    const { container } = render(
      <AdminCard density="none" scrollable className="h-96">
        <AdminCardHeader>
          <AdminCardTitle>Members</AdminCardTitle>
        </AdminCardHeader>
        <div data-testid="filters" className="shrink-0">
          Filters
        </div>
        <AdminCardBody scrollable>
          <p>Row 1</p>
        </AdminCardBody>
      </AdminCard>
    );

    const card = container.querySelector('[data-component="AdminCard"]');
    const header = container.querySelector('[data-component="AdminCardHeader"]');
    const body = container.querySelector('[data-component="AdminCardBody"]');

    expect(card).toHaveAttribute("data-scrollable", "true");
    expect(card).toHaveClass("gg-card", "flex", "flex-col", "overflow-hidden");
    expect(header).toHaveClass("shrink-0");
    expect(body).toHaveAttribute("data-scrollable", "true");
    expect(body).toHaveClass("min-h-0", "flex-1", "overflow-y-auto", "admin-scroll-hidden");
    expect(screen.getByText("Members")).toBeInTheDocument();
  });

  it("hides scrollbars via .admin-scroll-hidden in admin-layout.css", () => {
    const layoutCss = readFileSync(resolve(__dirname, "../../styles/admin-layout.css"), "utf-8");
    expect(layoutCss).toMatch(/\.admin-scroll-hidden\s*\{[\s\S]*?scrollbar-width:\s*none;/);
    expect(layoutCss).toMatch(
      /\.admin-scroll-hidden::-webkit-scrollbar\s*\{[\s\S]*?display:\s*none;/
    );
  });

  it("defaults to non-scrollable and supports filled and interactive card variants", () => {
    const { container } = render(
      <AdminCard variant="filled" density="compact" interactive>
        <AdminCardBody>
          <p>Summary content</p>
        </AdminCardBody>
      </AdminCard>
    );

    const card = container.querySelector('[data-component="AdminCard"]');
    const body = container.querySelector('[data-component="AdminCardBody"]');

    expect(card).not.toHaveAttribute("data-scrollable");
    expect(card).toHaveClass("gg-card", "p-3", "border-0", "m3-state-layer", "cursor-pointer");
    expect(body).not.toHaveAttribute("data-scrollable");
    expect(body).not.toHaveClass("admin-scroll-hidden");
  });

  it("renders AdminCardTitle at the 16px/600 tier with default h3 and polymorphic heading levels", () => {
    render(
      <AdminCard density="none">
        <AdminCardHeader>
          <AdminCardTitle>Default heading</AdminCardTitle>
          <AdminCardTitle as="h2">Section heading</AdminCardTitle>
        </AdminCardHeader>
      </AdminCard>
    );

    const h3 = screen.getByRole("heading", { level: 3, name: "Default heading" });
    const h2 = screen.getByRole("heading", { level: 2, name: "Section heading" });

    expect(h3).toHaveClass("type-title-md", "font-semibold");
    expect(h2).toHaveClass("type-title-md", "font-semibold");
  });
});
