import esMessages from "@green-goods/shared/i18n/es.json";
import ptMessages from "@green-goods/shared/i18n/pt.json";
import type { Meta, StoryObj } from "@storybook/react";
import type { ComponentType } from "react";
import { IntlProvider } from "react-intl";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { STORYBOOK_NOW_SECONDS } from "../../../../../shared/.storybook/fixtures";
import { VOUCHER_START_IDLE } from "@green-goods/shared/hooks/admin-ui/pool/usePoolConsoleController";
import { VoucherAcceptDialog, VoucherApproveDialog } from "./VoucherAskDialogs";
import {
  STORY_GREEN_GOODS_SAFE,
  STORY_KWESI_ASK,
  STORY_LINA_ASK,
  STORY_MARA_ACCESS_ASK,
  STORY_MAYA_ASK,
  STORY_TECH_AND_SUN_SAFE,
  STORY_TECH_AND_SUN_VOUCHERS,
  nameVoucherMembers,
} from "./poolStoryVouchers";

const NOW_MS = STORYBOOK_NOW_SECONDS * 1000;
/** The offer's standing approval as the escrow reads it (PRD-1598). */
const STANDING_APPROVAL = {
  templateId: `0x${"5a".repeat(32)}` as const,
  exists: true,
  capacity: 12,
  used: 9,
  remaining: 3,
  perBuyerLimit: 2,
  buyerUsed: 0,
  expiresAt: STORYBOOK_NOW_SECONDS + 20 * 86_400,
  revoked: false,
};
const NO_STANDING_APPROVAL = {
  ...STANDING_APPROVAL,
  exists: false,
  capacity: 0,
  used: 0,
  remaining: 0,
};
const TARGET = { gardenName: "Tech and Sun", isProtocol: false };
/** Green Goods' own pool is the protocol pool, the Green Goods Community Garden's. */
const GREEN_GOODS_TARGET = { gardenName: "Green Goods Community Garden", isProtocol: true };

function inLocale(locale: "es" | "pt") {
  return (Story: ComponentType) => (
    <IntlProvider locale={locale} messages={locale === "es" ? esMessages : ptMessages}>
      <Story />
    </IntlProvider>
  );
}

const meta: Meta = {
  title: "Admin/Pool/VoucherAskDialogs",
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "The two dialogs a voucher booking's ask opens from Review Promises (PRD-1297 surface 6, `SIssuer`), on the Hub's confirm dialog. Approve Bookings is the issuer Safe's standing approval of the offer's bookings, up to a capacity, a per-member limit and an end date (PRD-1598): an escrow write, so a plain description rather than the pool's target line, what any current approval has used, a note that approving isn't accepting, and the Safe's signature count read from the Safe. Accept and Start is the pool steward's `acceptServiceClaim` followed by the booking's start from their own wallet (DL-193): it names the pool, lists the four checks the contract enforces (current consent, the Safe's approval, the confirmed deposit, the deadline), keeps Accept and Start off while any fails, says the wallet asks three times and what the start's network fee is, and fills in each send as it lands. A member issuer's booking (slice 2) names the member's own terms and their approval from their own account, and says the steward couldn't have given it. The people, addresses and moments are fictional.",
      },
    },
  },
  beforeEach: nameVoucherMembers,
};

export default meta;
type Story = StoryObj;

const approve = (overrides: Partial<Parameters<typeof VoucherApproveDialog>[0]> = {}) => (
  <VoucherApproveDialog
    ask={STORY_LINA_ASK}
    title="Hub day, up to 4 hours"
    safe={STORY_TECH_AND_SUN_SAFE}
    standing={NO_STANDING_APPROVAL}
    nowMs={NOW_MS}
    disabled={false}
    tone="garden"
    onClose={() => undefined}
    onApprove={async () => undefined}
    {...overrides}
  />
);

