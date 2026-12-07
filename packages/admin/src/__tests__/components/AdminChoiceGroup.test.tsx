/**
 * @vitest-environment happy-dom
 */

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "../test-utils";
import userEvent from "@testing-library/user-event";
import { AdminChoiceGroup } from "@/components/AdminChoiceGroup";

const options = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

describe("AdminChoiceGroup", () => {
  it("renders a compact radio group with checked state", () => {
    render(
      <AdminChoiceGroup
        ariaLabel="Theme"
        value="dark"
        options={options}
        onChange={() => undefined}
        columns={3}
      />
    );

    const group = screen.getByRole("radiogroup", { name: "Theme" });
    expect(group).toHaveAttribute("data-component", "AdminChoiceGroup");
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "false");
  });

  it("selects the next enabled option with arrow keys", async () => {
    const user = userEvent.setup();
    const handleChange = vi.fn();

    render(
      <AdminChoiceGroup
        ariaLabel="Theme"
        value="light"
        options={[
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark", disabled: true },
          { value: "system", label: "System" },
        ]}
        onChange={handleChange}
      />
    );

    screen.getByRole("radio", { name: "Light" }).focus();
    await user.keyboard("{ArrowRight}");

    expect(handleChange).toHaveBeenCalledWith("system");
  });

  it("keeps the first enabled option tabbable when the value is stale", () => {
    render(
      <AdminChoiceGroup
        ariaLabel="Theme"
        value="removed"
        options={options}
        onChange={() => undefined}
      />
    );

    expect(screen.getByRole("radio", { name: "Light" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAttribute("tabindex", "-1");
  });

  it("defaults two-option questions to halves and three-option questions to thirds", () => {
    const { rerender } = render(
      <AdminChoiceGroup
        ariaLabel="Pool direction"
        value="offer"
        options={[
          { value: "offer", label: "The pool offers" },
          { value: "ask", label: "The pool asks" },
        ]}
        onChange={() => undefined}
      />
    );

    const twoOptionGroup = screen.getByRole("radiogroup", { name: "Pool direction" });
    expect(twoOptionGroup).toHaveAttribute("data-columns", "2");
    expect(twoOptionGroup).toHaveClass("grid-cols-2");

    rerender(
      <AdminChoiceGroup
        ariaLabel="Work type"
        value="support"
        options={[
          {
            value: "support",
            label: "Support",
            description: "Proof of the support or service delivered",
          },
          {
            value: "garden",
            label: "Garden work",
            description: "Linked work approved by garden stewards",
          },
        ]}
        onChange={() => undefined}
      />
    );

    const twoWithDescriptions = screen.getByRole("radiogroup", { name: "Work type" });
    expect(twoWithDescriptions).toHaveAttribute("data-columns", "2");
    expect(twoWithDescriptions).toHaveClass("grid-cols-1", "sm:grid-cols-2");

    rerender(
      <AdminChoiceGroup
        ariaLabel="Theme"
        value="system"
        options={options}
        onChange={() => undefined}
      />
    );

    const threeOptionGroup = screen.getByRole("radiogroup", { name: "Theme" });
    expect(threeOptionGroup).toHaveAttribute("data-columns", "3");
    expect(threeOptionGroup).toHaveClass("grid-cols-1", "sm:grid-cols-3");
  });

  it("respects an explicit single-column override for vertical lists", () => {
    render(
      <AdminChoiceGroup
        ariaLabel="Your gardens"
        value="a"
        columns={1}
        options={[
          { value: "a", label: "Garden A" },
          { value: "b", label: "Garden B" },
        ]}
        onChange={() => undefined}
      />
    );

    const group = screen.getByRole("radiogroup", { name: "Your gardens" });
    expect(group).toHaveAttribute("data-columns", "1");
    expect(group).toHaveClass("grid-cols-1");
  });
});
