import React from "react";
import { IntlProvider } from "react-intl";

/** Renders a hook in one language. */
export function createWrapper(locale: "en" | "es" | "pt" = "en") {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(IntlProvider, { locale }, children);
  };
}
