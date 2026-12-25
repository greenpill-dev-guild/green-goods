// Injected funding receipts for the deployed read suites. A scenario's `extensions.receipt` part
// names one funding intent, its receipt token and the public receipt the agent would return for it.
// The website reads a receipt with GET <agent>/public/funding-intents/<id>, the token in the
// X-GG-Receipt-Token header (packages/client/src/components/Public/PublicFundingReceipt.tsx), and
// that request alone is answered here, in the agent's own shape. Any other intent, or the named
// intent without its token, goes to the real agent unchanged.
import type { Route } from "@playwright/test";
import type { PublicFundingReceipt } from "../../packages/shared/src/public-contracts/funding-types";
import type { RequestHandler } from "./qa-injection";

/** A scenario's `extensions.receipt` part. */
export interface ReceiptPart {
  intentId: string;
  token: string;
  receipt: PublicFundingReceipt;
}

const RECEIPT_PATH = /\/public\/funding-intents\/([^/]+)$/;

function receiptPart(part: unknown): ReceiptPart {
  const value = part as Partial<ReceiptPart> | null;
  if (
    !value ||
    typeof value.intentId !== "string" ||
    typeof value.token !== "string" ||
    !value.token ||
    typeof value.receipt !== "object" ||
    value.receipt?.id !== value.intentId
  )
    throw new Error("The scenario's receipt part must name an intent, its token and its receipt.");
  return value as ReceiptPart;
}

/** The intent a receipt URL reads, or undefined for any other agent path. */
export function receiptIntentOf(url: URL): string | undefined {
  const id = url.pathname.match(RECEIPT_PATH)?.[1];
  if (!id) return undefined;
  const intent = decodeURIComponent(id);
  return intent === "proof" ? undefined : intent;
}

export const receiptHandler: RequestHandler = {
  name: "receipt",
  matches: (url) => receiptIntentOf(url) !== undefined,
  async answer(route: Route, part: unknown) {
    const { intentId, token, receipt } = receiptPart(part);
    const request = route.request();
    if (request.method() !== "GET") return false;
    if (receiptIntentOf(new URL(request.url())) !== intentId) return false;
    if (request.headers()["x-gg-receipt-token"] !== token) return false;
    const origin = request.headers().origin;
    await route.fulfill({
      status: 200,
      headers: origin ? { "access-control-allow-origin": origin, vary: "Origin" } : undefined,
      json: { ok: true, publicReceipt: receipt },
    });
    return true;
  },
};
