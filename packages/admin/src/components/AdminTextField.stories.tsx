import { Button } from "@green-goods/shared/components/Button";
import { RiAddLine, RiMailLine, RiSearchLine } from "@remixicon/react";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { withAdminPrimitiveFrame } from "../../../shared/.storybook/decorators";
import { AdminSelect, AdminTextArea, AdminTextField } from "./AdminTextField";

const meta: Meta<typeof AdminTextField> = {
  title: "Admin/Primitives/AdminTextField",
  component: AdminTextField,
  tags: ["autodocs"],
  decorators: [withAdminPrimitiveFrame],
  parameters: {
    docs: {
      description: {
        component:
          "The Hub's text field, in the installed app's anatomy (F3): the label above, an outlined box at the Hub's 8px corner on the responsive tier (44px with 16px text on touch widths, 40px with 14px from 640px), icon slots, and one 16px message line reserved only when the field has a hint, a counter, or can show an error (DL-216).",
      },
    },
  },
  argTypes: {
    required: { control: "boolean" },
    disabled: { control: "boolean" },
  },
};

export default meta;
type Story = StoryObj<typeof AdminTextField>;

export const Default: Story = {
  args: { label: "Garden name", placeholder: "e.g., Rio Claro" },
  render: (args) => (
    <div className="max-w-sm">
      <AdminTextField {...args} />
    </div>
  ),
};

/**
 * A button that acts on what the field holds sits in the control's own row,
 * centred on it at both field heights, with the message line under both.
 */
export const WithAction: Story = {
  args: {
    label: "Add a confirmer",
    placeholder: "A name.eth or an address",
    helperText: "Names like lina.eth resolve to their account.",
  },
  render: (args) => (
    <div className="max-w-md">
      <AdminTextField
        {...args}
        action={
          <Button
            type="button"
            emphasis="secondary"
            size="compact"
            leadingIcon={<RiAddLine className="h-4 w-4" aria-hidden="true" />}
          >
            Add
          </Button>
        }
      />
    </div>
  ),
};

export const WithLeadingIcon: Story = {
  args: {
    label: "Search",
    leadingIcon: RiSearchLine,
    placeholder: "Search gardens",
  },
  render: (args) => (
    <div className="max-w-sm">
      <AdminTextField {...args} />
    </div>
  ),
};

export const Error: Story = {
  args: {
    label: "Email address",
    defaultValue: "not-an-email",
    error: "Enter a valid email address.",
    leadingIcon: RiMailLine,
  },
  render: (args) => (
    <div className="max-w-sm">
      <AdminTextField {...args} />
    </div>
  ),
};

export const StateCatalog: Story = {
  render: () => (
    <div className="grid max-w-3xl gap-5 sm:grid-cols-2">
      <AdminTextField label="Empty" />
      <AdminTextField label="With a placeholder" placeholder="e.g., Rio Claro" />
      <AdminTextField label="With a value" defaultValue="North Meadow" />
      <AdminTextField label="Required field" required />
      <AdminTextField
        label="Email address"
        helperText="Used for garden invitations."
        leadingIcon={RiMailLine}
      />
      <AdminTextField
        label="Invalid email"
        defaultValue="not-an-email"
        error="Enter a valid email address."
        leadingIcon={RiMailLine}
      />
      <AdminTextField label="Chain ID" defaultValue="11155111" disabled />
      <AdminTextField label="Garden name, counted" showCount inputProps={{ maxLength: 60 }} />
    </div>
  ),
};

/** A field's root: the control inside it is Shared's and carries its own data-component. */
const FIELD_ROOT = '[data-component="AdminTextField"], [data-component="AdminSelect"]';

/**
 * The label sits above the outlined box, so it never covers a placeholder, a
 * value or a select's option text, and focus redraws the ring without moving
 * anything. Runs in addon-vitest browser mode, where real layout applies.
 */
