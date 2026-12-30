import { useWalletModalOpen } from "@green-goods/shared/hooks/auth/useWalletModalOpen";
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect } from "react";

const preventDefault = (event: Event) => event.preventDefault();

/**
 * Lets keyboard and screen-reader users reach Reown's wallet modal while a modal panel is open
 * beneath it.
 *
 * Reown's modal is a custom element on `document.body`, outside the panel, so the panel's focus
 * trap would pull focus straight back. Radix pauses a dialog's trap whenever a newer Radix focus
 * scope mounts, so while Reown is open this mounts an empty, hidden, non-modal dialog. It must come
 * from the same `@radix-ui/react-dialog` copy as the panel, which is why it lives in the client.
 */
export function WalletModalFocusRelease() {
  const walletModalOpen = useWalletModalOpen();
  if (!walletModalOpen) return null;
  return <OpenWalletModalRelease />;
}

function OpenWalletModalRelease() {
  useEffect(() => {
    const host = document.querySelector("w3m-modal");
    const focused = document.activeElement;
    const opener = focused instanceof HTMLElement && focused !== host ? focused : null;
    // A panel that opened after Reown's host existed hid it from assistive tech with the rest of
    // the page; show it while it is open and put the panel's isolation back after.
    const hidden = host?.getAttribute("aria-hidden") ?? null;
    if (hidden !== null) host?.removeAttribute("aria-hidden");
    return () => {
      if (hidden !== null && host?.isConnected) host.setAttribute("aria-hidden", hidden);
      // Closing Reown can leave focus on the body or in its closing host: return it to whatever
      // opened the wallet modal, as a closing dialog should.
      const active = document.activeElement;
      if (opener?.isConnected && (active === document.body || (host && active === host))) {
        opener.focus();
      }
    };
  }, []);

  return (
    <Dialog.Root open modal={false}>
      <Dialog.Portal>
        <Dialog.Content
          aria-hidden
          data-component="WalletModalFocusRelease"
          className="sr-only"
          onOpenAutoFocus={preventDefault}
          onCloseAutoFocus={preventDefault}
          onEscapeKeyDown={preventDefault}
          onInteractOutside={preventDefault}
        >
          <Dialog.Title />
          <Dialog.Description />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
