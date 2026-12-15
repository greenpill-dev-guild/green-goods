import { Database } from "bun:sqlite";
import { type Address, PUBLIC_AGENT_ROUTES } from "@green-goods/shared/public-contracts";
import { encodeGardenJoinStewardAuthorization } from "@green-goods/shared/public-contracts/join-requests";
import { describe, expect, it, vi } from "vitest";
import { InMemoryPublicRateLimiter } from "../api/public-protection";
import { createServer, type ServerDeps } from "../api/server";
import { createMemberEmailStore } from "../services/db/member-emails";
import { createGardenJoinRequestCountGrants } from "../services/garden-join-request-count-grants";
import { createGardenJoinRequestCipher } from "../services/garden-join-requests";
import type { GardenJoinRequestChainReader } from "../services/garden-join-requests-chain";
import type { GardenRoleChainReader } from "../services/garden-roles-chain";
import {
  MemberEmailAccountError,
  type MemberEmailAccounts,
} from "../services/member-email-accounts";
import { createResendMemberNoticeSender } from "../services/member-email-notice";
import { createMemberEmailCipher } from "../services/member-emails";

const ORIGIN = "https://admin.greengoods.app";
const CHAIN_ID = 42161;
const GARDEN = "0x1111111111111111111111111111111111111111" as const;
const OTHER_GARDEN = "0x7777777777777777777777777777777777777777" as const;
/** A contract posing as a garden: its role views would say yes to anyone. */
const POSING_GARDEN = "0x2222222222222222222222222222222222222222" as const;
const STEWARD = "0x3333333333333333333333333333333333333333" as const;
const STRANGER = "0x9999999999999999999999999999999999999999" as const;
const MEMBER = "0x5555555555555555555555555555555555555555" as const;
const NEWCOMER = "0x6666666666666666666666666666666666666666" as const;
const LEFT = "0x8888888888888888888888888888888888888888" as const;
const NOW = Date.UTC(2026, 11, 14, 12);
const DAY = 24 * 60 * 60 * 1000;

/** Each email signs in to the account named after it, so a test can add several people. */
const ACCOUNT_FOR: Record<string, Address> = {
  "member@example.org": MEMBER,
  "newcomer@example.org": NEWCOMER,
  "left@example.org": LEFT,
};

