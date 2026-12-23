import { Alert } from "@green-goods/shared/components/Alert";
import { useDirtyClose } from "@green-goods/shared/hooks/admin-ui/useDirtyClose";
import {
  type ListingStep,
  useCreateListing,
} from "@green-goods/shared/hooks/hypercerts/useCreateListing";
import { logger } from "@green-goods/shared/modules/app/logger";
import type { Address } from "@green-goods/shared/types/domain";
import { type CreateListingParams, LISTING_DEFAULTS } from "@green-goods/shared/types/hypercerts";
import { wasAskedToReconnect } from "@green-goods/shared/utils/errors/tx-error-classifier";
import { RiCheckLine, RiExchangeDollarLine, RiLoader4Line } from "@remixicon/react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useIntl } from "react-intl";
import { parseEther, zeroAddress } from "viem";
import { AdminCheckbox } from "../AdminCheckbox";
import { AdminConfirmDialog, AdminDialog } from "../AdminDialog";
import { AdminSelect, AdminTextField } from "../AdminTextField";
import { DiscardChangesDialog } from "../DiscardChangesDialog";

interface CreateListingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  gardenAddress: Address;
  hypercertId: bigint;
  fractionId: bigint;
}

interface ListingFormValues {
  currency: string;
  pricePerUnit: string;
  minUnits: string;
  maxUnits: string;
  minUnitsToKeep: string;
  durationDays: number;
  sellLeftover: boolean;
}

const DURATION_VALUES = [30, 60, 90, 180] as const;

const STEP_LABEL_KEYS: Record<ListingStep, { id: string; defaultMessage: string } | null> = {
  idle: null,
  building: { id: "app.listing.stepBuilding", defaultMessage: "Building order..." },
  signing: { id: "app.listing.stepSigning", defaultMessage: "Waiting for signature..." },
  registering: { id: "app.listing.stepRegistering", defaultMessage: "Registering the listing…" },
  confirming: { id: "app.listing.stepConfirming", defaultMessage: "Confirming transaction..." },
  pending: { id: "app.account.transactionSubmitted", defaultMessage: "Transaction submitted" },
  done: { id: "app.listing.stepDone", defaultMessage: "Listing created!" },
  error: { id: "app.listing.stepError", defaultMessage: "Failed to create listing" },
};

/**
 * Dialog for creating a marketplace listing for a hypercert.
 * Two steps: configure pricing -> sign & submit.
 */
