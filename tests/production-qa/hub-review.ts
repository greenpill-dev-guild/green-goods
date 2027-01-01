import type { Page, Response } from "@playwright/test";
import { isAddress } from "viem";
import type { Address } from "../../packages/shared/src/types/domain";
import { blocked, expect, profile, signInHub, skipTermsWhenAsked, type QaCase } from "./qa-test";

export async function signedInReview(qa: QaCase) {
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  if (qa.identity === "evaluator" && !qa.canSignInWithOpenfort) {
    const direct = hub.getByRole("button", { name: /connect wallet|sign in with a wallet/i });
    const openfort = hub.getByTestId("other-ways-button");
    await expect(direct.or(openfort).first()).toBeVisible({ timeout: 45_000 });
    if (!(await direct.first().isVisible()))
      blocked("The evaluator needs Openfort sign-in enabled in this read suite.");
  }
  await signInHub(hub);
  return hub;
}

export const results = (hub: Page) => hub.locator("section.review-results-shell");
export const rows = (hub: Page) => results(hub).locator("li button");

export async function go(hub: Page, path: string) {
  const url = new URL(path, hub.url());
  if (profile.gardenAddress) url.searchParams.set("gardenId", profile.gardenAddress);
  await hub.goto(url.href);
  const missing = hub.getByRole("heading", { name: "Page not found", exact: true });
  await expect(hub.getByTestId("main-sheet").or(missing).first()).toBeVisible({ timeout: 30_000 });
  await expect(missing, path + " exists on this release").toHaveCount(0);
}

export async function stage(hub: Page, path: string, name: string | RegExp) {
  await go(hub, path);
  await expect(hub.getByRole("tab", { name, exact: typeof name === "string" })).toHaveAttribute(
    "aria-selected",
    "true",
    { timeout: 30_000 }
  );
}

export async function settledRows(hub: Page, empty: string | RegExp) {
  const list = rows(hub);
  await expect(
    list
      .first()
      .or(results(hub).getByText(empty, { exact: typeof empty === "string" }))
      .first()
  ).toBeVisible({ timeout: 30_000 });
  await expect(results(hub).getByText("Review data could not be loaded")).toHaveCount(0);
  return list;
}

export async function closeRecord(hub: Page) {
  const dialog = hub.getByRole("dialog");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
}

export interface Attestation {
  id: string;
  attester: Address;
  recipient: Address;
  timeCreated: string | number;
  decodedDataJson: string;
}
export function field(record: Attestation, name: string) {
  const fields: { name: string; value: { value: unknown } }[] = JSON.parse(record.decodedDataJson);
  return fields.find((f) => f.name === name)?.value.value;
}

// Review can populate both lists during sign-in. Keep the selected garden's
// response body before a later navigation restores it from the persisted cache.
export function observeGardenRead<T>(
  qa: QaCase,
  operation: "GardenVaultsByGarden" | "GardenHypercerts",
  key: "GardenVault" | "Hypercert"
) {
  const replies = new Map<string, Promise<{ rows?: T[] }>>();
  qa.browser.context.on("response", (response) => {
    const request = response.request();
    if (request.method() !== "POST" || !request.postData()?.includes(operation)) return;
    let payload;
    try {
      payload = request.postDataJSON();
    } catch {
      return;
    }
    if (/\bquery\s+(\w+)/.exec(payload?.query)?.[1] !== operation) return;
    const garden = payload.variables?.gardenId ?? payload.variables?.garden;
    if (typeof garden !== "string" || !isAddress(garden, { strict: false })) return;
    replies.set(
      garden.toLowerCase(),
      response
        .json()
        .then((body) =>
          response.ok() && !body.errors?.length && Array.isArray(body.data?.[key])
            ? { rows: body.data[key] as T[] }
            : {}
        )
        .catch(() => ({}))
    );
  });
  return async (garden: string) => {
    const id = garden.toLowerCase();
    await expect
      .poll(() => replies.has(id), {
        message: "the Hub read " + operation + " for the selected garden",
        timeout: 25_000,
      })
      .toBe(true);
    const reply = await replies.get(id);
    expect(reply?.rows, operation + " returned its rows").toBeDefined();
    return reply!.rows!;
  };
}

// Observe the Hub's own successful GraphQL reads. The cases compare the UI to its
// underlying records without calling a second endpoint or exposing a wallet address.
export function observeReads(hub: Page) {
  const replies: { operation: string; response: Response; garden?: Address }[] = [];
  hub.on("response", (response) => {
    const request = response.request();
    if (request.method() !== "POST" || !request.postData()?.includes("query")) return;
    let payload;
    try {
      payload = request.postDataJSON();
    } catch {
      return;
    }
    const operation =
      typeof payload?.query === "string" && /\bquery\s+(\w+)/.exec(payload.query)?.[1];
    const recipient = payload?.variables?.where?.recipient?.equals;
    if (operation)
      replies.push({
        operation,
        response,
        garden:
          typeof recipient === "string" && isAddress(recipient, { strict: false })
            ? recipient
            : undefined,
      });
  });
  return async <T extends { id: string }>(
    operation: string,
    key: string,
    scoped = false
  ): Promise<T[]> => {
    const matches = () =>
      replies.filter(
        (r) =>
          r.operation === operation &&
          (!scoped ||
            (r.garden &&
              (!profile.gardenAddress ||
                r.garden.toLowerCase() === profile.gardenAddress.toLowerCase())))
      );
    await expect
      .poll(() => matches().length, { message: "the Hub received " + operation, timeout: 25_000 })
      .toBeGreaterThan(0);
    const found = new Map<string, T>();
    for (const { response } of matches()) {
      expect(response.ok(), operation + " succeeded").toBe(true);
      const body = await response.json();
      expect(body.errors ?? [], operation + " has no GraphQL errors").toEqual([]);
      expect(Array.isArray(body.data?.[key]), operation + " returned its rows").toBe(true);
      for (const row of body.data[key] as T[]) found.set(row.id.toLowerCase(), row);
    }
    return [...found.values()];
  };
}
