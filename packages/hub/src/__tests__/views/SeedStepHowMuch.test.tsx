/** @vitest-environment happy-dom */

import type { Action } from "@green-goods/shared/types/domain";
import {
  COMMITMENT_COMPOSER_DEFAULTS,
  type CommitmentComposerValues,
  useCommitmentComposerForm,
} from "@green-goods/shared/hooks/commitment-pooling/useCommitmentComposerForm";
import { useState } from "react";
import { useFieldArray } from "react-hook-form";
import { useIntl } from "react-intl";
import { describe, expect, it } from "vitest";
import { SeedStepHowMuch } from "@/views/Garden/Pool/Seed/SeedStepHowMuch";
import { seedErrorText } from "@/views/Garden/Pool/Seed/seedStepModel";
import { fireEvent, renderWithProviders, screen, waitFor } from "../test-utils";

function action(id: string, title: string): Action {
  return {
    id,
    slug: title.toLowerCase().replaceAll(" ", "-"),
    startTime: 0,
    endTime: Date.now() + 60_000,
    title,
    description: "",
    capitals: [],
    media: [],
    domain: null,
    createdAt: 0,
    inputs: [],
  };
}

const actions = [action("42161-1", "Plant seedlings"), action("42161-0x1", "Invalid hex")];

function Harness({
  kind = "GARDEN_WORK",
  busy = false,
  unitLabel = "",
  availableActions = actions,
  chosenActionUID,
}: {
  kind?: CommitmentComposerValues["kind"];
  busy?: boolean;
  unitLabel?: string;
  availableActions?: Action[];
  chosenActionUID?: string;
}) {
  const form = useCommitmentComposerForm({
    ...COMMITMENT_COMPOSER_DEFAULTS,
    kind,
    title: "Prepare the beds",
    unitLabel,
    targetUnits: 0,
    dueInDays: 0,
    requirements: chosenActionUID ? [{ actionUID: chosenActionUID, requiredCount: 1 }] : [],
  });
  const requirements = useFieldArray({ control: form.control, name: "requirements" });
  const values = form.watch();
  const [result, setResult] = useState("unchecked");
  const { formatMessage } = useIntl();

  return (
    <>
      <SeedStepHowMuch
        form={form}
        values={values}
        noteId="seed-how"
        busy={busy}
        errorOf={(field) => {
          const message = form.formState.errors[field]?.message as string | undefined;
          return message === undefined ? undefined : seedErrorText(message, formatMessage);
        }}
        requirements={requirements}
        actions={availableActions}
        chainId={42161}
        now={Date.now()}
        cap={3}
      />
      <button
        type="button"
        onClick={async () => {
          const valid = await form.trigger([
            "unitLabel",
            "targetUnits",
            "dueInDays",
            "requirements",
          ]);
          setResult(valid ? "valid" : "invalid");
        }}
      >
        Validate
      </button>
      <output data-testid="validation-result">{result}</output>
    </>
  );
}

describe("SeedStepHowMuch", () => {
  it("explains missing actions and associates a blank action error with its control", async () => {
    renderWithProviders(<Harness unitLabel="hours" />);
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));
    expect(await screen.findByText("Add at least one action")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add Action" }));
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Action")).toHaveAttribute("aria-invalid", "true")
    );
    expect(screen.getByLabelText("Action")).toHaveAccessibleDescription("Choose an action");
  });

  it("uses the real composer validation for a service's unit, amount and due date", async () => {
    renderWithProviders(<Harness kind="SERVICE" />);
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));

    // The unit's message is an id the console translates; the rest are still prose.
    expect(await screen.findByText("Say what you are counting.")).toBeInTheDocument();
    expect(screen.getByText("How many?")).toBeInTheDocument();
    expect(screen.getByText("Give it an end")).toBeInTheDocument();
    expect(screen.getByTestId("validation-result")).toHaveTextContent("invalid");

    fireEvent.change(screen.getByLabelText(/^unit/i), { target: { value: "plots" } });
    fireEvent.change(screen.getByLabelText(/^amount/i), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText(/^due in/i), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));
    await waitFor(() => expect(screen.getByTestId("validation-result")).toHaveTextContent("valid"));
  });

  it("offers the app's unit, count and day choices, and keeps each free field", () => {
    renderWithProviders(<Harness kind="SERVICE" />);

    fireEvent.click(screen.getByRole("button", { name: "rides" }));
    expect(screen.getByLabelText(/^unit/i)).toHaveValue("rides");
    fireEvent.click(screen.getByRole("button", { name: "6" }));
    expect(screen.getByLabelText(/^amount/i)).toHaveValue("6");
    fireEvent.click(screen.getByRole("button", { name: "14 days" }));
    expect(screen.getByLabelText(/^due in/i)).toHaveValue("14");
  });

  it("lets a steward name the unit garden work counts, and keeps it by its approved actions", async () => {
    renderWithProviders(<Harness kind="GARDEN_WORK" unitLabel="hours" />);

    const unit = screen.getByLabelText(/^unit/i);
    expect(unit).toHaveValue("hours");
    fireEvent.change(unit, { target: { value: "buckets" } });
    expect(unit).toHaveValue("buckets");
    expect(screen.queryByText("Counted in hours")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "12" }));
    expect(screen.getByLabelText(/^amount/i)).toHaveValue("12");
    fireEvent.change(screen.getByLabelText(/^due in/i), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));
    await waitFor(() =>
      expect(screen.getByTestId("validation-result")).toHaveTextContent("invalid")
    );

    fireEvent.click(screen.getByRole("button", { name: "Add Action" }));

    const actionSelect = screen.getByLabelText("Action");
    expect(screen.queryByRole("option", { name: "Invalid hex" })).not.toBeInTheDocument();
    fireEvent.change(actionSelect, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));

    await waitFor(() => expect(screen.getByTestId("validation-result")).toHaveTextContent("valid"));
  });

  it("does not offer an action whose inclusive Work window ended", () => {
    renderWithProviders(
      <Harness
        availableActions={[action("42161-1", "Closed action")].map((entry) => ({
          ...entry,
          endTime: Date.now() - 1,
        }))}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Add Action" }));
    expect(screen.queryByRole("option", { name: "Closed action" })).toBeNull();
  });

  it("keeps a chosen action visible but disabled when its window closes", () => {
    renderWithProviders(
      <Harness
        chosenActionUID="1"
        availableActions={[{ ...action("42161-1", "Closed action"), endTime: Date.now() - 1 }]}
      />
    );

    expect(screen.getByRole("option", { name: "Closed action" })).toBeDisabled();
    expect(screen.getByText(/Closed action has closed/)).toBeInTheDocument();
  });

  it("adds and removes requirement rows and switches contributor policy", async () => {
    renderWithProviders(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Add Action" }));
    expect(screen.getByTestId("seed-requirements")).toBeInTheDocument();
    expect(screen.getByLabelText("Count")).toHaveValue("1");
    fireEvent.click(screen.getByRole("radio", { name: /^Lead-managed team/ }));
    expect(screen.getByRole("radio", { name: /^Lead-managed team/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByLabelText("Action")).not.toBeInTheDocument());
  });

  it("explains proof-only commitments and disables controls while busy", () => {
    renderWithProviders(<Harness kind="SERVICE" busy />);
    expect(screen.getByText(/confirmed by proof/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^unit/i)).toBeDisabled();
    expect(screen.getByRole("radio", { name: /^Open team/ })).toBeDisabled();
  });
});
