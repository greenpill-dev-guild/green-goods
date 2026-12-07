import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { claimRowKey } from "@green-goods/shared/hooks/admin-ui/pool/useWaitingForApproval";
import ptMessages from "@green-goods/shared/i18n/pt.json";
import type { PoolClaimRequestRow } from "@green-goods/shared/modules/commitment-pooling/types-core";
import type { Meta, StoryObj } from "@storybook/react";
import { type ComponentType, useEffect, useState } from "react";
import { IntlProvider } from "react-intl";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { STORYBOOK_ADMIN_SHELL_SEEDS } from "../../../../../shared/.storybook/adminFixtures";
import { daysAgo } from "../../../../../shared/.storybook/fixtures";
import { withSeededQueryClient } from "../../../../../shared/.storybook/decorators";
import { PoolClaimsCard, type PoolClaimsCardProps } from "./PoolClaimsCard";
import {
  STORY_CLAIMS,
  STORY_JOAO,
  STORY_NOW,
  STORY_TITLES,
  storyCommitment,
  storyPool,
  storyPoolConsole,
} from "./poolStoryFixtures";
import {
  nameVoucherMembers,
  STORY_GREEN_GOODS_CLAIMS,
  STORY_GREEN_GOODS_COMMITMENTS,
  STORY_GREEN_GOODS_RETURN_FAILED,
  STORY_GREEN_GOODS_SAFE,
  STORY_GREEN_GOODS_VOUCHERS,
  STORY_KWESI_ASK,
  STORY_LINA_ASK,
  STORY_LONG_NAME_MEMBER,
  STORY_MARA_VISIT,
  STORY_TECH_AND_SUN_COMMITMENTS,
  STORY_TECH_AND_SUN_CLAIMS,
  STORY_TECH_AND_SUN_MEMBER_CLAIMS,
  STORY_TECH_AND_SUN_MEMBER_VOUCHERS,
  STORY_TECH_AND_SUN_SAFE,
  STORY_TECH_AND_SUN_SAFE_OTHERS,
  STORY_TECH_AND_SUN_VOUCHERS,
  STORY_VOUCHER_TITLES,
  storyVoucherConsole,
} from "./poolStoryVouchers";
import { STORY_MARA_CUT_SHORT, STORY_MARA_NOT_SENT, STORY_MARA_REPORTED } from "./poolStoryHubDays";

const [MARIA, ANA] = STORY_CLAIMS as [PoolClaimRequestRow, PoolClaimRequestRow];

/** João asks to take up an offer: a different promise from the two asks on the ride. */
const JOAO: PoolClaimRequestRow = {
  claim: {
    ...MARIA.claim,
    id: `${DEFAULT_CHAIN_ID}-7-${STORY_JOAO}`,
    commitmentId: 7n,
    claimant: STORY_JOAO,
    requestedBy: STORY_JOAO,
    requestedAt: daysAgo(1) + 3_600,
    updatedAt: daysAgo(1) + 3_600,
  },
  commitment: storyCommitment({
    id: `${DEFAULT_CHAIN_ID}-7`,
    commitmentId: 7n,
    onchainState: "OFFERED",
    derivedState: "OFFERED",
    state: "OFFERED",
    counterparty: null,
    unitLabel: "loan",
    targetUnits: 1n,
    metadataCID: "bafy-7",
    claimMode: "APPROVAL_GATED",
  }),
};

const TITLES = new Map([
  ...STORY_TITLES,
  ["bafy-7", { version: 1, title: "Wheelbarrow loan for the weekend" }],
]);
const CLAIMS = [MARIA, ANA, JOAO];
const keyOf = claimRowKey;
/** Decided at the story clock, as a clock time reads it. */
const DECIDED_AT = Number(STORY_NOW) * 1000;

function consoleWith(overrides: Parameters<typeof storyPoolConsole>[0] = {}) {
  return storyPoolConsole({ claims: CLAIMS, titles: TITLES, ...overrides });
}

/** A card whose second read brings a new ask, the way the 20-second refresh does. */
function ArrivalCard(props: PoolClaimsCardProps) {
  const [claims, setClaims] = useState(CLAIMS.slice(0, 2));
  useEffect(() => setClaims(CLAIMS), []);
  return <PoolClaimsCard {...props} console={{ ...props.console, claims }} />;
}

