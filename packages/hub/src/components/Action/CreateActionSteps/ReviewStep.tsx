import type { CreateActionFormData } from "@green-goods/shared/hooks/action/useActionForm";
import type { UseFormReturn } from "react-hook-form";
import { useIntl } from "react-intl";
import type { FlowSendStatus } from "@/components/Layout/FlowSendFooter";
import { FlowStatusRow } from "@/components/Layout/FlowStatusRow";

interface DomainOption {
  value: number;
  label: string;
}

interface ReviewStepProps {
  form: UseFormReturn<CreateActionFormData>;
  domainOptions: DomainOption[];
  /** Where the send stands, in the one row that changes while it works. */
  status: FlowSendStatus;
}

/**
 * Step 4: Review. What the action will register, under one status row that
 * keeps its height through ready, sending, sent and failed (DL-072, DL-080).
 * The footer's primary sends from here, and the row says how it went.
 */
export function ReviewStep({ form, domainOptions, status }: ReviewStepProps) {
  const { formatMessage, locale } = useIntl();
  const dates = new Intl.DateTimeFormat(locale, { timeZone: "UTC" });
  const data = form.getValues();
  const selectedDomainLabel =
    domainOptions.find((option) => option.value === data.domain)?.label ?? data.domain;

  return (
    <div className="space-y-4">
      <FlowStatusRow
        tone={status.tone}
        busy={status.busy}
        title={status.title}
        description={status.description}
      />
      <div>
        <h3 className="font-semibold text-text-strong">
          {formatMessage({
            id: "app.admin.actions.create.reviewTitle",
            defaultMessage: "Title",
          })}
        </h3>
        <p className="text-text-sub">{data.title}</p>
      </div>
      <div>
        <h3 className="font-semibold text-text-strong">
          {formatMessage({
            id: "app.admin.actions.create.reviewSlug",
            defaultMessage: "Slug",
          })}
        </h3>
        <p className="text-text-sub">{data.slug}</p>
      </div>
      <div>
        <h3 className="font-semibold text-text-strong">
          {formatMessage({
            id: "app.admin.actions.create.reviewDomain",
            defaultMessage: "Domain",
          })}
        </h3>
        <p className="text-text-sub">{selectedDomainLabel}</p>
      </div>
      <div>
        <h3 className="font-semibold text-text-strong">
          {formatMessage({
            id: "app.admin.actions.create.reviewTimeline",
            defaultMessage: "Timeline",
          })}
        </h3>
        <p className="text-text-sub">
          {dates.format(data.startTime)} - {dates.format(data.endTime)}
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-text-strong">
          {formatMessage({
            id: "app.admin.actions.create.reviewCapitals",
            defaultMessage: "Capitals",
          })}
        </h3>
        <p className="text-text-sub">
          {formatMessage(
            {
              id: "app.admin.actions.create.reviewCapitalsCount",
              defaultMessage: "{count} selected",
            },
            { count: data.capitals.length }
          )}
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-text-strong">
          {formatMessage({
            id: "app.admin.actions.create.reviewMedia",
            defaultMessage: "Media",
          })}
        </h3>
        <p className="text-text-sub">
          {formatMessage(
            {
              id: "app.admin.actions.create.reviewMediaCount",
              defaultMessage: "{count} files",
            },
            { count: data.media.length }
          )}
        </p>
      </div>
      <div>
        <h3 className="font-semibold text-text-strong">
          {formatMessage({
            id: "app.admin.actions.create.reviewFormInputs",
            defaultMessage: "Form Inputs",
          })}
        </h3>
        <p className="text-text-sub">
          {formatMessage(
            {
              id: "app.admin.actions.create.reviewFieldsCount",
              defaultMessage: "{count} custom fields",
            },
            { count: data.instructionConfig.uiConfig.details.inputs.length }
          )}
        </p>
      </div>
    </div>
  );
}
