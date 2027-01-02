import en from "@green-goods/shared/i18n/en";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IntlProvider } from "react-intl";
import { describe, expect, it, vi } from "vitest";
import { AppBar } from "./AppBar";
import { type GroveEntry, GroveHeader } from "./Grove";

function bar(grove?: GroveEntry) {
  return (
    <IntlProvider locale="en" messages={en}>
      <AppBar gardenChip="Garden" grove={grove} />
    </IntlProvider>
  );
}

describe("Grove in the Hub header", () => {
  it("keeps the Grove title and management action in the Hub route header", async () => {
    const onManage = vi.fn();
    render(
      <IntlProvider locale="en" messages={en}>
        <GroveHeader onManage={onManage} />
      </IntlProvider>
    );
    const heading = screen.getByRole("heading", { name: "Grove" });
    const action = screen.getByRole("button", { name: "Manage Grove" });
    expect(heading.closest('[data-component="PageHeader"]')).toBeTruthy();
    expect(action.closest('[data-region="route-header-actions"]')).toBeTruthy();
    await userEvent.click(action);
    expect(onManage).toHaveBeenCalledOnce();
  });

  it("omits the entry when there is no destination", () => {
    render(bar());
    expect(screen.queryByRole("button", { name: /Grove/ })).toBeNull();
  });

  it("keeps Manage Grove selected when the last item is cleared", () => {
    const entry = { page: "manage", onOpen: vi.fn() } as const;
    const { rerender } = render(bar({ ...entry, needsAttention: true }));
    expect(screen.getByRole("button", { name: /items to check/ })).toBeTruthy();
    rerender(bar({ ...entry, needsAttention: false }));
    const current = screen.getByRole("button", { name: "Open Grove" });
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(current.querySelector('[data-slot="grove-notice"]')).toBeNull();
  });

  it.each([
    false,
    true,
  ])("follows the current page independently of a notice (%s)", async (needsAttention) => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const entry = { needsAttention, onOpen };
    const { rerender } = render(bar({ ...entry, page: "inactive" }));
    const name = needsAttention ? "Open Grove, items to check" : "Open Grove";
    const button = screen.getByRole("button", { name });
    expect(button.querySelector('path[stroke="currentColor"]')).toBeTruthy();
    expect(button.hasAttribute("aria-current")).toBe(false);
    expect(Boolean(button.querySelector('[data-slot="grove-notice"]'))).toBe(needsAttention);
    await user.tab();
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledOnce();
    for (const page of ["grove", "manage"] as const) {
      rerender(bar({ ...entry, page }));
      expect(button.getAttribute("aria-current")).toBe("page");
      expect(button.querySelector('path[fill-rule="evenodd"]')).toBeTruthy();
      expect(Boolean(button.querySelector('[data-slot="grove-notice"]'))).toBe(needsAttention);
    }
  });
});
