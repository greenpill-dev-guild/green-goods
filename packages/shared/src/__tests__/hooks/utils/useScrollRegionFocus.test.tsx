/** @vitest-environment happy-dom */

import { act, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ScrollRegionName, useScrollRegionFocus } from "../../../hooks/utils/useElementHeight";

// happy-dom does no layout, so each test says how tall the content is against a
// 100px body, and fires the resize observers itself.
let contentHeight = 0;
const resizeCallbacks: Array<() => void> = [];

function Body({
  name,
  overflow = "auto",
  testId = "body",
  children = <p>Line one</p>,
}: {
  name: ScrollRegionName | null;
  overflow?: "auto" | "visible";
  testId?: string;
  children?: ReactNode;
}) {
  const [measure, region] = useScrollRegionFocus(name);
  return (
    <div {...region} ref={measure} data-testid={testId} style={{ overflowY: overflow }}>
      {children}
    </div>
  );
}

beforeEach(() => {
  contentHeight = 0;
  resizeCallbacks.length = 0;
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => 100);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() =>
    Math.max(100, contentHeight)
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useScrollRegionFocus", () => {
  it("leaves a body that fits out of the tab order, unnamed", () => {
    contentHeight = 80;
    render(<Body name={{ label: "Draft notes" }} />);
    const body = screen.getByTestId("body");
    expect(body).not.toHaveAttribute("tabindex");
    expect(body).not.toHaveAttribute("role");
    expect(body).not.toHaveAttribute("data-scroll-region");
  });

  it("gives an overflowing body a tab stop and the name it was handed", () => {
    contentHeight = 400;
    render(<Body name={{ label: "Draft notes" }} />);
    const region = screen.getByRole("region", { name: "Draft notes" });
    expect(region).toHaveAttribute("tabindex", "0");
    region.focus();
    expect(region).toHaveFocus();
  });

  it("follows the content: the stop leaves when it shrinks and returns when it grows", () => {
    contentHeight = 400;
    render(<Body name={{ label: "Draft notes" }} />);
    expect(screen.getByRole("region", { name: "Draft notes" })).toBeInTheDocument();

    contentHeight = 60;
    act(() => resizeCallbacks.forEach((callback) => callback()));
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByTestId("body")).not.toHaveAttribute("tabindex");

    contentHeight = 400;
    act(() => resizeCallbacks.forEach((callback) => callback()));
    expect(screen.getByRole("region", { name: "Draft notes" })).toHaveAttribute("tabindex", "0");
  });

  it("follows its controls: a stop while they are disabled, none once they come back", async () => {
    contentHeight = 400;
    const controls = (disabled: boolean) => (
      <>
        <Body name={{ label: "Choose work" }} testId="buttons">
          <button type="button" disabled={disabled}>
            Planting
          </button>
        </Body>
        <Body name={{ label: "Choose a row" }} testId="fieldset">
          <fieldset disabled={disabled}>
            <input type="radio" name="row" aria-label="Row one" />
          </fieldset>
        </Body>
      </>
    );
    const { rerender } = render(controls(false));
    expect(screen.queryByRole("region")).not.toBeInTheDocument();

    rerender(controls(true));
    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Choose work" })).toHaveAttribute("tabindex", "0");
      expect(screen.getByRole("region", { name: "Choose a row" })).toHaveAttribute("tabindex", "0");
    });

    rerender(controls(false));
    await waitFor(() => expect(screen.queryByRole("region")).not.toBeInTheDocument());
  });

  it("takes the name of the dialog it sits in", () => {
    contentHeight = 400;
    render(
      <div role="dialog" aria-labelledby="dialog-title">
        <h2 id="dialog-title">Review a long work draft</h2>
        <Body name="dialog" />
      </div>
    );
    expect(screen.getByRole("region", { name: "Review a long work draft" })).toHaveAttribute(
      "tabindex",
      "0"
    );
  });

  it("takes a card's heading, and keeps an element's own role and name", () => {
    contentHeight = 400;
    render(
      <>
        <section data-admin-card="" data-component="PoolClaimsCard">
          <h3>Supporters</h3>
          <Body name={{ headingOf: "[data-admin-card]" }} />
        </section>
        <OwnNamedList />
      </>
    );
    expect(screen.getByRole("region", { name: "Supporters" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("group", { name: "Members to add" })).toHaveAttribute("tabindex", "0");
  });

  it("adds no stop to a box that does not scroll, holds a control, or has no name", () => {
    contentHeight = 400;
    render(
      <>
        <Body name={{ label: "Draft notes" }} overflow="visible" testId="visible" />
        <Body name={{ label: "Members" }} testId="with-control">
          <button type="button">Remove Rosa</button>
        </Body>
        <Body name={null} testId="unnamed" />
      </>
    );
    for (const id of ["visible", "with-control", "unnamed"]) {
      expect(screen.getByTestId(id)).not.toHaveAttribute("tabindex");
    }
  });
});

function OwnNamedList() {
  const [measure, region] = useScrollRegionFocus("own");
  return (
    <div
      {...region}
      ref={measure}
      role="group"
      aria-label="Members to add"
      style={{ overflowY: "auto" }}
    >
      <p>Rosa</p>
    </div>
  );
}
