import { Button } from "@green-goods/shared/components/Button";
import { IconButton } from "@green-goods/shared/components/IconButton";
import { useDocumentScrollLock } from "@green-goods/shared/hooks/ui/useDocumentScrollLock";
import * as Dialog from "@radix-ui/react-dialog";
import type { InstallGuidance } from "@green-goods/shared/hooks/app/useInstallGuidance";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { useCopyToClipboard } from "@green-goods/shared/hooks/utils/useCopyToClipboard";
import { RiCloseLine, RiFileCopyLine } from "@remixicon/react";
import { QRCodeSVG } from "qrcode.react";
import { type MouseEventHandler, useState } from "react";
import { type MessageDescriptor, useIntl } from "react-intl";

export type PublicInstallDialogMode = "desktopQr" | "mobileSteps" | "braveInstall";

interface ModeCopy {
  title: MessageDescriptor;
  description: MessageDescriptor;
}

const MODE_COPY: Record<PublicInstallDialogMode, ModeCopy> = {
  desktopQr: {
    title: { id: "public.installDialog.title", defaultMessage: "Bring Green Goods into the field" },
    description: {
      id: "public.installDialog.description",
      defaultMessage: "Scan the code with your phone, then install the app from Safari or Chrome.",
    },
  },
  mobileSteps: {
    title: {
      id: "public.installDialog.mobileTitle",
      defaultMessage: "Install Green Goods on this phone",
    },
    description: {
      id: "public.installDialog.mobileDescription",
      defaultMessage:
        "Use your browser's install controls. If this browser cannot install apps, open this page in Safari or Chrome first.",
    },
  },
  braveInstall: {
    title: {
      id: "public.installDialog.braveInstallTitle",
      defaultMessage: "Install Green Goods in Chrome",
    },
    description: {
      id: "public.installDialog.braveInstallBody",
      defaultMessage:
        "Brave saves Green Goods as a home-screen shortcut instead of installing the full app. Open this page in Chrome, then tap Install to add the full app.",
    },
  },
};

export interface PublicInstallDialogProps {
  open: boolean;
  mode: PublicInstallDialogMode;
  launchUrl: string;
  /** Android intent URL that reopens the page in Chrome; used by `braveInstall`. */
  chromeUrl?: string | null;
  guidance: InstallGuidance;
  onOpenChange: (open: boolean) => void;
  onPrimaryAction?: MouseEventHandler<HTMLButtonElement>;
  /**
   * Runs as the sheet hands focus back. The sheet has no Radix trigger, so whoever opens it
   * places focus here; left alone, focus falls to the page body.
   */
  onCloseAutoFocus?: (event: Event) => void;
}

function cleanInstructionText(value: string): string {
  return value.replace(/\*\*/g, "");
}

function hasMobilePrimaryAction(guidance: InstallGuidance): boolean {
  return (
    guidance.primaryAction.type === "open-in-browser" || guidance.primaryAction.type === "copy-url"
  );
}

// Radix keeps Content mounted through its exit animation. Match that lifetime.
function InstallDialogScrollLock() {
  useDocumentScrollLock(true);
  return null;
}

