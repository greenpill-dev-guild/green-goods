import { vi } from "vitest";
import type {
  ContractCall,
  TransactionSender,
  TransactionSendOptions,
} from "../../modules/transactions/types";

export const TX = `0x${"ab".repeat(32)}` as const;

/** A wallet over a fake chain. It may refuse a send, and bundles only when told it can. */
export function wallet(
  chain: { land: (calls: readonly ContractCall[]) => void },
  options: { bundles: boolean; refuse?: (calls: readonly ContractCall[]) => Error | null }
) {
  const answer = async (calls: readonly ContractCall[]) => {
    const refusal = options.refuse?.(calls) ?? null;
    if (refusal) throw refusal;
    chain.land(calls);
    return { hash: TX, sponsored: false };
  };
  return {
    authMode: "wallet",
    supportsBatching: false,
    supportsSponsorship: false,
    canSendAtomicBatch: vi.fn(async () => options.bundles),
    sendAtomicBatch: vi.fn((calls: ContractCall[]) => answer(calls)),
    // A wallet asks and broadcasts in one step, so it reaches the boundary just before asking.
    sendContractCall: vi.fn(async (call: ContractCall, sendOptions?: TransactionSendOptions) => {
      await sendOptions?.onBeforeBroadcast?.();
      return answer([call]);
    }),
  } satisfies TransactionSender;
}

/** The prompt a passkey closes without answering, as the browser names it. */
export const promptClosed = () =>
  Object.assign(new Error("Failed to request credential."), {
    cause: Object.assign(new Error("The operation either timed out or was not allowed."), {
      name: "NotAllowedError",
    }),
  });
