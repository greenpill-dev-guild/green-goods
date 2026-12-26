// TEST-QUALITY: allow-small-test-file - this field had no test, and its two selection modes are all it decides
/**
 * @vitest-environment jsdom
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";
import { FormSelect } from "../../../components/Form/Select/FormSelect";

const OPTIONS = [
  { label: "Compost", value: "compost" },
  { label: "Planting", value: "planting" },
];

function Harness({ isMulti, onSubmit }: { isMulti: boolean; onSubmit: (values: object) => void }) {
  const { control, handleSubmit } = useForm({ defaultValues: { tags: isMulti ? [] : "" } });
  return (
    <form onSubmit={handleSubmit((values) => onSubmit(values))}>
      <FormSelect
        name="tags"
        label="Tags"
        placeholder="Pick"
        options={OPTIONS}
        control={control}
        isMulti={isMulti}
      />
      <button type="submit">Save</button>
    </form>
  );
}

describe("FormSelect", () => {
  it.each([
    [true, ["planting"]],
    [false, "planting"],
  ])("writes the chosen value to the form when isMulti is %s", async (isMulti, expected) => {
    const onSubmit = vi.fn();
    render(<Harness isMulti={isMulti} onSubmit={onSubmit} />);

    fireEvent.keyDown(screen.getByLabelText("Tags"), { key: "ArrowDown" });
    fireEvent.click(await screen.findByText("Planting"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ tags: expected }));
  });
});