/** A card whose next voucher read drops Kwesi's ask once he's accepted, the way a refresh does. */
function RefreshedVoucherCard(props: PoolClaimsCardProps) {
  const [vouchers, setVouchers] = useState(props.vouchers);
  useEffect(
    () =>
      setVouchers(storyVoucherConsole({ ...STORY_TECH_AND_SUN_VOUCHERS, asks: [STORY_LINA_ASK] })),
    []
  );
  return <PoolClaimsCard {...props} vouchers={vouchers} />;
}

/** Tech and Sun's asks with one changed, as the read would carry it. */
const techAndSunAsks = (ask: typeof STORY_KWESI_ASK, changed: typeof STORY_KWESI_ASK) =>
  storyVoucherConsole({
    ...STORY_TECH_AND_SUN_VOUCHERS,
    asks: STORY_TECH_AND_SUN_VOUCHERS.asks.map((entry) => (entry === ask ? changed : entry)),
  });

const meta: Meta<typeof PoolClaimsCard> = {
  title: "Admin/Pool/PoolClaimsCard",
  component: PoolClaimsCard,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Review Promises (PRD-1025, named by DL-077), at the top of the Promises tab's right column and first on a phone: everything that waits on the steward, from asks to take up a request or an offer to a voucher booking's next act (approve, accept, report a visit, propose a return, retry a transfer). It is always there, one quiet line when nothing waits. Each row is two lines, who and when, then what for, with Decline… and Approve on the right; the row opens its promise. Pressing Approve puts the act's progress in the pair's place, then the outcome, which stays until the steward leaves the tab, and approving one closes the others on the same promise. A failure brings the pair back as Try Again, and a new ask joins the end marked New.",
      },
    },
  },
  args: {
    onDecline: () => undefined,
    onOpen: () => undefined,
    onOpenPromise: () => undefined,
    console: consoleWith(),
    vouchers: storyVoucherConsole(),
    target: { gardenName: "Rio Rainforest Lab", isProtocol: false },
    tone: "garden",
  },
  decorators: [
    withSeededQueryClient(STORYBOOK_ADMIN_SHELL_SEEDS),
    (Story) => (
      <div className="max-w-md p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof PoolClaimsCard>;

/** Three waiting, two of them for the same ride. */
export const Waiting: Story = {};

/** Approve went out from Maria's row and the chain is confirming it; the other acts wait. */
export const Approving: Story = {
  args: {
    console: consoleWith({
      claimInFlight: true,
      claimPhase: (commitmentId, claimant) =>
        commitmentId === MARIA.claim.commitmentId && claimant === MARIA.claim.claimant
          ? { status: "confirming", key: keyOf(MARIA), hash: `0x${"a".repeat(64)}` }
          : { status: "idle" },
    }),
  },
};

/** Maria's approval landed: her row is its outcome, and Ana's ask on the same ride closed. */
export const Approved: Story = {
  args: {
    console: consoleWith({
      claimDecisions: {
        [keyOf(MARIA)]: { kind: "approved", commitmentId: "3", at: DECIDED_AT },
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await expect(card.getByText("Not chosen")).toBeVisible();
    await expect(card.getByText(/1 waiting\. 2 decided this visit/)).toBeVisible();
  },
};

/** Approving the loan didn't go through: the pair comes back as Try Again. */
export const Failed: Story = {
  args: {
    console: consoleWith({
      claimDecisions: {
        [keyOf(MARIA)]: { kind: "approved", commitmentId: "3", at: DECIDED_AT },
      },
      claimPhase: (commitmentId, claimant) =>
        commitmentId === JOAO.claim.commitmentId && claimant === JOAO.claim.claimant
          ? { status: "failed", key: keyOf(JOAO) }
          : { status: "idle" },
    }),
  },
};

/** The last one was declined: nothing waits, and the outcomes stay for the visit. */
export const LastDecided: Story = {
  args: {
    console: consoleWith({
      claimDecisions: {
        [keyOf(MARIA)]: { kind: "approved", commitmentId: "3", at: DECIDED_AT },
        [keyOf(JOAO)]: { kind: "declined", commitmentId: "7", at: DECIDED_AT + 60_000 },
      },
    }),
  },
};

/** A new ask arrived with the refresh: it joins the end, marked New. */
export const NewArrival: Story = {
  render: (args) => <ArrivalCard {...args} />,
};

/** A fresh visit with nothing waiting: one quiet line, in its usual place. */
export const NothingWaiting: Story = {
  args: { console: consoleWith({ claims: [] }) },
};

/** Paused: the contract refuses decisions, so the rows only wait. */
export const Paused: Story = {
  args: { console: consoleWith({ pool: storyPool({ state: "PAUSED" }) }) },
};

/**
 * Tech and Sun's voucher bookings (PRD-1297 surface 6): Lina's hub day waits on
 * the Safe's approval (Approve Offer…), and Kwesi's deposit is confirmed, so the steward
 * can accept it (Accept and Start…). Neither is a one-tap Approve.
 */
export const VoucherAsks: Story = {
  args: {
    console: storyPoolConsole({ claims: STORY_TECH_AND_SUN_CLAIMS, titles: STORY_VOUCHER_TITLES }),
    vouchers: storyVoucherConsole(STORY_TECH_AND_SUN_VOUCHERS),
    target: { gardenName: "Tech and Sun", isProtocol: false },
    safe: STORY_TECH_AND_SUN_SAFE,
  },
  beforeEach: nameVoucherMembers,
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await expect(await card.findByText("Needs your approval")).toBeVisible();
    await expect(card.getByText("Deposit confirmed")).toBeVisible();
    await expect(card.getByRole("button", { name: "Approve Offer…" })).toBeEnabled();
    await expect(card.queryByRole("button", { name: "Approve" })).toBeNull();
  },
};

/** Approve Offer… opens the Safe's approval of the offer's bookings, up to a capacity. */
export const VoucherApproveBooking: Story = {
  ...VoucherAsks,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole("button", { name: "Approve Offer…" })
    );
    await expect(await screen.findByText("Approve Bookings for This Offer?")).toBeVisible();
  },
};

/** Accept and Start… opens the acceptance with its four checks, all holding. */
export const VoucherAccept: Story = {
  ...VoucherAsks,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole("button", { name: "Accept and Start…" })
    );
    await expect(await screen.findByText("Accept Kwesi?")).toBeVisible();
  },
};

