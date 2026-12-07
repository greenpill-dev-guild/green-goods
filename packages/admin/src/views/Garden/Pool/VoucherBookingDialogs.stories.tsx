import esMessages from "@green-goods/shared/i18n/es.json";
import ptMessages from "@green-goods/shared/i18n/pt.json";
import type { Meta, StoryObj } from "@storybook/react";
import type { ComponentType } from "react";
import { IntlProvider } from "react-intl";
import { expect, screen, userEvent, within } from "storybook/test";
import { STORYBOOK_NOW_SECONDS } from "../../../../../shared/.storybook/fixtures";
import { VoucherReportVisitDialog } from "./VoucherBookingDialogs";
import type { VoucherBooking } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import { STORY_MARA_REPORTED } from "./poolStoryHubDays";
import { STORY_MARA_VISIT, nameVoucherMembers } from "./poolStoryVouchers";

function inLocale(locale: "es" | "pt") {
  return (Story: ComponentType) => (
    <IntlProvider locale={locale} messages={locale === "es" ? esMessages : ptMessages}>
      <Story />
    </IntlProvider>
  );
}

const meta: Meta = {
  title: "Admin/Pool/VoucherBookingDialogs",
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Report Visit (PRD-1297 surface 6, `SIssuer`), opened from a hub day's row in Offers and Requests: what the steward records about the visit, as evidence for the final split, written to the pool. It moves no vouchers, and the holder still approves the split. The people and moments are fictional.",
      },
    },
  },
  beforeEach: nameVoucherMembers,
};

export default meta;
type Story = StoryObj;

const report = ({
  disabled = false,
  booking = STORY_MARA_VISIT,
}: {
  disabled?: boolean;
  booking?: VoucherBooking;
} = {}) => (
  <VoucherReportVisitDialog
    booking={booking}
    title="Hub day, up to 4 hours"
    target={{ gardenName: "Tech and Sun", isProtocol: false }}
    nowMs={STORYBOOK_NOW_SECONDS * 1000}
    disabled={disabled}
    tone="garden"
    onClose={() => undefined}
    onReport={async () => undefined}
    onProposeReturn={() => undefined}
  />
);

/**
 * Mara's hub day is an undated pass whose report is due: the steward enters the day, attendance,
 * usable hours, photos and a note, and the report goes with its send for confirmation.
 */
export const ReportVisit: Story = {
  render: () => report(),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    await expect(dialog.getByText("Report Mara’s Visit")).toBeVisible();
    await expect(dialog.getByText("4-hour hub day")).toBeVisible();
    await expect(dialog.getByLabelText(/Day of the visit/)).toBeVisible();
    await expect(dialog.getByLabelText(/Usable hours/)).toHaveValue("4");
    await expect(dialog.getByRole("button", { name: "Report Visit" })).toBeEnabled();
  },
};

export const ReportVisitEs: Story = { render: () => report(), decorators: [inLocale("es")] };
export const ReportVisitPt: Story = { render: () => report(), decorators: [inLocale("pt")] };

/** The console went offline with the dialog open: Report Visit waits, as the row's act does. */
export const ReportVisitOffline: Story = {
  render: () => report({ disabled: true }),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    await expect(dialog.getByRole("button", { name: "Report Visit" })).toBeDisabled();
  },
};

/** Mara's day stopped after 2 of its 4 hours: the same sheet offers Propose Return (PRD-1668). */
export const ReportVisitCutShort: Story = {
  render: () => report(),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    const hours = dialog.getByLabelText(/Usable hours/);
    await userEvent.clear(hours);
    await userEvent.type(hours, "2");
    await expect(dialog.getByText("The day was cut short")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Propose Return…" })).toBeEnabled();
  },
};

/** The report is on the promise but its send was declined: the sheet only sends it. */
export const ReportVisitNotSent: Story = {
  render: () =>
    report({
      booking: {
        ...STORY_MARA_REPORTED,
        service: {
          ...(STORY_MARA_REPORTED.service as Extract<VoucherBooking["service"], { kind: "visit" }>),
          sent: false,
        },
      },
    }),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    await expect(dialog.getByText("Reported, not sent yet")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Send for Confirmation" })).toBeEnabled();
  },
};