export const LabelAboveGeometry: Story = {
  tags: ["storybook-ci"],
  render: () => (
    <div className="grid max-w-3xl items-start gap-5 sm:grid-cols-2">
      <AdminTextField label="Search" placeholder="Search by title" />
      <AdminTextArea label="Description" placeholder="Describe the work in the garden" />
      <AdminTextField label="Garden name" defaultValue="North Meadow" />
      <AdminSelect label="Role" defaultValue="gardener">
        <option value="gardener">Gardener</option>
        <option value="evaluator">Evaluator</option>
      </AdminSelect>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const boxOf = (control: HTMLElement) =>
      control.closest<HTMLElement>('[data-region="field-container"]');
    const controls = [
      canvas.getByRole("textbox", { name: "Search" }),
      canvas.getByRole("textbox", { name: "Description" }),
      canvas.getByRole("textbox", { name: "Garden name" }),
      canvas.getByRole("combobox", { name: "Role" }),
    ];

    for (const control of controls) {
      const box = boxOf(control);
      const label = canvasElement.querySelector<HTMLElement>(`label[for="${control.id}"]`);
      await expect(box).not.toBeNull();
      await expect(label).not.toBeNull();
      if (!box || !label) continue;
      await expect(label.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        box.getBoundingClientRect().top
      );
    }

    // A single-line field is exactly its tier: 44px on touch widths, 40px from 640px.
    const nameBox = boxOf(canvas.getByRole("textbox", { name: "Garden name" }));
    const tier = window.innerWidth < 640 ? 44 : 40;
    await expect(Math.round(nameBox?.getBoundingClientRect().height ?? 0)).toBe(tier);

    // Focus draws the shared ring outside the box (DL-098), so the field keeps its height.
    const search = canvas.getByRole("textbox", { name: "Search" });
    const searchField = search.closest<HTMLElement>(FIELD_ROOT);
    const before = searchField?.getBoundingClientRect().height;
    await userEvent.click(search);
    await expect(search).toHaveFocus();
    await expect(searchField?.getBoundingClientRect().height).toBe(before);
  },
};

const ROLE_OPTIONS = (
  <>
    <option value="">Choose a role</option>
    <option value="gardener">Gardener</option>
    <option value="evaluator">Evaluator</option>
  </>
);

const LONG_MESSAGE =
  "Shorten this to the length the contract accepts: accented letters count as two, and some symbols count as more, so a name that looks short can still be too long to save.";

/**
 * Hub field message line (DL-216): reserves one 16px line only when the field
 * has a hint, a counter, or can show an error (required or validated); the
 * error replaces the hint so nothing below moves. A plain optional field with
 * none of these reserves no space and stays shorter. A message longer than one
 * line wraps and grows without scrolling inside.
 */
export const MessageHoldsTheLine: Story = {
  tags: ["storybook-ci"],
  render: () => (
    // items-start: a grid row would otherwise stretch a field to its tallest neighbour.
    <div className="grid max-w-3xl items-start gap-5 sm:grid-cols-3">
      <AdminTextField label="Name, no message" />
      <AdminTextField label="Name, required" required />
      <AdminTextField label="Name, helper" helperText="Shown on the garden's page." />
      <AdminTextField label="Name, error" error="Enter a name." />
      <AdminTextArea label="Reason, no message" />
      <AdminTextArea label="Reason, required" required />
      <AdminTextArea label="Reason, helper" helperText="Members read this." />
      <AdminTextArea label="Reason, error" error="Give a reason." />
      <AdminSelect label="Role, no message" defaultValue="gardener">
        {ROLE_OPTIONS}
      </AdminSelect>
      <AdminSelect label="Role, required" defaultValue="gardener" required>
        {ROLE_OPTIONS}
      </AdminSelect>
      <AdminSelect label="Role, helper" defaultValue="gardener" helperText="Sets what they can do.">
        {ROLE_OPTIONS}
      </AdminSelect>
      <AdminSelect label="Role, error" defaultValue="" error="Pick a role.">
        {ROLE_OPTIONS}
      </AdminSelect>
      <AdminTextField label="Name, counted" showCount inputProps={{ maxLength: 60 }} />
      <AdminTextField label="Name, long error" error={LONG_MESSAGE} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const fieldOf = (role: "textbox" | "combobox", name: string) => {
      const control = canvas.getByRole(role, { name });
      return control.closest<HTMLElement>(FIELD_ROOT) ?? control;
    };
    const heightOf = (role: "textbox" | "combobox", name: string) =>
      fieldOf(role, name).getBoundingClientRect().height;
    const cases = [
      ["textbox", "Name", ["helper", "error", "counted"]],
      ["textbox", "Reason", ["helper", "error"]],
      ["combobox", "Role", ["helper", "error"]],
    ] as const;

    for (const [role, field, states] of cases) {
      const plain = heightOf(role, `${field}, no message`);
      const reserved = heightOf(role, `${field}, required`);
      // Plain optional fields reserve no message line, so they stay shorter.
      await expect(plain).toBeLessThan(reserved);
      for (const state of states) {
        await expect(Math.abs(heightOf(role, `${field}, ${state}`) - reserved)).toBeLessThan(0.5);
      }
    }

    // Past the single-line reserve the line grows, and never scrolls what it holds.
    const longLine = fieldOf("textbox", "Name, long error").querySelector<HTMLElement>(
      '[data-region="supporting-line"]'
    );
    await expect(heightOf("textbox", "Name, long error")).toBeGreaterThan(
      heightOf("textbox", "Name, required")
    );
    await expect(longLine?.scrollHeight).toBe(longLine?.clientHeight);
  },
};

