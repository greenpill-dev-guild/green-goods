import { toastService } from "../toast.service";

/** Default (English) fallback messages for work toasts */
const workDefaults = {
  submitting: { title: "Submitting work", message: "Processing your submission..." },
  success: { title: "Work submitted", message: "It now waits for review." },
  savedOffline: {
    title: "Saved offline",
    message: "Upload it from Your Work when you're connected.",
  },
  error: { title: "Work submission failed" },
};

export const workToasts = {
  /** Show loading state when submitting work */
  submitting: () =>
    toastService.loading({
      id: "work-upload",
      title: workDefaults.submitting.title,
      message: workDefaults.submitting.message,
      context: "work upload",
      suppressLogging: true,
    }),

  /** Show success state when work is submitted online */
  success: () =>
    toastService.success({
      id: "work-upload",
      title: workDefaults.success.title,
      message: workDefaults.success.message,
      context: "work upload",
      suppressLogging: true,
    }),

  /** Show info state when work is saved offline */
  savedOffline: () =>
    toastService.info({
      id: "work-upload",
      title: workDefaults.savedOffline.title,
      message: workDefaults.savedOffline.message,
      context: "work upload",
      duration: 2000,
      suppressLogging: true,
    }),

  /** Show error state for work submission failure */
  error: (message: string, description?: string) =>
    toastService.error({
      id: "work-upload",
      title: workDefaults.error.title,
      message,
      context: "work upload",
      description,
    }),

  /** Dismiss the work upload toast */
  dismiss: () => toastService.dismiss("work-upload"),
};
