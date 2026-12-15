import { useWalletModalOpen } from "@green-goods/shared/hooks/auth/useWalletModalOpen";
import * as Dialog from "@radix-ui/react-dialog";

const preventDefault = (event: Event) => event.preventDefault();

/**
 * Lets keyboard focus reach Reown's wallet modal while a modal panel is open beneath it.
 *
 * Reown's modal is a custom element on `document.body`, outside the panel, so the panel's focus
 * trap would pull focus straight back. Radix pauses a dialog's trap whenever a newer Radix focus
 * scope mounts, so while Reown is open this mounts an empty, hidden, non-modal dialog. It must come
 * from the same `@radix-ui/react-dialog` copy as the panel, which is why it lives in the client.
 */
export function WalletModalFocusRelease() {
  const walletModalOpen = useWalletModalOpen();
  if (!walletModalOpen) return null;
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
