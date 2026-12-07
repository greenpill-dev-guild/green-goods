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
});
