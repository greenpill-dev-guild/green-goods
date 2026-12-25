/**
 * @vitest-environment happy-dom
 */

import { describe, expect, it, vi } from "vitest";
import { commitmentDialogControllerFixture } from "@green-goods/shared/__tests__/test-utils/controller-fixtures";
import { CommitmentReasonDialogs } from "@/views/Garden/Pool/CommitmentDialog/CommitmentReasonDialogs";
import { AdminReasonDialog } from "@/components/AdminReasonDialog";
import { fireEvent, renderWithProviders, screen, waitFor } from "../test-utils";

function render(onConfirm: (reason: string) => Promise<void>, onError?: (error: unknown) => void) {
  renderWithProviders(
    <AdminReasonDialog
      isOpen
      onClose={() => undefined}
      onConfirm={onConfirm}
      onError={onError}
      title="Pause the pool"
      description="Stops new commitments until you resume."
      confirmLabel="Pause Pool"
    />
  );
}

describe("AdminReasonDialog", () => {
  it("consumes a failed write instead of leaving an unhandled rejection", async () => {
    // The click boundary invokes the handler with `void`, so a rethrow here
    // would escape every error boundary. The mutation layer has already
    // logged and toasted the failure by this point.
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const onConfirm = vi.fn().mockRejectedValue(new Error("wallet refused"));

    render(onConfirm);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "storm damage" } });
    fireEvent.click(screen.getByRole("button", { name: /pause pool/i }));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith("storm damage"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off("unhandledRejection", unhandled);

    expect(unhandled).not.toHaveBeenCalled();
    // Still open, with the reason kept, so the steward can try again.
    expect(screen.getByRole("textbox")).toHaveValue("storm damage");
  });

  it("shows a refused Mark Ready inline and retries with the retained reason", async () => {
    const markReady = vi
      .fn()
      .mockRejectedValueOnce(new Error("Override refused"))
      .mockResolvedValueOnce("0x1");
    const onClose = vi.fn();
    renderWithProviders(
      <CommitmentReasonDialogs
        open="mark-ready"
        tone="garden"
        acts={{ ...commitmentDialogControllerFixture().acts, markReady }}
        blockedReason={undefined}
        onClose={onClose}
      />
    );

    const reason = screen.getByRole("textbox");
    const confirm = screen.getByRole("button", { name: /^mark ready$/i });
    fireEvent.change(reason, { target: { value: "Checked in the field" } });
    fireEvent.click(confirm);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t mark this promise ready");
    expect(reason).toHaveValue("Checked in the field");
    expect(onClose).not.toHaveBeenCalled();

    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(markReady).toHaveBeenNthCalledWith(2, "Checked in the field");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps Confirm disabled while a prefilled reason is over the limit, and says why", () => {
    renderWithProviders(
      <AdminReasonDialog
        isOpen
        onClose={() => undefined}
        onConfirm={vi.fn()}
        title="Reject Work"
        description="The gardener sees your reason."
        confirmLabel="Reject"
        initialReason={"x".repeat(12)}
        maxReasonLength={10}
      />
    );

    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
    expect(screen.getByText("Shorten the reason to 10 characters or fewer.")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "x".repeat(10) } });
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
  });

  it("still hands the failure to a caller that asked for it", async () => {
    const error = new Error("pin failed");
    const onError = vi.fn();
    const onConfirm = vi.fn().mockRejectedValue(error);

    render(onConfirm, onError);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "beds half pruned" } });
    fireEvent.click(screen.getByRole("button", { name: /pause pool/i }));

    await waitFor(() => expect(onError).toHaveBeenCalledWith(error));
  });

  it.each([
    "ReceiptWaitLimitError",
    "WalletAnswerAbandonedError",
  ])("closes, rather than offering Confirm again, after a %s: it may still land (PRD-1551)", async (name) => {
    const onClose = vi.fn();
    const onError = vi.fn();
    renderWithProviders(
      <AdminReasonDialog
        isOpen
        onClose={onClose}
        onConfirm={vi.fn().mockRejectedValue(Object.assign(new Error(name), { name }))}
        onError={onError}
        title="Pause the pool"
        description="Stops new commitments until you resume."
        confirmLabel="Pause Pool"
      />
    );
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "storm damage" } });
    fireEvent.click(screen.getByRole("button", { name: /pause pool/i }));

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onError).not.toHaveBeenCalled();
  });
});
