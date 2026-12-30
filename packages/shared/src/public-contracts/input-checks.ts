/** The error a refused input returns, naming the field at fault when there is one. */
export function inputError<Code extends string = never>(
  message: string,
  field?: string,
  errorCode: Code | "invalid_request" = "invalid_request"
): {
  ok: false;
  errorCode: Code | "invalid_request";
  message: string;
  fieldErrors?: Record<string, string>;
} {
  return {
    ok: false,
    errorCode,
    message,
    ...(field ? { fieldErrors: { [field]: message } } : {}),
  };
}

export function isSafeNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
