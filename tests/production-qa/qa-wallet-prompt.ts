// The App's wallet prompt, seen from the page: what it asks the wallet to send, and a person's
// answer to it. The App's Lane B write cases (app-*.writes.ts) wrap the QA wallet's EIP-1193
// provider in every page of the case's browser, before the page's own scripts run, and answer each
// send from a plan:
// - "reject": error 4001, as a person rejecting the prompt. The QA wallet never sees the send.
// - "fail": error -32603, a wallet failure that does not say whether anything went out.
// - "hold": the prompt stays open until the test answers it with "pass" or "reject".
// - "pass": straight to the QA wallet (in a write case, the QA signer and its guard).
// A send past the plan is rejected, so a read-only preview signs nothing and records the unsigned
// transaction (to, data, value) the App asked for, and a write case never sends more than it
// planned. Every other request still reaches the QA wallet, which refuses it in a read-only run.
// What is left of a tab's plan survives that tab's reloads and the App's own navigations (it is
// kept in the tab's session storage); a new tab starts from the plan the case gave. The sends a
// page recorded start again on each page load.
import type { BrowserContext, Page } from "@playwright/test";
import { getAddress, type Address, type Hex } from "viem";
import { QA_WALLET_RDNS } from "../fixtures/qa-wallet";

export type PromptAnswer = "reject" | "fail" | "hold" | "pass";

/** A send the App asked the wallet for, as the page passed it, and how the page answered. */
interface PromptedSend {
  to: Address;
  data: Hex;
  value: bigint;
  answer: PromptAnswer;
}

interface PromptState {
  plan: PromptAnswer[];
  sends: { to?: string; data?: string; value?: string; answer: PromptAnswer }[];
  release: (answer: "pass" | "reject") => void;
}

/** The page global that holds the prompt state; set once per page before the App's scripts. */
const STATE = "__greenGoodsQaPrompts";

/** Wraps the QA wallet's provider in every later page of the case's browser. Call it before the App opens. */
export async function watchWalletPrompts(
  context: BrowserContext,
  plan: PromptAnswer[] = []
): Promise<void> {
  await context.addInitScript(
    ({ rdns, plan, key }) => {
      let released: (answer: "pass" | "reject") => void = () => undefined;
      let gate = new Promise<"pass" | "reject">((resolve) => {
        released = resolve;
      });
      const saved = (() => {
        try {
          const kept = sessionStorage.getItem(`${key}:plan`);
          return kept ? (JSON.parse(kept) as string[]) : undefined;
        } catch {
          return undefined;
        }
      })();
      const keep = (next: string[]) => {
        try {
          sessionStorage.setItem(`${key}:plan`, JSON.stringify(next));
        } catch {
          // A frame without session storage keeps its plan for this load only.
        }
      };
      const state = {
        plan: [...(saved ?? plan)],
        sends: [] as { to?: string; data?: string; value?: string; answer: string }[],
        release: (answer: "pass" | "reject") => {
          released(answer);
          gate = new Promise<"pass" | "reject">((resolve) => {
            released = resolve;
          });
        },
      };
      (window as unknown as Record<string, unknown>)[key] = state;
      const error = (code: number, message: string) => Object.assign(new Error(message), { code });
      const wrap = (event: Event) => {
        const { info, provider } = (event as CustomEvent).detail ?? {};
        if (info?.rdns !== rdns || !provider || provider.__qaPromptsWrapped) return;
        const original = provider.request.bind(provider);
        provider.__qaPromptsWrapped = true;
        provider.request = async (args: { method: string; params?: unknown[] }) => {
          if (String(args?.method).toLowerCase() !== "eth_sendtransaction") return original(args);
          const tx = (args.params?.[0] ?? {}) as { to?: string; data?: string; value?: string };
          const answer = state.plan.shift() ?? "reject";
          keep(state.plan);
          state.sends.push({ to: tx.to, data: tx.data, value: tx.value, answer });
          if (answer === "reject") throw error(4001, "User rejected the request.");
          if (answer === "fail") throw error(-32603, "Internal JSON-RPC error.");
          if (answer === "hold" && (await gate) === "reject")
            throw error(4001, "User rejected the request.");
          return original(args);
        };
      };
      window.addEventListener("eip6963:announceProvider", wrap);
      window.dispatchEvent(new Event("eip6963:requestProvider"));
    },
    { rdns: QA_WALLET_RDNS, plan, key: STATE }
  );
}

/** Errors an evaluate gets when the page navigated under it; the next document answers instead. */
const NAVIGATED = /Execution context was destroyed|Cannot find context|frame was detached/i;

/** Runs `fn` in the page, again in the next document if a navigation interrupts it. */
async function inPage<A, R>(page: Page, fn: (arg: A) => R, arg: A): Promise<R> {
  // Playwright's own overloads unbox the argument type, which a generic wrapper cannot name.
  const evaluate = page.evaluate.bind(page) as unknown as (f: (a: A) => R, a: A) => Promise<R>;
  for (let attempt = 1; ; attempt++) {
    try {
      return await evaluate(fn, arg);
    } catch (error) {
      if (attempt >= 5 || !(error instanceof Error) || !NAVIGATED.test(error.message)) throw error;
      await page.waitForLoadState("domcontentloaded").catch(() => undefined);
    }
  }
}

/** The sends this page asked the wallet for, in order. */
export async function promptedSends(page: Page): Promise<PromptedSend[]> {
  const sends = (await inPage(
    page,
    (key) => {
      const found = (window as unknown as Record<string, PromptState | undefined>)[key];
      return found ? found.sends : undefined;
    },
    STATE
  )) as PromptState["sends"] | undefined;
  if (!sends) throw new Error("The wallet prompts are not watched on this page");
  return sends.map((send) => {
    if (!send.to || !send.data) throw new Error("The App asked for a send with no target or data");
    return {
      to: getAddress(send.to),
      data: send.data as Hex,
      value: BigInt(send.value ?? 0),
      answer: send.answer,
    };
  });
}

/** Replaces what this tab answers its next sends with, also after it reloads. */
export async function planAnswers(page: Page, plan: PromptAnswer[]): Promise<void> {
  await inPage(
    page,
    ({ key, plan }) => {
      const state = (window as unknown as Record<string, PromptState | undefined>)[key];
      if (!state) throw new Error("The wallet prompts are not watched on this page");
      state.plan = [...plan];
      try {
        sessionStorage.setItem(`${key}:plan`, JSON.stringify(plan));
      } catch {
        // A page without session storage keeps the plan for this load only.
      }
    },
    { key: STATE, plan }
  );
}

/**
 * Answers a held prompt on this page: on to the QA wallet ("pass"), or rejected. Never retried in a
 * later document: a held prompt does not outlive its page, so a navigation fails this instead.
 */
export async function releaseHeld(page: Page, answer: "pass" | "reject"): Promise<void> {
  await page.evaluate(
    ({ key, answer }) => {
      const state = (window as unknown as Record<string, PromptState | undefined>)[key];
      if (!state) throw new Error("The wallet prompts are not watched on this page");
      state.release(answer);
    },
    { key: STATE, answer }
  );
}
