/** @vitest-environment jsdom */
// jsdom pin (happy-dom A/B): asserts group names such as "Species Planted*"; happy-dom's computed style gives a span no display, so Testing Library puts a space before the required marker.

import { useWorkForm } from "@green-goods/shared/hooks/work/useWorkForm";
import type { WorkInput } from "@green-goods/shared/types/domain";
import { instructionTemplates } from "@green-goods/shared/utils/action/templates";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IntlProvider } from "react-intl";
import { describe, expect, it } from "vitest";
import { workInputLabel } from "../../components/Features/Work/workInputLabel";
import { WorkDetails } from "../../views/Garden/Details";

const messages = {
  "app.garden.details.title": "Enter Details",
  "app.garden.submit.tab.details.instruction": "Provide detailed information and feedback",
  "app.garden.details.feedbackPlaceholder": "Provide feedback or any observations",
  "app.garden.details.timeSpent": "Time Spent (hours)",
  "app.garden.details.timeSpentPlaceholder": "e.g., 1.5 for 1h 30m",
  "app.garden.details.shareLocation": "Share Location",
  "app.garden.details.locationHint": "Share your location to auto-fill coordinates",
  "app.garden.details.locationCaptured": "Location captured",
  "app.garden.details.locationDenied": "Location access denied",
  "app.garden.details.feedback": "Notes",
  "app.garden.details.selectRange": "Select Date Range",
  "app.common.add": "Add",
  "app.common.remove": "Remove",
  "app.work.form.error.belowZero": "Enter 0 or more",
  "app.work.form.error.unclearNumber": "Enter a number like 1.5 or 1500",
};

function GateHarness({ inputs }: { inputs: WorkInput[] }) {
  const form = useWorkForm(inputs);
  return (
    <IntlProvider locale="en" messages={messages}>
      <WorkDetails
        inputs={inputs}
        register={form.register}
        control={form.control}
        setValue={form.setValue}
      />
      <button type="button" disabled={!form.formState.isValid}>
        Review Work
      </button>
    </IntlProvider>
  );
}