/** Kwesi was accepted: the outcome reads Accepted, never Approved. */
export const VoucherAccepted: Story = {
  args: {
    ...VoucherAsks.args,
    console: storyPoolConsole({
      claims: STORY_TECH_AND_SUN_CLAIMS,
      titles: STORY_VOUCHER_TITLES,
      claimDecisions: {
        [claimRowKey(STORY_TECH_AND_SUN_CLAIMS[1]!)]: {
          kind: "approved",
          commitmentId: "42",
          at: DECIDED_AT,
        },
      },
    }),
  },
  beforeEach: nameVoucherMembers,
};

/** Green Goods' console: Rafa's assisted session waits on a Safe that signs two of five. */
export const VoucherAskGreenGoods: Story = {
  args: {
    console: storyPoolConsole({ claims: STORY_GREEN_GOODS_CLAIMS, titles: STORY_VOUCHER_TITLES }),
    vouchers: storyVoucherConsole(STORY_GREEN_GOODS_VOUCHERS),
    target: { gardenName: "Green Goods Community Garden", isProtocol: true },
    safe: STORY_GREEN_GOODS_SAFE,
  },
  beforeEach: nameVoucherMembers,
};

/**
 * A member's lesson beside the hub days (PRD-1299 slice 2): Teo approved Maya's
 * booking from his own account, so her row says he did, and Accept and Start… opens his
 * checks, never the Safe's.
 */
export const VoucherMemberAsk: Story = {
  args: {
    ...VoucherAsks.args,
    console: storyPoolConsole({
      claims: STORY_TECH_AND_SUN_MEMBER_CLAIMS,
      titles: STORY_VOUCHER_TITLES,
    }),
    vouchers: storyVoucherConsole(STORY_TECH_AND_SUN_MEMBER_VOUCHERS),
  },
  beforeEach: nameVoucherMembers,
  play: async ({ canvasElement }) => {
    const line = await within(canvasElement).findByText(
      /^1 Teo Alves voucher in escrow · Teo Alves approved · accept by /
    );
    const row = within(line.closest("li")!);
    await userEvent.click(row.getByRole("button", { name: "Accept and Start…" }));
    // The dialog fades in, so its words are read once it has.
    await waitFor(async () => expect(await screen.findByText("Accept Maya?")).toBeVisible());
    await expect(
      screen.getByText("Teo Alves approved the booking from their account")
    ).toBeVisible();
  },
};

/**
 * A steward who doesn't own Tech and Sun's Safe: Lina's booking waits for the
 * issuer's approval, with no Approve Offer…, while Kwesi's can still be accepted.
 */
