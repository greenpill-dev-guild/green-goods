import { Button } from "@green-goods/shared/components/Button";
import { Chip } from "@green-goods/shared/components/Chip";
import { Switch } from "@green-goods/shared/components/Form/ControlPrimitives";
import {
  normalizeNumberDetail,
  useWorkLocation,
  type WorkFormData,
} from "@green-goods/shared/hooks/work/useWorkForm";
import type { Action, WorkInput } from "@green-goods/shared/types/domain";
import { RiAddLine, RiCloseLine, RiFileFill, RiMapPinLine } from "@remixicon/react";
import React, { useCallback } from "react";
import {
  type Control,
  Controller,
  type Path,
  type UseFormRegister,
  type UseFormSetValue,
  useFieldArray,
} from "react-hook-form";
import { useIntl } from "react-intl";
import { FormInfo } from "@/components/Cards";
import { workInputLabel } from "@/components/Features/Work/workInputLabel";

import { FormInput, FormSelect, FormText } from "@/components/Inputs";

interface WorkDetailsProps {
  config?: Action["details"];
  inputs: WorkInput[];
  register: UseFormRegister<WorkFormData>;
  control: Control<WorkFormData>;
  setValue?: UseFormSetValue<WorkFormData>;
  /** The promise this work is for, after the heading (O9). */
  pinned?: React.ReactNode;
}

// Read from a text input: in an English browser a number input drops the comma, so "2,5" logs as 25.
const readQuickLogNumber = (value: unknown) =>
  normalizeNumberDetail(typeof value === "string" ? value.trim().replace(",", ".") : value);

interface WorkRepeaterInputProps {
  input: WorkInput;
  register: UseFormRegister<WorkFormData>;
  control: Control<WorkFormData>;
  addLabel: string;
  removeLabel: string;
}

const WorkRepeaterInput: React.FC<WorkRepeaterInputProps> = ({
  input,
  register,
  control,
  addLabel,
  removeLabel,
}) => {
  const { fields, append, remove } = useFieldArray({
    control,
    name: input.key as never,
  });
  const childInputs = input.repeaterFields ?? [];

  return (
    <fieldset className="flex flex-col gap-3 rounded-xl border border-stroke-sub-300 p-3">
      <legend className="px-1 text-sm font-medium text-text-strong-950">
        {input.title}
        {input.required && <span className="text-error-base ml-0.5">*</span>}
      </legend>
      {fields.map((row, index) => (
        <div key={row.id} className="flex flex-col gap-3 rounded-lg bg-bg-weak-50 p-3">
          {childInputs.map((child) => {
            const fieldName = `${input.key}.${index}.${child.key}` as Path<WorkFormData>;
            const options = child.type === "band" ? (child.bands ?? child.options) : child.options;

            if (child.type === "select" || child.type === "band") {
              return (
                <FormSelect
                  key={child.key}
                  name={fieldName}
                  label={workInputLabel(child)}
                  placeholder={child.placeholder}
                  options={options.map((option) => ({
                    label: child.optionLabels?.[option] ?? child.bandLabels?.[option] ?? option,
                    value: option,
                  }))}
                  control={control}
                  isMulti={false}
                  required={child.required}
                />
              );
            }

            if (child.type === "multi-select") {
              return (
                <FormSelect
                  key={child.key}
                  name={fieldName}
                  label={child.title}
                  placeholder={child.placeholder}
                  options={options.map((option) => ({
                    label: child.optionLabels?.[option] ?? option,
                    value: option,
                  }))}
                  control={control}
                  isMulti
                  required={child.required}
                />
              );
            }

            if (child.type === "textarea") {
              return (
                <FormText
                  key={child.key}
                  {...register(fieldName)}
                  id={fieldName}
                  label={child.title}
                  placeholder={child.placeholder}
                  required={child.required}
                  rows={3}
                />
              );
            }

            return (
              <FormInput
                key={child.key}
                {...register(
                  fieldName,
                  child.type === "number" ? { setValueAs: normalizeNumberDetail } : undefined
                )}
                id={fieldName}
                label={workInputLabel(child)}
                type={child.type === "number" ? "number" : "text"}
                inputMode={child.type === "number" ? "decimal" : undefined}
                placeholder={child.placeholder}
                required={child.required}
              />
            );
          })}
          <Button
            type="button"
            emphasis="secondary"
            onClick={() => remove(index)}
            leadingIcon={<RiCloseLine className="h-4 w-4" aria-hidden="true" />}
            className="self-start"
          >
            {removeLabel}
          </Button>
        </div>
      ))}
      <Button
        type="button"
        emphasis="secondary"
        onClick={() => append({} as never)}
        leadingIcon={<RiAddLine className="h-4 w-4" aria-hidden="true" />}
      >
        {addLabel}
      </Button>
    </fieldset>
  );
};