export function PublicInstallDialog({
  open,
  mode,
  launchUrl,
  chromeUrl,
  guidance,
  onOpenChange,
  onPrimaryAction,
  onCloseAutoFocus,
}: PublicInstallDialogProps) {
  const { formatMessage } = useIntl();
  // The desktop sheet also hands the link over by copy, for a phone that can't scan (PUB-049).
  const [copyFailed, setCopyFailed] = useState(false);
  const {
    copied,
    copy: copyLink,
    reset: resetCopied,
  } = useCopyToClipboard({ onError: () => setCopyFailed(true) });
  const isDesktopQr = mode === "desktopQr";
  const isBraveInstall = mode === "braveInstall";
  const copy = MODE_COPY[mode];
  const manualSteps = guidance.manualInstructions ?? [];
  const showMobilePrimaryAction =
    !isDesktopQr && !isBraveInstall && hasMobilePrimaryAction(guidance);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="public-install-overlay fixed inset-0 z-overlay bg-static-black/45" />
        <Dialog.Content
          className={cn(
            "public-install-sheet fixed z-modal max-h-[calc(100vh-2rem)] w-full max-w-none overflow-hidden border border-stroke-soft-200 bg-bg-weak-50 text-text-strong-950 shadow-[var(--shadow-editorial-panel)] focus:outline-none",
            "bottom-0 left-1/2 -translate-x-1/2 sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2",
            isDesktopQr ? "sm:max-w-[44rem]" : "sm:max-w-lg"
          )}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <InstallDialogScrollLock />
          <div className="flex max-h-[calc(100vh-2rem)] flex-col overflow-y-auto p-5 sm:p-7">
            <header className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <Dialog.Title className="font-serif text-2xl font-normal leading-[1.08] tracking-[-0.018em] text-text-strong-950 md:text-3xl">
                  {formatMessage(copy.title)}
                </Dialog.Title>
                <Dialog.Description className="mt-3 max-w-prose text-base leading-[1.6] text-text-sub-600">
                  {formatMessage(copy.description)}
                </Dialog.Description>
              </div>

              <Dialog.Close asChild>
                <IconButton
                  emphasis="secondary"
                  aria-label={formatMessage({
                    id: "app.common.close",
                    defaultMessage: "Close",
                  })}
                  icon={<RiCloseLine aria-hidden="true" />}
                />
              </Dialog.Close>
            </header>

            {isDesktopQr ? (
              <div className="mt-7 grid gap-6 sm:grid-cols-[13.5rem_1fr] sm:items-start">
                <div className="mx-auto flex w-full max-w-[13.5rem] flex-col gap-3 sm:mx-0">
                  <figure className="border border-stroke-soft-200 bg-static-white p-4 text-static-black shadow-[var(--shadow-editorial-card)]">
                    <QRCodeSVG
                      value={launchUrl}
                      size={192}
                      marginSize={4}
                      bgColor="var(--color-static-white)"
                      fgColor="var(--color-static-black)"
                      className="h-auto w-full"
                      role="img"
                      aria-label={formatMessage({
                        id: "public.installDialog.qrLabel",
                        defaultMessage: "QR code for the Green Goods app",
                      })}
                    />
                    <figcaption className="mt-3 text-center text-[13px] leading-snug text-text-sub-600">
                      {formatMessage({
                        id: "public.installDialog.qrCaption",
                        defaultMessage: "Scan with your phone camera",
                      })}
                    </figcaption>
                  </figure>
                  {/* The link, for a phone that can't scan (PUB-049): the address as a
                      field with Copy at its end, under the code it stands in for. */}
                  <div className="flex min-h-11 items-center justify-between gap-1 border border-stroke-soft-200 bg-bg-white-0 pl-3.5 pr-0.5">
                    <span
                      className="min-w-0 truncate font-mono text-[13px] text-text-strong-950"
                      title={launchUrl}
                    >
                      {launchUrl.replace(/^https?:\/\//, "")}
                    </span>
                    <Button
                      type="button"
                      emphasis="tertiary"
                      size="sm"
                      className="shrink-0"
                      leadingIcon={<RiFileCopyLine aria-hidden="true" />}
                      aria-label={formatMessage({
                        id: "public.installDialog.copyLink",
                        defaultMessage: "Copy Link",
                      })}
                      onClick={() => {
                        // A new attempt starts clean, so an earlier success cannot mask a failure.
                        setCopyFailed(false);
                        resetCopied();
                        void copyLink(launchUrl);
                      }}
                    >
                      {formatMessage({ id: "app.common.copy", defaultMessage: "Copy" })}
                    </Button>
                  </div>
                  <p
                    role="status"
                    className="min-h-[1lh] text-center text-[13px] leading-snug text-text-sub-600"
                  >
                    {copied
                      ? formatMessage({
                          id: "public.installDialog.linkCopied",
                          defaultMessage: "Link copied",
                        })
                      : copyFailed
                        ? formatMessage({
                            id: "public.installDialog.copyFailed",
                            defaultMessage: "Couldn’t copy. Try again",
                          })
                        : null}
                  </p>
                </div>

                <div className="space-y-5">
                  <p className="font-serif text-lg leading-snug tracking-[-0.006em] text-text-strong-950">
                    {formatMessage({
                      id: "public.installDialog.message",
                      defaultMessage:
                        "Green Goods works best close to the garden: quick records, field photos, and offline-friendly work logs from your phone.",
                    })}
                  </p>

                  <ol className="space-y-3 text-base leading-normal text-text-strong-950">
                    {[
                      [
                        "public.installDialog.step1Label",
                        "Step 1",
                        "public.installDialog.step1",
                        "Scan the QR code with your phone camera.",
                      ],
                      [
                        "public.installDialog.step2Label",
                        "Step 2",
                        "public.installDialog.step2",
                        "Open the site in Safari on iPhone or Chrome on Android.",
                      ],
                      [
                        "public.installDialog.step3Label",
                        "Step 3",
                        "public.installDialog.step3",
                        "Use Share, then Add to Home Screen on iPhone, or the browser menu, then Install app on Android.",
                      ],
                    ].map(([labelId, labelDefault, stepId, stepDefault]) => (
                      <li
                        key={stepId}
                        className="border-t border-stroke-soft-200 pt-3 first:border-t-0 first:pt-0"
                      >
                        <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.16em] text-primary-dark">
                          {formatMessage({ id: labelId, defaultMessage: labelDefault })}
                        </span>
                        <p className="mt-1">
                          {formatMessage({ id: stepId, defaultMessage: stepDefault })}
                        </p>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            ) : isBraveInstall ? (
              chromeUrl ? (
                <div className="mt-6">
                  <Button asChild className="w-full sm:w-fit">
                    <a href={chromeUrl}>
                      {formatMessage({
                        id: "public.installDialog.braveInstallAction",
                        defaultMessage: "Open in Chrome",
                      })}
                    </a>
                  </Button>
                </div>
              ) : null
            ) : (
              <div className="mt-6 space-y-5">
                {guidance.browserSwitchReason ? (
                  <p className="border border-stroke-soft-200 bg-bg-white-0 p-4 text-sm leading-relaxed text-text-sub-600">
                    {guidance.browserSwitchReason}
                  </p>
                ) : null}

                {manualSteps.length > 0 ? (
                  <ol className="space-y-3">
                    {manualSteps.map((step) => (
                      <li
                        key={step.stepNumber}
                        className="flex gap-3 border border-stroke-soft-200 bg-bg-white-0 p-4"
                      >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-action text-xs font-semibold text-primary-action-foreground">
                          {step.stepNumber}
                        </span>
                        <div>
                          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.16em] text-primary-dark">
                            {formatMessage(
                              {
                                id: "public.installDialog.stepNumber",
                                defaultMessage: "Step {number}",
                              },
                              { number: step.stepNumber }
                            )}
                          </p>
                          <p className="mt-1 text-base leading-normal text-text-strong-950">
                            {cleanInstructionText(step.description)}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-sm leading-relaxed text-text-sub-600">
                    {formatMessage({
                      id: "public.installDialog.mobileFallback",
                      defaultMessage:
                        "Open this page in your phone's recommended browser, then use the browser menu to add Green Goods to your home screen.",
                    })}
                  </p>
                )}

                {showMobilePrimaryAction && onPrimaryAction ? (
                  <Button
                    type="button"
                    onClick={onPrimaryAction}
                    data-install-action={guidance.primaryAction.type}
                    className="w-full sm:w-fit"
                  >
                    {guidance.primaryAction.label}
                  </Button>
                ) : manualSteps.length === 0 ? (
                  <Button asChild className="w-full sm:w-fit">
                    <a href={launchUrl} target="_blank" rel="noreferrer noopener">
                      {formatMessage({
                        id: "public.installDialog.openInBrowser",
                        defaultMessage: "Open Green Goods",
                      })}
                    </a>
                  </Button>
                ) : null}
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