const accept = (overrides: Partial<Parameters<typeof VoucherAcceptDialog>[0]> = {}) => (
  <VoucherAcceptDialog
    ask={STORY_KWESI_ASK}
    title="Hub day, up to 4 hours"
    target={TARGET}
    now={STORYBOOK_NOW_SECONDS}
    phase={{ status: "idle" }}
    start={VOUCHER_START_IDLE}
    chainId={42161}
    disabled={false}
    tone="garden"
    onClose={() => undefined}
    onAccept={async () => undefined}
    {...overrides}
  />
);

/** Tech and Sun approves its hub day's bookings once; its Safe needs one signature, read from the Safe. */
export const ApproveBooking: Story = {
  render: () => approve(),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    await expect(dialog.getByText("Approve Bookings for This Offer?")).toBeVisible();
    await expect(dialog.getByText("It isn’t acceptance.", { exact: false })).toBeVisible();
    await expect(dialog.getByText("Your Safe needs 1 signature.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Approve Bookings" })).toBeEnabled();
  },
};

/** Green Goods' Safe signs two of five, so the dialog says so. */
/** The offer already has an approval: the dialog shows what it used and what is left. */
export const ApproveOfferPartlyUsed: Story = {
  render: () => approve({ standing: STANDING_APPROVAL }),
};

/** Every booking the approval allowed is taken: approving again needs more than 12. */
export const ApproveOfferUsedUp: Story = {
  render: () => approve({ standing: { ...STANDING_APPROVAL, used: 12, remaining: 0 } }),
};

export const ApproveTwoOfFive: Story = {
  render: () => approve({ safe: STORY_GREEN_GOODS_SAFE }),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    await expect(dialog.getByText("Your Safe needs 2 of 5 signatures.")).toBeVisible();
  },
};

/** The Safe can't be read: the dialog says the Safe signs, without inventing a count. */
export const ApproveSafeUnread: Story = {
  render: () =>
    approve({
      safe: {
        ...STORY_TECH_AND_SUN_SAFE,
        status: "unavailable",
        threshold: null,
        owners: null,
        signers: null,
      },
    }),
};

/** The console went offline with the dialog open: Approve Bookings waits, as the row's act does. */
export const ApproveOffline: Story = {
  render: () => approve({ disabled: true }),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    await expect(dialog.getByRole("button", { name: "Approve Bookings" })).toBeDisabled();
  },
};

/** Kwesi's deposit is confirmed on Green Goods: every check holds, and Accept is on. */
export const AcceptBooking: Story = {
  render: () => accept(),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    await expect(dialog.getByText("Accept Kwesi?")).toBeVisible();
    const checks = dialog.getByTestId("voucher-acceptance-checks");
    await expect(checks.querySelectorAll('[data-holds="true"]')).toHaveLength(4);
    // Three approvals and the start's network fee, before the confirm (DL-193).
    await expect(
      dialog.getByText("Your wallet will ask you to approve up to three times.")
    ).toBeVisible();
    await expect(dialog.getByText(/Network fee: about 0\.000041 ETH/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Accept and Start" })).toBeEnabled();
  },
};

/** The deposit hasn't reached Green Goods yet: that check fails, and Accept stays off. */
export const AcceptBlocked: Story = {
  render: () =>
    accept({
      ask: {
        ...STORY_KWESI_ASK,
        setup: STORY_KWESI_ASK.setup && { ...STORY_KWESI_ASK.setup, depositConfirmed: false },
      },
    }),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    await expect(dialog.getByText("Not confirmed on Green Goods yet")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Accept and Start" })).toBeDisabled();
  },
};

/** The ask names no agreement the acceptance can name: the consent check says so, not changed terms. */
export const AcceptAgreementMissing: Story = {
  render: () => accept({ ask: { ...STORY_KWESI_ASK, claimHash: `0x${"00".repeat(32)}` } }),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    await expect(
      dialog.getByText("There’s no agreement from Kwesi to accept, so they book again")
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Accept and Start" })).toBeDisabled();
  },
};

/** Accept went out and the chain is confirming it: the dialog holds and says where the act stands. */
export const Accepting: Story = {
  render: () =>
    accept({
      phase: { status: "confirming", key: "accept", hash: `0x${"a".repeat(64)}` },
      onAccept: () => new Promise(() => undefined),
    }),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Accept and Start" }));
    await expect(await dialog.findByText("Confirming…")).toBeVisible();
  },
};

