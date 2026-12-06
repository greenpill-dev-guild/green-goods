import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import {
  emptyVisitReportDraft,
  type VisitReportDraft,
  VoucherVisitReportFields,
} from "./VoucherVisitReportFields";

/** The form as Report Visit holds it: the draft lives in the dialog, so the story keeps it. */
function Harness({ initial }: { initial?: Partial<VisitReportDraft> }) {
  const [draft, setDraft] = useState<VisitReportDraft>({ ...emptyVisitReportDraft(4), ...initial });
  return <VoucherVisitReportFields draft={draft} onChange={setDraft} hours={4} name="Mara" />;
}

const meta: Meta<typeof VoucherVisitReportFields> = {
  title: "Admin/Pool/VoucherVisitReportFields",
  component: VoucherVisitReportFields,
  render: () => <Harness />,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "What the steward records about a hub day in Report Visit (PRD-1668): the day it happened, since hub days are undated passes, whether the member checked in, the usable hours of the day's hours, photos and a note. The report is evidence on the promise and moves no vouchers. The member is fictional.",
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="max-w-md p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof VoucherVisitReportFields>;

/** A fresh report: today, checked in, and the whole of the day's four hours. */
export const FullDay: Story = {
  tags: ["storybook-ci"],
  play: async ({ canvasElement }) => {
    const form = within(canvasElement);
    await expect(form.getByLabelText(/Usable hours/)).toHaveValue("4");
    await expect(form.getByText("Mara checked in")).toBeVisible();
    await expect(form.getByText("Of the day’s 4 hours")).toBeVisible();
  },
};

/** More hours than the day has: the form says the range, and Report Visit waits. */
export const HoursOutOfRange: Story = {
  play: async ({ canvasElement }) => {
    const form = within(canvasElement);
    const hours = form.getByLabelText(/Usable hours/);
    await userEvent.clear(hours);
    await userEvent.type(hours, "5");
    await expect(form.getByText("From 0 to 4 hours")).toBeVisible();
  },
};

/** Mara didn't check in, and the day had two usable hours. */
export const NoCheckIn: Story = {
  render: () => (
    <Harness
      initial={{ checkedIn: false, usableHours: "2", note: "The hub lost power at noon." }}
    />
  ),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Mara didn’t check in")).toBeVisible();
  },
};
