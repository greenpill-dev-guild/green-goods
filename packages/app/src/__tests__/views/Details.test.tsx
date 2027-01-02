/**
 * WorkDetails Component Tests
 *
 * Tests the details step of the work submission flow: dynamic form inputs,
 * location toggle with geolocation API, multi-select state, and time spent input.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { useForm, useWatch } from "react-hook-form";
import { IntlProvider } from "react-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock form input components to expose label and key props
vi.mock("@/components/Cards", () => ({
  FormInfo: ({ title }: { title: string }) =>
    createElement("div", { "data-testid": "form-info" }, title),
}));

vi.mock("@/components/Inputs", () => ({
  FormInput: ({ label, type, name, helperText, ...rest }: any) =>
    createElement("div", { "data-testid": `form-input-${name || label}` }, [
      createElement("label", { key: "label" }, label),
      createElement("input", {
        key: "input",
        type: type || "text",
        name,
        "data-testid": `input-${name || label}`,
        ...rest,
      }),
      helperText ? createElement("div", { key: "helper-text" }, helperText) : null,
    ]),
  FormSelect: ({ label, name, options, isMulti, required }: any) =>
    createElement(
      "div",
      {
        "data-testid": `form-select-${name}`,
        "data-is-multi": String(isMulti),
        "data-required": String(required),
      },
      [
        createElement("label", { key: "label" }, label),
        createElement(
          "select",
          { key: "select", name, "data-testid": `select-${name}` },
          (options || []).map((opt: any) =>
            createElement("option", { key: opt.value, value: opt.value }, opt.label)
          )
        ),
      ]
    ),
  FormText: ({ label, name, ...rest }: any) =>
    createElement("div", { "data-testid": `form-text-${name || label}` }, [
      createElement("label", { key: "label" }, label),
      createElement("textarea", {
        key: "textarea",
        name,
        "data-testid": `textarea-${name || label}`,
        ...rest,
      }),
    ]),
}));

// Import after mocks
import type { WorkInput } from "@green-goods/shared/types/domain";
import type { WorkFormData } from "@green-goods/shared/hooks/work/useWorkForm";
import { instructionTemplates } from "@green-goods/shared/utils/action/templates";
import { WorkDetails } from "../../views/Garden/Details";

const messages: Record<string, string> = {
  "app.garden.details.title": "Enter Details",
  "app.garden.submit.tab.details.instruction": "Provide detailed information and feedback",
  "app.garden.details.feedbackPlaceholder": "Provide feedback or any observations",
  "app.garden.details.timeSpent": "Time Spent (hours)",
  "app.garden.details.timeSpentPlaceholder": "e.g., 1.5 for 1h 30m",
  "app.garden.details.shareLocation": "Share Location",
  "app.garden.details.locationHint": "Coarse GPS for verification",
  "app.garden.details.locationCaptured": "Location captured",
  "app.garden.details.locationDenied": "Location access denied",
  "app.garden.details.feedback": "Notes",
  "app.garden.details.selectRange": "Select a range",
  "app.garden.details.moreOptional": "More details (optional)",
  "app.common.add": "Add",
  "app.common.remove": "Remove",
};

function DetailsHarness(props: Partial<React.ComponentProps<typeof WorkDetails>>) {
  const form = useForm<WorkFormData>({ defaultValues: { feedback: "" }, mode: "onChange" });
  const values = useWatch({ control: form.control });
  return createElement("div", null, [
    createElement(WorkDetails, {
      key: "details",
      inputs: [],
      register: form.register,
      control: form.control,
      setValue: form.setValue,
      ...props,
    }),
    createElement(
      "output",
      { key: "values", "data-testid": "form-values" },
      JSON.stringify(values)
    ),
  ]);
}

function renderDetails(props: Partial<React.ComponentProps<typeof WorkDetails>> = {}) {
  return render(
    createElement(IntlProvider, { locale: "en", messages }, createElement(DetailsHarness, props))
  );
}

describe("WorkDetails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders time spent input and the notes textarea by default", () => {
    renderDetails();

    // Time Spent is always present
    expect(screen.getByText("Time Spent (hours)")).toBeInTheDocument();
    // The notes textarea is always present, labeled for what the gardener writes there
    expect(screen.getByText("Notes")).toBeInTheDocument();
  });

  it("renders dynamic number inputs from action config", () => {
    const inputs: WorkInput[] = [
      {
        key: "seedCount",
        title: "Seed Count",
        placeholder: "Enter count",
        type: "number",
        required: true,
        options: [],
        unit: "seeds",
      },
    ];

    renderDetails({ inputs });

    expect(screen.getByText("Seed Count (seeds)")).toBeInTheDocument();
  });

  it("names the unit once when the action's title already carries it", () => {
    // Workshop Delivered's own words: the title ends in "(min)" and the input sets unit "min".
    const inputs: WorkInput[] = [
      {
        key: "deliveredDurationMin",
        title: "Delivered Duration (min)",
        placeholder: "Enter actual session duration in minutes",
        type: "number",
        required: true,
        options: [],
        unit: "min",
      },
    ];

    renderDetails({ inputs });

    // An exact match: "Delivered Duration (min) (min)" would not satisfy it.
    expect(screen.getByText("Delivered Duration (min)")).toBeInTheDocument();
  });

  it("renders dynamic select inputs from action config", () => {
    const inputs: WorkInput[] = [
      {
        key: "soilType",
        title: "Soil Type",
        placeholder: "Select soil",
        type: "select",
        required: false,
        options: ["Clay", "Sandy", "Loam"],
      },
    ];

    renderDetails({ inputs });

    expect(screen.getByText("Soil Type")).toBeInTheDocument();
    const select = screen.getByTestId("select-soilType");
    expect(select).toBeInTheDocument();
    expect(screen.getByTestId("form-select-soilType")).toHaveAttribute("data-is-multi", "false");
  });

  it("renders localized option labels while preserving canonical option values", () => {
    const inputs: WorkInput[] = [
      {
        key: "soilType",
        title: "Tipo de suelo",
        placeholder: "Selecciona suelo",
        type: "select",
        required: false,
        options: ["clay", "loam"],
        optionLabels: {
          clay: "Arcilla",
          loam: "Franco",
        },
      },
    ];

    renderDetails({ inputs });

    const clayOption = screen.getByRole("option", { name: "Arcilla" });
    expect(clayOption).toHaveAttribute("value", "clay");
  });

  it("renders multi-select chip buttons from action config", () => {
    const inputs: WorkInput[] = [
      {
        key: "plants",
        title: "Plants Used",
        placeholder: "",
        type: "multi-select",
        required: false,
        options: ["Tomato", "Basil", "Mint"],
      },
    ];

    renderDetails({ inputs });

    expect(screen.getByText("Plants Used")).toBeInTheDocument();
    expect(screen.getByText("Tomato")).toBeInTheDocument();
    expect(screen.getByText("Basil")).toBeInTheDocument();
    expect(screen.getByText("Mint")).toBeInTheDocument();
  });

  it("toggles multi-select options on click and syncs to form", () => {
    const inputs: WorkInput[] = [
      {
        key: "plants",
        title: "Plants Used",
        placeholder: "",
        type: "multi-select",
        required: false,
        options: ["Tomato", "Basil"],
      },
    ];

    renderDetails({ inputs });

    // Click "Tomato" to select it
    fireEvent.click(screen.getByText("Tomato"));
    expect(screen.getByText("Tomato")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("form-values")).toHaveTextContent('"plants":["Tomato"]');

    // Click "Basil" to add it
    fireEvent.click(screen.getByText("Basil"));
    expect(screen.getByTestId("form-values")).toHaveTextContent('"plants":["Tomato","Basil"]');
  });

  it("submits canonical multi-select values when localized labels are displayed", () => {
    const inputs: WorkInput[] = [
      {
        key: "plants",
        title: "Plantas usadas",
        placeholder: "",
        type: "multi-select",
        required: false,
        options: ["Tomato", "Basil"],
        optionLabels: {
          Tomato: "Tomate",
          Basil: "Albahaca",
        },
      },
    ];

    renderDetails({ inputs });

    fireEvent.click(screen.getByText("Tomate"));

    expect(screen.getByTestId("form-values")).toHaveTextContent('"plants":["Tomato"]');
  });

  it("renders location toggle switch in idle state", () => {
    renderDetails();

    expect(screen.getByText("Share Location")).toBeInTheDocument();
    const toggle = screen.getByRole("switch");
    expect(toggle).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-checked", "false");
  });

  it("sets location status to denied when geolocation is unavailable", () => {
    const original = navigator.geolocation;
    Object.defineProperty(navigator, "geolocation", {
      value: undefined,
      writable: true,
      configurable: true,
    });

    renderDetails();

    fireEvent.click(screen.getByRole("switch"));

    // Should show "Location access denied"
    expect(screen.getByText("Location access denied")).toBeInTheDocument();

    Object.defineProperty(navigator, "geolocation", {
      value: original,
      writable: true,
      configurable: true,
    });
  });

  it("keeps every location status in the same layout slot during capture", () => {
    const original = navigator.geolocation;
    Object.defineProperty(navigator, "geolocation", {
      value: {
        getCurrentPosition: (onSuccess: PositionCallback) =>
          onSuccess({
            coords: { latitude: 6.52, longitude: 3.38, accuracy: 20 },
          } as GeolocationPosition),
      },
      writable: true,
      configurable: true,
    });

    renderDetails();

    const statusRegion = screen.getByText("Location captured").parentElement;
    expect(statusRegion).not.toBeNull();
    expect(statusRegion).toHaveAttribute("aria-live", "polite");
    expect(statusRegion?.children).toHaveLength(4);
    for (const message of Array.from(statusRegion?.children ?? [])) {
      expect(message).toHaveStyle({ gridArea: "1 / 1" });
    }

    fireEvent.click(screen.getByRole("switch"));

    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Location captured")).toHaveAttribute("aria-hidden", "false");
    expect(statusRegion?.children).toHaveLength(4);

    Object.defineProperty(navigator, "geolocation", {
      value: original,
      writable: true,
      configurable: true,
    });
  });

  describe("quick log", () => {
    const { details } = instructionTemplates["waste.bucket_dropoff"].uiConfig;

    // Chrome in English drops the comma from a number input, so "2,5" was logged as 25 kg.
    it.each([
      ["2,5", 2.5],
      ["2.5", 2.5],
      ["12", 12],
    ])("reads a weight typed as %s", async (typed, weight) => {
      renderDetails({ config: details, inputs: details.inputs });

      const input = screen.getByTestId("input-estimatedWeightKg");
      await userEvent.type(input, typed);

      expect(input).toHaveValue(typed);
      expect(input).toHaveAttribute("inputmode", "decimal");
      expect(JSON.parse(screen.getByTestId("form-values").textContent ?? "{}")).toMatchObject({
        estimatedWeightKg: weight,
      });
    });

    it("keeps an entry that is not a number as typed, for the form to refuse", async () => {
      renderDetails({ config: details, inputs: details.inputs });

      await userEvent.type(screen.getByTestId("input-estimatedWeightKg"), "2,5,1");

      expect(screen.getByTestId("form-values")).toHaveTextContent('"estimatedWeightKg":"2,5,1"');
    });

    it("folds the optional fields after the weight, under a full-height summary", () => {
      renderDetails({ config: details, inputs: details.inputs });

      const summary = screen.getByText("More details (optional)");
      const disclosure = summary.closest("details");
      expect(disclosure).not.toHaveAttribute("open");
      expect(disclosure).toContainElement(screen.getByTestId("input-timeSpentMinutes"));
      expect(disclosure).toContainElement(screen.getByRole("switch", { hidden: true }));
      expect(disclosure).toContainElement(screen.getByTestId("textarea-feedback"));
      expect(disclosure).not.toContainElement(screen.getByTestId("input-estimatedWeightKg"));
      expect(summary).toHaveClass("min-h-11");
    });

    it("leaves an ordinary action's fields unfolded and reads its numbers the same way", async () => {
      const ordinary = instructionTemplates["waste.transfer_receipt"].uiConfig.details;
      const { container } = renderDetails({ config: ordinary, inputs: ordinary.inputs });

      expect(container.querySelector("details")).toBeNull();
      const number = ordinary.inputs.find((input) => input.type === "number");
      for (const key of [number?.key, "timeSpentMinutes"]) {
        const input = screen.getByTestId(`input-${key}`);
        // A number input would drop the comma in an English browser.
        expect(input).toHaveAttribute("type", "text");
        expect(input).toHaveAttribute("inputmode", "decimal");
        await userEvent.type(input, "1,5");
        expect(screen.getByTestId("form-values")).toHaveTextContent(`"${key}":1.5`);
      }
    });
  });
});
