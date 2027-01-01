/**
 * ActionPicker Tests
 * @vitest-environment happy-dom
 *
 * One action picker on both surfaces: a listbox of banner cards with one tab stop, where
 * the arrow keys move and only Space, Enter or a press chooses, and a card says its domain and
 * what it asks for. The row, grid and tiles layouts are measured in a real browser by the stories.
 */

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { IntlProvider } from "react-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionPicker, type ActionPickerProps } from "../../../components/Cards/ActionPicker";
import { MediaCardPicker } from "../../../components/Cards/MediaCardPicker";
import enMessages from "../../../i18n/en.json";
import { type Action, Capital, Domain } from "../../../types/domain";

function makeAction(
  id: string,
  title: string,
  domain: Domain | null,
  mediaInfo: Action["mediaInfo"]
): Action {
  return {
    id,
    slug: id,
    title,
    description: "",
    domain,
    startTime: 0,
    endTime: 0,
    instructions: "",
    capitals: [Capital.LIVING],
    media: [],
    createdAt: 0,
    inputs: [],
    mediaInfo,
  };
}

const ACTIONS: Action[] = [
  makeAction("plant", "Plant native trees", Domain.AGRO, {
    title: "Evidence",
    required: true,
    minImageCount: 2,
  }),
  makeAction("panels", "Clean the panels", Domain.SOLAR, {
    title: "Evidence",
    required: false,
  }),
  makeAction("sort", "Sort the waste", Domain.WASTE, {
    title: "Evidence",
    required: true,
  }),
];

function renderPicker(props: Partial<ActionPickerProps> = {}) {
  const onChange = vi.fn();
  render(
    <IntlProvider locale="en" messages={enMessages}>
      <ActionPicker
        actions={ACTIONS}
        value={null}
        onChange={onChange}
        label="Action"
        layout="grid"
        {...props}
      />
    </IntlProvider>
  );
  return { onChange };
}

afterEach(cleanup);

describe("ActionPicker", () => {
  it("is one named listbox whose cards say the domain and what the action asks for", () => {
    renderPicker({ value: "panels" });

    expect(screen.getByRole("listbox", { name: "Action" })).toBeInTheDocument();
    const cards = screen.getAllByRole("option");
    expect(cards).toHaveLength(3);
    expect(cards[0].querySelector(".domain-cover-gradient")).not.toBeNull();
    expect(cards[0]).toHaveAccessibleName(
      /Agroforestry.*Plant native trees.*2 media items required/
    );
    expect(cards[1]).toHaveAccessibleName(/Solar.*Clean the panels.*Media optional/);
    // A required action without a count asks for one photo, as Submit Work does.
    expect(cards[2]).toHaveAccessibleName(/Waste.*Sort the waste.*1 media item required/);
    expect(cards.map((card) => card.getAttribute("aria-selected"))).toEqual([
      "false",
      "true",
      "false",
    ]);
  });

  it("gives an action whose domain the app does not know a neutral banner and no domain mark", () => {
    renderPicker({
      actions: [
        makeAction("mystery", "Mystery action", null, { title: "Evidence", required: false }),
      ],
    });
    const card = screen.getByRole("option");
    expect(card).toHaveAccessibleName(/^Mystery action/);
    // Never a known domain's gradient (the shared fallback would read an unknown domain as Agro).
    expect(card.querySelector(".domain-cover-gradient")).toBeNull();
  });

  it("keeps one tab stop, on the chosen card, or the first when nothing is chosen", () => {
    renderPicker({ value: "sort" });
    expect(screen.getAllByRole("option").map((card) => card.tabIndex)).toEqual([-1, -1, 0]);
  });

  it("moves with the arrow keys, Home and End, wrapping, without choosing", () => {
    const { onChange } = renderPicker();
    const group = screen.getByRole("listbox");
    const [first, second, third] = screen.getAllByRole("option");

    first.focus();
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(second).toHaveFocus();
    expect(second.tabIndex).toBe(0);
    fireEvent.keyDown(group, { key: "ArrowDown" });
    expect(third).toHaveFocus();
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(group, { key: "ArrowLeft" });
    expect(third).toHaveFocus();
    fireEvent.keyDown(group, { key: "Home" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(group, { key: "End" });
    expect(third).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("chooses the pressed card, and chooses nothing while turned off", () => {
    const { onChange } = renderPicker();
    fireEvent.click(screen.getByRole("option", { name: /Clean the panels/ }));
    expect(onChange).toHaveBeenCalledWith("panels");

    cleanup();
    const { onChange: offChange } = renderPicker({ disabled: true });
    const card = screen.getByRole("option", { name: /Clean the panels/ });
    expect(card).toBeDisabled();
    fireEvent.click(card);
    expect(offChange).not.toHaveBeenCalled();
  });

  it("skips a card that cannot be chosen and returns the tab stop to the chosen card on leaving", () => {
    render(
      <>
        <MediaCardPicker
          label="Garden"
          layout="row"
          value="b"
          onChange={vi.fn()}
          options={[
            { value: "a", title: "A", media: null },
            { value: "b", title: "B", media: null },
            { value: "c", title: "C", media: null, disabled: true },
          ]}
        />
        <button type="button">After</button>
      </>
    );
    const group = screen.getByRole("listbox");
    const [a, b] = screen.getAllByRole("option");

    b.focus();
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(a).toHaveFocus();
    expect(a.tabIndex).toBe(0);

    fireEvent.blur(a, { relatedTarget: screen.getByRole("button", { name: "After" }) });
    expect(screen.getAllByRole("option").map((card) => card.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("holds the options' place with empty cards while they load", () => {
    renderPicker({ loading: true });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-skeleton="media-card"]')).toHaveLength(4);
  });

  it("keeps repeated actions distinct when the caller supplies requirement option values", () => {
    const { onChange } = renderPicker({
      actions: [ACTIONS[0], ACTIONS[0]],
      getOptionValue: (_action, index) => `requirement-${index}`,
      value: "requirement-1",
    });
    const [first, second] = screen.getAllByRole("option");
    expect(first).toHaveAttribute("aria-selected", "false");
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(second.tabIndex).toBe(0);
    fireEvent.click(second);
    expect(onChange).toHaveBeenCalledWith("requirement-1");

    act(() => second.focus());
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "ArrowLeft" });
    expect(first).toHaveFocus();
    fireEvent.click(first);
    expect(onChange).toHaveBeenLastCalledWith("requirement-0");
  });
});
