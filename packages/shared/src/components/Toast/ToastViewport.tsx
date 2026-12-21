import { type CSSProperties, useEffect } from "react";
import {
  resolveValue,
  ToastBar,
  Toaster,
  type ToastOptions,
  type ToastPosition,
} from "react-hot-toast";
import { useIntl } from "react-intl";
import { TOAST_VIEWPORT_TOP } from "./toast.placement";
import { setToastTranslator, type ToastStatus, type ToastTranslator } from "./toast.service";

export type ToastViewportVariant = "default" | "editorial";

// Toasts drop from the top, below the status bar's safe area wherever a
// see-through status bar draws the clock over the app.
const BASE_CONTAINER_STYLE: CSSProperties = {
  zIndex: 20000,
  top: TOAST_VIEWPORT_TOP,
  left: "50%",
  transform: "translateX(-50%)",
  width: "min(420px, calc(100vw - 2rem))",
};

const BASE_TOAST_OPTIONS: ToastOptions = {
  duration: 3500,
  style: {
    width: "100%",
    // The library caps a toast at 350px; it spans the container instead.
    maxWidth: "100%",
    background: "rgb(var(--bg-white-0))",
    color: "rgb(var(--text-strong-950))",
    border: "1px solid rgb(var(--stroke-soft-200))",
    // The @theme shadow ships only where a utility uses it; the card shadow is a plain :root token.
    boxShadow: "var(--shadow-regular-md, var(--gg-card-shadow))",
    borderRadius: "10px",
    padding: "12px 16px",
    fontSize: "14px",
    lineHeight: "20px",
    textAlign: "center",
  },
};

const EDITORIAL_CONTAINER_STYLE: CSSProperties = {
  top: "calc(clamp(1rem, 2vw, 2rem) + env(safe-area-inset-top, 0px))",
  width: "min(460px, calc(100vw - 2rem))",
};

const EDITORIAL_TOAST_OPTIONS: ToastOptions = {
  style: {
    background: "rgb(var(--editorial-warm-rgb, 241 236 226))",
    color: "rgb(var(--text-strong-950))",
    border: "1px solid rgb(var(--editorial-deep-rgb, 45 33 24) / 0.18)",
    boxShadow: "var(--shadow-editorial-panel, 0 30px 80px -30px rgb(45 33 24 / 0.35))",
    borderRadius: "var(--radius-md)",
    padding: "14px 18px",
    textAlign: "left",
  },
  // Marks the editorial shell; the status icon takes the editorial ink from it.
  className: "gg-toast-editorial",
};

function mergeToastOptions(
  base: ToastOptions | undefined,
  overrides?: ToastOptions
): ToastOptions | undefined {
  if (!base && !overrides) {
    return undefined;
  }

  if (!base) {
    return overrides ? { ...overrides } : undefined;
  }

  if (!overrides) {
    return { ...base };
  }

  const merged: ToastOptions = {
    ...base,
    ...overrides,
  };

  if (base.style || overrides.style) {
    merged.style = {
      ...(base.style ?? {}),
      ...(overrides.style ?? {}),
    };
  }

  if (base.iconTheme || overrides.iconTheme) {
    merged.iconTheme = {
      primary: overrides.iconTheme?.primary ?? base.iconTheme?.primary ?? "",
      secondary: overrides.iconTheme?.secondary ?? base.iconTheme?.secondary ?? "",
    };
  }

  if (base.className || overrides.className) {
    merged.className = [base.className, overrides.className].filter(Boolean).join(" ");
  }

  return merged;
}

export interface ToastViewportProps {
  position?: ToastPosition;
  containerStyle?: CSSProperties;
  toastOptions?: ToastOptions;
  variant?: ToastViewportVariant;
}

export function ToastViewport({
  position = "top-center",
  containerStyle,
  toastOptions,
  variant = "default",
}: ToastViewportProps) {
  const intl = useIntl();
  const locale = intl.locale;
  const variantContainerStyle = variant === "editorial" ? EDITORIAL_CONTAINER_STYLE : undefined;
  const variantToastOptions = variant === "editorial" ? EDITORIAL_TOAST_OPTIONS : undefined;
  const mergedToastOptions = mergeToastOptions(
    mergeToastOptions(BASE_TOAST_OPTIONS, variantToastOptions),
    toastOptions
  );

  useEffect(() => {
    const titleDescriptors: Record<ToastStatus, { id: string; defaultMessage: string }> = {
      success: {
        id: "app.toast.default.successTitle",
        defaultMessage: "Success",
      },
      error: {
        id: "app.toast.default.errorTitle",
        defaultMessage: "Something went wrong",
      },
      loading: {
        id: "app.toast.default.loadingTitle",
        defaultMessage: "Working on it",
      },
      info: {
        id: "app.toast.default.infoTitle",
        defaultMessage: "Notice",
      },
    };

    const messageDescriptors: Record<ToastStatus, { id: string; defaultMessage: string }> = {
      success: {
        id: "app.toast.default.successMessage",
        defaultMessage: "All set.",
      },
      error: {
        id: "app.toast.default.errorMessage",
        defaultMessage: "Please try again.",
      },
      loading: {
        id: "app.toast.default.loadingMessage",
        defaultMessage: "Processing...",
      },
      info: {
        id: "app.toast.default.infoMessage",
        defaultMessage: "Here's an update.",
      },
    };

    const contextMessageDescriptors: Partial<
      Record<ToastStatus, { id: string; defaultMessage: string }>
    > = {
      success: {
        id: "app.toast.default.contextSuccessMessage",
        defaultMessage: "{context} completed.",
      },
      error: {
        id: "app.toast.default.contextErrorMessage",
        defaultMessage: "Couldn't {context}. Try again.",
      },
      loading: {
        id: "app.toast.default.contextLoadingMessage",
        defaultMessage: "{context} in progress...",
      },
      info: {
        id: "app.toast.default.contextInfoMessage",
        defaultMessage: "{context}",
      },
    };

    const contextTitleDescriptor = {
      id: "app.toast.default.contextTitle",
      defaultMessage: "{context}",
    };

    const translator: ToastTranslator = {
      formatTitle: (status, context) => {
        const trimmedContext = context?.trim();
        if (trimmedContext) {
          return intl.formatMessage(contextTitleDescriptor, { context: trimmedContext });
        }

        const descriptor = titleDescriptors[status];
        return descriptor ? intl.formatMessage(descriptor) : undefined;
      },
      formatMessage: (status, context) => {
        const trimmedContext = context?.trim();
        if (trimmedContext) {
          const descriptor = contextMessageDescriptors[status];
          if (descriptor) {
            return intl.formatMessage(descriptor, { context: trimmedContext });
          }
        }

        const descriptor = messageDescriptors[status];
        return descriptor
          ? intl.formatMessage(descriptor)
          : intl.formatMessage(messageDescriptors.info);
      },
    };

    setToastTranslator(translator);

    return () => {
      setToastTranslator();
    };
  }, [intl, locale]);

  return (
    <Toaster
      position={position}
      containerStyle={{ ...BASE_CONTAINER_STYLE, ...variantContainerStyle, ...containerStyle }}
      toastOptions={mergedToastOptions}
    >
      {(toast) => (
        <ToastBar toast={toast} position={toast.position ?? position}>
          {/* The body draws its status icon on the title's line (D23), so the
              bar's icon column is left out; the live region stays on the body. */}
          {() => (
            <div {...toast.ariaProps} className="w-full">
              {resolveValue(toast.message, toast)}
            </div>
          )}
        </ToastBar>
      )}
    </Toaster>
  );
}
