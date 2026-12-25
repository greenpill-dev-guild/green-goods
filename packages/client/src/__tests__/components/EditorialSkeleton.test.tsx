/**
 * @vitest-environment happy-dom
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "@testing-library/react";
import { IntlProvider } from "react-intl";
import { describe, expect, it } from "vitest";
import {
  EditorialListRowSkeleton,
  EditorialMediaCardSkeleton,
  EditorialSkeleton,
  EditorialStatSkeleton,
} from "../../components/Public/atoms/EditorialSkeleton";

describe("EditorialSkeleton", () => {
  it("is always decorative and exposes a stable test marker", () => {
    const { container } = render(<EditorialSkeleton className="h-4 w-20" />);
    const skeleton = container.querySelector("[data-editorial-skeleton]");

    expect(skeleton).toHaveAttribute("aria-hidden", "true");
    expect(skeleton).toHaveClass("editorial-skeleton", "h-4", "w-20");
    expect(skeleton).not.toHaveAttribute("role");
  });

  it("provides media, row, and stat compositions without accessible content", () => {
    const { container, queryByRole } = render(
      <IntlProvider locale="en" messages={{}}>
        <EditorialMediaCardSkeleton />
        <EditorialListRowSkeleton />
        <EditorialStatSkeleton />
      </IntlProvider>
    );

    expect(
      container.querySelector("[data-editorial-skeleton-layout='media-card']")
    ).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("[data-editorial-skeleton-layout='list-row']")).toHaveAttribute(
      "aria-hidden",
      "true"
    );
    expect(queryByRole("button")).toBeNull();
  });

  it("breathes only when motion is welcome, with nothing travelling across it", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/editorial.css"), "utf8");
    const motionRule = css.match(
      /@media \(prefers-reduced-motion: no-preference\) \{\s*\.editorial-skeleton \{([\s\S]*?)\n  \}/
    )?.[1];
    const baseRule = css.match(/\n\.editorial-skeleton \{([\s\S]*?)\n\}/)?.[1];

    expect(motionRule).toContain("animation: editorial-skeleton-breathe");
    expect(baseRule).not.toContain("animation");
    expect(css).not.toContain(".editorial-skeleton::after");
  });
});
