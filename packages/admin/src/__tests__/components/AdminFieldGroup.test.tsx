/**
 * AdminFieldGroup — group-shaped field-family anatomy (fieldset+legend or
 * labelled div) sharing the family's --m3-error state and type roles.
 *
 * @vitest-environment happy-dom
 */

import { describe, expect, it } from "vitest";
import { AdminFieldGroup } from "@/components/AdminFieldGroup";
import { render, screen } from "../test-utils";

describe("AdminFieldGroup", () => {
  it("renders a fieldset with legend, hint, and required marker", () => {
    render(
      <AdminFieldGroup label="Forms of capital" required hint="Pick at least one">
        <input type="checkbox" aria-label="Social" />
      </AdminFieldGroup>
    );

    const group = screen.getByRole("group", { name: /Forms of capital/ });
    expect(group.tagName).toBe("FIELDSET");
    expect(group).toHaveAttribute("data-component", "AdminFieldGroup");
    // The label is the shared field title; the hint sits on the shared message
    // line under the content, as a field's does (F3), and describes the group.
    expect(screen.getByText("Forms of capital")).toHaveClass("gg-field-label");
    const hint = screen.getByText("Pick at least one");
    expect(hint).toHaveClass("gg-field-help", "gg-field-message");
    expect(group.lastElementChild).toBe(hint);
    expect(group).toHaveAccessibleDescription("Pick at least one");
    expect(screen.getByText("*")).toHaveAttribute("aria-hidden", "true");
  });

  it("puts an error on the hint's line, on the family error token, and recolors the legend", () => {
    render(
      <AdminFieldGroup
        label="Forms of capital"
        hint="Pick at least one"
        error="Select at least one"
      >
        <input type="checkbox" aria-label="Social" />
      </AdminFieldGroup>
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Select at least one");
    expect(alert).toHaveClass("gg-field-message");
    expect(screen.queryByText("Pick at least one")).not.toBeInTheDocument();
    expect(alert.className).toContain("--m3-error");
    expect(screen.getByText("Forms of capital").className).toContain("--m3-error");
  });

  it("labels a div group via aria-labelledby for composite widgets and omits empty message space (DL-216)", () => {
    const { container } = render(
      <AdminFieldGroup as="div" label="Media (images)">
        <div>uploader</div>
      </AdminFieldGroup>
    );

    const group = screen.getByRole("group", { name: "Media (images)" });
    expect(group.tagName).toBe("DIV");
    expect(container.querySelector(".gg-field-message")).toBeNull();
  });

  it("reserves a message line for required or validated groups without a hint", () => {
    const { container } = render(
      <AdminFieldGroup label="Domains" required>
        <input type="checkbox" aria-label="Agroforestry" />
      </AdminFieldGroup>
    );
    expect(container.querySelector(".gg-field-message")).not.toBeNull();
  });
});
