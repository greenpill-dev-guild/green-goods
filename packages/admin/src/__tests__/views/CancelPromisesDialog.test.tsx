/**
 * @vitest-environment happy-dom
 */
import { commitmentFixture } from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor } from "../test-utils";

const GARDEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;

const mocks = vi.hoisted(() => ({
  cancelMany: vi.fn(),
  reset: vi.fn(),
  mode: "bundle" as "bundle" | "one-by-one" | null,
  isSending: false,
  copies: null as
    | {
        commitmentId: bigint;
        status: "waiting" | "wallet" | "confirming" | "changed" | "not-changed";
        miss?: "declined" | "refused" | "over-ceilings" | "failed";
        txHash: string | null;
      }[]
    | null,
}));

vi.mock("@green-goods/shared/hooks/admin-ui/pool/usePoolConsoleController", () => ({
  useCancelCommitments: () => ({
    mode: mocks.mode,
    isSending: mocks.isSending,
    copies: mocks.copies,
    cancelMany: mocks.cancelMany,
    reset: mocks.reset,
  }),
}));

const { CancelPromisesDialog } = await import("@/views/Garden/Pool/CancelPromisesDialog");

describe("CancelPromisesDialog", () => {
  const options = [
    {
      commitment: commitmentFixture({ commitmentId: 101n, onchainState: "REQUESTED" }),
      title: "Weekly drop-off #1",
    },
    {
      commitment: commitmentFixture({ commitmentId: 102n, onchainState: "REQUESTED" }),
      title: "Weekly drop-off #2",
    },
    {
      commitment: commitmentFixture({ commitmentId: 103n, onchainState: "ACCEPTED" }),
      title: "Weekly drop-off #3",
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mode = "bundle";
    mocks.isSending = false;
    mocks.copies = null;
    mocks.cancelMany.mockResolvedValue({ outcome: "cancelled", reasonCID: "bafy-reason" });
  });

  it("pre-selects available promises in a group and keeps the done summary visible until Done", async () => {
    const onCancelled = vi.fn();
    mocks.cancelMany.mockImplementationOnce(async () => {
      mocks.copies = [
        { commitmentId: 101n, status: "changed", txHash: "0x1" },
        { commitmentId: 102n, status: "changed", txHash: "0x2" },
      ];
      return { outcome: "cancelled", reasonCID: "bafy-reason" };
    });
    const { rerender } = renderWithProviders(
      <CancelPromisesDialog
        open
        onClose={vi.fn()}
        onCancelled={onCancelled}
        chainId={42161}
        garden={GARDEN}
        record="Weekly drop-off"
        options={options}
        defaultSelectAvailable
      />
    );

    expect(screen.getByText("2 of 3 selected")).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Cancel 2 Promises" });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Reason for canceling/i), {
      target: { value: "Duplicate test batch" },
    });
    expect(submit).toBeEnabled();

    fireEvent.click(submit);
    await waitFor(() =>
      expect(mocks.cancelMany).toHaveBeenCalledWith(
        [101n, 102n],
        "Duplicate test batch",
        expect.objectContaining({ oneByOne: false })
      )
    );
    expect(onCancelled).not.toHaveBeenCalled();

    rerender(
      <CancelPromisesDialog
        open
        onClose={vi.fn()}
        onCancelled={onCancelled}
        chainId={42161}
        garden={GARDEN}
        record="Weekly drop-off"
        options={options}
        defaultSelectAvailable
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onCancelled).toHaveBeenCalledWith(2);
  });

  it("shows a warning when an in-progress promise is selected and lets the steward select all", () => {
    renderWithProviders(
      <CancelPromisesDialog
        open
        onClose={vi.fn()}
        onCancelled={vi.fn()}
        chainId={42161}
        garden={GARDEN}
        options={options}
      />
    );

    expect(screen.getByText("0 of 3 selected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(screen.getByText("3 of 3 selected")).toBeInTheDocument();
    expect(screen.getByText("1 selected promise is already in progress.")).toBeInTheDocument();
  });

  it("narrows selection to available promises and clears selection", () => {
    renderWithProviders(
      <CancelPromisesDialog
        open
        onClose={vi.fn()}
        onCancelled={vi.fn()}
        chainId={42161}
        garden={GARDEN}
        options={options}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(screen.getByText("3 of 3 selected")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Available only" }));
    expect(screen.getByText("2 of 3 selected")).toBeInTheDocument();
    expect(screen.queryByText(/already in progress/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByText("0 of 3 selected")).toBeInTheDocument();
  });

  it("surfaces one-by-one retry guidance after a partial cancellation run", async () => {
    mocks.copies = [
      { commitmentId: 101n, status: "changed", txHash: "0x1" },
      { commitmentId: 102n, status: "not-changed", txHash: null },
    ];
    mocks.cancelMany.mockResolvedValueOnce({ outcome: "left", reasonCID: "bafy-shared" });

    renderWithProviders(
      <CancelPromisesDialog
        open
        onClose={vi.fn()}
        onCancelled={vi.fn()}
        chainId={42161}
        garden={GARDEN}
        options={options}
        defaultSelectAvailable
      />
    );

    expect(screen.getByText("1 of 2 canceled")).toBeInTheDocument();
    expect(screen.getByText("Canceled")).toBeInTheDocument();
    expect(screen.getByText("Still open")).toBeInTheDocument();
    const retry = screen.getByRole("button", { name: "Try Again (1)" });
    expect(retry).toBeEnabled();
  });

  it("resets failed retry state when selection or reason changes and leaves ACCEPTED-only groups unselected", () => {
    mocks.copies = [
      { commitmentId: 101n, status: "not-changed", miss: "declined", txHash: null },
      { commitmentId: 102n, status: "not-changed", miss: "declined", txHash: null },
    ];
    renderWithProviders(
      <CancelPromisesDialog
        open
        onClose={vi.fn()}
        onCancelled={vi.fn()}
        chainId={42161}
        garden={GARDEN}
        options={options}
        defaultSelectAvailable
      />
    );

    fireEvent.change(screen.getByLabelText(/Reason for canceling/i), {
      target: { value: "Updated reason" },
    });
    expect(mocks.reset).toHaveBeenCalledTimes(1);

    mocks.copies = null;
    renderWithProviders(
      <CancelPromisesDialog
        open
        onClose={vi.fn()}
        onCancelled={vi.fn()}
        chainId={42161}
        garden={GARDEN}
        options={[options[2]]}
        defaultSelectAvailable
      />
    );
    expect(screen.getByText("0 of 1 selected")).toBeInTheDocument();
  });

  it("treats unconfirmed Safe or timed-out cancellations as confirming without offering duplicate retry", () => {
    mocks.copies = [
      { commitmentId: 101n, status: "not-changed", miss: "failed", txHash: "0xsafe" },
    ];
    renderWithProviders(
      <CancelPromisesDialog
        open
        onClose={vi.fn()}
        onCancelled={vi.fn()}
        chainId={42161}
        garden={GARDEN}
        options={options}
        defaultSelectAvailable
      />
    );

    expect(screen.getByText("Cancellations may still be confirming")).toBeInTheDocument();
    expect(screen.getByText("Confirming")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Try Again/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done" })).toBeEnabled();
  });

  it("locks inputs in mixed unconfirmed and declined runs and retries only the declined promise", () => {
    mocks.copies = [
      { commitmentId: 101n, status: "not-changed", miss: "failed", txHash: "0xsafe" },
      { commitmentId: 102n, status: "not-changed", miss: "declined", txHash: null },
    ];
    renderWithProviders(
      <CancelPromisesDialog
        open
        onClose={vi.fn()}
        onCancelled={vi.fn()}
        chainId={42161}
        garden={GARDEN}
        options={options}
        defaultSelectAvailable
      />
    );

    expect(screen.getByText("Cancellations may still be confirming")).toBeInTheDocument();
    expect(screen.getByLabelText(/Reason for canceling/i)).toBeDisabled();
    expect(screen.getByRole("button", { name: "Try Again (1)" })).toBeEnabled();
  });
});
