/**
 * @vitest-environment happy-dom
 */

import { settlementOperationsControllerFixture } from "@green-goods/shared/__tests__/test-utils/controller-fixtures";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor, within } from "../test-utils";

const mocks = vi.hoisted(() => ({ toastSuccess: vi.fn() }));

vi.mock("@green-goods/shared/components/Toast/toast.service", () => ({
  toastService: { success: mocks.toastSuccess, error: vi.fn() },
}));

const { SettlementOperationsCard } = await import(
  "@/views/Community/components/SettlementOperationsCard"
);

describe("SettlementOperationsCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing for a reader who is neither owner nor deployer", () => {
    const { container } = renderWithProviders(
      <SettlementOperationsCard
        operations={settlementOperationsControllerFixture({
          isSettlementOwner: false,
          isProtocolTeam: false,
          canConfigureDelivery: false,
          showControl: false,
        })}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the chain's delivery state read-only to a deployer who is not the module owner", () => {
    renderWithProviders(
      <SettlementOperationsCard
        operations={settlementOperationsControllerFixture({
          isSettlementOwner: false,
          isProtocolTeam: true,
          canConfigureDelivery: false,
          showControl: true,
          gardenerDeliveryEnabled: false,
        })}
      />
    );
    expect(screen.getByTestId("gardener-delivery-state")).toHaveTextContent("Off");
    expect(screen.queryByRole("button", { name: /Gardener Delivery/ })).not.toBeInTheDocument();
    expect(screen.getByTestId("gardener-delivery-owner-only")).toHaveTextContent(
      "Only the settlement module owner (0x1b9a…2c19) can change this."
    );
  });

  it("lets the owner enable delivery only after an explicit confirmation and never flips optimistically", async () => {
    const setGardenerDelivery = vi.fn(async () => "0xabc123456789" as `0x${string}`);
    renderWithProviders(
      <SettlementOperationsCard
        operations={settlementOperationsControllerFixture({
          isSettlementOwner: true,
          canConfigureDelivery: true,
          showControl: true,
          gardenerDeliveryEnabled: false,
          setGardenerDelivery,
        })}
      />
    );
    expect(screen.getByTestId("gardener-delivery-state")).toHaveTextContent("Off");
    fireEvent.click(screen.getByRole("button", { name: "Enable Gardener Delivery…" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      // Its reach is the whole module: every garden's payouts.
      within(dialog).getByText(/lets stewards in every garden prepare and dispatch/)
    ).toBeInTheDocument();
    expect(setGardenerDelivery).not.toHaveBeenCalled();

    // The confirmation names its act rather than "Send Transaction" (A20).
    fireEvent.click(within(dialog).getByRole("button", { name: "Enable Gardener Delivery" }));
    await waitFor(() => expect(setGardenerDelivery).toHaveBeenCalledWith(true));
    // The displayed state is the controller's chain read, not the request.
    expect(screen.getByTestId("gardener-delivery-state")).toHaveTextContent("Off");
    await waitFor(() =>
      // What happens next, never a hash fragment.
      expect(mocks.toastSuccess).toHaveBeenCalledWith({
        title: "Transaction submitted",
        message: "The switch shows its new setting once the transaction confirms.",
      })
    );
  });

  it("shows a submitted Safe proposal with a manual on-chain refresh action", () => {
    const checkDeliveryStatus = vi.fn(async () => undefined);
    renderWithProviders(
      <SettlementOperationsCard
        operations={settlementOperationsControllerFixture({
          showControl: true,
          isSettlementOwner: true,
          canConfigureDelivery: true,
          gardenerDeliveryEnabled: false,
          lastAct: {
            kind: "set-gardener-delivery",
            phase: "submitted",
            hash: "0xsafe-proposal",
          },
          checkDeliveryStatus,
        })}
      />
    );

    expect(screen.getByTestId("gardener-delivery-status")).toHaveAttribute(
      "data-phase",
      "submitted"
    );
    expect(screen.getByText(/Awaiting Safe execution/)).toBeInTheDocument();
    expect(screen.getByTestId("gardener-delivery-state")).toHaveTextContent("Off");
    expect(screen.getByRole("button", { name: "Enable Gardener Delivery…" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Check on Chain" }));
    expect(checkDeliveryStatus).toHaveBeenCalledTimes(1);
  });

  it("labels the action confirmed only after the controller has read back the requested value", () => {
    renderWithProviders(
      <SettlementOperationsCard
        operations={settlementOperationsControllerFixture({
          showControl: true,
          gardenerDeliveryEnabled: true,
          lastAct: {
            kind: "set-gardener-delivery",
            phase: "confirmed",
            hash: "0xexecuted",
          },
        })}
      />
    );

    expect(screen.getByTestId("gardener-delivery-state")).toHaveTextContent("On");
    expect(screen.getByTestId("gardener-delivery-status")).toHaveAttribute(
      "data-phase",
      "confirmed"
    );
    // The confirmation reads the state back rather than pointing at a hash.
    expect(screen.getByTestId("gardener-delivery-status")).toHaveTextContent(
      "Confirmed on chain: gardener delivery is on."
    );
    expect(screen.queryByRole("button", { name: "Check on Chain" })).not.toBeInTheDocument();
  });

  it("reports a rejected transaction without changing the switch", () => {
    renderWithProviders(
      <SettlementOperationsCard
        operations={settlementOperationsControllerFixture({
          isSettlementOwner: true,
          canConfigureDelivery: true,
          showControl: true,
          gardenerDeliveryEnabled: false,
          lastAct: { kind: "set-gardener-delivery", phase: "failed", error: new Error("rejected") },
        })}
      />
    );
    expect(screen.getByTestId("gardener-delivery-status")).toHaveAttribute("data-phase", "failed");
    expect(screen.getByTestId("gardener-delivery-state")).toHaveTextContent("Off");
  });

  it("shows the paused source and a failed module read", () => {
    renderWithProviders(
      <SettlementOperationsCard
        operations={settlementOperationsControllerFixture({
          showControl: true,
          sourcePaused: true,
          isError: true,
          gardenerDeliveryEnabled: null,
        })}
      />
    );
    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(screen.getByText("Couldn't read the settlement module")).toBeInTheDocument();
    expect(screen.getByTestId("gardener-delivery-state")).toHaveTextContent("Not read");
    expect(screen.queryByRole("button", { name: /Gardener Delivery/ })).not.toBeInTheDocument();
  });

  it.each([
    [10, "About 10 payouts left"],
    [1, "About 1 payout left"],
    [0, "Too low to send"],
    [null, "Not read"],
  ])("says a fee reserve good for %s payouts reads %s", (feeReservePayoutsLeft, expected) => {
    renderWithProviders(
      <SettlementOperationsCard
        operations={settlementOperationsControllerFixture({
          showControl: true,
          feeReservePayoutsLeft,
        })}
      />
    );
    expect(screen.getByTestId("fee-reserve-state")).toHaveTextContent(expected);
    // Where to send the ETH, since the Hub has no button for it; an unread module names no address.
    expect(screen.queryByText(/0x5e77000000000000000000000000000000000001/) !== null).toBe(
      feeReservePayoutsLeft !== null
    );
  });
});