export const VoucherAskWaitingForIssuer: Story = {
  args: { ...VoucherAsks.args, safe: STORY_TECH_AND_SUN_SAFE_OTHERS },
  beforeEach: nameVoucherMembers,
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await expect(await card.findByText("Waiting for Tech and Sun")).toBeVisible();
    await expect(card.queryByRole("button", { name: "Approve Offer…" })).toBeNull();
    await expect(card.getByRole("button", { name: "Accept and Start…" })).toBeEnabled();
  },
};

/** Kwesi's deposit landed, but his ask names no agreement the acceptance can name: no Accept and Start…. */
export const VoucherAgreementMissing: Story = {
  args: {
    ...VoucherAsks.args,
    vouchers: techAndSunAsks(STORY_KWESI_ASK, {
      ...STORY_KWESI_ASK,
      claimHash: `0x${"00".repeat(32)}`,
    }),
  },
  beforeEach: nameVoucherMembers,
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await expect(await card.findByText("Agreement missing")).toBeVisible();
    await expect(card.getByText("No agreement to accept · they book again")).toBeVisible();
    await expect(card.queryByRole("button", { name: "Accept and Start…" })).toBeNull();
  },
};

/** Lina's hub day wasn't accepted by its deadline: her deposit comes back once it's canceled. */
export const VoucherPastDeadline: Story = {
  args: {
    ...VoucherAsks.args,
    vouchers: techAndSunAsks(STORY_LINA_ASK, {
      ...STORY_LINA_ASK,
      setup: STORY_LINA_ASK.setup && { ...STORY_LINA_ASK.setup, acceptBy: daysAgo(1) },
    }),
  },
  beforeEach: nameVoucherMembers,
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await expect(await card.findByText("Deadline passed")).toBeVisible();
    await expect(
      card.getByText("the deposit comes back once it’s canceled", { exact: false })
    ).toBeVisible();
  },
};

/** Kwesi was accepted and the next read dropped his ask: the row still reads Accepted, as a booking. */
export const VoucherAcceptedAfterRefresh: Story = {
  args: VoucherAccepted.args,
  beforeEach: nameVoucherMembers,
  render: (args) => <RefreshedVoucherCard {...args} />,
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await expect(await card.findByText("Accepted")).toBeVisible();
    await expect(card.queryByText("Approved")).toBeNull();
    await expect(card.getAllByText("Booking · Hub day, up to 4 hours")).toHaveLength(2);
  },
};

/**
 * A hub day for Tech and Sun's steward (decision 1 of the 18 November 2026 review): every act
 * that waits on them in one queue. Lina's booking waits on the Safe's approval, Kwesi's deposit
 * on acceptance, and Mara's visit, which was yesterday, on its report.
 */
export const VoucherEveryAct: Story = {
  tags: ["storybook-ci"],
  args: {
    console: storyPoolConsole({
      commitments: STORY_TECH_AND_SUN_COMMITMENTS,
      claims: STORY_TECH_AND_SUN_CLAIMS,
      titles: STORY_VOUCHER_TITLES,
    }),
    vouchers: storyVoucherConsole({
      ...STORY_TECH_AND_SUN_VOUCHERS,
      bookings: [STORY_MARA_VISIT],
    }),
    target: { gardenName: "Tech and Sun", isProtocol: false },
    safe: STORY_TECH_AND_SUN_SAFE,
  },
  beforeEach: nameVoucherMembers,
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await expect(await card.findByRole("button", { name: "Approve Offer…" })).toBeEnabled();
    await expect(card.getByRole("button", { name: "Accept and Start…" })).toBeEnabled();
    await expect(card.getByRole("button", { name: "Report Visit…" })).toBeEnabled();
    await expect(card.getByText("Report due")).toBeVisible();
    await expect(
      card.getByText(
        "Everything waiting on you: people asking to take a promise up, bookings to approve, deposits to accept and visits to report."
      )
    ).toBeVisible();
  },
};

/**
 * A hub day's queue states (PRD-1669), each with its promise's due date: a report due, a report
 * attached but not sent, a visit reported cut short whose return waits on the issuer, past due
 * so anyone can expire it, and a visit reported and sent, which waits on the member.
 */
