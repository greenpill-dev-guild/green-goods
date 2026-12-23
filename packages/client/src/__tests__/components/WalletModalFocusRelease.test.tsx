// TEST-QUALITY: allow-small-test-file - no other file covers the focus release; its one subject is
// the panel with the wallet modal closed and then opened over it, which these two cases cover.
/**
 * Reown's wallet modal lives on document.body, outside the funding panels' modal Radix dialog.
 * While it is open, the panel's focus trap must let focus stay on it, and take focus back after.
 */
import { act, render, screen } from "@testing-library/react";
import * as Dialog from "@radix-ui/react-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WalletModalFocusRelease } from "@/components/Public/WalletModalFocusRelease";

const walletModal = vi.hoisted(() => ({ open: false }));
vi.mock("@green-goods/shared/hooks/auth/useWalletModalOpen", () => ({
  useWalletModalOpen: () => walletModal.open,
}));

function Panel() {
  return (
    <>
      <button type="button">Reown wallet</button>
      <Dialog.Root open>
        <WalletModalFocusRelease />
        <Dialog.Portal>
          <Dialog.Content aria-describedby={undefined}>
            <Dialog.Title>Fund</Dialog.Title>
            <button type="button">Connect Wallet</button>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

describe("WalletModalFocusRelease", () => {
  beforeEach(() => {
    walletModal.open = false;
  });

  it("keeps focus inside the panel while the wallet modal is closed", async () => {
    render(<Panel />);
    const outside = screen.getByText("Reown wallet");
    await act(async () => outside.focus());
    expect(document.activeElement).not.toBe(outside);
  });

  it("lets focus and assistive tech reach the wallet modal, then returns focus to its opener", async () => {
    // Reown's host exists before the panel opens, so the panel hides it with the rest of the page.
    const host = document.createElement("w3m-modal");
    document.body.append(host);
    const { rerender } = render(<Panel />);
    expect(host.getAttribute("aria-hidden")).toBe("true");
    const opener = screen.getByText("Connect Wallet");
    await act(async () => opener.focus());

    walletModal.open = true;
    rerender(<Panel />);
    expect(host.hasAttribute("aria-hidden")).toBe(false);
    const outside = screen.getByText("Reown wallet");
    await act(async () => outside.focus());
    expect(document.activeElement).toBe(outside);

    // Closing Reown drops focus to the body.
    await act(async () => outside.blur());
    walletModal.open = false;
    rerender(<Panel />);
    expect(host.getAttribute("aria-hidden")).toBe("true");
    expect(document.activeElement).toBe(opener);
    host.remove();
  });
});