/**
 * Accept and Start, once the acceptance landed (DL-193): the start's record is done and its send
 * to the voucher network is with the wallet, at its own fresh quote.
 */
export const Starting: Story = {
  render: () =>
    accept({
      phase: { status: "confirmed", key: "accept", hash: `0x${"a".repeat(64)}` },
      start: {
        record: "done",
        send: "signing",
        fee: 38_000_000_000_000n,
        hashes: { record: `0x${"b".repeat(64)}`, send: null },
      },
    }),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    const sends = within(dialog.getByTestId("voucher-accept-start"));
    await expect(sends.getAllByRole("listitem").map((row) => row.dataset.status)).toEqual([
      "done",
      "done",
      "signing",
    ]);
    await expect(sends.getByText(/Network fee: about 0\.000038 ETH/)).toBeVisible();
  },
};

/**
 * Green Goods accepts Mara's 30 days of Claude access in its own pool, the protocol pool: the
 * dialog sets that pool apart with its warning, and all four checks hold for her 10 vouchers.
 */
export const AcceptGreenGoodsAccess: Story = {
  render: () =>
    accept({
      ask: STORY_MARA_ACCESS_ASK,
      title: "Claude access, 30 days",
      target: GREEN_GOODS_TARGET,
    }),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    // The dialog fades in, so its words are read once it has.
    await waitFor(() => expect(dialog.getByText("Accept Mara?")).toBeVisible());
    await expect(dialog.getByText("Writing to the Green Goods protocol pool")).toBeVisible();
    await expect(dialog.getByText("10 vouchers deposited in escrow")).toBeVisible();
    const checks = dialog.getByTestId("voucher-acceptance-checks");
    await expect(checks.querySelectorAll('[data-holds="true"]')).toHaveLength(4);
    await expect(dialog.getByRole("button", { name: "Accept and Start" })).toBeEnabled();
  },
};

/**
 * Maya's lesson is Teo's, a member who approved it from his own account: the checks name his
 * terms and approval, and the note says the steward couldn't have approved for him.
 */
export const AcceptMemberBooking: Story = {
  render: () => accept({ ask: STORY_MAYA_ASK, title: "Integration lesson, 60 minutes" }),
  play: async () => {
    const dialog = within(await screen.findByRole("dialog"));
    // The dialog fades in, so its words are read once it has.
    await waitFor(() => expect(dialog.getByText("Accept Maya?")).toBeVisible());
    await expect(dialog.getByText("Maya agreed to Teo Alves’s current terms")).toBeVisible();
    await expect(
      dialog.getByText("Teo Alves approved the booking from their account")
    ).toBeVisible();
    await expect(dialog.queryByText("Your Safe approved the booking")).toBeNull();
    await expect(dialog.getByText("you couldn’t give it for them", { exact: false })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Accept and Start" })).toBeEnabled();
  },
};

export const AcceptMemberBookingEs: Story = {
  render: AcceptMemberBooking.render,
  decorators: [inLocale("es")],
};

export const AcceptMemberBookingPt: Story = {
  render: AcceptMemberBooking.render,
  decorators: [inLocale("pt")],
};

export const ApproveBookingEs: Story = {
  render: () => approve(),
  decorators: [inLocale("es")],
};

export const AcceptBookingEs: Story = {
  render: () => accept(),
  decorators: [inLocale("es")],
};

export const ApproveBookingPt: Story = {
  render: () => approve(),
  decorators: [inLocale("pt")],
};

export const AcceptBookingPt: Story = {
  render: () => accept(),
  decorators: [inLocale("pt")],
};

/** Collective approvals download a proposal and remain unapproved until Safe execution. */
export const SafeFileApproval: Story = {
  render: () =>
    approve({
      ask: {
        ...STORY_LINA_ASK,
        agreedAt: null,
        issuer: { ...STORY_TECH_AND_SUN_VOUCHERS.issuer!, execution: "safe-file" },
      },
    }),
};