const WORKSPACE_TONES = [
  ["review", "Review"],
  ["garden", "Garden"],
  ["community", "Community"],
  ["actions", "Actions"],
] as const;

const TextFieldToneMatrix = ({ theme }: { theme: "light" | "dark" }) => (
  <section
    data-theme={theme}
    className="admin-m3 rounded-[var(--m3-shape-lg)] bg-[rgb(var(--m3-surface))] p-4"
  >
    <div className="mb-3 type-label-sm font-semibold uppercase text-[rgb(var(--m3-on-surface-variant))]">
      {theme}
    </div>
    <div className="grid gap-3 md:grid-cols-2">
      {WORKSPACE_TONES.map(([tone, label]) => (
        <div
          key={`${theme}-${tone}`}
          data-tone={tone}
          className="space-y-3 rounded-[var(--m3-shape-md)] border border-[rgb(var(--m3-outline-variant))] bg-[rgb(var(--m3-surface-container-low))] p-3"
        >
          <div className="type-label-sm font-medium text-[rgb(var(--m3-on-surface-variant))]">
            {label}
          </div>
          <AdminTextField
            label={`${theme} ${label}`}
            defaultValue="North Meadow"
            helperText="Focus shows the workspace ring."
          />
        </div>
      ))}
    </div>
  </section>
);

export const WorkspaceToneMatrix: Story = {
  render: () => (
    <div className="space-y-4">
      <TextFieldToneMatrix theme="light" />
      <TextFieldToneMatrix theme="dark" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const actionsField = canvas.getByRole("textbox", { name: "dark Actions" });
    await userEvent.click(actionsField);
    await expect(actionsField).toHaveFocus();
  },
};

// ---------------------------------------------------------------------------
// AdminSelect — the form select sharing this field anatomy (added 2026-08-29)
// ---------------------------------------------------------------------------

const CYCLE_OPTIONS = (
  <>
    <option value="">Choose a cycle</option>
    <option value="c1">Season One</option>
    <option value="c2">Winter interseason</option>
  </>
);

export const SelectField: Story = {
  name: "Select",
  render: () => (
    <div className="max-w-sm space-y-4">
      <AdminSelect
        label="Cycle"
        defaultValue=""
        helperText="An empty-value option plays the placeholder."
      >
        {CYCLE_OPTIONS}
      </AdminSelect>
      <AdminSelect label="Cycle" defaultValue="c1">
        {CYCLE_OPTIONS}
      </AdminSelect>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const selects = canvas.getAllByRole("combobox", { name: "Cycle" });
    await expect(selects).toHaveLength(2);
    await userEvent.selectOptions(selects[0], "c2");
    await expect(selects[0]).toHaveValue("c2");
  },
};

export const SelectStates: Story = {
  name: "Select — error · disabled",
  render: () => (
    <div className="max-w-sm space-y-4">
      <AdminSelect label="Action" defaultValue="" error="Pick an action">
        <option value="">Choose an action</option>
        <option value="a1">Turn soil</option>
      </AdminSelect>
      <AdminSelect label="Action" defaultValue="a1" disabled>
        <option value="a1">Turn soil</option>
      </AdminSelect>
    </div>
  ),
};

/**
 * Each state shows on the shared control's box (DL-116): an error draws the box
 * in the red of its message, a disabled field takes the shared disabled fill,
 * and a disabled select keeps its one chevron. Checked in browser mode, where
 * the cascade applies.
 */
