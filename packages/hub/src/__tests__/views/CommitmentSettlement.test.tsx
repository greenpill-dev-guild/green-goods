/**
 * @vitest-environment happy-dom
 */

import type { CommitmentSettlementController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import {
  commitmentSettlementControllerFixture,
  settlementChainStateFixture,
  settlementDisbursementFixture,
  settlementPlanFixture,
} from "@green-goods/shared/__tests__/test-utils/controller-fixtures";
import type { HexString } from "@green-goods/shared/modules/commitment-pooling/types-core";
import type { Address } from "@green-goods/shared/types/domain";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor, within } from "../test-utils";

const MARIA = "0x1111111111111111111111111111111111111111" as Address;
const G = 10n ** 18n;
const KEY = `0x${"ab".repeat(32)}` as HexString;
const MESSAGE = `0x${"ef".repeat(32)}` as HexString;
/** The fixtures' clock (demo-builders NOW): five minutes before it, and months before it. */
const JUST_SENT = 1_771_799_700;
const LONG_AGO = 1_756_000_000;

const mocks = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@green-goods/shared/components/Toast/toast.service", () => ({
  toastService: { success: mocks.toastSuccess, error: mocks.toastError },
}));

// A Radix dialog opened over the inspector flickers out in jsdom (the
// CommitmentDialog test precedent): the reason dialog becomes a plain region.
vi.mock("@/components/AdminReasonDialog", () => ({
  AdminReasonDialog: ({
    isOpen,
    title,
    description,
    confirmLabel,
    cancelLabel,
    onConfirm,
  }: {
    isOpen: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    cancelLabel?: string;
    onConfirm: (reason: string) => void | Promise<void>;
  }) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        <p>{description}</p>
        <button type="button" onClick={() => void onConfirm("wrong recipient")}>
          {confirmLabel}
        </button>
        <button type="button">{cancelLabel}</button>
      </div>
    ) : null,
}));

const { CommitmentSettlement } = await import(
  "@/views/Garden/Pool/CommitmentDialog/CommitmentSettlement"
);

function preparedPlan() {
  return settlementPlanFixture({
    finalized: true,
    status: "PENDING",
    beneficiaryDisbursementId: 40n,
    preparedPayoutCount: 1,
  });
}

function stepStatus(id: string) {
  return screen
    .getByTestId("settlement-steps")
    .querySelector(`[data-step="${id}"]`)
    ?.getAttribute("data-status");
}

