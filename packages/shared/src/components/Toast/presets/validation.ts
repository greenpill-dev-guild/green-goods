import { toastService } from "../toast.service";

/** Default (English) fallback messages for validation toasts */
const validationDefaults = {
  formError: { title: "Check your submission" },
};

export const validationToasts = {
  /** Show error for form validation failure */
  formError: (message: string) =>
    toastService.error({
      title: validationDefaults.formError.title,
      message,
      context: "work form validation",
      suppressLogging: true,
    }),

  /** Show error for approval validation failure */
  approvalError: (title: string, message: string) =>
    toastService.error({
      title,
      message,
      context: "work approval",
    }),
};