export const WorkDetails: React.FC<WorkDetailsProps> = ({
  config,
  register,
  control,
  inputs,
  setValue,
  pinned,
}) => {
  const intl = useIntl();
  const { locationEnabled, locationStatus, handleLocationToggle } = useWorkLocation(
    control,
    setValue
  );

  const detailsTitle =
    config?.title ??
    intl.formatMessage({
      id: "app.garden.details.title",
      description: "Enter Details",
    });
  const detailsDescription =
    config?.description ??
    intl.formatMessage({
      id: "app.garden.submit.tab.details.instruction",
      defaultMessage: "Provide detailed information and feedback",
    });
  const feedbackPlaceholder =
    config?.feedbackPlaceholder ??
    intl.formatMessage({
      id: "app.garden.details.feedbackPlaceholder",
      defaultMessage: "Provide feedback or any observations",
    });
  const locationMessages = {
    idle: intl.formatMessage({
      id: "app.garden.details.locationHint",
      defaultMessage:
        "Share approximate location (about 100 m). It will be published with this work.",
    }),
    loading: intl.formatMessage({
      id: "app.garden.details.locationHint",
      defaultMessage:
        "Share approximate location (about 100 m). It will be published with this work.",
    }),
    success: intl.formatMessage({
      id: "app.garden.details.locationCaptured",
      defaultMessage: "Location captured",
    }),
    denied: intl.formatMessage({
      id: "app.garden.details.locationDenied",
      defaultMessage: "Location access denied",
    }),
  } satisfies Record<typeof locationStatus, string>;

  const handleTextareaFocus = useCallback((event: React.FocusEvent<HTMLTextAreaElement>) => {
    const target = event.currentTarget;
    requestAnimationFrame(() => {
      target.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
    });
  }, []);

  const quickLog = config?.quickLog === true;

  const timeSpentField = (
    <FormInput
      {...register("timeSpentMinutes")}
      id="timeSpentMinutes"
      label={intl.formatMessage({
        id: "app.garden.details.timeSpent",
        defaultMessage: "Time Spent (hours)",
      })}
      type="number"
      inputMode="decimal"
      step="0.5"
      min="0"
      placeholder={intl.formatMessage({
        id: "app.garden.details.timeSpentPlaceholder",
        defaultMessage: "e.g., 1.5 for 1h 30m",
      })}
    />
  );

  const locationAndNotes = (
    <>
      {/* Share location toggle (decision #27: optional, user-triggered, privacy-first) */}
      <div
        className={`my-2 flex items-start justify-between gap-3 rounded-xl border border-stroke-sub-300 p-3 ${
          quickLog ? "bg-bg-white-0" : "bg-bg-weak-50"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <RiMapPinLine className="h-5 w-5 shrink-0 text-text-sub-600" />
          <div className="min-w-0 flex-1">
            <span id="share-location-label" className="text-sm font-medium text-text-strong-950">
              {intl.formatMessage({
                id: "app.garden.details.shareLocation",
                defaultMessage: "Share Location",
              })}
            </span>
            <div className="grid text-xs text-text-soft-400" aria-live="polite">
              {Object.entries(locationMessages).map(([status, message]) => {
                const isCurrent = status === locationStatus;
                return (
                  <p
                    key={status}
                    aria-hidden={!isCurrent}
                    style={{
                      gridArea: "1 / 1",
                      overflowWrap: "anywhere",
                      visibility: isCurrent ? "visible" : "hidden",
                    }}
                  >
                    {message}
                  </p>
                );
              })}
            </div>
          </div>
        </div>
        <Switch
          checked={locationEnabled}
          aria-busy={locationStatus === "loading" || undefined}
          aria-labelledby="share-location-label"
          onClick={handleLocationToggle}
          disabled={locationStatus === "loading"}
          className="self-center"
        />
      </div>

      <FormText
        {...register("feedback")}
        id="feedback"
        label={intl.formatMessage({
          id: "app.garden.details.feedback",
          defaultMessage: "Notes",
        })}
        rows={quickLog ? 3 : 4}
        placeholder={feedbackPlaceholder}
        onFocus={handleTextareaFocus}
      />
    </>
  );

  return (
    // Fields sit 8px apart; each one already reserves two lines for its hint or error below.
    <div className="flex flex-col gap-2">
      <FormInfo title={detailsTitle} info={detailsDescription} Icon={RiFileFill} className="mb-2" />
      {pinned}

      {/* Standard actions show Time Spent first; quick-log actions move optional fields below the primary input. */}
      {!quickLog ? timeSpentField : null}

      {inputs.map((input) => {
        if (!input) return null;

        const {
          placeholder = "",
          options = [],
          optionLabels,
          bands,
          bandLabels,
          required = false,
          title = "",
          key,
          type,
          unit,
        } = input;

        const selectOptions = Array.isArray(options) ? options : [];
        const readNumber = quickLog ? readQuickLogNumber : normalizeNumberDetail;
        const registerOptions = type === "number" ? { setValueAs: readNumber } : undefined;

        // Cast key to Path for dynamic form fields
        const fieldKey = key as Path<WorkFormData>;

        if (type === "number") {
          return (
            <FormInput
              key={key}
              {...register(fieldKey, registerOptions)}
              id={key}
              label={workInputLabel({ title, unit })}
              type={quickLog ? "text" : "number"}
              placeholder={placeholder}
              required={required}
              inputMode="decimal"
              step={quickLog ? undefined : "any"}
            />
          );
        }
        if (type === "select") {
          return (
            <FormSelect
              key={key}
              name={fieldKey}
              label={title}
              placeholder={placeholder}
              options={selectOptions.map((option) => ({
                label: optionLabels?.[option] ?? option,
                value: option,
              }))}
              control={control}
              isMulti={false}
              required={required}
            />
          );
        }
        if (type === "band") {
          // Band fields use a select with predefined ranges
          const bandOptions = bands || selectOptions;
          return (
            <FormSelect
              key={key}
              name={fieldKey}
              label={title}
              placeholder={
                placeholder ||
                intl.formatMessage({
                  id: "app.garden.details.selectRange",
                  defaultMessage: "Select Date Range",
                })
              }
              options={bandOptions.map((band) => ({
                label: bandLabels?.[band] ?? band,
                value: band,
              }))}
              control={control}
              isMulti={false}
              required={required}
            />
          );
        }
        if (type === "multi-select") {
          return (
            <Controller
              key={key}
              name={fieldKey}
              control={control}
              defaultValue={[]}
              render={({ field }) => {
                const selected = Array.isArray(field.value)
                  ? field.value.filter((value): value is string => typeof value === "string")
                  : [];
                return (
                  <fieldset className="flex flex-col gap-1.5">
                    <legend className="text-sm font-medium text-text-strong-950">
                      {title}
                      {required && <span className="text-error-base ml-0.5">*</span>}
                    </legend>
                    <div className="flex flex-wrap gap-1.5">
                      {selectOptions.map((option) => {
                        const isSelected = selected.includes(option);
                        const label = optionLabels?.[option] ?? option;
                        return (
                          <Chip
                            key={option}
                            selected={isSelected}
                            onClick={() =>
                              field.onChange(
                                isSelected
                                  ? selected.filter((value) => value !== option)
                                  : [...selected, option]
                              )
                            }
                          >
                            {label}
                          </Chip>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              }}
            />
          );
        }
        if (type === "repeater") {
          return (
            <WorkRepeaterInput
              key={key}
              input={input}
              register={register}
              control={control}
              addLabel={intl.formatMessage({ id: "app.common.add", defaultMessage: "Add" })}
              removeLabel={intl.formatMessage({
                id: "app.common.remove",
                defaultMessage: "Remove",
              })}
            />
          );
        }
        if (type === "text") {
          return (
            <FormInput
              key={key}
              {...register(fieldKey, registerOptions)}
              id={key}
              label={title}
              placeholder={placeholder}
              required={required}
            />
          );
        }
        if (type === "textarea") {
          return (
            <FormText
              key={key}
              {...register(fieldKey, registerOptions)}
              id={key}
              label={title}
              rows={3}
              placeholder={placeholder}
              required={required}
              onFocus={handleTextareaFocus}
            />
          );
        }
        return null;
      })}

      {quickLog ? (
        <details className="mt-1 rounded-xl border border-stroke-sub-300 bg-bg-weak-50 px-3">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-text-sub-600 select-none">
            {intl.formatMessage({
              id: "app.garden.details.moreOptional",
              defaultMessage: "More details (optional)",
            })}
          </summary>
          <div className="mt-1 flex flex-col gap-2 pb-2">
            {timeSpentField}
            {locationAndNotes}
          </div>
        </details>
      ) : (
        locationAndNotes
      )}
    </div>
  );
};
