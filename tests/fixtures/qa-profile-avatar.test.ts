import { toHex, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { buildProfileAvatarMessage } from "../../packages/shared/src/public-contracts/profile-avatar";
import { matchesProfileAvatar } from "./qa-profile-avatar";

const ACCOUNT = "0x00000000000000000000000000000000000000a1" as Address;
const CID = "ipfs://bafkreibem5blmzdv6n74z3jyjlomuoeqbomswxy72tvbygx5yni3m3l3bi";
const NOW = 1_796_000_000;

const message = (over: Partial<Parameters<typeof buildProfileAvatarMessage>[0]> = {}) =>
  buildProfileAvatarMessage({
    chainId: 42161,
    address: ACCOUNT,
    avatarUri: CID,
    expectedVersion: 3,
    issuedAt: NOW - 10,
    ...over,
  });

describe("the profile photo message", () => {
  it("accepts the App's exact save and removal messages, as text or hex, for this account", () => {
    const save = message();
    expect(matchesProfileAvatar([save, ACCOUNT], "set", ACCOUNT, 42161, NOW)).toBe(save);
    expect(matchesProfileAvatar([toHex(save), ACCOUNT], "set", ACCOUNT, 42161, NOW)).toBe(save);
    const remove = message({ avatarUri: null });
    expect(matchesProfileAvatar([remove, ACCOUNT], "clear", ACCOUNT, 42161, NOW)).toBe(remove);
  });

  it("refuses another action, account, chain or signer", () => {
    const save = message();
    const other = "0x00000000000000000000000000000000000000b2" as Address;
    expect(matchesProfileAvatar([save, ACCOUNT], "clear", ACCOUNT, 42161, NOW)).toBeNull();
    expect(matchesProfileAvatar([save, other], "set", ACCOUNT, 42161, NOW)).toBeNull();
    expect(
      matchesProfileAvatar([message({ address: other }), ACCOUNT], "set", ACCOUNT, 42161, NOW)
    ).toBeNull();
    expect(matchesProfileAvatar([save, ACCOUNT], "set", ACCOUNT, 1, NOW)).toBeNull();
  });

  it("refuses a message issued five minutes ago or more, or ahead of now", () => {
    const at = (issuedAt: number) => [message({ issuedAt }), ACCOUNT];
    expect(matchesProfileAvatar(at(NOW - 299), "set", ACCOUNT, 42161, NOW)).not.toBeNull();
    expect(matchesProfileAvatar(at(NOW - 300), "set", ACCOUNT, 42161, NOW)).toBeNull();
    expect(matchesProfileAvatar(at(NOW + 5), "set", ACCOUNT, 42161, NOW)).not.toBeNull();
    expect(matchesProfileAvatar(at(NOW + 60), "set", ACCOUNT, 42161, NOW)).toBeNull();
  });

  it("refuses any text the App would not build, and malformed params", () => {
    const save = message();
    for (const text of [
      `${save}\nExtra: line`,
      save.replace("Version: 1", "Version: 2"),
      save.replace(CID, "ipfs://not-a-cid"),
      save.replace(CID, "https://example.com/a.png"),
      save.replace("Action: set", "Action: clear"),
      `\n${save}`,
    ])
      expect(matchesProfileAvatar([text, ACCOUNT], "set", ACCOUNT, 42161, NOW)).toBeNull();
    expect(matchesProfileAvatar([save], "set", ACCOUNT, 42161, NOW)).toBeNull();
    expect(matchesProfileAvatar("not params", "set", ACCOUNT, 42161, NOW)).toBeNull();
    expect(matchesProfileAvatar([42, ACCOUNT], "set", ACCOUNT, 42161, NOW)).toBeNull();
  });
});