export function CreateListingDialog({
  open,
  onOpenChange,
  gardenAddress,
  hypercertId,
  fractionId,
}: CreateListingDialogProps) {
  const { formatMessage } = useIntl();
  const {
    createListing,
    step,
    isCreating,
    error,
    reset,
    checkConfirmation,
    isCheckingConfirmation,
    confirmWalletCancellation,
  } = useCreateListing(gardenAddress, hypercertId);
  const [phase, setPhase] = useState<"configure" | "progress">("configure");
  const [submissionError, setSubmissionError] = useState<Error | null>(null);
  const [reviewCancellation, setReviewCancellation] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const configuring = phase === "configure" && step === "idle";
  const busy = isCreating && step !== "pending";

  const {
    register,
    handleSubmit,
    formState: { errors: formErrors, isDirty },
  } = useForm<ListingFormValues>({
    defaultValues: {
      currency: zeroAddress, // Native/WETH
      pricePerUnit: "0.00001",
      minUnits: "1",
      maxUnits: "",
      minUnitsToKeep: "0",
      durationDays: LISTING_DEFAULTS.durationDays,
      sellLeftover: LISTING_DEFAULTS.sellLeftover,
    },
  });

  const onSubmit = async (values: ListingFormValues) => {
    setSubmissionError(null);
    setPhase("progress");

    const params: CreateListingParams = {
      hypercertId,
      fractionId,
      currency: values.currency as Address,
      pricePerUnit: parseEther(values.pricePerUnit),
      minUnitAmount: BigInt(values.minUnits || "1"),
      maxUnitAmount: values.maxUnits ? BigInt(values.maxUnits) : LISTING_DEFAULTS.maxUnitAmount,
      minUnitsToKeep: BigInt(values.minUnitsToKeep || "0"),
      sellLeftover: values.sellLeftover,
      durationDays: values.durationDays,
    };

    try {
      await createListing(params);
    } catch (error) {
      if (wasAskedToReconnect(error)) {
        setPhase("configure");
        return;
      }
      logger.error("Failed to create listing", { error });
      setSubmissionError(
        error instanceof Error
          ? error
          : new Error(
              formatMessage({
                id: "app.listing.stepError",
                defaultMessage: "Failed to create listing",
              })
            )
      );
    }
  };

  const handleClose = () => {
    if (!busy && !isClearing) {
      setPhase("configure");
      setSubmissionError(null);
      if (step !== "pending") reset();
      onOpenChange(false);
    }
  };

  // Confirm-before-discard: pricing edits are unsaved steward input until the
  // order is signed. Only the configure phase guards — once submission starts,
  // preventClose owns the close and a finished/failed run has nothing to lose.
  const dirtyClose = useDirtyClose({
    isDirty: configuring && isDirty,
    onClose: handleClose,
  });

  const sellLeftoverRegistration = register("sellLeftover");
  const visibleError = error ?? submissionError;
  const isErrorState = step === "error" || visibleError !== null;
  const formId = "admin-create-listing-form";

  return (
    <>
      <AdminDialog
        open={open}
        onOpenChange={dirtyClose.onOpenChange}
        size="medium"
        // Workspace tone — mounted from the garden hypercert inspector.
        tone="garden"
        title={formatMessage({ id: "app.listing.title", defaultMessage: "List for Yield" })}
        icon={RiExchangeDollarLine}
        preventClose={busy || isClearing}
        hideCloseButton={busy || isClearing}
        actions={
          configuring
            ? {
                primary: {
                  label: formatMessage({
                    id: "app.listing.signAndList",
                    defaultMessage: "Sign & List",
                  }),
                  type: "submit",
                  form: formId,
                },
                secondary: {
                  label: formatMessage({ id: "app.common.cancel", defaultMessage: "Cancel" }),
                  onClick: handleClose,
                },
              }
            : {
                // A listing still waiting on its wallet checks again; one that failed starts over.
                primary:
                  step === "pending"
                    ? {
                        label: formatMessage({ id: "app.account.checkConfirmation" }),
                        disabled: isCheckingConfirmation || isClearing,
                        onClick: () => void checkConfirmation(),
                      }
                    : isErrorState
                      ? {
                          label: formatMessage({
                            id: "app.common.tryAgain",
                            defaultMessage: "Try Again",
                          }),
                          onClick: () => {
                            setSubmissionError(null);
                            reset();
                            setPhase("configure");
                          },
                        }
                      : undefined,
                secondary:
                  step === "done" || step === "pending" || isErrorState
                    ? {
                        label:
                          step === "done"
                            ? formatMessage({ id: "app.common.done", defaultMessage: "Done" })
                            : formatMessage({ id: "app.common.close", defaultMessage: "Close" }),
                        onClick: handleClose,
                      }
                    : undefined,
                tertiary:
                  step === "pending"
                    ? {
                        label: formatMessage({ id: "app.account.reviewCancellation" }),
                        disabled: isCheckingConfirmation || isClearing,
                        onClick: () => setReviewCancellation(true),
                      }
                    : undefined,
              }
        }
      >
        {configuring ? (
          <form id={formId} onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {/* Price per unit */}
            <AdminTextField
              id="listing-price-per-unit"
              label={formatMessage({
                id: "app.listing.pricePerUnit",
                defaultMessage: "Price per unit (ETH)",
              })}
              error={formErrors.pricePerUnit?.message}
              reserveMessage
              placeholder="0.00001"
              {...register("pricePerUnit", {
                required: formatMessage({
                  id: "app.listing.priceRequired",
                  defaultMessage: "Price is required",
                }),
              })}
            />

            {/* Min / Max units row */}
            <div className="grid grid-cols-2 gap-3">
              <AdminTextField
                id="listing-min-units"
                label={formatMessage({ id: "app.listing.minUnits", defaultMessage: "Min units" })}
                placeholder="1"
                {...register("minUnits")}
              />
              <AdminTextField
                id="listing-max-units"
                label={formatMessage({ id: "app.listing.maxUnits", defaultMessage: "Max units" })}
                placeholder={formatMessage({
                  id: "app.listing.maxUnitsPlaceholder",
                  defaultMessage: "Unlimited",
                })}
                {...register("maxUnits")}
              />
            </div>

            {/* Duration */}
            <AdminSelect
              id="listing-duration"
              label={formatMessage({ id: "app.listing.duration", defaultMessage: "Duration" })}
              {...register("durationDays", { valueAsNumber: true })}
            >
              {DURATION_VALUES.map((days) => (
                <option key={days} value={days}>
                  {formatMessage(
                    { id: "app.listing.durationDays", defaultMessage: "{days} days" },
                    { days }
                  )}
                </option>
              ))}
            </AdminSelect>

            {/* Sell leftover toggle */}
            <AdminCheckbox
              ref={sellLeftoverRegistration.ref}
              name={sellLeftoverRegistration.name}
              onChange={sellLeftoverRegistration.onChange}
              label={formatMessage({
                id: "app.listing.sellLeftover",
                defaultMessage: "Sell leftover fraction",
              })}
              className="[&>span:nth-child(2)>span]:type-body [&>span:nth-child(2)>span]:text-text-sub"
            />
          </form>
        ) : (
          <div className="space-y-4">
            <ListingProgress step={step} />

            {step === "pending" && (
              <Alert variant="warning">
                {formatMessage({ id: "app.account.transactionPending" })}
              </Alert>
            )}
            {visibleError && <Alert variant="error">{visibleError.message}</Alert>}

            {step === "done" && (
              <Alert variant="success">
                {formatMessage({
                  id: "app.listing.createdSuccessfully",
                  defaultMessage: "Listing created successfully!",
                })}
              </Alert>
            )}
          </div>
        )}
      </AdminDialog>
      <AdminConfirmDialog
        isOpen={reviewCancellation}
        onClose={() => setReviewCancellation(false)}
        tone="garden"
        title={formatMessage({ id: "app.account.confirmCancellationTitle" })}
        description={formatMessage({ id: "app.account.confirmCancellationDescription" })}
        confirmLabel={formatMessage({ id: "app.account.confirmCancellation" })}
        variant="warning"
        isLoading={isClearing}
        onConfirm={async () => {
          setIsClearing(true);
          try {
            await confirmWalletCancellation(true);
            setReviewCancellation(false);
            setPhase("configure");
          } catch {
            setSubmissionError(
              new Error(formatMessage({ id: "app.account.pendingRecoveryUnavailable" }))
            );
          } finally {
            setIsClearing(false);
          }
        }}
      />
      <DiscardChangesDialog
        open={dirtyClose.confirmOpen}
        onKeepEditing={dirtyClose.cancelClose}
        onDiscard={dirtyClose.confirmClose}
        tone="garden"
      />
    </>
  );
}

