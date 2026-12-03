import { getAddress, hexToString, isHex, toHex, type Address } from "viem";
import { buildGardenJoinProofMessage } from "../../packages/shared/src/public-contracts/join-request-auth";
import type {
  CreateGardenJoinRequestInput,
  GardenJoinProofContent,
  GardenJoinRequestKind,
} from "../../packages/shared/src/public-contracts/join-requests";

export type JoinIntent = { kind: GardenJoinRequestKind } & (
  | { action: "list" | "read_self" }
  | { action: "create"; input: CreateGardenJoinRequestInput; cancel?: boolean }
  | { action: "welcome" | "withdraw"; id: string; revision: number }
  | { action: "decline"; id: string; revision: number; reason: string }
);

/** Compare the signed bytes with the exact proof the current UI step needs. */
export function matchesJoinProof(
  params: unknown,
  intent: JoinIntent,
  origin: string,
  garden: Address,
  account: Address,
  chainId: number,
  now = Math.floor(Date.now() / 1000)
): string | null {
  if (
    !Array.isArray(params) ||
    params.length !== 2 ||
    typeof params[0] !== "string" ||
    typeof params[1] !== "string" ||
    params[1].toLowerCase() !== account.toLowerCase()
  )
    return null;
  const raw = params[0],
    text = isHex(raw) ? hexToString(raw) : raw;
  if (text.length > 3500 || (isHex(raw) && toHex(text) !== raw.toLowerCase())) return null;
  const nonce = text.match(/^Nonce: (0x[0-9a-f]{64})$/m)?.[1] as Address | undefined;
  const issuedAt = Number(text.match(/^Issued at: (\d{10})$/m)?.[1]);
  if (!nonce || !Number.isFinite(issuedAt) || issuedAt > now + 5 || issuedAt + 300 <= now)
    return null;
  let content: GardenJoinProofContent = {};
  if (intent.action === "list") content = { state: "pending", limit: 25 };
  if (intent.action === "create") content = { ...intent.input, note: intent.input.note ?? null };
  if (intent.action === "welcome") content = { state: "welcomed" };
  if (intent.action === "decline") content = { state: "declined", reason: intent.reason };
  const canonical = buildGardenJoinProofMessage(
    {
      version: 1,
      chainId,
      gardenAddress: getAddress(garden),
      accountAddress: getAddress(account),
      action: intent.action,
      nonce,
      issuedAt,
      expiresAt: issuedAt + 300,
      ...(intent.kind === "steward_access" ? { kind: intent.kind } : {}),
      ...(intent.action === "create"
        ? { readSelf: { audience: origin, content: intent.input } }
        : {}),
      ...("id" in intent ? { requestId: intent.id, expectedRevision: intent.revision } : {}),
    },
    content
  );
  return text === canonical ? text : null;
}
