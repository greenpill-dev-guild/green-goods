/**
 * GardenChip Tests
 *
 * Verifies the GardenChip renders a static label for single gardens,
 * opens a popover dropdown for multi-garden selection, and handles
 * garden and "Create Garden" interactions.
 *
 * @vitest-environment happy-dom
 */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock react-intl
vi.mock("react-intl", () => ({
  useIntl: () => ({
    formatMessage: ({ id }: { id: string }) => {
      const messages: Record<string, string> = {
        "hub.gardenChip.allGardens": "All Gardens",
        "hub.gardenChip.selectGarden": "Select Garden",
        "hub.gardenChip.createGarden": "Create Garden",
      };
      return messages[id] ?? id;
    },
  }),
}));

import { GardenChip } from "../../components/Canvas/GardenChip";

const GARDEN_A = { id: "0x1111", name: "Wildflower Meadow" };
const GARDEN_B = { id: "0x2222", name: "Urban Composting" };
/** The menu loads on the first press, which can take over a second on a busy machine. */
const MENU_LOAD = { timeout: 5000 };

describe("GardenChip", () => {
  const user = userEvent.setup();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  // --------------------------------------------------------------------------
  // Single garden (static label, D47)
  // --------------------------------------------------------------------------

  it("renders a static label when only 1 garden", () => {
    render(<GardenChip gardens={[GARDEN_A]} selectedGarden={GARDEN_A} onSelectGarden={() => {}} />);

    expect(screen.getByText("Wildflower Meadow")).toBeTruthy();
    const chip = screen.getByText("Wildflower Meadow").closest("[data-component='GardenChip']");
    expect(chip).toHaveAttribute("data-state", "selected");
    // Should be a span, not a button
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("does not show a dropdown trigger for single garden", () => {
    render(<GardenChip gardens={[GARDEN_A]} selectedGarden={GARDEN_A} onSelectGarden={() => {}} />);

    // No button = no dropdown trigger
    expect(screen.queryByRole("button")).toBeNull();
  });

  // --------------------------------------------------------------------------
  // Multiple gardens (dropdown)
  // --------------------------------------------------------------------------

  it("renders a button trigger when multiple gardens", () => {
    render(
      <GardenChip
        gardens={[GARDEN_A, GARDEN_B]}
        selectedGarden={GARDEN_A}
        onSelectGarden={() => {}}
      />
    );

    const trigger = screen.getByRole("button");
    expect(trigger).toBeTruthy();
    expect(trigger.textContent).toContain("Wildflower Meadow");
    expect(trigger).toHaveAttribute("data-component", "GardenChip");
    expect(trigger).toHaveAttribute("data-slot", "trigger");
  });

  it("shows a selection prompt, not All Gardens, when selectedGarden is null", () => {
    render(
      <GardenChip gardens={[GARDEN_A, GARDEN_B]} selectedGarden={null} onSelectGarden={() => {}} />
    );

    const trigger = screen.getByRole("button");
    expect(trigger.textContent).toContain("Select Garden");
    expect(trigger.textContent).not.toContain("All Gardens");
  });

  it("opens dropdown on click and shows all options", async () => {
    render(
      <GardenChip
        gardens={[GARDEN_A, GARDEN_B]}
        selectedGarden={GARDEN_A}
        onSelectGarden={() => {}}
        onCreateGarden={() => {}}
      />
    );

    await user.click(screen.getByRole("button"));

    // Should see both garden names and "Create Garden"; there is no all-gardens mode.
    // "Wildflower Meadow" appears in both the trigger chip and the dropdown list. The menu's
    // code arrives with the first press, so the list is awaited.
    expect(await screen.findByText("Urban Composting", {}, MENU_LOAD)).toBeTruthy();
    // Radix gives the popover a dialog role; it carries the menu's name.
    expect(screen.getByRole("dialog", { name: "Select Garden" })).toBeInTheDocument();
    expect(screen.queryByText("All Gardens")).toBeNull();
    expect(screen.getAllByText("Wildflower Meadow").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Create Garden")).toBeTruthy();
  });

  it("does not render an All Gardens option", async () => {
    const onSelectGarden = vi.fn();
    render(
      <GardenChip
        gardens={[GARDEN_A, GARDEN_B]}
        selectedGarden={GARDEN_A}
        onSelectGarden={onSelectGarden}
      />
    );

    await user.click(screen.getByRole("button"));

    await screen.findByText("Urban Composting", {}, MENU_LOAD);
    expect(screen.queryByText("All Gardens")).toBeNull();
    expect(onSelectGarden).not.toHaveBeenCalled();
  });

  it("calls onSelectGarden with the garden when a garden option is clicked", async () => {
    const onSelectGarden = vi.fn();
    render(
      <GardenChip
        gardens={[GARDEN_A, GARDEN_B]}
        selectedGarden={null}
        onSelectGarden={onSelectGarden}
      />
    );

    await user.click(screen.getByRole("button"));

    const gardenBBtn = (await screen.findByText("Urban Composting", {}, MENU_LOAD)).closest(
      "button"
    )!;
    await user.click(gardenBBtn);

    expect(onSelectGarden).toHaveBeenCalledWith(GARDEN_B);
  });

  it("calls onCreateGarden when 'Create Garden' is clicked", async () => {
    const onCreateGarden = vi.fn();
    render(
      <GardenChip
        gardens={[GARDEN_A, GARDEN_B]}
        selectedGarden={GARDEN_A}
        onSelectGarden={() => {}}
        onCreateGarden={onCreateGarden}
      />
    );

    await user.click(screen.getByRole("button"));

    const createBtn = (await screen.findByText("Create Garden", {}, MENU_LOAD)).closest("button")!;
    await user.click(createBtn);

    expect(onCreateGarden).toHaveBeenCalledOnce();
  });

  it("does not render 'Create Garden' when onCreateGarden is not provided", async () => {
    render(
      <GardenChip
        gardens={[GARDEN_A, GARDEN_B]}
        selectedGarden={GARDEN_A}
        onSelectGarden={() => {}}
      />
    );

    await user.click(screen.getByRole("button"));

    await screen.findByText("Urban Composting", {}, MENU_LOAD);
    expect(screen.queryByText("Create Garden")).toBeNull();
  });

  it("hides 'Create Garden' when showCreateGardenAction is false", async () => {
    const onCreateGarden = vi.fn();
    render(
      <GardenChip
        gardens={[GARDEN_A, GARDEN_B]}
        selectedGarden={GARDEN_A}
        onSelectGarden={() => {}}
        onCreateGarden={onCreateGarden}
        showCreateGardenAction={false}
      />
    );

    await user.click(screen.getByRole("button"));

    await screen.findByText("Urban Composting", {}, MENU_LOAD);
    expect(screen.queryByText("Create Garden")).toBeNull();
    expect(onCreateGarden).not.toHaveBeenCalled();
  });

  // --------------------------------------------------------------------------
  // The garden's banner as the avatar (DL-124) and the app's switcher callback
  // --------------------------------------------------------------------------

  const avatarOf = () =>
    document.querySelector<HTMLElement>("[data-component='GardenChip'] [data-slot='avatar']");

  it("shows the garden's banner as its avatar", () => {
    const garden = { ...GARDEN_A, bannerImage: "https://example.org/meadow.jpg" };
    render(<GardenChip gardens={[garden]} selectedGarden={garden} onSelectGarden={() => {}} />);

    expect(avatarOf()?.querySelector("img")).toHaveAttribute("src", garden.bannerImage);
    expect(avatarOf()?.querySelector("svg")).toBeNull();
  });

  it("draws the banner fallback tile, not the seedling, for a garden without a banner", () => {
    const garden = { ...GARDEN_A, bannerImage: "" };
    render(<GardenChip gardens={[garden]} selectedGarden={garden} onSelectGarden={() => {}} />);

    const avatar = avatarOf();
    expect(avatar?.querySelector("img")).toBeNull();
    expect(avatar?.querySelector("svg")).toBeNull();
    expect(avatar?.innerHTML).toContain("linear-gradient");
  });

  it("keeps the seedling tile for a caller that passes no banner", () => {
    render(<GardenChip gardens={[GARDEN_A]} selectedGarden={GARDEN_A} onSelectGarden={() => {}} />);

    expect(avatarOf()?.querySelector("svg")).not.toBeNull();
    expect(avatarOf()?.querySelector("img")).toBeNull();
  });

  it("opens the caller's switcher with one garden too", async () => {
    const onOpen = vi.fn();
    render(
      <GardenChip
        gardens={[GARDEN_A]}
        selectedGarden={GARDEN_A}
        onSelectGarden={() => {}}
        onOpen={onOpen}
      />
    );

    const trigger = screen.getByRole("button", { name: /Wildflower Meadow/ });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    await user.click(trigger);

    expect(onOpen).toHaveBeenCalledOnce();
    expect(document.querySelector("[data-component='GardenChip'][data-slot='menu']")).toBeNull();
  });

  it("hands several gardens to the caller's switcher instead of its own menu", async () => {
    const onOpen = vi.fn();
    const onSelectGarden = vi.fn();
    render(
      <GardenChip
        gardens={[GARDEN_A, GARDEN_B]}
        selectedGarden={GARDEN_A}
        onSelectGarden={onSelectGarden}
        onOpen={onOpen}
      />
    );

    await user.click(screen.getByRole("button", { name: /Wildflower Meadow/ }));

    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.queryByText("Urban Composting")).toBeNull();
    expect(onSelectGarden).not.toHaveBeenCalled();
  });

  it("names an empty choice with the caller's label", () => {
    render(
      <GardenChip
        gardens={[GARDEN_A, GARDEN_B]}
        selectedGarden={null}
        onSelectGarden={() => {}}
        onOpen={() => {}}
        emptyLabel="Choose a Garden"
      />
    );

    expect(screen.getByRole("button")).toHaveTextContent("Choose a Garden");
    expect(screen.getByRole("button")).not.toHaveTextContent("Select Garden");
  });

  it("truncates long garden names with title attribute", () => {
    const longNameGarden = {
      id: "0x3333",
      name: "An Extremely Long Garden Name That Should Be Truncated",
    };

    render(
      <GardenChip
        gardens={[longNameGarden]}
        selectedGarden={longNameGarden}
        onSelectGarden={() => {}}
      />
    );

    const truncatedSpan = screen.getByTitle(
      "An Extremely Long Garden Name That Should Be Truncated"
    );
    expect(truncatedSpan).toBeTruthy();
  });

  it("keeps the trigger compact and sizes the menu from the longest garden name", async () => {
    render(
      <GardenChip
        gardens={[
          GARDEN_A,
          {
            id: "0x3333",
            name: "A Very Long Garden Name Used For Width Sizing",
          },
        ]}
        selectedGarden={GARDEN_A}
        onSelectGarden={() => {}}
      />
    );

    const trigger = screen.getByRole("button");
    expect(trigger.style.width).toBe("");
    // Bounded by the slot it sits in; the app bar's phone story checks that the
    // slot ends before the bar's actions.
    expect(trigger.style.maxWidth).toBe("100%");

    await user.click(trigger);

    const menuOnScreen = () =>
      document.querySelector<HTMLElement>("[data-component='GardenChip'][data-slot='menu']");
    await waitFor(() => expect(menuOnScreen()).toBeTruthy(), MENU_LOAD);
    const menu = menuOnScreen();
    expect(menu?.style.width).toBe("max-content");
    expect(menu?.style.maxWidth).toBe("calc(100vw - 2rem)");
  });
});