function createApp(overrides: Partial<ServerDeps> = {}) {
  let now = NOW;
  const grants = createGardenJoinRequestCountGrants(createGardenJoinRequestCipher("11".repeat(32)));
  const store = createMemberEmailStore(
    new Database(":memory:"),
    createMemberEmailCipher("22".repeat(32))
  );
  const accounts = {
    resolve: vi.fn<MemberEmailAccounts["resolve"]>(async (email) => ({
      address: ACCOUNT_FOR[email] ?? MEMBER,
      ownerAddress: "0x4444444444444444444444444444444444444444",
      created: true,
    })),
  };
  const holders = new Set<string>([MEMBER, NEWCOMER]);
  const roles = {
    isGreenGoodsGarden: vi.fn<GardenRoleChainReader["isGreenGoodsGarden"]>(
      async (garden) => garden !== POSING_GARDEN
    ),
    holdsRole: vi.fn<GardenRoleChainReader["holdsRole"]>(async (_garden, account) =>
      holders.has(account)
    ),
    holdingAnyRole: vi.fn<GardenRoleChainReader["holdingAnyRole"]>(async (_garden, accounts) =>
      accounts.map((account) => holders.has(account))
    ),
    gardenName: vi.fn<GardenRoleChainReader["gardenName"]>(async () => "Rio <Verde>"),
  };
  const resend = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ id: "email_1" })
  );
  const stewardship = {
    canManage: vi.fn(async (_garden: Address, account: Address) => account === STEWARD),
  } as unknown as GardenJoinRequestChainReader;
  const app = createServer({
    isAIReady: () => true,
    allowedOrigins: new Set([ORIGIN]),
    publicRateLimiter: new InMemoryPublicRateLimiter(),
    trustedProxy: { allowTestSocketIp: true },
    fundingSweepIntervalMs: 0,
    chatMessageSweepIntervalMs: 0,
    gardenJoinRequestSweepIntervalMs: 0,
    gardenJoinRequestChainId: CHAIN_ID,
    gardenJoinRequestChainReader: stewardship,
    gardenJoinRequestCountGrants: grants,
    memberEmailStore: store,
    memberEmailAccounts: accounts,
    memberEmailChainReader: roles,
    memberEmailNotices: createResendMemberNoticeSender({
      apiKey: "re_test",
      from: "Green Goods <hello@greengoods.app>",
      fetch: resend as unknown as typeof fetch,
    }),
    memberEmailSweepIntervalMs: 0,
    memberEmailRoleRetryDelaysMs: [0],
    now: () => now,
    ...overrides,
  });
  const grantFor = (account: Address, chainId = CHAIN_ID) =>
    encodeGardenJoinStewardAuthorization(
      grants.issueStewardRead({ chainId, accountAddress: account }, NOW).token
    );
  const post = (path: string, body: unknown, authorization: string | null = grantFor(STEWARD)) =>
    app.request(path, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "x-gg-test-socket-ip": "198.51.100.10",
        "content-type": "application/json",
        ...(authorization ? { authorization } : {}),
      },
      body: JSON.stringify(body),
    });
  const add = (email: string, garden: Address = GARDEN) =>
    post(PUBLIC_AGENT_ROUTES.memberEmailAccount, { chainId: CHAIN_ID, garden, email });
  const read = (addresses: Address[], garden: Address = GARDEN) =>
    post(PUBLIC_AGENT_ROUTES.memberEmailRead, { chainId: CHAIN_ID, garden, addresses });
  const notice = (body: Record<string, unknown> = {}) =>
    post(PUBLIC_AGENT_ROUTES.memberEmailNotice, {
      chainId: CHAIN_ID,
      garden: GARDEN,
      address: MEMBER,
      role: "gardener",
      locale: "es",
      ...body,
    });
  return {
    app,
    store,
    accounts,
    roles,
    resend,
    stewardship,
    holders,
    grantFor,
    post,
    add,
    read,
    notice,
    setNow: (value: number) => {
      now = value;
    },
  };
}