export const VoucherHubDayStates: Story = {
  tags: ["storybook-ci"],
  args: {
    ...VoucherEveryAct.args,
    vouchers: storyVoucherConsole({
      ...STORY_TECH_AND_SUN_VOUCHERS,
      bookings: [
        STORY_MARA_VISIT,
        STORY_MARA_NOT_SENT,
        STORY_MARA_CUT_SHORT,
        { ...STORY_MARA_REPORTED, commitmentId: 46n },
      ],
    }),
  },
  beforeEach: nameVoucherMembers,
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    const row = (id: number) => within(card.getByTestId(`pool-booking-${id}`));
    await expect(await card.findByTestId("pool-booking-43")).toBeVisible();
    await expect(row(43).getByText("Report due")).toBeVisible();
    await expect(row(43).getByRole("button", { name: "Report Visit…" })).toBeEnabled();
    await expect(row(44).getByText("Reported but not sent")).toBeVisible();
    await expect(row(44).getByRole("button", { name: "Send for Confirmation…" })).toBeEnabled();
    await expect(row(45).getByText("Cut short, return to propose")).toBeVisible();
    await expect(row(45).getByRole("button", { name: "Propose Return…" })).toBeEnabled();
    await expect(row(45).getByText(/Past due .*, anyone can expire it/)).toBeVisible();
    await expect(row(43).getByText(/Due /)).toBeVisible();
    // Reported and sent: it waits on Mara, with nothing for the steward.
    await expect(row(46).getByText("Reported and ready")).toBeVisible();
    await expect(row(46).queryByRole("button")).toBeNull();
  },
};

/** Report Visit… opens the visit, whose report is due; once reported, the row keeps its outcome. */
export const VoucherReportVisit: Story = {
  ...VoucherEveryAct,
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await userEvent.click(await card.findByRole("button", { name: "Report Visit…" }));
    const dialog = await screen.findByRole("dialog");
    await expect(within(dialog).getByText("Not reported yet")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Report Visit" }));
    const row = card.getByTestId("pool-booking-43");
    await waitFor(() => expect(within(row).getByText("Reported")).toBeVisible());
    await expect(within(row).getByText("Waiting for Mara to confirm")).toBeVisible();
  },
};

/** Lina's Claude access stopped after 12 days: Propose Return… opens what comes back, within the terms. */
export const VoucherProposeReturn: Story = {
  args: {
    console: storyPoolConsole({
      commitments: STORY_GREEN_GOODS_COMMITMENTS,
      claims: [],
      titles: STORY_VOUCHER_TITLES,
    }),
    vouchers: storyVoucherConsole(STORY_GREEN_GOODS_VOUCHERS),
    target: { gardenName: "Green Goods Community Garden", isProtocol: true },
    safe: STORY_GREEN_GOODS_SAFE,
  },
  beforeEach: nameVoucherMembers,
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await expect(await card.findByText("Return to propose")).toBeVisible();
    await userEvent.click(card.getByRole("button", { name: "Propose Return…" }));
    await expect(await screen.findByText("Propose a Return to Lina")).toBeVisible();
  },
};

/** The 6 back to Lina didn't arrive: anyone can retry the same transfer, in one tap. */
export const VoucherRetryTransfer: Story = {
  args: {
    ...VoucherProposeReturn.args,
    vouchers: storyVoucherConsole(STORY_GREEN_GOODS_RETURN_FAILED),
  },
  beforeEach: nameVoucherMembers,
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await expect(await card.findByText("Needs recovery")).toBeVisible();
    await expect(card.getByRole("button", { name: "Retry Transfer" })).toBeEnabled();
  },
};

/**
 * A long name in Portuguese, reported this visit: the pill that names her gives way after the
 * line beside it and keeps its words as a title, and her name keeps its length first.
 */
export const VoucherReportedLongNamePt: Story = {
  tags: ["storybook-ci"],
  args: {
    ...VoucherEveryAct.args,
    vouchers: storyVoucherConsole({
      ...STORY_TECH_AND_SUN_VOUCHERS,
      bookings: [{ ...STORY_MARA_VISIT, holder: STORY_LONG_NAME_MEMBER }],
    }),
  },
  decorators: [
    (Story: ComponentType) => (
      <IntlProvider locale="pt" messages={ptMessages}>
        <Story />
      </IntlProvider>
    ),
  ],
  beforeEach: nameVoucherMembers,
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await userEvent.click(await card.findByRole("button", { name: "Informar visita…" }));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Informar visita" }));
    const row = card.getByTestId("pool-booking-43");
    await waitFor(() =>
      expect(
        within(row).getByTitle("Aguardando Maria Aparecida dos Santos Oliveira confirmar")
      ).toBeVisible()
    );
  },
};
