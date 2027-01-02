import * as analytics from "../services/analytics";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrum } from "viem/chains";
import { createGardenJoinRequestSignatureVerifier } from "../services/garden-join-requests-verifier";
import {
  buildGardenJoinProofMessage,
  buildGardenJoinRequestPath,
  buildGardenJoinRequestResolvePath,
  encodeGardenJoinAuthorization,
  encodeGardenJoinCountAuthorization,
  encodeGardenJoinStewardAuthorization,
  buildGardenJoinStewardGrantMessage,
  GARDEN_JOIN_REQUEST_ROUTES,
  type GardenJoinStewardGrantProof,
  type GardenJoinProofAction,
  type GardenJoinProofEnvelope,
} from "@green-goods/shared/public-contracts/join-requests";
import type { Address } from "@green-goods/shared/public-contracts";
import { describe, expect, it, vi } from "vitest";
import { InMemoryPublicRateLimiter } from "../api/public-protection";
import { createServer } from "../api/server";
import { createGardenJoinRequestCountGrants } from "../services/garden-join-request-count-grants";
import { MemoryGardenJoinRequestStore } from "../services/garden-join-request-memory-store";
import {
  createGardenJoinRequestCipher,
  GardenJoinRequestRateLimitPressure,
} from "../services/garden-join-requests";
import { initAgentAnalytics, resetAgentAnalyticsForTests } from "../services/analytics";
import { logger } from "../services/logger";
import type { AccountSignatureVerifier } from "../services/account-signatures";
import { mockPostHog } from "./setup";

const ORIGIN = "https://greengoods.app";
const CHAIN_ID = 42161;
const GARDEN = "0x1111111111111111111111111111111111111111" as const;
const SECOND_GARDEN = "0x7777777777777777777777777777777777777777" as const;
const APPLICANT = "0x2222222222222222222222222222222222222222" as const;
const OPERATOR = "0x3333333333333333333333333333333333333333" as const;
const NOW = Date.UTC(2026, 7, 27, 12);
let nonce = 0;

function proof(
  action: GardenJoinProofAction,
  accountAddress: GardenJoinProofEnvelope["accountAddress"] = APPLICANT,
  overrides: Partial<GardenJoinProofEnvelope> = {}
): GardenJoinProofEnvelope {
  nonce += 1;
  return {
    version: 1,
    chainId: CHAIN_ID,
    gardenAddress: GARDEN,
    accountAddress,
    action,
    nonce: `0x${nonce.toString(16).padStart(64, "0")}`,
    issuedAt: Math.floor(NOW / 1000),
    expiresAt: Math.floor(NOW / 1000) + 300,
    signature: "0x1234",
    ...overrides,
  };
}

function headers(
  joinProof: GardenJoinProofEnvelope,
  origin = ORIGIN,
  testSocketIp = "198.51.100.10"
) {
  return {
    origin,
    "x-gg-test-socket-ip": testSocketIp,
    "content-type": "application/json",
    authorization: encodeGardenJoinAuthorization(joinProof),
  };
}

/**
 * Origins for a rotation test: `originAt(1)` to `originAt(count)`, then `originAt("next")`. The
 * app answers only the origins it lists, so pass `listed` to `createApp`.
 */
function rotatingOrigins(label: string, count: number) {
  const originAt = (suffix: number | "next") => `https://${label}-${suffix}.greengoods.app`;
  const listed = Array.from({ length: count }, (_, index) => originAt(index + 1));
  listed.push(originAt("next"));
  return { originAt, listed };
}

function createApp(
  options: {
    signatureVerifier?: AccountSignatureVerifier;
    now?: () => number;
    origins?: readonly string[];
  } = {}
) {
  let requestId = 0;
  const cipher = createGardenJoinRequestCipher("11".repeat(32));
  const store = new MemoryGardenJoinRequestStore(cipher, {
    id: () => `request-${++requestId}`,
  });
  const countGrants = createGardenJoinRequestCountGrants(cipher);
  const rateLimitPressure = new GardenJoinRequestRateLimitPressure();
  let applicantIsMember = false;
  let applicantIsSteward = false;
  let openJoining = false;
  const chainReader = {
    isMember: vi.fn(
      async (_garden: Address, account: Address) =>
        account.toLowerCase() === APPLICANT && applicantIsMember
    ),
    canManage: vi.fn(
      async (_garden: Address, account: Address) => account.toLowerCase() === OPERATOR
    ),
    areMembers: vi.fn(async (_garden: Address, accounts: readonly Address[]) =>
      accounts.map((account) => account.toLowerCase() === APPLICANT && applicantIsMember)
    ),
    isSteward: vi.fn(
      async (_garden: Address, account: Address) =>
        account.toLowerCase() === APPLICANT && applicantIsSteward
    ),
    areStewards: vi.fn(async (_garden: Address, accounts: readonly Address[]) =>
      accounts.map((account) => account.toLowerCase() === APPLICANT && applicantIsSteward)
    ),
    isOpenJoining: vi.fn(async (_garden: Address) => openJoining),
  };
  const app = createServer({
    isAIReady: () => true,
    allowedOrigins: new Set([ORIGIN, ...(options.origins ?? [])]),
    publicRateLimiter: new InMemoryPublicRateLimiter(),
    trustedProxy: { allowTestSocketIp: true },
    gardenJoinRequestsEnabled: true,
    gardenJoinRequestStore: store,
    gardenJoinRequestRateLimitPressure: rateLimitPressure,
    gardenJoinRequestChainId: CHAIN_ID,
    gardenJoinRequestChainReader: chainReader,
    gardenJoinRequestSignatureVerifier: options.signatureVerifier ?? vi.fn(async () => true),
    gardenJoinRequestCountGrants: countGrants,
    gardenJoinRequestSweepIntervalMs: 0,
    now: options.now ?? (() => NOW),
  });
  return {
    app,
    store,
    countGrants,
    rateLimitPressure,
    chainReader,
    setMember: (value: boolean) => (applicantIsMember = value),
    setSteward: (value: boolean) => (applicantIsSteward = value),
    setOpenJoining: (value: boolean) => (openJoining = value),
  };
}

async function submit(app: ReturnType<typeof createServer>) {
  return app.request(`/public/gardens/${GARDEN}/join-requests`, {
    method: "POST",
    headers: headers(proof("create")),
    body: JSON.stringify({
      displayName: "Maya",
      note: "I would like to help with the food forest.",
      requestedVia: "garden_detail",
    }),
  });
}

async function submitSteward(
  app: ReturnType<typeof createServer>,
  overrides: Partial<GardenJoinProofEnvelope> = {}
) {
  return app.request(`/public/gardens/${GARDEN}/join-requests`, {
    method: "POST",
    headers: headers(proof("create", APPLICANT, { kind: "steward_access", ...overrides })),
    body: JSON.stringify({
      kind: "steward_access",
      displayName: "Maya",
      requestedVia: "admin_access",
    }),
  });
}

async function submitFor(
  app: ReturnType<typeof createServer>,
  accountAddress: GardenJoinProofEnvelope["accountAddress"]
) {
  return submitForGarden(app, GARDEN, accountAddress);
}

async function submitForGarden(
  app: ReturnType<typeof createServer>,
  gardenAddress: Address,
  accountAddress: GardenJoinProofEnvelope["accountAddress"],
  origin = ORIGIN,
  testSocketIp = "198.51.100.10"
) {
  return app.request(`/public/gardens/${gardenAddress}/join-requests`, {
    method: "POST",
    headers: headers(proof("create", accountAddress, { gardenAddress }), origin, testSocketIp),
    body: JSON.stringify({ displayName: "Maya", requestedVia: "garden_detail" }),
  });
}

function readCount(
  app: ReturnType<typeof createServer>,
  authorization?: string,
  gardenAddress: Address = GARDEN,
  kind?: string
) {
  const query = kind === undefined ? "" : `?kind=${encodeURIComponent(kind)}`;
  return app.request(`/public/gardens/${gardenAddress}/join-requests/count${query}`, {
    headers: {
      origin: ORIGIN,
      "x-gg-test-socket-ip": "198.51.100.10",
      ...(authorization ? { authorization } : {}),
    },
  });
}

