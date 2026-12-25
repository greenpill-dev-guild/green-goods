// TEST-QUALITY: allow-small-test-file - this helper had no test, and passing props down a nested tree is its one behavior
/**
 * @vitest-environment jsdom
 */

import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { recursiveCloneChildren } from "../../utils/app/recursive-clone-children";

function Item({ tone, children }: { tone?: string; children?: ReactNode }) {
  return <span data-tone={tone ?? "none"}>{children}</span>;
}
Item.displayName = "Item";

describe("recursiveCloneChildren", () => {
  it("adds the props to matching components at any depth and leaves the rest alone", () => {
    render(
      <>
        {recursiveCloneChildren(
          <div title="wrapper">
            plain text
            <Item>nested</Item>
          </div>,
          { tone: "warm" },
          ["Item"],
          "id"
        )}
      </>
    );

    expect(screen.getByText("nested")).toHaveAttribute("data-tone", "warm");
    expect(screen.getByTitle("wrapper")).toHaveTextContent("plain textnested");
    expect(screen.getByTitle("wrapper")).not.toHaveAttribute("tone");
  });
});