describe("CommitmentSettlement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the protocol → garden Safe sequence with plan creation as the next act", () => {
    const settlement = commitmentSettlementControllerFixture();
    renderWithProviders(<CommitmentSettlement settlement={settlement} tone="garden" />);

    expect(screen.getByText("Garden beneficiary payout")).toBeInTheDocument();
    expect(screen.getByText("250 G$")).toBeInTheDocument();
    expect(screen.getByText("Beneficiary Safe registered and active")).toBeInTheDocument();
    expect(screen.getByText("Not created yet")).toBeInTheDocument();
    expect(stepStatus("create-plan")).toBe("current");
    expect(stepStatus("finalize-plan")).toBe("upcoming");
    expect(stepStatus("prepare-payout")).toBe("upcoming");
    expect(stepStatus("dispatch")).toBe("upcoming");
    expect(stepStatus("acknowledgement")).toBe("upcoming");
    expect(screen.getByRole("button", { name: "Create Payout Plan…" })).toBeEnabled();
    expect(screen.queryByTestId("settlement-blockers")).not.toBeInTheDocument();
  });

  it("ADM-043 previews the earned amount from the protocol Safe to the garden Safe and cancels", async () => {
    const fixture = commitmentSettlementControllerFixture();
    const createPlan = vi.fn(fixture.acts.createPlan);
    const settlement = { ...fixture, acts: { ...fixture.acts, createPlan } };
    renderWithProviders(<CommitmentSettlement settlement={settlement} tone="garden" />);

    const open = screen.getByRole("button", { name: "Create Payout Plan…" });
    fireEvent.click(open);
    const dialog = await screen.findByRole("alertdialog", { name: "Review Before Sending" });
    const short = (address: string) => address.slice(0, 6) + "…" + address.slice(-4);
    const payer = short(fixture.payerAccount!.account);
    const beneficiary = short(fixture.beneficiaryAccount!.account);
    expect(payer).not.toBe(beneficiary);
    expect(dialog).toHaveTextContent(`250 G$ from ${payer} to ${beneficiary}`);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(open).toBeEnabled();
    expect(createPlan).not.toHaveBeenCalled();
  });

  it("requires an explicit review before every transaction and reports confirmation", async () => {
    const createPlan = vi.fn(async () => "0xabc123456789" as `0x${string}`);
    const settlement = commitmentSettlementControllerFixture({
      acts: { ...commitmentSettlementControllerFixture().acts, createPlan },
    });
    renderWithProviders(
      <CommitmentSettlement
        settlement={settlement}
        tone="garden"
        target={<p>Rocinha pool · commitment #12</p>}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Create Payout Plan…" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Rocinha pool · commitment #12")).toBeInTheDocument();
    expect(within(dialog).getByText(/Create payout plan for 250 G\$/)).toBeInTheDocument();
    expect(createPlan).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Send Transaction" }));
    await waitFor(() => expect(createPlan).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Settlement step sent" })
      )
    );
  });

  it("says a Safe proposal is waiting, not confirmed, and lets the steward read again", () => {
    const refetch = vi.fn(async () => undefined);
    renderWithProviders(
      <CommitmentSettlement
        settlement={commitmentSettlementControllerFixture({
          refetch,
          lastAct: { kind: "create-plan", phase: "proposed", hash: "0xsafe" as HexString },
        })}
        tone="garden"
      />
    );

    expect(screen.getByTestId("settlement-act-status")).toHaveTextContent(
      "Sent to your Safe. This step reopens once the chain shows it ran."
    );
    expect(screen.queryByText(/Confirmed on chain/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Read Again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("resumes from an existing plan and never offers creation again", () => {
    const settlement = commitmentSettlementControllerFixture({
      chain: settlementChainStateFixture({ payoutPlanId: 7n, plan: settlementPlanFixture() }),
    });
    renderWithProviders(<CommitmentSettlement settlement={settlement} tone="garden" />);

    expect(screen.getByText("Plan #7 · Draft")).toBeInTheDocument();
    expect(stepStatus("create-plan")).toBe("done");
    expect(stepStatus("finalize-plan")).toBe("current");
    expect(screen.queryByRole("button", { name: "Create Payout Plan…" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Finalize Payout Plan…" })).toBeEnabled();
  });

  it("offers the garden payout preparation after finalization while gardener delivery stays off", () => {
    const settlement = commitmentSettlementControllerFixture({
      chain: settlementChainStateFixture({
        payoutPlanId: 7n,
        plan: settlementPlanFixture({ finalized: true, status: "PENDING" }),
        gardenerDeliveryEnabled: false,
      }),
    });
    renderWithProviders(<CommitmentSettlement settlement={settlement} tone="garden" />);
    expect(stepStatus("prepare-payout")).toBe("current");
    expect(screen.getByRole("button", { name: "Prepare Garden Payout…" })).toBeEnabled();
  });

  it("shows queued, dispatch, acknowledgement and confirmed states for the child disbursement", () => {
    const queued = commitmentSettlementControllerFixture({
      chain: settlementChainStateFixture({
        payoutPlanId: 7n,
        plan: preparedPlan(),
        disbursements: [settlementDisbursementFixture()],
      }),
    });
    const { unmount } = renderWithProviders(
      <CommitmentSettlement settlement={queued} tone="garden" />
    );
    expect(stepStatus("dispatch")).toBe("current");
    expect(screen.getByText("Queued")).toBeInTheDocument();
    // Exactly one Dispatch control for the queued disbursement (no duplicate standalone button).
    expect(screen.getAllByRole("button", { name: "Dispatch…" })).toHaveLength(1);
    unmount();

    const inTransit = commitmentSettlementControllerFixture({
      chain: settlementChainStateFixture({
        payoutPlanId: 7n,
        plan: preparedPlan(),
        disbursements: [
          settlementDisbursementFixture({
            state: "DISPATCHED",
            attempt: 1,
            dispatchedAt: JUST_SENT,
            acknowledgmentPending: true,
            executionKey: KEY,
            commandMessageId: MESSAGE,
          }),
        ],
      }),
    });
    const second = renderWithProviders(
      <CommitmentSettlement settlement={inTransit} tone="garden" />
    );
    expect(stepStatus("dispatch")).toBe("done");
    // Waiting on Celo is processing, never "Blocked" (PRD-1648).
    expect(stepStatus("acknowledgement")).toBe("pending");
    expect(screen.getAllByText("Processing").length).toBeGreaterThan(0);
    expect(screen.queryByText("Blocked")).not.toBeInTheDocument();
    expect(screen.getByText("In transit to Celo")).toBeInTheDocument();
    expect(screen.getByTestId("settlement-delivery-detail")).toHaveTextContent(
      "On its way to Celo."
    );
    // Nothing invites a second send while the first may still land.
    expect(screen.queryByRole("button", { name: "Resend…" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "CCIP message" })).toHaveAttribute(
      "href",
      `https://ccip.chain.link/msg/${MESSAGE}`
    );
    second.unmount();

    const paidOnCelo = commitmentSettlementControllerFixture({
      chain: settlementChainStateFixture({
        payoutPlanId: 7n,
        plan: preparedPlan(),
        disbursements: [
          settlementDisbursementFixture({
            state: "DISPATCHED",
            attempt: 1,
            dispatchedAt: LONG_AGO,
            executionKey: KEY,
            commandMessageId: MESSAGE,
          }),
        ],
      }),
      celoExecution: () => ({
        status: "SUCCESS",
        executedAt: LONG_AGO + 600,
        txHash: `0x${"12".repeat(32)}`,
        acknowledgmentSent: true,
      }),
    });
    const third = renderWithProviders(
      <CommitmentSettlement settlement={paidOnCelo} tone="garden" />
    );
    expect(screen.getByText("Paid on Celo, confirming")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Celo transaction" })).toHaveAttribute(
      "href",
      `https://celoscan.io/tx/0x${"12".repeat(32)}`
    );
    expect(screen.queryByRole("button", { name: "Resend…" })).not.toBeInTheDocument();
    third.unmount();

    const stuck = commitmentSettlementControllerFixture({
      chain: settlementChainStateFixture({
        payoutPlanId: 7n,
        plan: preparedPlan(),
        disbursements: [
          settlementDisbursementFixture({
            state: "DISPATCHED",
            attempt: 1,
            dispatchedAt: LONG_AGO,
            executionKey: KEY,
            commandMessageId: MESSAGE,
          }),
        ],
      }),
    });
    const fourth = renderWithProviders(<CommitmentSettlement settlement={stuck} tone="garden" />);
    expect(screen.getByText("Taking longer than usual")).toBeInTheDocument();
    // Only once Celo has had no record for hours, and the note says why it can't pay twice.
    expect(screen.getByRole("button", { name: "Resend…" })).toBeEnabled();
    expect(screen.getByTestId("settlement-resend-note")).toHaveTextContent("can't pay twice");
    fourth.unmount();

    const complete = commitmentSettlementControllerFixture({
      chain: settlementChainStateFixture({
        payoutPlanId: 7n,
        plan: settlementPlanFixture({
          ...preparedPlan(),
          status: "COMPLETE",
          confirmedPayoutCount: 1,
        }),
        disbursements: [settlementDisbursementFixture({ state: "CONFIRMED", attempt: 1 })],
      }),
    });
    renderWithProviders(<CommitmentSettlement settlement={complete} tone="garden" />);
    expect(screen.getByText("Payout complete")).toBeInTheDocument();
    expect(screen.getByText("Payout confirmed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /…$/ })).not.toBeInTheDocument();
  });

  it("names what Celo would refuse before a dispatch or a resend can spend the fee", () => {
    const queued = commitmentSettlementControllerFixture({
      chain: settlementChainStateFixture({
        payoutPlanId: 7n,
        plan: preparedPlan(),
        disbursements: [settlementDisbursementFixture()],
      }),
      transferBlock: () => "executor_paused",
    });
    const { unmount } = renderWithProviders(
      <CommitmentSettlement settlement={queued} tone="garden" />
    );
    expect(
      within(screen.getByTestId("settlement-blockers")).getByText(
        "The Celo settlement executor is paused."
      )
    ).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: "Dispatch…" })).toHaveLength(0);
    unmount();

    const dispatched = commitmentSettlementControllerFixture({
      chain: settlementChainStateFixture({
        payoutPlanId: 7n,
        plan: preparedPlan(),
        disbursements: [
          settlementDisbursementFixture({
            state: "DISPATCHED",
            attempt: 1,
            dispatchedAt: LONG_AGO,
            acknowledgmentPending: true,
            executionKey: KEY,
          }),
        ],
      }),
      transferBlock: () => "fee_policy_breach",
    });
    renderWithProviders(<CommitmentSettlement settlement={dispatched} tone="garden" />);
    expect(screen.getByTestId("settlement-resend-block")).toHaveTextContent(
      "A current G$ fee quote exceeds the settlement policy."
    );
    expect(screen.queryByRole("button", { name: "Resend…" })).not.toBeInTheDocument();
  });

  it("blocks a garden → member payout while gardener delivery is disabled and names the gate", () => {
    const settlement = commitmentSettlementControllerFixture({
      chain: settlementChainStateFixture({
        kind: "CONTRIBUTOR_CONSIDERATION",
        payoutPlanId: 8n,
        plan: settlementPlanFixture({
          payoutPlanId: 8n,
          payoutKind: "CONTRIBUTOR_CONSIDERATION",
          finalized: true,
          status: "PENDING",
          beneficiaryGarden: null,
          beneficiaryRecipient: null,
          beneficiaryAmount: 0n,
          contributorPayoutTotal: 250n * G,
        }),
        rows: [
          {
            contributor: MARIA,
            recipient: MARIA,
            amount: 250n * G,
            recognitionWeightBps: 10_000,
            paymentWeightBps: 10_000,
            disbursementId: null,
          },
        ],
        gardenerDeliveryEnabled: false,
      }),
    });
    renderWithProviders(<CommitmentSettlement settlement={settlement} tone="garden" />);

    expect(screen.getByText("Contributor consideration")).toBeInTheDocument();
    expect(screen.getByText("Gardener delivery is off")).toBeInTheDocument();
    expect(stepStatus("prepare-payout")).toBe("current");
    expect(
      within(screen.getByTestId("settlement-blockers")).getByText(/Gardener delivery is off\./)
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Prepare Payout for/ })).not.toBeInTheDocument();
  });

  it("pays a kept promise with one review and one signature once the module takes it (PRD-1647)", async () => {
    const pay = vi.fn(
      async () => "0xabc0000000000000000000000000000000000000000000000000000000000000" as HexString
    );
    const fixture = commitmentSettlementControllerFixture({
      payInOneCall: true,
      paymentLines: [{ recipient: MARIA, amount: 250n * G, queued: null }],
      paymentFee: { sponsored: false, wei: 120_000_000_000_000n, unavailable: false },
    });
    const settlement = { ...fixture, acts: { ...fixture.acts, pay } };
    renderWithProviders(<CommitmentSettlement settlement={settlement} tone="garden" />);

    // No plan, finalize, prepare or dispatch steps to work through by hand.
    expect(stepStatus("pay")).toBe("current");
    expect(screen.queryByText("Create payout plan")).not.toBeInTheDocument();
    expect(screen.queryByText("Dispatch to Celo")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pay…" }));
    const review = await screen.findByTestId("settlement-pay-review");
    expect(within(review).getByText("Your network fee on Arbitrum")).toBeInTheDocument();
    expect(within(review).getByText("About 0.00012 ETH")).toBeInTheDocument();
    expect(within(review).getByText("Paid by Green Goods")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Send Transaction" }));
    await waitFor(() => expect(pay).toHaveBeenCalledTimes(1));
  });

  it("says a passkey's payment is sponsored instead of quoting a fee", async () => {
    const settlement = commitmentSettlementControllerFixture({
      payInOneCall: true,
      paymentLines: [{ recipient: MARIA, amount: 250n * G, queued: null }],
      paymentFee: { sponsored: true, wei: null, unavailable: false },
    });
    renderWithProviders(<CommitmentSettlement settlement={settlement} tone="garden" />);
    fireEvent.click(screen.getByRole("button", { name: "Pay…" }));
    const review = await screen.findByTestId("settlement-pay-review");
    expect(within(review).getByText("Sponsored by Green Goods")).toBeInTheDocument();
  });

  it("offers member preparation once gardener delivery is enabled", () => {
    const settlement = commitmentSettlementControllerFixture({
      chain: settlementChainStateFixture({
        kind: "CONTRIBUTOR_CONSIDERATION",
        payoutPlanId: 8n,
        plan: settlementPlanFixture({
          payoutPlanId: 8n,
          payoutKind: "CONTRIBUTOR_CONSIDERATION",
          finalized: true,
          status: "PENDING",
          beneficiaryGarden: null,
          beneficiaryRecipient: null,
          beneficiaryAmount: 0n,
          contributorPayoutTotal: 250n * G,
        }),
        rows: [
          {
            contributor: MARIA,
            recipient: MARIA,
            amount: 250n * G,
            recognitionWeightBps: 10_000,
            paymentWeightBps: 10_000,
            disbursementId: null,
          },
        ],
        gardenerDeliveryEnabled: true,
      }),
    });
    renderWithProviders(<CommitmentSettlement settlement={settlement} tone="garden" />);
    expect(screen.getByText("Gardener delivery is on")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Prepare Payout for 0x1111…1111…" })).toBeEnabled();
  });

  it("explains a missing role instead of offering the act, and distinguishes a disconnected wallet", () => {
    const missingRole = commitmentSettlementControllerFixture({
      authority: {
        isPayerSteward: false,
        canDispatchOrRetry: false,
        canRequeueOrCancel: false,
        resolved: true,
      },
    });
    const first = renderWithProviders(
      <CommitmentSettlement settlement={missingRole} tone="garden" />
    );
    expect(screen.queryByRole("button", { name: "Create Payout Plan…" })).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId("settlement-blockers")).getByText(
        "Only a steward or owner of the paying garden can run the payout plan."
      )
    ).toBeInTheDocument();
    first.unmount();

    const disconnected = commitmentSettlementControllerFixture({ viewer: undefined });
    renderWithProviders(<CommitmentSettlement settlement={disconnected} tone="garden" />);
    expect(
      within(screen.getByTestId("settlement-blockers")).getByText("Connect a wallet to act.")
    ).toBeInTheDocument();
  });

  it("explains an ineligible record and a failed chain read as specific reasons", () => {
    const ineligible = commitmentSettlementControllerFixture({
      eligibility: { eligible: false, kind: null, blockers: ["no-celo-consideration"] },
    });
    const first = renderWithProviders(
      <CommitmentSettlement settlement={ineligible} tone="garden" />
    );
    expect(
      screen.getByText("No Celo G$ consideration is declared on this promise.")
    ).toBeInTheDocument();
    expect(screen.queryByTestId("settlement-steps")).not.toBeInTheDocument();
    first.unmount();

    const refetch = vi.fn(async () => undefined);
    const failed = commitmentSettlementControllerFixture({
      chain: null,
      chainRead: "failed",
      refetch,
    });
    renderWithProviders(<CommitmentSettlement settlement={failed} tone="garden" />);
    expect(screen.getByText("Couldn't read the settlement module")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Read Again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Create Payout Plan…" })).not.toBeInTheDocument();
  });

  it("keeps the chain's state on screen after a rejected transaction", async () => {
    const createPlan = vi.fn(async () => {
      throw new Error("User rejected the request");
    });
    const settlement: CommitmentSettlementController = commitmentSettlementControllerFixture({
      acts: { ...commitmentSettlementControllerFixture().acts, createPlan },
      lastAct: { kind: "create-plan", phase: "failed", error: new Error("User rejected") },
    });
    renderWithProviders(<CommitmentSettlement settlement={settlement} tone="garden" />);

    expect(screen.getByTestId("settlement-act-status")).toHaveAttribute("data-phase", "failed");
    expect(
      screen.getByText("The transaction failed or was rejected. Nothing changed on chain.")
    ).toBeInTheDocument();
    expect(stepStatus("create-plan")).toBe("current");
    fireEvent.click(screen.getByRole("button", { name: "Create Payout Plan…" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send Transaction" }));
    await waitFor(() => expect(createPlan).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(stepStatus("create-plan")).toBe("current");
  });

  it("offers requeue and a reasoned cancel for a failed child only to operators", async () => {
    const cancel = vi.fn(async () => "0xdef" as `0x${string}`);
    const chain = settlementChainStateFixture({
      payoutPlanId: 7n,
      plan: settlementPlanFixture({ ...preparedPlan(), status: "PARTIAL" }),
      disbursements: [
        settlementDisbursementFixture({ state: "FAILED", attempt: 1, failureCode: 7 }),
      ],
    });
    const operator = commitmentSettlementControllerFixture({
      chain,
      acts: { ...commitmentSettlementControllerFixture().acts, cancel },
    });
    const first = renderWithProviders(<CommitmentSettlement settlement={operator} tone="garden" />);
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Requeue…" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel…" }));
    // The contract never reopens a canceled payout, so the dialog says so before the steward acts.
    expect(await screen.findByText(/can't be undone.*can't be requeued/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep Payout" })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel Disbursement" }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith(40n, "wrong recipient"));
    first.unmount();

    const stewardOnly = commitmentSettlementControllerFixture({
      chain,
      authority: {
        isPayerSteward: true,
        canDispatchOrRetry: false,
        canRequeueOrCancel: false,
        resolved: true,
      },
    });
    renderWithProviders(<CommitmentSettlement settlement={stewardOnly} tone="garden" />);
    expect(screen.queryByRole("button", { name: "Requeue…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel…" })).not.toBeInTheDocument();
  });

  it("says a canceled payout is closed for good instead of leaving its missing Requeue unexplained", () => {
    renderWithProviders(
      <CommitmentSettlement
        settlement={commitmentSettlementControllerFixture({
          chain: settlementChainStateFixture({
            payoutPlanId: 7n,
            plan: settlementPlanFixture({ ...preparedPlan(), status: "FAILED" }),
            disbursements: [
              settlementDisbursementFixture({ state: "CANCELLED", cancelledFromState: "QUEUED" }),
            ],
          }),
        })}
        tone="garden"
      />
    );
    expect(screen.getByTestId("settlement-delivery-detail")).toHaveTextContent(
      "Canceled for good. It can't be requeued or sent."
    );
    expect(screen.queryByRole("button", { name: "Requeue…" })).not.toBeInTheDocument();
  });
});
