/**
 * PRD-1800: closing the Promises sheet gives focus back to the launcher that opened it, even
 * when Home's idle moment swapped the launcher's placeholder button for the one with its reads
 * while the sheet was open. The sheet is the real one; only the two buttons stand in, since their
 * preload and reads have their own tests.
 */

import { PwaSheet } from "@green-goods/shared/components/Dialog/PwaSheet";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const launcherButton = vi.hoisted(
  () => (version: string) => (props: { onClick: () => void }) =>
    createElement(
      "button",
      { type: "button", onClick: props.onClick, "data-version": version },
      "Open Promises"
    )
);

vi.mock("../../views/Home/CommitmentsSheet/Icon", () => ({
  CommitmentsSheetIcon: launcherButton("placeholder"),
}));
vi.mock("../../views/Home/DeferredSurfaces", () => ({
  CommitmentsSheetLauncher: launcherButton("loaded"),
}));

import { CommitmentsSheetLauncherSlot } from "../../views/Home/CommitmentsSheet/LauncherSlot";

function HomeHeaderWithSheet() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <CommitmentsSheetLauncherSlot open={open} onOpen={() => setOpen(true)} />
      <PwaSheet open={open} onClose={() => setOpen(false)} title="Promises" closeLabel="Close" />
      <button type="button">Elsewhere</button>
    </>
  );
}

describe("the Promises launcher", () => {
  let idle: (() => void) | null = null;

  beforeEach(() => {
    vi.stubGlobal("requestIdleCallback", (callback: () => void) => {
      idle = callback;
      return 1;
    });
    vi.stubGlobal("cancelIdleCallback", () => {});
  });

  afterEach(() => {
    idle = null;
    vi.unstubAllGlobals();
  });

  it.each([
    ["Escape", () => fireEvent.keyDown(document, { key: "Escape" })],
    ["the close button", () => fireEvent.click(screen.getByTestId("pwa-sheet-close"))],
    [
      "the backdrop",
      () => {
        // The backdrop takes focus when pressed, as it does in the browser.
        const backdrop = screen.getByTestId("pwa-sheet-overlay");
        backdrop.focus();
        fireEvent.pointerDown(backdrop);
        fireEvent.click(backdrop);
      },
    ],
  ])("takes focus back when %s closes its sheet after Home swapped the launcher", (_, close) => {
    render(<HomeHeaderWithSheet />);
    const opener = screen.getByRole("button", { name: "Open Promises" });
    expect(opener).toHaveAttribute("data-version", "placeholder");

    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByTestId("pwa-sheet-close")).toHaveFocus();

    // Home's idle moment arrives while the sheet is open.
    act(() => idle?.());
    expect(opener).not.toBeInTheDocument();

    act(close);

    expect(screen.getByRole("button", { name: "Open Promises" })).toHaveAttribute(
      "data-version",
      "loaded"
    );
    expect(screen.getByRole("button", { name: "Open Promises" })).toHaveFocus();
  });

  it("leaves focus where it went when it moved on to something else", () => {
    render(<HomeHeaderWithSheet />);
    const opener = screen.getByRole("button", { name: "Open Promises" });
    opener.focus();
    fireEvent.click(opener);
    act(() => idle?.());

    // Hidden from assistive tech while the sheet is open, so found by its text.
    const elsewhere = screen.getByText("Elsewhere");
    elsewhere.focus();
    act(() => {
      fireEvent.keyDown(document, { key: "Escape" });
    });

    expect(elsewhere).toHaveFocus();
  });
});