function stewardGrantProof(
  accountAddress: Address = OPERATOR,
  overrides: Partial<GardenJoinStewardGrantProof> = {}
): GardenJoinStewardGrantProof {
  nonce += 1;
  return {
    version: 1,
    chainId: CHAIN_ID,
    origin: ORIGIN,
    accountAddress,
    nonce: `0x${nonce.toString(16).padStart(64, "0")}`,
    issuedAt: Math.floor(NOW / 1000),
    expiresAt: Math.floor(NOW / 1000) + 300,
    signature: "0x1234",
    ...overrides,
  };
}

function requestStewardGrant(app: ReturnType<typeof createServer>, body: unknown, origin = ORIGIN) {
  return app.request("/public/join-requests/steward-grant", {
    method: "POST",
    headers: {
      origin,
      "x-gg-test-socket-ip": "198.51.100.10",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function listWithAuthorization(
  app: ReturnType<typeof createServer>,
  authorization: string | undefined,
  kind?: string
) {
  const query = kind ? `&kind=${encodeURIComponent(kind)}` : "";
  return app.request(`/public/gardens/${GARDEN}/join-requests?state=pending&limit=25${query}`, {
    headers: {
      origin: ORIGIN,
      "x-gg-test-socket-ip": "198.51.100.10",
      ...(authorization ? { authorization } : {}),
    },
  });
}

describe("steward read grant (PRD-1694)", () => {
  it("lets a steward list who is asking, notes included, with no signature after sign-in", async () => {
    const signatureVerifier = vi.fn(async () => true);
    const { app, chainReader } = createApp({ signatureVerifier });
    await submit(app);
    await submitSteward(app);

    const issued = await requestStewardGrant(app, { proof: stewardGrantProof() });
    expect(issued.status).toBe(200);
    const { grant } = await issued.json();
    expect(grant.expiresAt).toBe(Math.floor(NOW / 1000) + 30 * 24 * 60 * 60);

    signatureVerifier.mockClear();
    const listed = await listWithAuthorization(
      app,
      encodeGardenJoinStewardAuthorization(grant.token)
    );
    expect(listed.status).toBe(200);
    const body = await listed.json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      displayName: "Maya",
      note: "I would like to help with the food forest.",
    });
    const stewardQueue = await listWithAuthorization(
      app,
      encodeGardenJoinStewardAuthorization(grant.token),
      "steward_access"
    );
    expect((await stewardQueue.json()).items).toHaveLength(1);
    const counted = await readCount(app, encodeGardenJoinStewardAuthorization(grant.token));
    expect(await counted.json()).toEqual({ ok: true, waiting: 2 });
    expect(signatureVerifier).not.toHaveBeenCalled();
    expect(chainReader.canManage).toHaveBeenCalledWith(GARDEN, OPERATOR);
  });

  it("verifies the sign-in message with the account's real signature, once", async () => {
    const account = privateKeyToAccount(`0x${"ab".repeat(32)}`);
    const verifier = createGardenJoinRequestSignatureVerifier({
      chain: arbitrum,
      rpcUrl: "http://127.0.0.1:3009",
    });
    const { app } = createApp({ signatureVerifier: verifier });
    const unsigned = stewardGrantProof(account.address.toLowerCase() as Address);
    const { signature: _unused, ...message } = unsigned;
    const signature = await account.signMessage({
      message: buildGardenJoinStewardGrantMessage(message),
    });
    const signed = { ...unsigned, signature };

    expect((await requestStewardGrant(app, { proof: signed })).status).toBe(200);
    // A proof is used once.
    expect((await requestStewardGrant(app, { proof: signed })).status).toBe(401);
    // Another account's address under the same signature is refused.
    // Another account's address under the same signature is refused: the account has no code
    // that could vouch for it either.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ jsonrpc: "2.0", id: 1, result: "0x" }))
    );
    try {
      const forged = { ...signed, accountAddress: OPERATOR, nonce: stewardGrantProof().nonce };
      const refused = await requestStewardGrant(app, { proof: forged });
      expect(refused.status).toBe(401);
      expect(await refused.json()).not.toHaveProperty("grant");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns nothing to an account that is not a steward of the garden, names and notes least of all", async () => {
    const { app } = createApp();
    await submit(app);
    const issued = await requestStewardGrant(app, { proof: stewardGrantProof(APPLICANT) });
    const { grant } = await issued.json();

    const listed = await listWithAuthorization(
      app,
      encodeGardenJoinStewardAuthorization(grant.token)
    );
    expect(listed.status).toBe(403);
    const body = await listed.json();
    expect(body).not.toHaveProperty("items");
    expect(JSON.stringify(body)).not.toContain("Maya");
    expect(JSON.stringify(body)).not.toContain("food forest");
    expect((await readCount(app, encodeGardenJoinStewardAuthorization(grant.token))).status).toBe(
      403
    );
  });

  it("refuses a missing, expired, tampered or other-chain grant before reading the role", async () => {
    let now = NOW;
    const { app, chainReader, countGrants } = createApp({ now: () => now });
    await submit(app);
    const { grant } = await (await requestStewardGrant(app, { proof: stewardGrantProof() })).json();
    chainReader.canManage.mockClear();

    // No authorization at all asks for a signed proof, and reads nothing.
    const missing = await listWithAuthorization(app, undefined);
    expect([400, 401]).toContain(missing.status);
    expect(await missing.json()).not.toHaveProperty("items");

    const [payload, mac] = grant.token.split(".");
    const tampered = `${payload}.${mac.slice(0, -2)}xx`;
    const otherChain = countGrants.issueStewardRead(
      { chainId: 1, accountAddress: OPERATOR },
      NOW
    ).token;
    // A count grant reads one number, never the queue.
    const countOnly = countGrants.issue(
      { chainId: CHAIN_ID, gardenAddress: GARDEN, accountAddress: OPERATOR },
      NOW
    ).token;
    for (const token of [tampered, otherChain, countOnly, "not-a-token"]) {
      const refused = await listWithAuthorization(app, encodeGardenJoinStewardAuthorization(token));
      expect(refused.status).toBe(401);
      expect(await refused.json()).not.toHaveProperty("items");
    }

    now = NOW + 30 * 24 * 60 * 60 * 1000;
    const expired = await listWithAuthorization(
      app,
      encodeGardenJoinStewardAuthorization(grant.token)
    );
    expect(expired.status).toBe(401);
    expect(await expired.json()).not.toHaveProperty("items");
    expect((await readCount(app, encodeGardenJoinStewardAuthorization(grant.token))).status).toBe(
      401
    );
    expect(chainReader.canManage).not.toHaveBeenCalled();
  });

  it("accepts a sign-in only from the origin it names, and refuses one that names none", async () => {
    const other = "https://other.greengoods.app";
    const { app } = createApp({ origins: [other] });
    // Signed for one allowed origin, sent from another.
    const elsewhere = await requestStewardGrant(app, { proof: stewardGrantProof() }, other);
    expect(elsewhere.status).toBe(401);
    expect(await elsewhere.json()).not.toHaveProperty("grant");
    // A lookalike page's origin, sent as if from the Hub.
    const lookalike = await requestStewardGrant(app, {
      proof: stewardGrantProof(OPERATOR, { origin: "https://greengoods.app.evil.example" }),
    });
    expect(lookalike.status).toBe(401);
    const { origin: _omitted, ...unnamed } = stewardGrantProof();
    expect((await requestStewardGrant(app, { proof: unnamed })).status).toBe(400);
    expect(
      (
        await requestStewardGrant(app, {
          proof: stewardGrantProof(OPERATOR, { origin: "http://greengoods.app" }),
        })
      ).status
    ).toBe(400);
    expect((await requestStewardGrant(app, { proof: stewardGrantProof() })).status).toBe(200);
  });

  it("keeps count grants and steward grants apart, each under its own key", async () => {
    const { app, countGrants } = createApp();
    await submit(app);
    const countGrant = countGrants.issue(
      { chainId: CHAIN_ID, gardenAddress: GARDEN, accountAddress: OPERATOR },
      NOW
    ).token;
    const stewardGrant = countGrants.issueStewardRead(
      { chainId: CHAIN_ID, accountAddress: OPERATOR },
      NOW
    ).token;
    // A count grant sent as a steward grant reads no queue, and no count either.
    const listed = await listWithAuthorization(
      app,
      encodeGardenJoinStewardAuthorization(countGrant)
    );
    expect(listed.status).toBe(401);
    expect(await listed.json()).not.toHaveProperty("items");
    expect((await readCount(app, encodeGardenJoinStewardAuthorization(countGrant))).status).toBe(
      401
    );
    // A steward grant sent as a count grant is refused too.
    expect((await readCount(app, encodeGardenJoinCountAuthorization(stewardGrant))).status).toBe(
      401
    );
    expect(countGrants.verify(countGrant, NOW, "steward_read")).toBeUndefined();
    expect(countGrants.verify(stewardGrant, NOW, "count")).toBeUndefined();
  });

  it("refuses an oversized body before reading it, and a proof that expires during verification", async () => {
    let now = NOW;
    const signatureVerifier = vi.fn(async () => {
      // Verification outlasts the proof's five minutes.
      now = NOW + 301 * 1000;
      return true;
    });
    const { app } = createApp({ signatureVerifier, now: () => now });
    const padded = await requestStewardGrant(app, {
      proof: stewardGrantProof(),
      padding: "x".repeat(8 * 1024),
    });
    expect(padded.status).toBe(413);
    expect(signatureVerifier).not.toHaveBeenCalled();

    const late = await requestStewardGrant(app, { proof: stewardGrantProof() });
    expect(late.status).toBe(401);
    expect(await late.json()).not.toHaveProperty("grant");
  });

  it("refuses a stale or malformed sign-in proof without issuing a grant", async () => {
    const { app } = createApp();
    const stale = stewardGrantProof(OPERATOR, {
      issuedAt: Math.floor(NOW / 1000) - 600,
      expiresAt: Math.floor(NOW / 1000) - 300,
    });
    const expired = await requestStewardGrant(app, { proof: stale });
    expect(expired.status).toBe(401);
    expect(await expired.json()).not.toHaveProperty("grant");
    const wrongChain = await requestStewardGrant(app, {
      proof: stewardGrantProof(OPERATOR, { chainId: 1 }),
    });
    expect(wrongChain.status).toBe(400);
    expect((await requestStewardGrant(app, {})).status).toBe(400);
  });
});

describe("garden join request count", () => {
  it("reads one number with the grant a signed queue read issues, and asks for no signature", async () => {
    const signatureVerifier = vi.fn(async () => true);
    const { app, chainReader } = createApp({ signatureVerifier });
    await submit(app);
    await submitSteward(app);

    const denied = await app.request(
      `/public/gardens/${GARDEN}/join-requests?state=pending&limit=25`,
      { headers: headers(proof("list")) }
    );
    expect(denied.status).toBe(403);
    expect(await denied.json()).not.toHaveProperty("countGrant");

    const listed = await app.request(
      `/public/gardens/${GARDEN}/join-requests?state=pending&limit=25`,
      { headers: headers(proof("list", OPERATOR)) }
    );
    const { countGrant } = await listed.json();
    // As long as a request can wait unanswered.
    expect(countGrant.expiresAt).toBe(Math.floor(NOW / 1000) + 30 * 24 * 60 * 60);

    signatureVerifier.mockClear();
    chainReader.canManage.mockClear();
    const counted = await readCount(app, encodeGardenJoinCountAuthorization(countGrant.token));

    expect(counted.status).toBe(200);
    expect(counted.headers.get("cache-control")).toBe("no-store");
    // Both queues in one total, and no name, note, address or request id beside it.
    expect(await counted.json()).toEqual({ ok: true, waiting: 2 });
    expect(signatureVerifier).not.toHaveBeenCalled();
    expect(chainReader.canManage).toHaveBeenCalledWith(GARDEN, OPERATOR);
  });

  it("narrows the same grant's count to one queue, and refuses a kind it does not know", async () => {
    const { app, countGrants, store } = createApp();
    await submit(app);
    await submitSteward(app);
    const authorization = encodeGardenJoinCountAuthorization(
      countGrants.issue({ chainId: CHAIN_ID, gardenAddress: GARDEN, accountAddress: OPERATOR }, NOW)
        .token
    );

    // The installed app's Gardeners sheet lists requests to join alone, so Home counts those.
    const membership = await readCount(app, authorization, GARDEN, "garden_membership");
    expect(await membership.json()).toEqual({ ok: true, waiting: 1 });
    // Without a kind the answer stays the garden's total, as the Members tab's badge reads it.
    expect(await (await readCount(app, authorization)).json()).toEqual({ ok: true, waiting: 2 });

    const countPending = vi.spyOn(store, "countPending");
    for (const kind of ["", "all", "GARDEN_MEMBERSHIP"]) {
      const refused = await readCount(app, authorization, GARDEN, kind);
      expect(refused.status).toBe(400);
      expect(await refused.json()).not.toHaveProperty("waiting");
    }
    // A kind never stands in for the grant.
    const ungranted = await readCount(app, undefined, GARDEN, "garden_membership");
    expect(ungranted.status).toBe(401);
    expect(await ungranted.json()).not.toHaveProperty("waiting");
    expect(countPending).not.toHaveBeenCalled();
  });

  it("lets a browser ask with the grant across origins", async () => {
    const { app } = createApp();
    const preflight = await app.request(`/public/gardens/${GARDEN}/join-requests/count`, {
      method: "OPTIONS",
      headers: { origin: ORIGIN },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-headers")).toContain("Authorization");
  });

  it("gives every bad grant one answer, before reading the role or the queue", async () => {
    const { app, chainReader, countGrants, store } = createApp();
    await submit(app);
    const countPending = vi.spyOn(store, "countPending");
    const subject = { chainId: CHAIN_ID, gardenAddress: GARDEN, accountAddress: OPERATOR };
    const { token } = countGrants.issue(subject, NOW);
    const [payload, signature] = token.split(".");
    const lapsed = countGrants.issue(subject, NOW - 31 * 24 * 60 * 60 * 1000).token;
    const otherGarden = countGrants.issue({ ...subject, gardenAddress: SECOND_GARDEN }, NOW).token;
    const otherChain = countGrants.issue({ ...subject, chainId: 1 }, NOW).token;
    const forgedAccount = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload, "base64url").toString()),
        accountAddress: APPLICANT,
      })
    ).toString("base64url");

    const answers = await Promise.all(
      [
        undefined,
        // A signature proof is not a count grant, and neither is the token without its scheme.
        encodeGardenJoinAuthorization(proof("list", OPERATOR)),
        `Bearer ${token}`,
        encodeGardenJoinCountAuthorization("not-a-token"),
        encodeGardenJoinCountAuthorization(`${payload}.${"0".repeat(64)}`),
        encodeGardenJoinCountAuthorization(`${forgedAccount}.${signature}`),
        encodeGardenJoinCountAuthorization(lapsed),
        encodeGardenJoinCountAuthorization(otherGarden),
        encodeGardenJoinCountAuthorization(otherChain),
      ].map(async (authorization) => {
        const response = await readCount(app, authorization);
        return { status: response.status, body: await response.json() };
      })
    );

    for (const answer of answers) {
      expect(answer).toEqual(answers[0]);
      expect(answer.status).toBe(401);
      expect(answer.body).not.toHaveProperty("waiting");
    }
    expect(chainReader.canManage).not.toHaveBeenCalled();
    expect(countPending).not.toHaveBeenCalled();
  });

  it("stops at once for an account that lost its role, and never guesses during an outage", async () => {
    const { app, chainReader, countGrants, store } = createApp();
    await submit(app);
    const authorization = encodeGardenJoinCountAuthorization(
      countGrants.issue({ chainId: CHAIN_ID, gardenAddress: GARDEN, accountAddress: OPERATOR }, NOW)
        .token
    );

    chainReader.canManage.mockResolvedValueOnce(false);
    const removed = await readCount(app, authorization);
    expect(removed.status).toBe(403);
    expect(await removed.json()).not.toHaveProperty("waiting");

    chainReader.canManage.mockRejectedValueOnce(new Error("rpc down"));
    const roleOutage = await readCount(app, authorization);
    expect(roleOutage.status).toBe(503);
    expect(await roleOutage.json()).not.toHaveProperty("waiting");

    vi.spyOn(store, "countPending").mockRejectedValueOnce(new Error("disk full"));
    const storeOutage = await readCount(app, authorization);
    expect(storeOutage.status).toBe(503);
    expect(await storeOutage.json()).not.toHaveProperty("waiting");
  });

  it("shares the read limit with the signed reads", async () => {
    const { app } = createApp();
    for (let attempt = 1; attempt <= 120; attempt += 1) {
      expect((await readCount(app)).status).toBe(401);
    }
    expect((await readCount(app)).status).toBe(429);
  });
});

