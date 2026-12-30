import { RiSearchLine } from "@remixicon/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_FLOW_DIALOG_CLASS,
  AdminConfirmDialog,
  AdminDialog,
} from "../../components/AdminDialog";
import { AdminSideSheet } from "../../components/AdminSideSheet";
import { AppBar } from "../../components/Shell/AppBar";
import {
  act,
  fireEvent,
  renderWithProviders,
  screen,
  userEvent,
  waitFor,
  within,
} from "../test-utils";

type Width = "phone" | "desktop";
type ChangeListener = (event: MediaQueryListEvent) => void;
const PHONE_QUERY = "(max-width: 639px)";

/**
 * Below 640px the Hub's dialogs present as the shared bottom sheet (F5).
 * Returns the restore function, with `resize` to cross 640px mid-test.
 */
function emulateViewport(initial: Width) {
  const original = window.matchMedia;
  let width = initial;
  const phoneListeners = new Set<ChangeListener>();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    get matches() {
      return width === "phone" && query === PHONE_QUERY;
    },
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: (_type: string, listener: ChangeListener) => {
      if (query === PHONE_QUERY) phoneListeners.add(listener);
    },
    removeEventListener: (_type: string, listener: ChangeListener) => {
      phoneListeners.delete(listener);
    },
    dispatchEvent: vi.fn(),
  })) as typeof window.matchMedia;
  return Object.assign(
    () => {
      window.matchMedia = original;
    },
    {
      resize(next: Width) {
        width = next;
        const event = { matches: next === "phone", media: PHONE_QUERY } as MediaQueryListEvent;
        for (const listener of phoneListeners) listener(event);
      },
    }
  );
}

/**
 * A controlled dialog opened from a plain button. It names its opener through
 * finalFocusRef unless `namedReturn` is false, as most call sites do.
 */
function OpenerHarness({
  preventClose = false,
  namedReturn = true,
}: {
  preventClose?: boolean;
  namedReturn?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={opener} type="button" onClick={() => setOpen(true)}>
        Edit domains
      </button>
      <AdminDialog
        open={open}
        onOpenChange={setOpen}
        title="Edit Domains"
        tone="garden"
        preventClose={preventClose}
        finalFocusRef={namedReturn ? opener : undefined}
      >
        <p>Domain form body</p>
      </AdminDialog>
    </>
  );
}

