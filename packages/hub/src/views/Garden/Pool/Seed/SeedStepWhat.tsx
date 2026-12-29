import type { CommitmentComposerValues } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentComposerForm";
import {
  COMMITMENT_NOTE_MAX_LENGTH,
  COMMITMENT_TITLE_MAX_LENGTH,
} from "@green-goods/shared/modules/commitment-pooling/metadata";
import { Controller, type UseFormReturn } from "react-hook-form";
import { useIntl } from "react-intl";
import { AdminChoiceGroup } from "@/components/AdminChoiceGroup";
import { AdminSelect, AdminTextArea, AdminTextField } from "@/components/AdminTextField";
import { type SeedCycleOption, type SeedFieldError } from "./seedStepModel";

export interface SeedStepWhatProps {
  form: UseFormReturn<CommitmentComposerValues>;
  values: CommitmentComposerValues;
  /** Field ids are derived from the dialog's one useId, so labels stay unique. */
  noteId: string;
  busy: boolean;
  errorOf: SeedFieldError;
  cycleOptions: SeedCycleOption[];
}

/**
 * Step one: the season or campaign, the work type and direction, and the
 * words a member will read.
 */
export function SeedStepWhat({
  form,
  values,
  noteId,
  busy,
  errorOf,
  cycleOptions,
}: SeedStepWhatProps) {
  const { formatMessage } = useIntl();

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-start">
        <AdminSelect
          id={`${noteId}-cycle`}
          label={formatMessage({
            id: "hub.garden.pool.seed.contextQuestion",
            defaultMessage: "What does this promise tie to?",
          })}
          value={values.cycleId}
          onChange={(event) => form.setValue("cycleId", event.target.value, { shouldDirty: true })}
          disabled={busy}
          error={errorOf("cycleId")}
          reserveMessage
        >
          {cycleOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </AdminSelect>
        <Controller
          control={form.control}
          name="direction"
          render={({ field }) => (
            <fieldset className="space-y-1.5">
              <legend className="type-body font-medium text-text-strong">
                {formatMessage({
                  id: "hub.garden.pool.seed.direction",
                  defaultMessage: "What is the pool doing?",
                })}
              </legend>
              <AdminChoiceGroup
                ariaLabel={formatMessage({
                  id: "hub.garden.pool.seed.direction",
                  defaultMessage: "What is the pool doing?",
                })}
                value={field.value}
                onChange={field.onChange}
                columns="auto"
                optionClassName="sm:min-h-10"
                options={[
                  {
                    value: "OFFER",
                    disabled: busy,
                    label: formatMessage({
                      id: "hub.garden.pool.seed.direction.offer",
                      defaultMessage: "The pool offers",
                    }),
                  },
                  {
                    value: "REQUEST",
                    disabled: busy,
                    label: formatMessage({
                      id: "hub.garden.pool.seed.direction.request",
                      defaultMessage: "The pool asks",
                    }),
                  },
                ]}
              />
            </fieldset>
          )}
        />
      </div>
      <Controller
        control={form.control}
        name="kind"
        render={({ field }) => (
          <fieldset className="space-y-1.5">
            <legend className="type-body font-medium text-text-strong">
              {formatMessage({
                id: "hub.garden.pool.seed.workQuestion",
                defaultMessage: "What type of work is it?",
              })}
            </legend>
            <AdminChoiceGroup
              ariaLabel={formatMessage({
                id: "hub.garden.pool.seed.workQuestion",
                defaultMessage: "What type of work is it?",
              })}
              value={field.value}
              columns="auto"
              onChange={(kind) => {
                field.onChange(kind);
              }}
              options={[
                {
                  value: "SERVICE",
                  disabled: busy,
                  label: formatMessage({
                    id: "hub.garden.pool.seed.work.support",
                    defaultMessage: "Support",
                  }),
                  description: formatMessage({
                    id: "hub.garden.pool.seed.kind.serviceHint",
                    defaultMessage: "Proof of the support or service delivered",
                  }),
                },
                {
                  value: "GARDEN_WORK",
                  disabled: busy,
                  label: formatMessage({
                    id: "hub.garden.pool.seed.work.gardenWork",
                    defaultMessage: "Garden work",
                  }),
                  description: formatMessage({
                    id: "hub.garden.pool.seed.kind.gardenWorkHint",
                    defaultMessage: "Linked work approved by garden stewards",
                  }),
                },
              ]}
            />
          </fieldset>
        )}
      />
      <AdminTextField
        label={formatMessage({
          id: "hub.garden.pool.seed.titleField",
          defaultMessage: "Title",
        })}
        value={values.title}
        onChange={(event) =>
          form.setValue("title", event.target.value, {
            shouldDirty: true,
            shouldValidate: true,
          })
        }
        error={errorOf("title")}
        disabled={busy}
        required
        showCount
        inputProps={{ maxLength: COMMITMENT_TITLE_MAX_LENGTH }}
      />
      <AdminTextArea
        id={noteId}
        label={formatMessage({ id: "hub.garden.pool.seed.note", defaultMessage: "Note" })}
        value={values.note ?? ""}
        onChange={(event) => form.setValue("note", event.target.value, { shouldDirty: true })}
        error={errorOf("note")}
        rows={3}
        disabled={busy}
        showCount
        textareaProps={{ maxLength: COMMITMENT_NOTE_MAX_LENGTH }}
      />
    </div>
  );
}
