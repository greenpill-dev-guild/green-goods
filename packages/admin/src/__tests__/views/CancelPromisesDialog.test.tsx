/**
 * @vitest-environment happy-dom
 */
import { commitmentFixture } from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, screen, waitFor } from "../test-utils";

const GARDEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as const;

const mocks = vi.hoisted(() => ({
  cancelMany: vi.fn(),
  mode: "bundle" as "bundle" | "one-by-one" | null,
  isSending: false,
  copies: null as
    | {
        commitmentId: bigint;
        status: "waiting" | "wallet" | "confirming" | "changed" | "not-changed";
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
    reset: vi.fn(),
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

  it("pre-selects available promises in a group and cancels them with one shared reason", async () => {
    const onCancelled = vi.fn();
    renderWithProviders(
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
});
