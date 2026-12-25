import { getAddress, verifyTypedData, zeroAddress, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrum } from "viem/chains";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPasskeyEnsRegistration } from "../services/passkey-ens-registration";

const { read, derive, record } = vi.hoisted(() => ({
  read: vi.fn(),
  derive: vi.fn(),
  record: vi.fn(),
}));

vi.mock("viem", async (importOriginal) => ({
  ...(await importOriginal<typeof import("viem")>()),
  createPublicClient: () => ({
    readContract: read,
    getBalance: async () => 50n,
    getBlock: async () => ({ number: 765_432n, timestamp: 86_402n }),
  }),
}));
vi.mock("../services/passkey-directory-adapters", () => ({
  createPasskeyAddressDeriver: () => derive,
  createSqlitePasskeyDirectoryStore: () => ({ findByName: record }),
}));

const REGISTRAR = getAddress("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
const RECEIVER = getAddress("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
const ACCOUNT = getAddress("0xcccccccccccccccccccccccccccccccccccccccc");
const KEY = ("0x" + "12".repeat(32)) as `0x${string}`;
const ATTESTOR = privateKeyToAccount(KEY).address;
const env = {
  ENS_MEMBER_REGISTRAR_ADDRESS: REGISTRAR,
  ENS_ETHEREUM_RECEIVER_ADDRESS: RECEIVER,
  ENS_NAME_GRANT_SIGNING_KEY: KEY,
  ENS_REGISTRATION_POSTHOG_KEY: "phc_test",
  ENS_APPROVED_GARDEN_NAMES: '["future-garden"]',
};
const request = { userName: "alice", account: ACCOUNT, requestGrant: true };
const fetchFlags = vi.fn();
const flag = "profile-ens-registration";

function makeRegistration(overrides: Record<string, string | undefined> = {}) {
  return createPasskeyEnsRegistration(
    arbitrum,
    "http://example.invalid",
    () => "http://example.invalid",
    { ...env, ...overrides }
  );
}

function chainState(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    importOpen: false,
    nameAttestor: ATTESTOR,
    l1Receiver: RECEIVER,
    l2Sender: REGISTRAR,
    ensModule: REGISTRAR,
    ownerToSlug: "",
    available: true,
    hats: RECEIVER,
    protocolHatId: 1n,
    isWearerOfHat: true,
    sponsoredClaimUsed: false,
    sponsoredSendsLeftToday: [2n, 1n],
    sponsorship: [10n, 1, 3, 1, 3, 2],
    getRegistrationFee: 5n,
    totalPendingRefunds: 0n,
    ...overrides,
  };
  read.mockImplementation(async ({ functionName }: { functionName: string }) => {
    if (!(functionName in values)) throw Error("Unexpected read: " + functionName);
    return values[functionName];
  });
}

describe("directory-backed username grants", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    record.mockResolvedValue({ userName: "alice" });
    derive.mockResolvedValue(ACCOUNT);
    fetchFlags
      .mockReset()
      .mockImplementation(async () =>
        Response.json({ errorsWhileComputingFlags: false, flags: { [flag]: { enabled: true } } })
      );
    vi.stubGlobal("fetch", fetchFlags);
    chainState();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("requires a signer, a PostHog token, and an explicit approved garden roster", () => {
    expect(makeRegistration({ ENS_NAME_GRANT_SIGNING_KEY: undefined })).toBeUndefined();
    expect(makeRegistration({ ENS_REGISTRATION_POSTHOG_KEY: undefined })).toBeUndefined();
    expect(makeRegistration({ ENS_APPROVED_GARDEN_NAMES: "" })).toBeUndefined();
  });

  it("refuses new grants after the runtime flag is disabled or cannot be evaluated", async () => {
    const registration = makeRegistration()!;
    expect(await registration({ ...request, requestGrant: false })).toEqual({
      status: "ready",
      checkedAt: 86_402,
    });
    read.mockClear();
    fetchFlags.mockImplementationOnce(async () =>
      Response.json({ errorsWhileComputingFlags: false, flags: {} })
    );
    fetchFlags.mockRejectedValueOnce(new Error("PostHog unavailable"));
    fetchFlags.mockImplementationOnce(async () =>
      Response.json({ errorsWhileComputingFlags: true, flags: { [flag]: { enabled: true } } })
    );
    expect(await registration(request)).toEqual({ status: "off" });
    expect(await registration(request)).toEqual({ status: "off" });
    expect(await registration(request)).toEqual({ status: "off" });
    expect(read).not.toHaveBeenCalled();
    const payload = JSON.parse(fetchFlags.mock.calls[0][1].body);
    expect(payload).toEqual({
      api_key: "phc_test",
      distinct_id: "green-goods-ens-registration",
      flag_keys_to_evaluate: [flag],
      geoip_disable: true,
    });
  });

  it.each([
    { importOpen: true },
    { nameAttestor: zeroAddress },
    { l2Sender: zeroAddress },
    { ensModule: zeroAddress },
  ])("keeps the grant endpoint off before the verified cutover", async (overrides) => {
    chainState(overrides);
    expect(await makeRegistration()!(request)).toEqual({ status: "off" });
  });

  it("refuses a different account, approved garden names, and accounts without the member hat", async () => {
    const registration = makeRegistration()!;
    expect(await registration({ ...request, account: RECEIVER })).toEqual({ status: "ineligible" });
    record.mockResolvedValue({ userName: "future-garden" });
    expect(await registration({ ...request, userName: "future-garden" })).toEqual({
      status: "unavailable",
    });
    chainState({ isWearerOfHat: false });
    expect(await registration(request)).toEqual({ status: "ineligible" });
  });

  it("publishes the retry time when the sponsored member allowance is spent", async () => {
    chainState({ sponsoredSendsLeftToday: [0n, 1n] });
    expect(await makeRegistration()!(request)).toEqual({
      status: "sponsorship-unavailable",
      retryAt: 172_800,
    });
  });

  it("returns status without a grant and signs only the exact directory name on an explicit request", async () => {
    const registration = makeRegistration()!;
    expect(await registration({ ...request, requestGrant: false })).toEqual({
      status: "ready",
      checkedAt: 86_402,
    });
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({ functionName: "ownerToSlug", blockNumber: 765_432n })
    );
    const outcome = await registration(request);
    if (outcome.status !== "grant") throw new Error("Expected a grant");
    expect(outcome.grant).toMatchObject({
      chainId: 42161,
      registrar: REGISTRAR,
      account: ACCOUNT,
      name: "alice",
      deadline: 86_702,
    });

    expect(
      await verifyTypedData({
        address: ATTESTOR as Address,
        domain: {
          name: "Green Goods Names",
          version: "1",
          chainId: 42161,
          verifyingContract: REGISTRAR,
        },
        types: {
          NameGrant: [
            { name: "account", type: "address" },
            { name: "name", type: "string" },
            { name: "deadline", type: "uint256" },
          ],
        },
        primaryType: "NameGrant",
        message: { account: ACCOUNT, name: "alice", deadline: 86_702n },
        signature: outcome.grant.signature,
      })
    ).toBe(true);
  });
});