describe("WorkDetails Review gate", () => {
  const actionTemplates = Object.entries(instructionTemplates).filter(
    ([slug]) => slug !== "default"
  );

  it("covers all action templates", () => {
    expect(actionTemplates).toHaveLength(24);
  });

  it.each(actionTemplates)("exposes every required field for %s", async (slug, template) => {
    const view = render(<GateHarness inputs={template.uiConfig.details.inputs} />);

    for (const input of template.uiConfig.details.inputs.filter((field) => field.required)) {
      // Nine templates write their unit into the title too ("Delivered Duration (min)"): it shows once.
      const label = `${workInputLabel(input)}*`;

      if (input.type === "multi-select" || input.type === "repeater") {
        expect(view.getByRole("group", { name: label }), `${slug}: ${input.key}`).toBeVisible();
      } else if (input.type === "select" || input.type === "band") {
        expect(view.getByLabelText(label), `${slug}: ${input.key}`).toHaveAttribute(
          "id",
          input.key
        );
      } else {
        expect(view.getByLabelText(label), `${slug}: ${input.key}`).toHaveAttribute(
          "name",
          input.key
        );
      }
    }

    await act(async () => {});
    view.unmount();
  });

  it("unlocks Infrastructure Milestone after its required value and type are entered", async () => {
    const user = userEvent.setup();
    const inputs = instructionTemplates["solar.install_milestone"].uiConfig.details.inputs;
    const view = render(<GateHarness inputs={inputs} />);

    const review = screen.getByRole("button", { name: "Review Work" });
    expect(review).toBeDisabled();

    const milestoneValue = view.container.querySelector<HTMLInputElement>(
      'input[name="milestoneValue"]'
    );
    expect(milestoneValue).not.toBeNull();
    expect(screen.getByLabelText("Milestone Value*")).toBe(milestoneValue);
    await user.type(milestoneValue!, "12.5");
    await user.click(screen.getByLabelText("Milestone Type*"));
    await user.click(screen.getByRole("option", { name: "Solar kW installed" }));

    await waitFor(() => expect(review).toBeEnabled());
  });

  it("says why a typed number holds Review, and lets go once it is clear", async () => {
    const user = userEvent.setup();
    render(
      <GateHarness
        inputs={[
          {
            key: "capacity",
            title: "Capacity",
            placeholder: "",
            type: "number",
            required: true,
            options: [],
          },
        ]}
      />
    );
    const review = screen.getByRole("button", { name: "Review Work" });

    // An empty required number holds Review without an error, as every other field does.
    await waitFor(() => expect(review).toBeDisabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    for (const [name, rest] of [
      ["Capacity*", "Time Spent (hours)"],
      ["Time Spent (hours)", "Capacity*"],
    ]) {
      const field = screen.getByLabelText(name);
      await user.clear(screen.getByLabelText(rest));
      await user.type(screen.getByLabelText(rest), "2");

      await user.clear(field);
      await user.type(field, "1,500");
      await waitFor(() =>
        expect(field).toHaveAccessibleDescription("Enter a number like 1.5 or 1500")
      );
      expect(field).toHaveValue("1,500");
      expect(review).toBeDisabled();

      await user.clear(field);
      await user.type(field, "-1");
      await waitFor(() => expect(field).toHaveAccessibleDescription("Enter 0 or more"));
      expect(review).toBeDisabled();

      await user.clear(field);
      await user.type(field, "1,5");
      await waitFor(() => expect(review).toBeEnabled());
      expect(field).not.toHaveAccessibleDescription();
    }
  });

  it("keeps Review blocked until required scalar and single-choice fields are complete", async () => {
    const user = userEvent.setup();
    const view = render(
      <GateHarness
        inputs={[
          {
            key: "capacity",
            title: "Capacity",
            placeholder: "Enter capacity",
            type: "number",
            required: true,
            options: [],
          },
          {
            key: "sessionType",
            title: "Session Type",
            placeholder: "Select format",
            type: "select",
            required: true,
            options: ["Workshop", "Lecture"],
          },
        ]}
      />
    );

    const review = screen.getByRole("button", { name: "Review Work" });
    expect(review).toBeDisabled();

    const capacity = view.container.querySelector<HTMLInputElement>('input[name="capacity"]');
    expect(capacity).not.toBeNull();
    await user.type(capacity!, "10");
    expect(review).toBeDisabled();

    await user.click(screen.getByLabelText("Session Type*"));
    await user.click(screen.getByRole("option", { name: "Workshop" }));

    await waitFor(() => expect(review).toBeEnabled());
  });

  it("validates required chip selections through react-hook-form", async () => {
    const user = userEvent.setup();
    render(
      <GateHarness
        inputs={[
          {
            key: "serviceTags",
            title: "Services",
            placeholder: "",
            type: "multi-select",
            required: true,
            options: ["Charging", "Internet"],
          },
        ]}
      />
    );

    const review = screen.getByRole("button", { name: "Review Work" });
    expect(review).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Charging" }));

    await waitFor(() => expect(review).toBeEnabled());
  });

  it("requires and accepts a complete repeater row", async () => {
    const user = userEvent.setup();
    const view = render(
      <GateHarness
        inputs={[
          {
            key: "categoryBreakdown",
            title: "Category Breakdown",
            placeholder: "Add categories",
            type: "repeater",
            required: true,
            options: [],
            repeaterFields: [
              {
                key: "category",
                title: "Category",
                placeholder: "Select category",
                type: "select",
                required: true,
                options: ["Plastic", "Metal"],
              },
              {
                key: "weightKg",
                title: "Weight",
                placeholder: "Enter weight",
                type: "number",
                required: true,
                options: [],
              },
            ],
          },
        ]}
      />
    );

    const review = screen.getByRole("button", { name: "Review Work" });
    expect(review).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(review).toBeDisabled();
    await user.click(screen.getByLabelText("Category*"));
    await user.click(screen.getByRole("option", { name: "Plastic" }));
    expect(review).toBeDisabled();
    const weight = view.container.querySelector<HTMLInputElement>(
      'input[name="categoryBreakdown.0.weightKg"]'
    );
    expect(weight).not.toBeNull();
    await user.type(weight!, "5");

    await waitFor(() => expect(review).toBeEnabled());
  });
});
