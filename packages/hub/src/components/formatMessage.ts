/** react-intl's `formatMessage`, as the functions that only build text need it. */
export type FormatMessage = (
  descriptor: { id: string; defaultMessage: string },
  values?: Record<string, string | number>
) => string;
