import type { Meta, StoryObj } from "@storybook/react";
import { useIntl } from "react-intl";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import {
  bookingStoryCoreState,
  bookingStorySnapshot,
} from "../../../../../../shared/.storybook/voucherBookingFixtures";
import {
  VOUCHER_STORY_APPROVALS,
  VOUCHER_STORY_ISSUERS,
  vouchers,
} from "../../../../../../shared/.storybook/voucherPilotFixtures";
import { serviceBookingView } from "./serviceBooking";
import { ServiceSplitSheet } from "./ServiceSplitSheet";

const REPORT = {
  visitedOn: "2026-01-14",
  checkedIn: true,
  usableHours: 4,
  ofHours: 4,
  photos: 2,
};

/** Confirm Your Visit for a Tech and Sun hub day, with the steward's report (PRD-1670). */
function HubDay({ cutShort }: { cutShort: boolean }) {
  const intl = useIntl();
  const stage = cutShort ? "returnProposed" : "readyToClose";
  const snapshot = bookingStorySnapshot("hubDay", stage);
  const view = serviceBookingView(
    {
      snapshot: cutShort
        ? {
            ...snapshot,
            // Tech and Sun proposes half the voucher back for a day of two usable hours.
            voucherSetups: snapshot.voucherSetups.map((row) => ({
              ...row,
              destination: row.destination && {
                ...row.destination,
                issuerReturnCeiling: vouchers(0.5),
              },
            })),
          }
        : snapshot,
      coreState: bookingStoryCoreState("hubDay", stage),
      issuer: VOUCHER_STORY_ISSUERS.techAndSun,
      approval: VOUCHER_STORY_APPROVALS.techAndSunBootstrap,
      held: vouchers(10),
    },
    intl
  );
  if (!view) return null;
  return (
    <ServiceSplitSheet
      open
      onOpenChange={fn()}
      view={view}
      title="Hub day, up to 4 hours"
      confirms
      isPending={false}
      onApprove={fn()}
      onReport={fn()}
      report={
        cutShort ? { ...REPORT, usableHours: 2, note: "The hub lost power at noon." } : REPORT
      }
    />
  );
}

const meta: Meta<typeof ServiceSplitSheet> = {
  title: "Client/Commitment/ServiceSplitSheet",
  component: ServiceSplitSheet,
  render: () => <HubDay cutShort={false} />,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Confirm Your Visit (DL-192) for a hub day, with what the steward reported: the day, attendance, usable hours, photos and any note (PRD-1670). A full day starts with everything released; a day cut short starts from the issuer's proposed return, which the member can change within its ceiling before approving. The member and moments are fictional.",
      },
    },
  },
};

export default meta;
type Story = StoryObj<typeof ServiceSplitSheet>;

/** A full day: the report, then one question, with everything released to Tech and Sun. */
export const FullDayReported: Story = {
  tags: ["storybook-ci"],
  play: async () => {
    const sheet = within(await screen.findByRole("dialog"));
    // The sheet slides in: its facts are visible once it has.
    await waitFor(() => expect(sheet.getByText("Tech and Sun says you checked in")).toBeVisible());
    await expect(sheet.getByText("4 of 4 hours")).toBeVisible();
    await expect(sheet.queryByLabelText("Change what comes back")).toBeNull();
  },
};

/** A day cut short: the report's note and hours, and the proposed return the member can change. */
export const CutShortReported: Story = {
  render: () => <HubDay cutShort />,
  play: async () => {
    const sheet = within(await screen.findByRole("dialog"));
    await waitFor(() => expect(sheet.getByText("2 of 4 hours")).toBeVisible());
    await expect(sheet.getByText("The hub lost power at noon.")).toBeVisible();
    await expect(sheet.getByLabelText("Change what comes back")).toHaveValue("0.5");
  },
};
