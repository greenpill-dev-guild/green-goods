import { WORK_FORM_ERROR_IDS, type WorkFormData } from "@green-goods/shared/hooks/work/useWorkForm";
import { readTypedNumber } from "@green-goods/shared/utils/form/normalizers";
import type React from "react";
import { type Control, type UseFormRegister, useFormState } from "react-hook-form";
import { useIntl } from "react-intl";
import { FormInput } from "@/components/Inputs";

interface WorkNumberInputProps {
  name: string;
  label: string;
  placeholder?: string;
  required?: boolean;
  register: UseFormRegister<WorkFormData>;
  control: Control<WorkFormData>;
}

/** A typed number. An empty required one only holds Next; one that can't be used says why. */
export const WorkNumberInput: React.FC<WorkNumberInputProps> = ({
  name,
  register,
  control,
  ...field
}) => {
  const intl = useIntl();
  const formState = useFormState({ control, name });
  const message = control.getFieldState(name, formState).error?.message;
  return (
    <FormInput
      {...register(name, { setValueAs: readTypedNumber })}
      {...field}
      id={name}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      error={
        message && message !== WORK_FORM_ERROR_IDS.required
          ? intl.formatMessage({ id: message })
          : undefined
      }
    />
  );
};