describe("garden join request public API", () => {
  it("accepts steward requests from existing gardeners in open gardens", async () => {
    const { app, setMember, setOpenJoining, chainReader } = createApp();
    setMember(true);
    setOpenJoining(true);
    const response = await submitSteward(app);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      request: { kind: "steward_access", state: "pending" },
    });
    expect(chainReader.isOpenJoining).not.toHaveBeenCalled();
    expect(chainReader.isMember).not.toHaveBeenCalled();
  });

  it("rejects an existing steward before consuming a proof or writing a request", async () => {
    const { app, setSteward, store } = createApp();
    setSteward(true);
    const response = await submitSteward(app);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ errorCode: "already_steward" });
    expect(store.inspectEncryptedRecords()).toHaveLength(0);
    expect(store.inspectProofKeys()).toHaveLength(0);
  });

  it("requires the signed create kind to match its body", async () => {
    const { app, store } = createApp();
    const response = await submitSteward(app, { kind: undefined });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ errorCode: "invalid_request" });
    expect(store.inspectEncryptedRecords()).toHaveLength(0);
  });

  it("verifies the request kind as part of a real account signature", async () => {
    const signer = privateKeyToAccount(`0x${"11".repeat(32)}` as `0x${string}`);
    const signatureVerifier = createGardenJoinRequestSignatureVerifier({
      chain: arbitrum,
      rpcUrl: "http://127.0.0.1:3009",
    });
    const { app } = createApp({ signatureVerifier });
    const unsigned = proof("read_self", signer.address as Address, { kind: "steward_access" });
    const signed = {
      ...unsigned,
      signature: await signer.signMessage({ message: buildGardenJoinProofMessage(unsigned) }),
    };
    const valid = await app.request(
      `/public/gardens/${GARDEN}/join-requests/me?kind=steward_access`,
      { headers: headers(signed) }
    );
    expect(valid.status).toBe(200);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ jsonrpc: "2.0", id: 1, result: `0x${"0".repeat(64)}` }))
    );
    try {
      const tampered = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
        headers: headers({ ...signed, kind: undefined }),
      });
      expect(tampered.status).toBe(401);
      expect(await tampered.json()).toMatchObject({ errorCode: "signature_invalid" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("fails before persistence when the stewardship role read is unavailable", async () => {
    const { app, store, chainReader } = createApp();
    chainReader.isSteward.mockRejectedValueOnce(new Error("RPC unavailable"));
    const response = await submitSteward(app);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ errorCode: "request_not_saved" });
    expect(store.inspectEncryptedRecords()).toHaveLength(0);
    expect(store.inspectProofKeys()).toHaveLength(0);
    expect((await submitSteward(app)).status).toBe(201);
  });

  it("isolates self reads and queues by signed kind and rejects query scope tampering", async () => {
    const { app } = createApp();
    const membership = await (await submit(app)).json();
    const steward = await (await submitSteward(app)).json();
    expect(steward.request.id).not.toBe(membership.request.id);
    for (const [kind, requestId] of [
      ["garden_membership", membership.request.id],
      ["steward_access", steward.request.id],
    ] as const) {
      const mine = await app.request(`/public/gardens/${GARDEN}/join-requests/me?kind=${kind}`, {
        headers: headers(proof("read_self", APPLICANT, { kind })),
      });
      expect((await mine.json()).request.id).toBe(requestId);
      const queue = await app.request(
        `/public/gardens/${GARDEN}/join-requests?state=pending&limit=25&kind=${kind}`,
        {
          headers: headers(proof("list", OPERATOR, { kind })),
        }
      );
      expect((await queue.json()).items.map(({ id }: { id: string }) => id)).toEqual([requestId]);
    }
    const tampered = await app.request(
      `/public/gardens/${GARDEN}/join-requests/me?kind=steward_access`,
      {
        headers: headers(proof("read_self")),
      }
    );
    expect(tampered.status).toBe(400);
    const withdrawn = await app.request(
      `/public/gardens/${GARDEN}/join-requests/me?kind=steward_access`,
      {
        method: "DELETE",
        headers: headers(
          proof("withdraw", APPLICANT, {
            kind: "steward_access",
            requestId: steward.request.id,
            expectedRevision: 0,
          })
        ),
      }
    );
    expect(withdrawn.status).toBe(200);
    const membershipMine = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: headers(proof("read_self")),
    });
    expect((await membershipMine.json()).request.id).toBe(membership.request.id);
  });

  it("ADM-204 converges for two reviewers across lost responses and unavailable role receipts", async () => {
    const { app, store, chainReader, setSteward } = createApp();
    const secondReviewer = "0x4444444444444444444444444444444444444444";
    const created = await submitSteward(app);
    expect(created.ok).toBe(true);
    const { id } = (await created.json()).request;
    chainReader.canManage.mockImplementation(async (_garden, account) =>
      [OPERATOR, secondReviewer].includes(account.toLowerCase())
    );
    const resolve = (reviewer: Address) =>
      app.request(`/public/gardens/${GARDEN}/join-requests/${id}/resolve`, {
        method: "POST",
        headers: headers(
          proof("welcome", reviewer, { kind: "steward_access", requestId: id, expectedRevision: 0 })
        ),
        body: JSON.stringify({ action: "welcome", expectedRevision: 0 }),
      });
    expect((await resolve(APPLICANT)).status).toBe(403);
    chainReader.isSteward.mockRejectedValueOnce(new Error("receipt reader unavailable"));
    expect((await resolve(OPERATOR)).status).toBe(503);
    expect(await store.getById(GARDEN, id)).toMatchObject({ state: "pending", revision: 0 });
    const pending = await resolve(secondReviewer);
    expect(pending.status).toBe(202);
    expect(await pending.json()).toMatchObject({
      pendingOnchainRole: true,
      request: { state: "pending", revision: 0 },
    });
    setSteward(true);
    // The first reviewer loses the resolution response after the store committed it.
    const reconcile = store.reconcileWelcomed.bind(store);
    vi.spyOn(store, "reconcileWelcomed").mockImplementationOnce(async (...args) => {
      await reconcile(...args);
      throw new Error("connection interrupted after persistence");
    });
    expect((await resolve(OPERATOR)).status).toBe(503);
    for (const response of await Promise.all([resolve(OPERATOR), resolve(secondReviewer)])) {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        request: { id, state: "welcomed", revision: 1 },
      });
    }
    expect(await store.getById(GARDEN, id)).toMatchObject({ state: "welcomed", revision: 1 });
  });

  it("keeps stewardship pending until the Operator or Owner role is confirmed", async () => {
    const { app, setMember, setSteward } = createApp();
    await submitSteward(app);
    setMember(true);
    const resolve = () =>
      app.request(`/public/gardens/${GARDEN}/join-requests/request-1/resolve`, {
        method: "POST",
        headers: headers(
          proof("welcome", OPERATOR, {
            kind: "steward_access",
            requestId: "request-1",
            expectedRevision: 0,
          })
        ),
        body: JSON.stringify({ action: "welcome", expectedRevision: 0 }),
      });
    const waiting = await resolve();
    expect(waiting.status).toBe(202);
    expect(await waiting.json()).toMatchObject({
      pendingOnchainRole: true,
      request: { state: "pending" },
    });
    const mine = await app.request(
      `/public/gardens/${GARDEN}/join-requests/me?kind=steward_access`,
      {
        headers: headers(proof("read_self", APPLICANT, { kind: "steward_access" })),
      }
    );
    expect((await mine.json()).request.state).toBe("pending");
    const queue = await app.request(
      `/public/gardens/${GARDEN}/join-requests?state=pending&limit=25&kind=steward_access`,
      {
        headers: headers(proof("list", OPERATOR, { kind: "steward_access" })),
      }
    );
    expect((await queue.json()).items).toMatchObject([{ id: "request-1", state: "pending" }]);
    setSteward(true);
    const recovered = await app.request(
      `/public/gardens/${GARDEN}/join-requests/me?kind=steward_access`,
      {
        headers: headers(proof("read_self", APPLICANT, { kind: "steward_access" })),
      }
    );
    expect((await recovered.json()).request).toMatchObject({ state: "welcomed", revision: 1 });
    const welcomed = await resolve();
    expect(welcomed.status).toBe(200);
    expect(await welcomed.json()).toMatchObject({
      request: { kind: "steward_access", state: "welcomed", revision: 1 },
    });
  });

  it("rejects the wrong signed kind before reconciling an already confirmed steward", async () => {
    const { app, store, setMember, setSteward } = createApp();
    await submitSteward(app);
    setMember(true);
    setSteward(true);
    const resolve = await app.request(`/public/gardens/${GARDEN}/join-requests/request-1/resolve`, {
      method: "POST",
      headers: headers(proof("welcome", OPERATOR, { requestId: "request-1", expectedRevision: 0 })),
      body: JSON.stringify({ action: "welcome", expectedRevision: 0 }),
    });
    expect(resolve.status).toBe(400);
    expect(await store.getById(GARDEN, "request-1")).toMatchObject({ state: "pending" });
    const withdraw = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      method: "DELETE",
      headers: headers(
        proof("withdraw", APPLICANT, { requestId: "request-1", expectedRevision: 0 })
      ),
    });
    expect(withdraw.status).toBe(404);
    expect(await store.getById(GARDEN, "request-1")).toMatchObject({ state: "pending" });
  });

  it("requires operator or owner authority to review steward requests", async () => {
    const { app, store } = createApp();
    await submitSteward(app);
    const queue = await app.request(
      `/public/gardens/${GARDEN}/join-requests?state=pending&limit=25&kind=steward_access`,
      {
        headers: headers(proof("list", APPLICANT, { kind: "steward_access" })),
      }
    );
    expect(queue.status).toBe(403);
    const declined = await app.request(
      `/public/gardens/${GARDEN}/join-requests/request-1/resolve`,
      {
        method: "POST",
        headers: headers(
          proof("decline", APPLICANT, {
            kind: "steward_access",
            requestId: "request-1",
            expectedRevision: 0,
          })
        ),
        body: JSON.stringify({ action: "decline", expectedRevision: 0, reason: "Not available." }),
      }
    );
    expect(declined.status).toBe(403);
    expect(await store.getById(GARDEN, "request-1")).toMatchObject({ state: "pending" });
  });

  it.each([
    "isOpenJoining",
    "isMember",
  ] as const)("keeps a transient %s failure before persistence and allows a fresh signed retry", async (boundary) => {
    const { app, store, chainReader } = createApp();
    chainReader[boundary].mockRejectedValueOnce(new Error("RPC temporarily unavailable"));
    const create = vi.spyOn(store, "create");
    const failed = await submit(app);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({ errorCode: "request_not_saved" });
    expect(create).not.toHaveBeenCalled();
    const mine = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: headers(proof("read_self")),
    });
    expect(await mine.json()).toEqual({ ok: true, request: null });
    const saved = await submit(app);
    expect(saved.status).toBe(201);
    const retry = await submit(app);
    expect(retry.status).toBe(200);
    expect((await retry.json()).request.id).toBe((await saved.json()).request.id);
    expect(
      (await store.listPending(GARDEN, { nowIso: new Date(NOW).toISOString() })).items
    ).toHaveLength(1);
  });

  it("never persists after the pre-write deadline is exhausted", async () => {
    let clock = NOW;
    const { app, store, chainReader } = createApp({ now: () => clock });
    const create = vi.spyOn(store, "create");
    chainReader.isOpenJoining.mockImplementation(async () => {
      clock += 8_001;
      return false;
    });
    const response = await submit(app);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ errorCode: "request_not_saved" });
    expect(create).not.toHaveBeenCalled();
    expect(store.inspectEncryptedRecords()).toHaveLength(0);
    expect(store.inspectProofKeys()).toHaveLength(0);
  });

  it.each([
    "pending at deadline",
    "completing at deadline",
    "aborted",
  ] as const)("finishes an admitted create when its proof claim is %s", async (boundary) => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { app, store } = createApp({ now: Date.now });
    const controller = new AbortController();
    let releaseClaim!: () => void;
    let markClaimStarted!: () => void;
    const paused = new Promise<void>((resolve) => (releaseClaim = resolve));
    const started = new Promise<void>((resolve) => (markClaimStarted = resolve));
    const claimProof = store.claimProof.bind(store);
    vi.spyOn(store, "claimProof").mockImplementationOnce(async (...args) => {
      markClaimStarted();
      await paused;
      return claimProof(...args);
    });
    try {
      const response = app.request(`/public/gardens/${GARDEN}/join-requests`, {
        method: "POST",
        headers: headers(proof("create")),
        body: JSON.stringify({ displayName: "Maya", requestedVia: "garden_detail" }),
        signal: controller.signal,
      });
      await started;
      if (boundary === "pending at deadline") await vi.advanceTimersByTimeAsync(8_001);
      else if (boundary === "completing at deadline") vi.setSystemTime(NOW + 8_001);
      else controller.abort();
      releaseClaim();
      const saved = await response;
      expect(saved.status).toBe(201);
      expect((await saved.json()).request).toMatchObject({ id: "request-1", state: "pending" });
      const mine = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
        headers: headers(proof("read_self")),
      });
      expect((await mine.json()).request.id).toBe("request-1");
      const retry = await submit(app);
      expect(retry.status).toBe(200);
      expect((await retry.json()).request.id).toBe("request-1");
      expect((await store.listPending(GARDEN)).items).toHaveLength(1);
    } finally {
      releaseClaim();
      vi.useRealTimers();
    }
  });

  it("verifies real signed grant content and rejects tampering without weakening writes", async () => {
    const signer = privateKeyToAccount(`0x${"11".repeat(32)}` as `0x${string}`);
    const signatureVerifier = createGardenJoinRequestSignatureVerifier({
      chain: arbitrum,
      rpcUrl: "http://127.0.0.1:3009",
    });
    const { app, store } = createApp({ signatureVerifier });
    const input = { displayName: "Maya", requestedVia: "garden_detail" as const };
    const unsigned = {
      ...proof("create", signer.address as `0x${string}`),
      readSelf: { audience: ORIGIN, content: input },
    };
    const grant = {
      ...unsigned,
      signature: await signer.signMessage({
        message: buildGardenJoinProofMessage(unsigned, { ...input, note: null }),
      }),
    };
    const created = await app.request(`/public/gardens/${GARDEN}/join-requests`, {
      method: "POST",
      headers: headers(grant),
      body: JSON.stringify(input),
    });
    expect(created.status).toBe(201);
    const mine = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: headers(grant),
    });
    expect(mine.status).toBe(200);
    const mismatch = await app.request(`/public/gardens/${GARDEN}/join-requests`, {
      method: "POST",
      headers: headers(grant),
      body: JSON.stringify({ ...input, displayName: "Different person" }),
    });
    expect(mismatch.status).toBe(400);
    expect(store.inspectEncryptedRecords()).toHaveLength(1);
    const fetch = vi.fn(async () =>
      Response.json({ jsonrpc: "2.0", id: 1, result: `0x${"0".repeat(64)}` })
    );
    vi.stubGlobal("fetch", fetch);
    try {
      const tampered = {
        ...grant,
        readSelf: { ...grant.readSelf, content: { ...input, displayName: "Altered" } },
      };
      const rejected = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
        headers: headers(tampered),
      });
      expect(rejected.status).toBe(401);
    } finally {
      vi.unstubAllGlobals();
    }
    const wrongGarden = await app.request(`/public/gardens/${SECOND_GARDEN}/join-requests/me`, {
      headers: headers(grant),
    });
    expect(wrongGarden.status).toBe(400);
    const withdrawal = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      method: "DELETE",
      headers: headers(grant),
    });
    expect(withdrawal.status).toBe(400);
  });

  it("allows status recovery before create while leaving the create nonce unused", async () => {
    const { app } = createApp();
    const input = { displayName: "Maya", requestedVia: "garden_detail" as const };
    const grant = { ...proof("create"), readSelf: { audience: ORIGIN, content: input } };
    const mine = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: headers(grant),
    });
    expect(mine.status).toBe(200);
    expect(await mine.json()).toMatchObject({ request: null });
    const created = await app.request(`/public/gardens/${GARDEN}/join-requests`, {
      method: "POST",
      headers: headers(grant),
      body: JSON.stringify(input),
    });
    expect(created.status).toBe(201);
  });

  it("accepts an explicitly audience-bound create grant only for its own status", async () => {
    const otherSite = "https://beta.greengoods.app";
    const { app } = createApp({ origins: [otherSite] });
    const input = { displayName: "Maya", requestedVia: "garden_detail" as const };
    const grant = { ...proof("create"), readSelf: { audience: ORIGIN, content: input } };
    const created = await app.request(`/public/gardens/${GARDEN}/join-requests`, {
      method: "POST",
      headers: headers(grant),
      body: JSON.stringify(input),
    });
    expect(created.status).toBe(201);
    const mine = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: headers(grant),
    });
    expect(mine.status).toBe(200);
    expect(await mine.json()).toMatchObject({ request: { state: "pending" } });
    const queue = await app.request(
      `/public/gardens/${GARDEN}/join-requests?state=pending&limit=25`,
      { headers: headers(grant) }
    );
    expect(queue.status).toBe(400);
    const differentAudience = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: headers(grant, otherSite),
    });
    expect(differentAudience.status).toBe(401);
  });

  it("reconciles a store failure after persistence without creating a second pending request", async () => {
    const { app, store } = createApp();
    const persist = store.create.bind(store);
    vi.spyOn(store, "create").mockImplementationOnce(async (input) => {
      await persist(input);
      throw new Error("Response lost after commit");
    });
    const failed = await submit(app);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({ errorCode: "provider_unavailable" });
    const unsigned = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: { origin: ORIGIN },
    });
    expect(unsigned.status).toBe(400);
    const mine = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: headers(proof("read_self")),
    });
    expect((await mine.json()).request).toMatchObject({ id: "request-1", state: "pending" });
    const retry = await submit(app);
    expect(retry.status).toBe(200);
    expect((await retry.json()).request.id).toBe("request-1");
    expect(
      (await store.listPending(GARDEN, { nowIso: new Date(NOW).toISOString() })).items
    ).toHaveLength(1);
  });

  it("creates a request and returns only non-sensitive state to the applicant", async () => {
    const { app } = createApp();
    const created = await submit(app);
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({
      ok: true,
      request: { id: "request-1", state: "pending", canAskAgain: false },
    });

    const mine = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: headers(proof("read_self")),
    });
    expect(mine.status).toBe(200);
    expect(await mine.json()).toEqual({
      ok: true,
      request: expect.objectContaining({ id: "request-1", state: "pending" }),
    });
  });

  it("rejects requests for gardens that allow direct joining", async () => {
    const { app, store, setOpenJoining } = createApp();
    setOpenJoining(true);

    const response = await submit(app);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ errorCode: "open_joining_enabled" });
    expect(await store.getMine(GARDEN, APPLICANT)).toBeUndefined();
  });

  it("requires an operator or owner proof to list and decline requests", async () => {
    const { app, chainReader, rateLimitPressure } = createApp();
    await submit(app);
    rateLimitPressure.mark(GARDEN, NOW);

    const denied = await app.request(
      `/public/gardens/${GARDEN}/join-requests?state=pending&limit=25`,
      {
        headers: headers(proof("list")),
      }
    );
    expect(denied.status).toBe(403);

    const listed = await app.request(
      `/public/gardens/${GARDEN}/join-requests?state=pending&limit=25`,
      {
        headers: headers(proof("list", OPERATOR)),
      }
    );
    const queue = await listed.json();
    expect(queue.items).toEqual([
      expect.objectContaining({ id: "request-1", displayName: "Maya", accountAddress: APPLICANT }),
    ]);
    expect(queue.rateLimitedRecently).toBe(true);
    expect(chainReader.areMembers).toHaveBeenCalledOnce();

    const declined = await app.request(
      `/public/gardens/${GARDEN}/join-requests/request-1/resolve`,
      {
        method: "POST",
        headers: headers(
          proof("decline", OPERATOR, { requestId: "request-1", expectedRevision: 0 })
        ),
        body: JSON.stringify({ action: "decline", expectedRevision: 0, reason: "No capacity." }),
      }
    );
    expect(declined.status).toBe(200);
    expect(await declined.json()).toMatchObject({
      request: { state: "declined", reason: "No capacity." },
    });
  });

  it("waits for the role transaction, then reconciles membership as welcomed", async () => {
    const { app, setMember } = createApp();
    await submit(app);
    const resolve = (joinProof: GardenJoinProofEnvelope) =>
      app.request(`/public/gardens/${GARDEN}/join-requests/request-1/resolve`, {
        method: "POST",
        headers: headers(joinProof),
        body: JSON.stringify({ action: "welcome", expectedRevision: 0 }),
      });
    const waitingProof = proof("welcome", OPERATOR, {
      requestId: "request-1",
      expectedRevision: 0,
      nonce: `0x${"ab".repeat(32)}`,
    });

    const waiting = await resolve(waitingProof);
    expect(waiting.status).toBe(202);
    expect(await waiting.json()).toMatchObject({ ok: true, pendingOnchainMembership: true });
    const replay = await resolve({
      ...waitingProof,
      nonce: `0x${waitingProof.nonce.slice(2).toUpperCase()}`,
    });
    expect(replay.status).toBe(409);
    expect(await replay.json()).toMatchObject({ errorCode: "idempotency_conflict" });

    setMember(true);
    const welcomed = await resolve(
      proof("welcome", OPERATOR, { requestId: "request-1", expectedRevision: 0 })
    );
    expect(welcomed.status).toBe(200);
    expect(await welcomed.json()).toMatchObject({ request: { state: "welcomed", revision: 1 } });
  });

  it("reports conflict when a stale reviewer declines after a confirmed welcome", async ({
    onTestFinished,
  }) => {
    const tracked = vi.spyOn(analytics, "trackGardenJoinRequestEvent").mockResolvedValue(undefined);
    onTestFinished(() => tracked.mockRestore());
    const { app, setMember, store } = createApp();
    await submit(app);
    setMember(true);
    const resolve = (action: "decline" | "welcome") =>
      app.request(`/public/gardens/${GARDEN}/join-requests/request-1/resolve`, {
        method: "POST",
        headers: headers(proof(action, OPERATOR, { requestId: "request-1", expectedRevision: 0 })),
        body: JSON.stringify({
          action,
          expectedRevision: 0,
          ...(action === "decline" ? { reason: "No capacity." } : {}),
        }),
      });
    expect((await resolve("welcome")).status).toBe(200);
    const before = await store.getById(GARDEN, "request-1");
    expect(before).toMatchObject({ state: "welcomed", revision: 1 });
    const stale = await resolve("decline");
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ errorCode: "resolution_conflict" });
    expect(await store.getById(GARDEN, "request-1")).toEqual(before);
    const outcomes = tracked.mock.calls.filter(([event]) => event === "join_request_resolved");
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0][1]).toMatchObject({ resolution: "welcomed" });
  });

  it("lets confirmed membership override a stale declined revision", async () => {
    const { app, setMember } = createApp();
    await submit(app);
    const declined = await app.request(
      `/public/gardens/${GARDEN}/join-requests/request-1/resolve`,
      {
        method: "POST",
        headers: headers(
          proof("decline", OPERATOR, { requestId: "request-1", expectedRevision: 0 })
        ),
        body: JSON.stringify({ action: "decline", expectedRevision: 0, reason: "No capacity." }),
      }
    );
    expect(declined.status).toBe(200);

    setMember(true);
    const reconciled = await app.request(
      `/public/gardens/${GARDEN}/join-requests/request-1/resolve`,
      {
        method: "POST",
        headers: headers(
          proof("welcome", OPERATOR, { requestId: "request-1", expectedRevision: 0 })
        ),
        body: JSON.stringify({ action: "welcome", expectedRevision: 0 }),
      }
    );

    expect(reconciled.status).toBe(200);
    const body = await reconciled.json();
    expect(body).toMatchObject({ request: { state: "welcomed", revision: 2 } });
    expect(body.request).not.toHaveProperty("reason");
  });

  it("rejects replayed write proofs", async () => {
    const { app } = createApp();
    const createProof = proof("create");
    const request = () =>
      app.request(`/public/gardens/${GARDEN}/join-requests`, {
        method: "POST",
        headers: headers(createProof),
        body: JSON.stringify({ displayName: "Maya", requestedVia: "garden_detail" }),
      });
    expect((await request()).status).toBe(201);
    const replay = await request();
    expect(replay.status).toBe(409);
    expect((await replay.json()).errorCode).toBe("idempotency_conflict");
  });

  it("does not let a stale withdrawal proof delete a replacement request", async () => {
    const { app } = createApp();
    const created = await submit(app);
    const first = (await created.json()).request as { id: string; revision: number };
    const staleProof = proof("withdraw", APPLICANT, {
      requestId: first.id,
      expectedRevision: first.revision,
    });
    const withdrawn = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      method: "DELETE",
      headers: headers(
        proof("withdraw", APPLICANT, {
          requestId: first.id,
          expectedRevision: first.revision,
        })
      ),
    });
    expect(withdrawn.status).toBe(200);

    const replacement = await submit(app);
    expect(replacement.status).toBe(201);
    const replacementBody = await replacement.json();
    expect(replacementBody.request.id).not.toBe(first.id);

    const staleWithdrawal = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      method: "DELETE",
      headers: headers(staleProof),
    });
    expect(staleWithdrawal.status).toBe(404);

    const mine = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: headers(proof("read_self")),
    });
    expect(await mine.json()).toMatchObject({
      request: { id: replacementBody.request.id, state: "pending" },
    });
  });

  it("omits expired pending requests from self and queue reads", async () => {
    const { app, store } = createApp();
    await store.create({
      gardenAddress: GARDEN,
      accountAddress: APPLICANT,
      displayName: "Expired applicant",
      requestedVia: "garden_detail",
      requestedAt: new Date(NOW - 31 * 24 * 60 * 60 * 1000).toISOString(),
      expiresAt: new Date(NOW - 1).toISOString(),
    });

    const mine = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: headers(proof("read_self")),
    });
    expect(mine.status).toBe(200);
    expect(await mine.json()).toEqual({ ok: true, request: null });

    await store.create({
      gardenAddress: GARDEN,
      accountAddress: APPLICANT,
      displayName: "Expired queue item",
      requestedVia: "garden_detail",
      requestedAt: new Date(NOW - 31 * 24 * 60 * 60 * 1000).toISOString(),
      expiresAt: new Date(NOW - 1).toISOString(),
    });
    const listed = await app.request(
      `/public/gardens/${GARDEN}/join-requests?state=pending&limit=25`,
      { headers: headers(proof("list", OPERATOR)) }
    );
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({ items: [] });
    expect(store.inspectEncryptedRecords()).toHaveLength(0);
  });

  it("rate-limits invalid proofs before unbounded signature verification", async () => {
    const signatureVerifier = vi.fn(async () => false);
    const { app } = createApp({ signatureVerifier });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await submitFor(app, APPLICANT);
      expect(response.status).toBe(401);
    }

    const limited = await submitFor(app, APPLICANT);
    expect(limited.status).toBe(429);
    expect(signatureVerifier).toHaveBeenCalledTimes(10);
  });

  it("classifies verifier outages as service failures", async () => {
    mockPostHog.capture.mockClear();
    initAgentAnalytics({ apiKey: "phc_agent_test", enabled: true });
    const { app } = createApp({
      signatureVerifier: vi.fn(async () => {
        throw new Error("RPC unavailable");
      }),
    });

    try {
      const response = await submit(app);

      expect(response.status).toBe(503);
      await vi.waitFor(() =>
        expect(mockPostHog.capture).toHaveBeenCalledWith({
          distinctId: "green-goods-agent-runtime",
          event: "join_request_create_rejected",
          properties: expect.objectContaining({ error_class: "service_unavailable" }),
        })
      );
    } finally {
      resetAgentAnalyticsForTests();
    }
  });

  it("names the dependency a failed create was waiting on, without keeping the raw error", async () => {
    mockPostHog.capture.mockClear();
    initAgentAnalytics({ apiKey: "phc_agent_test", enabled: true });
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const { app, chainReader } = createApp();
    chainReader.isMember.mockRejectedValue(
      new Error("HTTP request failed. URL: https://rpc.example/v2/secret-key")
    );

    try {
      const response = await submit(app);

      expect(response.status).toBe(503);
      expect(logged).toHaveBeenCalledWith(
        { operation: "create", stage: "membership_read", errorName: "Error" },
        "Garden join request operation unavailable"
      );
      expect(JSON.stringify(logged.mock.calls)).not.toContain("secret-key");
      await vi.waitFor(() =>
        expect(mockPostHog.capture).toHaveBeenCalledWith({
          distinctId: "green-goods-agent-runtime",
          event: "join_request_create_rejected",
          properties: expect.objectContaining({
            error_class: "service_unavailable",
            stage: "membership_read",
          }),
        })
      );
    } finally {
      logged.mockRestore();
      resetAgentAnalyticsForTests();
    }
  });

  it("names the dependency a failed status check was waiting on", async () => {
    const logged = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const { app, chainReader } = createApp();
    expect((await submit(app)).status).toBe(201);
    // `name` is writable, so only a class name is kept; the rest goes the way of the message.
    const failure = new Error("HTTP request failed. URL: https://rpc.example/v2/secret-key");
    failure.name = "secrettoken";
    chainReader.isMember.mockRejectedValue(failure);

    try {
      const mine = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
        headers: headers(proof("read_self")),
      });

      expect(mine.status).toBe(503);
      expect(logged).toHaveBeenCalledWith(
        { operation: "read_self", stage: "membership_read", errorName: "unknown" },
        "Garden join request operation unavailable"
      );
      expect(JSON.stringify(logged.mock.calls)).not.toContain("secret");
    } finally {
      logged.mockRestore();
    }
  });

  it("does not let rotating allowed origins bypass the pre-authentication limit", async () => {
    const signatureVerifier = vi.fn(async () => false);
    const { originAt, listed } = rotatingOrigins("create", 10);
    const { app, rateLimitPressure } = createApp({ signatureVerifier, origins: listed });

    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const origin = originAt(attempt);
      expect((await submitForGarden(app, GARDEN, APPLICANT, origin)).status).toBe(401);
    }

    const limited = await submitForGarden(app, GARDEN, APPLICANT, originAt("next"));
    expect(limited.status).toBe(429);
    expect(signatureVerifier).toHaveBeenCalledTimes(10);
    expect(rateLimitPressure.hasRecent(GARDEN, NOW)).toBe(true);
  });

  it("retains the per-garden pre-authentication limit below the aggregate ceiling", async () => {
    const signatureVerifier = vi.fn(async () => false);
    const { app } = createApp({ signatureVerifier });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await submitFor(app, APPLICANT)).status).toBe(401);
    }

    expect((await submitForGarden(app, SECOND_GARDEN, APPLICANT)).status).toBe(401);
    expect(signatureVerifier).toHaveBeenCalledTimes(11);
  });

  it("caps pre-authentication verification across garden and origin rotation", async () => {
    const signatureVerifier = vi.fn(async () => false);
    const { originAt, listed } = rotatingOrigins("garden", 30);
    const { app } = createApp({ signatureVerifier, origins: listed });

    for (let attempt = 1; attempt <= 30; attempt += 1) {
      const gardenAddress = `0x${attempt.toString(16).padStart(40, "0")}` as Address;
      const origin = originAt(attempt);
      expect((await submitForGarden(app, gardenAddress, APPLICANT, origin)).status).toBe(401);
    }

    const limitedGarden = `0x${"31".padStart(40, "0")}` as Address;
    const limited = await submitForGarden(app, limitedGarden, APPLICANT, originAt("next"));
    expect(limited.status).toBe(429);
    expect(signatureVerifier).toHaveBeenCalledTimes(30);
  });

  it("caps read verification across self, list, and origin rotation", async () => {
    const signatureVerifier = vi.fn(async () => false);
    const { originAt, listed } = rotatingOrigins("read", 120);
    const { app } = createApp({ signatureVerifier, origins: listed });

    for (let attempt = 1; attempt <= 120; attempt += 1) {
      const origin = originAt(attempt);
      const response =
        attempt % 2 === 0
          ? await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
              headers: headers(proof("read_self"), origin),
            })
          : await app.request(`/public/gardens/${GARDEN}/join-requests?state=pending&limit=25`, {
              headers: headers(proof("list", OPERATOR), origin),
            });
      expect(response.status).toBe(401);
    }

    const limited = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      headers: headers(proof("read_self"), originAt("next")),
    });
    expect(limited.status).toBe(429);
    expect(signatureVerifier).toHaveBeenCalledTimes(120);
  });

  it("caps resolve verification across withdrawal, resolution, and origin rotation", async () => {
    const signatureVerifier = vi.fn(async () => false);
    const { originAt, listed } = rotatingOrigins("resolve", 30);
    const { app } = createApp({ signatureVerifier, origins: listed });

    for (let attempt = 1; attempt <= 30; attempt += 1) {
      const origin = originAt(attempt);
      const response =
        attempt % 2 === 0
          ? await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
              method: "DELETE",
              headers: headers(
                proof("withdraw", APPLICANT, {
                  requestId: "request-1",
                  expectedRevision: 0,
                }),
                origin
              ),
            })
          : await app.request(`/public/gardens/${GARDEN}/join-requests/request-1/resolve`, {
              method: "POST",
              headers: headers(
                proof("decline", OPERATOR, {
                  requestId: "request-1",
                  expectedRevision: 0,
                }),
                origin
              ),
              body: JSON.stringify({
                action: "decline",
                expectedRevision: 0,
                reason: "No capacity.",
              }),
            });
      expect(response.status).toBe(401);
    }

    const limited = await app.request(`/public/gardens/${GARDEN}/join-requests/me`, {
      method: "DELETE",
      headers: headers(
        proof("withdraw", APPLICANT, { requestId: "request-1", expectedRevision: 0 }),
        originAt("next")
      ),
    });
    expect(limited.status).toBe(429);
    expect(signatureVerifier).toHaveBeenCalledTimes(30);
  });

  it("applies the daily create ceiling per signed account rather than per shared IP", async () => {
    const { app } = createApp();
    const applicants = [
      APPLICANT,
      "0x4444444444444444444444444444444444444444",
      "0x5555555555555555555555555555555555555555",
      "0x6666666666666666666666666666666666666666",
    ] as const;

    for (const applicant of applicants) {
      const response = await submitFor(app, applicant);
      expect(response.status).toBe(201);
    }
  });

  it("does not spend garden create slots on rejected open-joining attempts", async () => {
    const { app, setOpenJoining } = createApp();
    setOpenJoining(true);

    for (let attempt = 1; attempt <= 51; attempt += 1) {
      const applicant = `0x${attempt.toString(16).padStart(40, "0")}` as Address;
      const response = await submitForGarden(
        app,
        GARDEN,
        applicant,
        ORIGIN,
        `198.51.100.${attempt}`
      );
      expect(response.status).toBe(409);
    }

    setOpenJoining(false);
    const accepted = await submitForGarden(
      app,
      GARDEN,
      `0x${"99".padStart(40, "0")}` as Address,
      ORIGIN,
      "198.51.100.99"
    );
    expect(accepted.status).toBe(201);
  });

  it("does not spend garden create slots when existing requests converge", async () => {
    const { app } = createApp();

    for (let index = 1; index <= 17; index += 1) {
      const applicant = `0x${(index + 100).toString(16).padStart(40, "0")}` as Address;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const response = await submitForGarden(
          app,
          GARDEN,
          applicant,
          ORIGIN,
          `203.0.113.${index}`
        );
        expect(response.status).toBe(attempt === 0 ? 201 : 200);
      }
    }

    const accepted = await submitForGarden(
      app,
      GARDEN,
      `0x${"fe".padStart(40, "0")}` as Address,
      ORIGIN,
      "203.0.113.99"
    );
    expect(accepted.status).toBe(201);
  });

  it("runs the retention sweep when storage exists even if collection is disabled", async () => {
    const store = new MemoryGardenJoinRequestStore(createGardenJoinRequestCipher("22".repeat(32)));
    const sweep = vi.spyOn(store, "sweep");
    const app = createServer({
      isAIReady: () => true,
      gardenJoinRequestsEnabled: false,
      gardenJoinRequestStore: store,
      gardenJoinRequestSweepIntervalMs: 60_000,
      now: () => NOW,
    });

    await vi.waitFor(() => expect(sweep).toHaveBeenCalledWith(new Date(NOW).toISOString()));
    await app.close();
  });

  it("registers exactly the routes of the shared contract", () => {
    const { app } = createApp();
    const registered = app.routes
      .filter(({ path }) => path.includes("join-request"))
      .map(({ method, path }) => `${method} ${path}`);
    const { availability, collection, count, mine, resolve, stewardGrant } =
      GARDEN_JOIN_REQUEST_ROUTES;
    expect(registered.sort()).toEqual(
      [
        `OPTIONS ${availability}`,
        `GET ${availability}`,
        `OPTIONS ${collection}`,
        `POST ${collection}`,
        `GET ${collection}`,
        `OPTIONS ${count}`,
        `GET ${count}`,
        `OPTIONS ${mine}`,
        `GET ${mine}`,
        `DELETE ${mine}`,
        `OPTIONS ${resolve}`,
        `POST ${resolve}`,
        `OPTIONS ${stewardGrant}`,
        `POST ${stewardGrant}`,
      ].sort()
    );
  });

  it("reads back the request ID a shared path carries, reserved characters included", async () => {
    const { app, store } = createApp();
    const getById = vi.spyOn(store, "getById");
    const requestId = "request/1?a#b $& 50%";
    const response = await app.request(buildGardenJoinRequestResolvePath(GARDEN, requestId), {
      method: "POST",
      headers: headers(proof("welcome", OPERATOR, { requestId, expectedRevision: 0 })),
      body: JSON.stringify({ action: "welcome", expectedRevision: 0 }),
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ errorCode: "request_not_found" });
    expect(getById).toHaveBeenCalledWith(GARDEN, requestId);
  });

  it("refuses a garden that is not an address on every garden route", async () => {
    const { app } = createApp();
    const invalid = "not/a-garden" as Address;
    for (const [method, path] of [
      ["GET", buildGardenJoinRequestPath("collection", invalid)],
      ["POST", buildGardenJoinRequestPath("collection", invalid)],
      ["GET", buildGardenJoinRequestPath("count", invalid)],
      ["GET", buildGardenJoinRequestPath("mine", invalid)],
      ["DELETE", buildGardenJoinRequestPath("mine", invalid)],
      ["POST", buildGardenJoinRequestResolvePath(invalid, "request-1")],
    ] as const) {
      const response = await app.request(path, { method, headers: { origin: ORIGIN } });
      expect(response.status, `${method} ${path}`).toBe(400);
      expect(await response.json()).toMatchObject({
        errorCode: "invalid_request",
        message: "Invalid garden address.",
      });
    }
  });

  it("does not expose queue routes until activation is explicit", async () => {
    const app = createServer({ isAIReady: () => true, gardenJoinRequestsEnabled: false });
    const response = await submit(app);
    expect(response.status).toBe(404);
    expect((await readCount(app)).status).toBe(404);

    const availability = await app.request("/public/features/garden-join-requests", {
      headers: { origin: ORIGIN },
    });
    expect(availability.status).toBe(200);
    expect(await availability.json()).toEqual({
      ok: true,
      enabled: false,
      supportedKinds: [],
      memberEmails: false,
    });
  });

  it("advertises both request kinds only when the service is available", async () => {
    const { app } = createApp();
    const enabled = await app.request("/public/features/garden-join-requests", {
      headers: { origin: ORIGIN },
    });
    expect(await enabled.json()).toEqual({
      ok: true,
      enabled: true,
      supportedKinds: ["garden_membership", "steward_access"],
      memberEmails: false,
    });
    const unavailable = createServer({ isAIReady: () => true, gardenJoinRequestsEnabled: true });
    const disabled = await unavailable.request("/public/features/garden-join-requests", {
      headers: { origin: ORIGIN },
    });
    expect(await disabled.json()).toEqual({
      ok: true,
      enabled: false,
      supportedKinds: [],
      memberEmails: false,
    });
  });
});