describe("member email routes", () => {
  it("sets up a new email's account or reads an existing one, and keeps the email for the garden", async () => {
    const { add, read, accounts } = createApp();
    accounts.resolve.mockResolvedValueOnce({
      address: MEMBER,
      ownerAddress: "0x4444444444444444444444444444444444444444",
      created: false,
    });

    const existing = await add("  Member@Example.org ");
    expect(existing.status).toBe(200);
    expect(await existing.json()).toEqual({ ok: true, address: MEMBER, created: false });
    const created = await add("newcomer@example.org");
    expect(await created.json()).toEqual({ ok: true, address: NEWCOMER, created: true });
    expect(accounts.resolve.mock.calls.map(([email]) => email)).toEqual([
      "member@example.org",
      "newcomer@example.org",
    ]);

    const emails = await read([MEMBER, NEWCOMER]);
    expect(await emails.json()).toEqual({
      ok: true,
      emails: { [MEMBER]: "member@example.org", [NEWCOMER]: "newcomer@example.org" },
    });
  });

  it.each([
    ["an invalid email", { email: "not-an-email" }, undefined, 400, "invalid_email"],
    ["no steward grant", {}, null, 401, "grant_required"],
    ["a grant for another chain", {}, "otherChain", 401, "grant_required"],
    ["another chain in the body", { chainId: 1 }, undefined, 400, "chain_unsupported"],
    ["a caller who stewards nothing here", {}, "stranger", 403, "garden_role_required"],
    [
      "a contract posing as a garden",
      { garden: POSING_GARDEN },
      undefined,
      403,
      "garden_role_required",
    ],
  ] as const)("refuses %s before asking Openfort", async (_case, body, grant, status, errorCode) => {
    const app = createApp();
    const authorization =
      grant === null
        ? null
        : grant === "otherChain"
          ? app.grantFor(STEWARD, 1)
          : grant === "stranger"
            ? app.grantFor(STRANGER)
            : app.grantFor(STEWARD);
    const response = await app.post(
      PUBLIC_AGENT_ROUTES.memberEmailAccount,
      { chainId: CHAIN_ID, garden: GARDEN, email: "member@example.org", ...body },
      authorization
    );
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ ok: false, errorCode });
    expect(app.accounts.resolve).not.toHaveBeenCalled();
  });

  it("refuses a contract posing as a garden on every route, before its own views are read", async () => {
    const { add, notice, read, accounts, roles, resend, stewardship } = createApp();
    for (const response of [
      await add("member@example.org", POSING_GARDEN),
      await notice({ garden: POSING_GARDEN }),
      await read([MEMBER], POSING_GARDEN),
    ]) {
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ errorCode: "garden_role_required" });
    }
    expect(stewardship.canManage).not.toHaveBeenCalled();
    expect(accounts.resolve).not.toHaveBeenCalled();
    expect(roles.holdsRole).not.toHaveBeenCalled();
    expect(roles.holdingAnyRole).not.toHaveBeenCalled();
    expect(resend).not.toHaveBeenCalled();
  });

  it("says an account is not ready when its user has no wallet yet", async () => {
    const { add, accounts } = createApp();
    accounts.resolve.mockRejectedValueOnce(
      new MemberEmailAccountError("account_not_ready", "no wallet")
    );
    const response = await add("member@example.org");
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ errorCode: "account_not_ready" });
  });

  it("sends a notice once per role, in the person's language, through Resend", async () => {
    const { add, notice, resend } = createApp();
    await add("member@example.org");

    const first = await notice();
    expect(await first.json()).toEqual({ ok: true, sent: true });
    expect(resend).toHaveBeenCalledTimes(1);
    const [url, init] = resend.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    const headers = init?.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer re_test");
    expect(headers["idempotency-key"]).toBe(
      `member-notice:${CHAIN_ID}:${GARDEN}:${MEMBER}:gardener`
    );
    const sent = JSON.parse(String(init?.body));
    expect(sent).toMatchObject({
      from: "Green Goods <hello@greengoods.app>",
      to: ["member@example.org"],
      subject: "Te agregaron a Rio <Verde> en Green Goods",
    });
    expect(sent.text).toContain("como jardinero");
    expect(sent.html).toContain("Rio &lt;Verde&gt;");

    expect(await (await notice()).json()).toEqual({ ok: true, sent: false });
    expect(resend).toHaveBeenCalledTimes(1);
    expect(await (await notice({ role: "funder", locale: "en" })).json()).toEqual({
      ok: true,
      sent: true,
    });
  });

  it("refuses a notice for a role the chain does not show, or for someone with no email here", async () => {
    const { add, notice, resend } = createApp();
    await add("left@example.org");

    const notHeld = await notice({ address: LEFT });
    expect(notHeld.status).toBe(409);
    expect(await notHeld.json()).toMatchObject({ errorCode: "role_not_held" });
    const noEmail = await notice({ address: NEWCOMER });
    expect(noEmail.status).toBe(404);
    expect(await noEmail.json()).toMatchObject({ errorCode: "not_found" });
    expect(resend).not.toHaveBeenCalled();
  });

  it("reads the role again when the chain has not caught up with the add yet", async () => {
    const { add, notice, roles } = createApp();
    await add("member@example.org");
    roles.holdsRole.mockResolvedValueOnce(false);
    expect(await (await notice()).json()).toEqual({ ok: true, sent: true });
    expect(roles.holdsRole).toHaveBeenCalledTimes(2);
  });

  it("adds no one by email without Resend, and retries a send Resend refused", async () => {
    const off = createApp({ memberEmailNotices: undefined });
    for (const response of [await off.add("member@example.org"), await off.notice()]) {
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ errorCode: "provider_unavailable" });
    }
    expect(off.accounts.resolve).not.toHaveBeenCalled();

    const flaky = createApp();
    await flaky.add("member@example.org");
    flaky.resend.mockResolvedValueOnce(new Response("busy", { status: 500 }));
    expect((await flaky.notice()).status).toBe(503);
    expect(await (await flaky.notice()).json()).toEqual({ ok: true, sent: true });
  });

  it("reads only emails added to this garden, for people who hold a role in it", async () => {
    const { add, read, roles } = createApp();
    await add("member@example.org");
    await add("newcomer@example.org", OTHER_GARDEN);
    await add("left@example.org");

    const response = await read([MEMBER, NEWCOMER, LEFT, STRANGER]);
    // The newcomer holds a role here too, but their email was given to the other garden.
    expect(await response.json()).toEqual({ ok: true, emails: { [MEMBER]: "member@example.org" } });
    expect(roles.holdingAnyRole).toHaveBeenCalledWith(GARDEN, [MEMBER, LEFT]);
  });

  it("drops a link whose person holds no role once its grace period ends, and the email with it", async () => {
    const { add, read, store, setNow, holders } = createApp();
    await add("left@example.org");

    await read([LEFT]);
    expect(store.linkedEmails(CHAIN_ID, GARDEN, [LEFT])).toHaveLength(1);

    setNow(NOW + 8 * DAY);
    expect(await (await read([LEFT])).json()).toEqual({ ok: true, emails: {} });
    holders.add(LEFT);
    expect(await (await read([LEFT])).json()).toEqual({ ok: true, emails: {} });
    expect(store.linkedEmails(CHAIN_ID, GARDEN, [LEFT])).toEqual([]);
  });

  it("sweeps links past their grace period when the server starts, not only on its interval", async () => {
    const store = createMemberEmailStore(
      new Database(":memory:"),
      createMemberEmailCipher("22".repeat(32))
    );
    store.saveEmailLink({
      address: LEFT,
      email: "left@example.org",
      chainId: CHAIN_ID,
      garden: GARDEN,
      addedBy: STEWARD,
      now: new Date(NOW - 8 * DAY).toISOString(),
    });
    const { app } = createApp({ memberEmailStore: store, memberEmailSweepIntervalMs: DAY });
    try {
      await vi.waitFor(() => expect(store.linkedEmails(CHAIN_ID, GARDEN, [LEFT])).toEqual([]));
    } finally {
      await app.close?.();
    }
  });

  it("tells the Hub it can add by email only while every piece is configured", async () => {
    const joinRequests: Partial<ServerDeps> = {
      gardenJoinRequestsEnabled: true,
      gardenJoinRequestStore: {} as NonNullable<ServerDeps["gardenJoinRequestStore"]>,
      gardenJoinRequestSignatureVerifier: vi.fn(async () => true),
    };
    const availability = async (overrides: Partial<ServerDeps>) => {
      const { app } = createApp({ ...joinRequests, ...overrides });
      const response = await app.request("/public/features/garden-join-requests", {
        headers: { origin: ORIGIN },
      });
      return response.json();
    };
    expect(await availability({})).toMatchObject({ enabled: true, memberEmails: true });
    expect(await availability({ memberEmailNotices: undefined })).toMatchObject({
      enabled: true,
      memberEmails: false,
    });
    expect(await availability({ memberEmailAccounts: undefined })).toMatchObject({
      memberEmails: false,
    });
    expect(await availability({ gardenJoinRequestCountGrants: undefined })).toMatchObject({
      memberEmails: false,
    });
  });

  it("answers provider_unavailable while the feature is not configured", async () => {
    const { add } = createApp({ memberEmailAccounts: undefined });
    const response = await add("member@example.org");
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ errorCode: "provider_unavailable" });
  });
});