export const StatesShowOnTheBox: Story = {
  tags: ["storybook-ci"],
  render: () => (
    <div className="grid max-w-3xl items-start gap-5 sm:grid-cols-3">
      <AdminTextField label="Name, rest" defaultValue="North Meadow" />
      <AdminTextArea label="Reason, rest" />
      <AdminSelect label="Role, rest" defaultValue="gardener">
        {ROLE_OPTIONS}
      </AdminSelect>
      <AdminTextField label="Name, error" defaultValue="N" error="Enter a longer name." />
      <AdminTextArea label="Reason, error" error="Give a reason." />
      <AdminSelect label="Role, error" defaultValue="" error="Pick a role.">
        {ROLE_OPTIONS}
      </AdminSelect>
      <AdminTextField label="Name, disabled" defaultValue="North Meadow" disabled />
      <AdminTextArea label="Reason, disabled" defaultValue="Turned the soil." disabled />
      <AdminSelect label="Role, disabled" defaultValue="evaluator" disabled>
        {ROLE_OPTIONS}
      </AdminSelect>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cases = [
      ["textbox", "Name", "Enter a longer name."],
      ["textbox", "Reason", "Give a reason."],
      ["combobox", "Role", "Pick a role."],
    ] as const;

    for (const [role, field, message] of cases) {
      const rest = getComputedStyle(canvas.getByRole(role, { name: `${field}, rest` }));
      const error = getComputedStyle(canvas.getByRole(role, { name: `${field}, error` }));
      const disabled = getComputedStyle(canvas.getByRole(role, { name: `${field}, disabled` }));
      await expect(error.borderTopColor).not.toBe(rest.borderTopColor);
      await expect(error.borderTopColor).toBe(getComputedStyle(canvas.getByText(message)).color);
      await expect(disabled.backgroundColor).not.toBe(rest.backgroundColor);
    }

    // A disabled select keeps its one chevron.
    const disabledSelect = getComputedStyle(
      canvas.getByRole("combobox", { name: "Role, disabled" })
    );
    await expect(disabledSelect.backgroundImage).not.toBe("none");
    await expect(disabledSelect.backgroundRepeat).toBe("no-repeat");
  },
};

/**
 * In dark each box draws the Hub's control outline, --m3-outline (#a8a29e,
 * DL-098), as the running Hub does. The story sits in Storybook's dark theme
 * frame, a dark scope the Hub never has, where shared theme.css re-declares
 * the outline as its dark hairline (about 1.9:1); surfaces.css gives the Hub's
 * back to every dark scope below an admin root. Checked in browser mode, where the
 * cascade layers apply.
 */
export const HubOutlineInDark: Story = {
  tags: ["storybook-ci"],
  globals: { theme: "dark" },
  render: () => (
    <div className="grid max-w-3xl items-start gap-5 sm:grid-cols-3">
      <AdminTextField label="Name" defaultValue="North Meadow" />
      <AdminTextArea label="Reason" />
      <AdminSelect label="Role" defaultValue="gardener">
        {ROLE_OPTIONS}
      </AdminSelect>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const token = (element: Element, name: string) =>
      getComputedStyle(element).getPropertyValue(name).trim();
    for (const control of [
      canvas.getByRole("textbox", { name: "Name" }),
      canvas.getByRole("textbox", { name: "Reason" }),
      canvas.getByRole("combobox", { name: "Role" }),
    ]) {
      await expect(control.closest("[data-theme]")).toHaveAttribute("data-theme", "dark");
      const outline = token(control, "--m3-outline");
      await expect(token(control, "--gg-control-outline")).toBe(outline);
      // The box's color transition covers its border, so wait for it to land.
      await waitFor(() =>
        expect(getComputedStyle(control).borderTopColor).toBe(
          `rgb(${outline.split(" ").join(", ")})`
        )
      );
    }
  },
};

/** The status aliases the Hub resolves above <body>'s ramp remap, or on <body> itself. */
const STATUS_ALIASES = [
  "--error-base",
  "--error-dark",
  "--error-action",
  "--error-action-hover",
  "--m3-error",
  "--warning-base",
  "--warning-dark",
  "--verified-base",
  "--verified-dark",
  "--information-dark",
  "--information-base",
  "--information-light",
  "--information-lighter",
] as const;

/**
 * In dark an error draws the Hub's red, and every status alias in the story
 * reads what the Hub resolves: the value on <body>, where the dialogs a story
 * portals read it too. The theme frame sits below <body>, so theme.css's and
 * admin-m3-tokens.css's dark blocks would resolve the aliases again against the
 * Hub's remapped ramps; surfaces.css hands the frame the document's values
 * instead. Checked in browser mode, where the cascade layers apply.
 */
export const HubStatusInDark: Story = {
  tags: ["storybook-ci"],
  globals: { theme: "dark" },
  render: () => (
    <div className="max-w-sm">
      <AdminTextField
        label="Email address"
        defaultValue="not-an-email"
        error="Enter a valid email address."
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const token = (element: Element, name: string) =>
      getComputedStyle(element).getPropertyValue(name).trim();
    const message = canvas.getByText("Enter a valid email address.");
    await expect(message.closest("[data-theme]")).toHaveAttribute("data-theme", "dark");
    for (const alias of STATUS_ALIASES) {
      await expect(token(message, alias), alias).toBe(token(document.body, alias));
    }
    const red = `rgb(${token(document.body, "--m3-error").split(" ").join(", ")})`;
    await expect(getComputedStyle(message).color).toBe(red);
    const box = canvas.getByRole("textbox", { name: "Email address" });
    await waitFor(() => expect(getComputedStyle(box).borderTopColor).toBe(red));
  },
};