describe("AdminDialog", () => {
  it("renders the standard desktop/mobile contract attributes with pinned actions", () => {
    renderWithProviders(
      <AdminDialog
        open
        onOpenChange={vi.fn()}
        title="Edit Domains"
        description="Choose supported work domains"
        actions={{ primary: { label: "Save" }, secondary: { label: "Cancel" } }}
      >
        <p>Domain form body</p>
      </AdminDialog>
    );

    const dialog = screen.getByRole("dialog", { name: "Edit Domains" });
    expect(dialog).toHaveAttribute("data-component", "AdminDialog");
    expect(dialog).toHaveAttribute("data-variant", "standard");
    expect(dialog).toHaveAttribute("data-mobile", "sheet");
    expect(dialog).toHaveAttribute("aria-describedby");
    expect(dialog.className).toContain("bottom-0");
    expect(dialog.className).toContain("inset-x-0");
    expect(dialog.className).toContain("w-[100dvw]");
    expect(dialog.className).toContain("max-w-none");
    expect(dialog.className).not.toContain("max-w-[calc(100vw-1rem)]");
    expect(dialog.className).toContain("sm:left-1/2");
    expect(dialog.className).toContain("sm:top-1/2");
    expect(dialog.className).toContain("sm:-translate-x-1/2");
    expect(dialog.className).toContain("sm:-translate-y-1/2");
    expect(
      document.getElementById(dialog.getAttribute("aria-describedby") ?? "")
    ).toHaveTextContent("Choose supported work domains");
    expect(screen.getByTestId("admin-dialog-body")).toHaveTextContent("Domain form body");
    expect(screen.getByTestId("admin-dialog-actions")).toContainElement(
      screen.getByRole("button", { name: "Save" })
    );
    // The dialog draws the shared action bar from props; no caller lays out its own footer.
    expect(
      screen.getByTestId("admin-dialog-actions").querySelector('[data-component="SheetActions"]')
    ).toContainElement(screen.getByRole("button", { name: "Cancel" }));
    // From 640px the centered dialog keeps its own surface and takes the shared
    // header, which carries the close on the title's line (DL-117).
    expect(dialog).not.toHaveAttribute("data-sheet-surface");
    expect(dialog.querySelector('[data-component="SheetGrip"]')).toBeNull();
    const header = dialog.querySelector('[data-component="SheetHeader"][data-slot="root"]');
    expect(header).toHaveAttribute("data-standalone");
    expect(within(header as HTMLElement).getByRole("button", { name: "Close" })).toBeVisible();
    expect(screen.getByTestId("admin-dialog-body")).toHaveAttribute("data-scroll-edge", "top");
  });

  it("uses full-width mobile geometry and 1024px / 85dvh desktop sizing for flow dialogs", () => {
    renderWithProviders(
      <AdminDialog
        open
        onOpenChange={vi.fn()}
        title="Submit Work"
        variant="flow"
        size="flow"
        className={ADMIN_FLOW_DIALOG_CLASS}
      >
        <p>Flow body</p>
      </AdminDialog>
    );

    const dialog = screen.getByRole("dialog", { name: "Submit Work" });
    expect(dialog).toHaveAttribute("data-variant", "flow");
    expect(dialog).toHaveAttribute("data-size", "flow");
    expect(dialog.className).toContain("inset-x-0");
    expect(dialog.className).toContain("w-[100dvw]");
    expect(dialog.className).toContain("max-w-none");
    expect(dialog.className).toContain("sm:-translate-x-1/2");
    expect(dialog.className).toContain("sm:!max-w-5xl");
    expect(dialog.className).toContain("sm:h-[85dvh]");
    expect(dialog.className).not.toContain("max-w-[calc(100vw-1rem)]");
  });

  it("maps Small (448px), Medium (672px), and Flow (1024px) desktop widths with an 85dvh cap", () => {
    const { rerender } = renderWithProviders(
      <AdminDialog open onOpenChange={vi.fn()} title="Small dialog" size="small">
        <p>Short form</p>
      </AdminDialog>
    );
    const small = screen.getByRole("dialog", { name: "Small dialog" });
    expect(small).toHaveAttribute("data-size", "small");
    expect(small).toHaveClass("sm:max-w-md", "sm:max-h-[85dvh]");

    rerender(
      <AdminDialog open onOpenChange={vi.fn()} title="Medium dialog" size="medium">
        <p>Details list</p>
      </AdminDialog>
    );
    const medium = screen.getByRole("dialog", { name: "Medium dialog" });
    expect(medium).toHaveAttribute("data-size", "medium");
    expect(medium).toHaveClass("sm:max-w-2xl", "sm:max-h-[85dvh]");

    rerender(
      <AdminDialog
        open
        onOpenChange={vi.fn()}
        title="Flow dialog"
        size="flow"
        variant="flow"
        className={ADMIN_FLOW_DIALOG_CLASS}
      >
        <p>Wizard</p>
      </AdminDialog>
    );
    const flow = screen.getByRole("dialog", { name: "Flow dialog" });
    expect(flow).toHaveAttribute("data-size", "flow");
    expect(flow).toHaveClass("sm:max-w-5xl", "sm:h-[85dvh]", "sm:max-h-[85dvh]");
  });

  it("uses the palette variant for command search surfaces (Medium, pinned 96px from top)", () => {
    renderWithProviders(
      <AdminDialog
        open
        onOpenChange={vi.fn()}
        title="Command palette"
        variant="palette"
        hideCloseButton
        icon={RiSearchLine}
      >
        <input aria-label="Search commands" />
      </AdminDialog>
    );

    const dialog = screen.getByRole("dialog", { name: "Command palette" });
    expect(dialog).toHaveAttribute("data-variant", "palette");
    expect(dialog).toHaveAttribute("data-size", "medium");
    expect(dialog).toHaveClass("admin-dialog--palette");
    expect(dialog.className).toContain("left-1/2");
    expect(dialog.className).toContain("-translate-x-1/2");
    expect(dialog).toHaveClass(
      "inset-x-0",
      "w-[100dvw]",
      "max-w-none",
      "sm:max-w-2xl",
      "sm:top-24",
      "sm:translate-y-0"
    );
    expect(screen.getByLabelText("Search commands")).toBeInTheDocument();
  });

  it("prevents overlay and escape close while a blocking action is pending", () => {
    const onOpenChange = vi.fn();

    renderWithProviders(
      <AdminDialog open onOpenChange={onOpenChange} title="Blocking dialog" preventClose>
        <p>Pending</p>
      </AdminDialog>
    );

    const dialog = screen.getByRole("dialog", { name: "Blocking dialog" });
    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe("AdminDialog on phones (F5)", () => {
  let restoreViewport: () => void;
  beforeEach(() => {
    restoreViewport = emulateViewport("phone");
  });
  afterEach(() => restoreViewport());

  it("takes the shared sheet: its material, a grip that does not drag, and the shared header", () => {
    renderWithProviders(
      <AdminConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        title="Close This Pool"
        target={<p>Writing to Rocinha’s pool</p>}
        description="Closing ends participation for every member."
        confirmLabel="Close Pool"
        variant="danger"
      />
    );

    const dialog = screen.getByRole("alertdialog", { name: "Close This Pool" });
    expect(dialog).toHaveAttribute("data-sheet-surface");
    expect(dialog).toHaveAccessibleDescription("Closing ends participation for every member.");
    const grip = dialog.querySelector('[data-component="SheetGrip"][data-slot="drag-handle"]');
    expect(grip).not.toBeNull();
    expect(grip).not.toHaveAttribute("data-drag-region");

    // The shared header replaces the centered one: no leading icon (the danger
    // lives in the role and the filled action), the target before the description.
    expect(dialog.querySelector('[data-slot="header"]')).toBeNull();
    const header = dialog.querySelector<HTMLElement>(
      '[data-component="SheetHeader"][data-slot="root"]'
    );
    expect(header).not.toBeNull();
    const close = within(header as HTMLElement).getByRole("button", { name: "Close" });
    expect(
      Array.from(header?.querySelectorAll("svg") ?? []).every((icon) => close.contains(icon))
    ).toBe(true);
    const target = screen.getByText("Writing to Rocinha’s pool");
    const description = screen.getByText("Closing ends participation for every member.");
    expect(
      target.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    // No rule under the header: the hairline shows only while the body scrolls.
    expect(screen.getByTestId("admin-dialog-body")).toHaveAttribute("data-scroll-edge", "top");
  });

  it("keeps an accessible description when the dialog has none to show", () => {
    renderWithProviders(
      <AdminDialog open onOpenChange={vi.fn()} title="Edit Domains" tone="garden">
        <p>Domain form body</p>
      </AdminDialog>
    );
    expect(screen.getByRole("dialog", { name: "Edit Domains" })).toHaveAccessibleDescription(
      "Edit Domains"
    );
  });

  it("assigns the shared DL-014 sheet tiers below 640px (confirm compact, small/medium tall, flow full)", () => {
    const { rerender } = renderWithProviders(
      <AdminConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        title="Decline Membership"
        description="Decline this request?"
      />
    );
    expect(screen.getByRole("dialog", { name: "Decline Membership" })).toHaveAttribute(
      "data-sheet-size",
      "compact"
    );

    rerender(
      <AdminDialog open onOpenChange={vi.fn()} title="Manage Roles" size="small" tone="community">
        <p>Short form</p>
      </AdminDialog>
    );
    expect(screen.getByRole("dialog", { name: "Manage Roles" })).toHaveAttribute(
      "data-sheet-size",
      "tall"
    );

    rerender(
      <AdminDialog open onOpenChange={vi.fn()} title="Pool Details" size="medium" tone="garden">
        <p>Details</p>
      </AdminDialog>
    );
    expect(screen.getByRole("dialog", { name: "Pool Details" })).toHaveAttribute(
      "data-sheet-size",
      "tall"
    );

    rerender(
      <AdminDialog
        open
        onOpenChange={vi.fn()}
        title="Seed Promises"
        size="flow"
        variant="flow"
        tone="garden"
        className={ADMIN_FLOW_DIALOG_CLASS}
      >
        <p>Flow</p>
      </AdminDialog>
    );
    expect(screen.getByRole("dialog", { name: "Seed Promises" })).toHaveAttribute(
      "data-sheet-size",
      "full"
    );
  });
});

describe.each(["phone", "desktop"] as const)("AdminDialog behavior on %s", (width) => {
  let restoreViewport: () => void;
  beforeEach(() => {
    restoreViewport = emulateViewport(width);
  });
  afterEach(() => restoreViewport());

  it("opens on its close button and hands focus back to the opener when it closes", async () => {
    const user = userEvent.setup();
    renderWithProviders(<OpenerHarness />);
    const opener = screen.getByRole("button", { name: "Edit domains" });

    await user.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "Edit Domains" });
    const close = within(dialog).getByRole("button", { name: "Close" });
    await waitFor(() => expect(close).toHaveFocus());

    await user.click(close);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(opener).toHaveFocus();

    await user.click(opener);
    await screen.findByRole("dialog", { name: "Edit Domains" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(opener).toHaveFocus();
  });

  it("hands focus back to the opener without a finalFocusRef", async () => {
    const user = userEvent.setup();
    renderWithProviders(<OpenerHarness namedReturn={false} />);
    const opener = screen.getByRole("button", { name: "Edit domains" });

    await user.click(opener);
    await screen.findByRole("dialog", { name: "Edit Domains" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("holds the close button and Escape while a blocking action runs", async () => {
    const user = userEvent.setup();
    renderWithProviders(<OpenerHarness preventClose />);
    await user.click(screen.getByRole("button", { name: "Edit domains" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Domains" });

    expect(within(dialog).getByRole("button", { name: "Close" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Edit Domains" })).toBeInTheDocument();
  });
});

describe("Crossing 640px while open", () => {
  // The phone and centered layouts render different Close buttons, so the one
  // that had focus unmounts when a rotated phone or a resized window crosses 640px.
  it.each([
    [
      "AdminDialog",
      () => (
        <AdminDialog open onOpenChange={vi.fn()} title="Edit Domains" tone="garden">
          <p>Domain form body</p>
        </AdminDialog>
      ),
    ],
    [
      "AdminSideSheet",
      () => (
        <AdminSideSheet open onOpenChange={vi.fn()} title="Notifications">
          <p>No new notifications</p>
        </AdminSideSheet>
      ),
    ],
  ] as const)("%s hands focus to the other layout's Close", async (_name, surface) => {
    const viewport = emulateViewport("phone");
    try {
      renderWithProviders(surface());
      const dialog = screen.getByRole("dialog");
      const close = () => within(dialog).getByRole("button", { name: "Close" });
      await waitFor(() => expect(close()).toHaveFocus());

      for (const width of ["desktop", "phone"] as const) {
        act(() => viewport.resize(width));
        await waitFor(() => expect(close()).toHaveFocus());
      }
    } finally {
      viewport();
    }
  });
});

describe("AdminConfirmDialog", () => {
  it("renders confirmation copy and calls confirm without closing through custom footer markup", async () => {
    const onConfirm = vi.fn();

    renderWithProviders(
      <AdminConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        title="Emergency pause"
        description="Pause this vault?"
        confirmLabel="Pause"
        cancelLabel="Cancel"
        variant="danger"
      />
    );

    expect(screen.getByRole("alertdialog", { name: "Emergency pause" })).toBeInTheDocument();
    expect(screen.getByText("Pause this vault?")).toBeInTheDocument();

    screen.getByRole("button", { name: "Pause" }).click();

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("names what the act writes to under the title, before the description", () => {
    renderWithProviders(
      <AdminConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        title="Close This Pool"
        target={<p>Writing to Rocinha’s pool</p>}
        description="Closing ends participation for every member."
        confirmLabel="Close Pool"
      />
    );

    const title = screen.getByRole("heading", { name: "Close This Pool" });
    const target = screen.getByText("Writing to Rocinha’s pool");
    const description = screen.getByText("Closing ends participation for every member.");
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(title, target)).toBe(true);
    expect(follows(target, description)).toBe(true);
  });

  it("keeps the header as it was when a dialog names no target", () => {
    renderWithProviders(
      <AdminConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        title="Emergency pause"
        description="Pause this vault?"
      />
    );
    expect(document.querySelector('[data-slot="target"]')).toBeNull();
  });

  it("keeps confirm dialogs full width on mobile and capped on desktop", () => {
    renderWithProviders(
      <AdminConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        title="Emergency pause"
        description="Pause this vault?"
      />
    );

    const dialog = screen.getByRole("dialog", { name: "Emergency pause" });
    expect(dialog).toHaveAttribute("data-variant", "confirm");
    expect(dialog.className).toContain("left-1/2");
    expect(dialog.className).toContain("-translate-x-1/2");
    expect(dialog).toHaveClass("inset-x-0", "w-[100dvw]", "max-w-none", "sm:max-w-md");
  });

  it.each([
    ["warning", "warning"],
    ["danger", "danger"],
    ["default", null],
  ] as const)("fills a %s confirmation's confirm in its tone", (variant, tone) => {
    renderWithProviders(
      <AdminConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        title="Discard changes?"
        confirmLabel="Discard"
        variant={variant}
      />
    );
    const confirm = screen.getByRole("button", { name: "Discard" });
    if (tone) expect(confirm).toHaveAttribute("data-tone", tone);
    else expect(confirm).not.toHaveAttribute("data-tone");
  });

  it("locks confirmation dialogs while loading", () => {
    const onConfirm = vi.fn();
    renderWithProviders(
      <AdminConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        title="Emergency pause"
        description="Pause this vault?"
        confirmLabel="Pause"
        cancelLabel="Cancel"
        variant="danger"
        isLoading
      />
    );

    expect(screen.queryByLabelText("Close")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    // The shared action bar keeps a loading confirm focusable but inert.
    const confirm = screen.getByRole("button", { name: "Pause" });
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    expect(confirm).toHaveAttribute("aria-busy", "true");
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe("AdminSideSheet focus", () => {
  // The AppBar opens the global sheets through the sheet registry, with no Radix trigger.
  function AppBarHarness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <AppBar gardenChip={null} onOpenNotifications={() => setOpen(true)} />
        <AdminSideSheet open={open} onOpenChange={setOpen} title="Notifications">
          <p>No new notifications</p>
        </AdminSideSheet>
      </>
    );
  }

  it.each([
    ["a click that focuses it", (opener: HTMLElement) => userEvent.setup().click(opener)],
    // Safari does not focus a button it clicks.
    ["a click that leaves focus where it was, as Safari's does", fireEvent.click],
  ])("hands focus back to the AppBar button after %s", async (_, click) => {
    const user = userEvent.setup();
    renderWithProviders(<AppBarHarness />);
    const opener = screen.getByRole("button", { name: "Notifications" });

    await click(opener);
    await screen.findByRole("dialog", { name: "Notifications" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("keeps its name when the registry clears the title as it closes", () => {
    const sheet = (title: string) => (
      <AdminSideSheet open onOpenChange={vi.fn()} title={title}>
        <p>No new notifications</p>
      </AdminSideSheet>
    );
    const view = renderWithProviders(sheet("Notifications"));
    expect(screen.getByRole("dialog", { name: "Notifications" })).toBeInTheDocument();
    view.rerender(sheet(""));
    expect(screen.getByRole("dialog", { name: "Notifications" })).toBeInTheDocument();
  });
});

describe("AdminSideSheet mobile geometry", () => {
  it("opens global surfaces full width on mobile and keeps the desktop rail width", () => {
    renderWithProviders(
      <AdminSideSheet open onOpenChange={vi.fn()} title="Notifications">
        <p>No new notifications</p>
      </AdminSideSheet>
    );

    expect(screen.getByRole("dialog", { name: "Notifications" })).toHaveClass(
      "w-full",
      "max-w-none",
      "bottom-0",
      "sm:w-[var(--admin-side-sheet-width)]"
    );
    expect(screen.getByTestId("admin-side-sheet-content")).not.toHaveAttribute(
      "data-body-scroll-edge"
    );
  });

  it("presents on phones as the dialog does: the shared sheet, grip and header, closing as before", () => {
    const restoreViewport = emulateViewport("phone");
    try {
      const onOpenChange = vi.fn();
      renderWithProviders(
        <AdminSideSheet open onOpenChange={onOpenChange} title="Notifications">
          <p>No new notifications</p>
        </AdminSideSheet>
      );
      const sheet = screen.getByRole("dialog", { name: "Notifications" });
      expect(sheet).toHaveAttribute("data-sheet-surface");
      expect(sheet).toHaveAccessibleDescription("Notifications");
      expect(sheet.querySelector('[data-component="SheetGrip"]')).not.toHaveAttribute(
        "data-drag-region"
      );
      // The panel's SheetBody scrolls, so it takes the header's scroll edge.
      expect(within(sheet).getByTestId("admin-side-sheet-content")).toHaveAttribute(
        "data-body-scroll-edge",
        "top"
      );
      fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
    } finally {
      restoreViewport();
    }
  });
});
