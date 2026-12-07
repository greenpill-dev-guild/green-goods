// The App's profile photo message ("Green Goods Profile Avatar"), as the QA signer may sign it for
// a write case whose approval names it (tests/fixtures/qa-signer.ts, `answerProfileAvatar`). The
// App signs it with the wallet before it posts a saved or removed photo to the agent; nothing is
// broadcast. A message is accepted only in the exact shape the App builds
// (packages/shared/src/public-contracts/profile-avatar.ts), for the signer's own address and the
// run's chain, for the action the case expects next, and issued within the last five minutes.
import { hexToString, isHex, toHex, type Address } from "viem";
import { buildProfileAvatarMessage } from "../../packages/shared/src/public-contracts/profile-avatar";

/** Saving a photo, or removing it. */
export type ProfileAvatarAction = "set" | "clear";

const SHAPE =
  /^Green Goods Profile Avatar\nVersion: 1\nChain ID: (\d+)\nAddress: (0x[0-9a-f]{40})\nAction: (set|clear)\nAvatar URI: (\S+)\nExpected Version: (\d+)\nIssued At: (\d+)$/;

/** How far a message's Issued At may sit before now, in seconds, and how far after. */
const MAX_AGE = 300;
const MAX_SKEW = 5;

/**
 * The message to sign, when personal_sign's `params` carry the App's exact profile photo message
 * for `account` on `chainId`, with this `action`, issued in the last five minutes; otherwise null.
 */
export function matchesProfileAvatar(
  params: unknown,
  action: ProfileAvatarAction,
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
  const raw = params[0];
  const text = isHex(raw) ? hexToString(raw) : raw;
  if (text.length > 1000 || (isHex(raw) && toHex(text) !== raw.toLowerCase())) return null;
  const fields = text.match(SHAPE);
  if (!fields) return null;
  const [, chain, address, signedAction, avatarUri, expectedVersion, issuedAt] = fields;
  if (
    Number(chain) !== chainId ||
    address !== account.toLowerCase() ||
    signedAction !== action ||
    (action === "clear") !== (avatarUri === "none")
  )
    return null;
  const issued = Number(issuedAt);
  if (!Number.isSafeInteger(issued) || issued > now + MAX_SKEW || issued + MAX_AGE <= now)
    return null;
  // Rebuilt by the App's own builder, so a URI it would refuse or any other difference is refused.
  let canonical: string;
  try {
    canonical = buildProfileAvatarMessage({
      chainId,
      address: account,
      avatarUri: action === "clear" ? null : avatarUri,
      expectedVersion: Number(expectedVersion),
      issuedAt: issued,
    });
  } catch {
    return null;
  }
  return canonical === text ? text : null;
}