const PROGRESS_STEPS: ListingStep[] = ["building", "signing", "registering", "confirming"];

function ListingProgress({ step }: { step: ListingStep }) {
  const { formatMessage } = useIntl();
  return (
    <div className="space-y-3">
      {PROGRESS_STEPS.map((s) => {
        const isActive = s === step || (step === "pending" && s === "confirming");
        const isDone =
          PROGRESS_STEPS.indexOf(s) <
            PROGRESS_STEPS.indexOf(step === "pending" ? "confirming" : step) || step === "done";

        const labelKey = STEP_LABEL_KEYS[s];
        const label = labelKey ? formatMessage(labelKey) : "";

        return (
          <div key={s} className="flex items-center gap-3">
            <div className="flex h-6 w-6 items-center justify-center">
              {isDone ? (
                <div className="flex h-5 w-5 items-center justify-center rounded-full bg-success-base">
                  <RiCheckLine className="h-3 w-3 text-white" />
                </div>
              ) : isActive ? (
                <RiLoader4Line className="h-5 w-5 animate-spin text-primary-on-surface" />
              ) : (
                <div className="h-2.5 w-2.5 rounded-full bg-stroke-soft" />
              )}
            </div>
            <span
              className={`type-body ${
                isDone
                  ? "text-text-soft"
                  : isActive
                    ? "font-medium text-text-strong"
                    : "text-text-disabled"
              }`}
            >
              {label}
            </span>
          </div>
        );
      })}
    </div>
  );
}
