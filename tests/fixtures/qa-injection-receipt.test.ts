import type { Route } from "@playwright/test";
import { describe, expect, it } from "vitest";
import type { PublicFundingReceipt } from "../../packages/shared/src/public-contracts/funding-types";
import { type ReceiptPart, receiptHandler, receiptIntentOf } from "./qa-injection-receipt";

const AGENT = "https://agent.example/public/funding-intents/";
const receipt = {
  id: "intent-1",
  status: "funded",
  garden: { id: "0x1111111111111111111111111111111111111111", name: "QA Garden" },
  destination: { type: "vault", address: "0x2222222222222222222222222222222222222222" },
  fundingIntent: "endow",
  amount: {
    amountUsd: "25.00",
    token: "0x3333333333333333333333333333333333333333",
    chainId: 42161,
  },
  updatedAt: "2026-12-01T00:00:00.000Z",
} satisfies PublicFundingReceipt;
const part: ReceiptPart = { intentId: "intent-1", token: "token-1", receipt };

function fakeRoute(url: string, headers: Record<string, string>, method = "GET") {
  const fulfilled: Record<string, unknown>[] = [];
  const route = {
    request: () => ({ method: () => method, url: () => url, headers: () => headers }),
    fulfill: async (options: Record<string, unknown>) => {
      fulfilled.push(options);
    },
  };
  return { route: route as unknown as Route, fulfilled };
}

describe("receiptHandler", () => {
  it("claims receipt reads only, never the proof submission", () => {
    expect(receiptIntentOf(new URL(`${AGENT}intent%2D1`))).toBe("intent-1");
    expect(receiptHandler.matches(new URL(`${AGENT}proof`))).toBe(false);
    expect(receiptHandler.matches(new URL("https://agent.example/public/funding-intents"))).toBe(
      false
    );
  });

  it("answers the named intent with its token in the agent's shape", async () => {
    const page = { origin: "https://beta.greengoods.app", "x-gg-receipt-token": "token-1" };
    const read = fakeRoute(`${AGENT}intent-1`, page);
    expect(await receiptHandler.answer(read.route, part)).toBe(true);
    expect(read.fulfilled[0]).toMatchObject({
      status: 200,
      headers: { "access-control-allow-origin": "https://beta.greengoods.app" },
      json: { ok: true, publicReceipt: receipt },
    });
  });

  it("leaves another intent, a wrong token and a preflight to the real agent", async () => {
    const leftAlone = [
      fakeRoute(`${AGENT}intent-2`, { "x-gg-receipt-token": "token-1" }),
      fakeRoute(`${AGENT}intent-1`, { "x-gg-receipt-token": "token-2" }),
      fakeRoute(`${AGENT}intent-1`, {}),
      fakeRoute(`${AGENT}intent-1`, { "x-gg-receipt-token": "token-1" }, "OPTIONS"),
    ];
    for (const { route, fulfilled } of leftAlone) {
      expect(await receiptHandler.answer(route, part)).toBe(false);
      expect(fulfilled).toEqual([]);
    }
  });

  it("refuses a receipt part it cannot answer faithfully, so the case fails instead of guessing", async () => {
    const malformed = [
      { ...part, receipt: { ...receipt, id: "other" } },
      { ...part, token: "" },
      { intentId: "intent-1", token: "token-1" },
      null,
    ];
    for (const bad of malformed) {
      const read = fakeRoute(`${AGENT}intent-1`, { "x-gg-receipt-token": "token-1" });
      await expect(receiptHandler.answer(read.route, bad)).rejects.toThrow(/must name an intent/);
      expect(read.fulfilled).toEqual([]);
    }
  });
});
