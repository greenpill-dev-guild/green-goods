import { describe, expect, it, vi } from "vitest";
import type { GardenJoinProofEnvelope } from "../../public-contracts/join-requests";
import {
  gardenJoinRequestErrorMessage,
  GardenJoinRequestTransportError,
  gardenJoinRequestTransport,
} from "../../modules/garden-join-requests";

const GARDEN = "0x1111111111111111111111111111111111111111" as const;
const proof: GardenJoinProofEnvelope = {
  version: 1,
  chainId: 42161,
  gardenAddress: GARDEN,
  accountAddress: "0x2222222222222222222222222222222222222222",
  action: "create",
  nonce: `0x${"11".repeat(32)}`,
  issuedAt: 1,
  expiresAt: 2,
  signature: "0x1234",
};

describe("garden join request transport", () => {
  it("keeps steward mine, withdrawal and queue routes bound to the signed kind", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
      Response.json(
        init.method === "DELETE"
          ? { ok: true }
          : _url.includes("/me")
            ? { ok: true, request: null }
            : { ok: true, items: [], rateLimitedRecently: false }
      )
    );
    vi.stubGlobal("fetch", fetchMock);
    const stewardProof = { ...proof, kind: "steward_access" as const };
    await gardenJoinRequestTransport.mine(
      GARDEN,
      { ...stewardProof, action: "read_self" },
      "https://agent.example"
    );
    await gardenJoinRequestTransport.withdraw(
      GARDEN,
      { ...stewardProof, action: "withdraw" },
      "https://agent.example"
    );
    await gardenJoinRequestTransport.list(
      GARDEN,
      { limit: 25 },
      { ...stewardProof, action: "list" },
      "https://agent.example"
    );
    for (const [url] of fetchMock.mock.calls)
      expect(new URL(url).searchParams.get("kind")).toBe("steward_access");
  });

  it.each([
    "mine",
    "list",
    "resolve",
  ] as const)("rejects a membership record returned for a steward %s operation", async (operation) => {
    const record = { id: "request-1", kind: "garden_membership", state: "pending" };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ok: true, request: record, items: [record] }))
    );
    const stewardProof = { ...proof, kind: "steward_access" as const };
    const pending =
      operation === "mine"
        ? gardenJoinRequestTransport.mine(
            GARDEN,
            { ...stewardProof, action: "read_self" },
            "https://agent.example"
          )
        : operation === "list"
          ? gardenJoinRequestTransport.list(
              GARDEN,
              { limit: 25 },
              { ...stewardProof, action: "list" },
              "https://agent.example"
            )
          : gardenJoinRequestTransport.resolve(
              GARDEN,
              "request-1",
              { action: "welcome", expectedRevision: 0 },
              { ...stewardProof, action: "welcome" },
              "https://agent.example"
            );
    await expect(pending).rejects.toBeInstanceOf(GardenJoinRequestTransportError);
  });

  it("rejects malformed advertised request kinds and maps an existing steward rejection", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ ok: true, enabled: true, supportedKinds: ["owner_access"] })
      )
    );
    await expect(
      gardenJoinRequestTransport.availability("https://agent.example")
    ).rejects.toBeInstanceOf(GardenJoinRequestTransportError);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ok: true, enabled: true, memberEmails: "yes" }))
    );
    await expect(
      gardenJoinRequestTransport.availability("https://agent.example")
    ).rejects.toBeInstanceOf(GardenJoinRequestTransportError);
    expect(
      gardenJoinRequestErrorMessage(
        new GardenJoinRequestTransportError("Already steward", 409, "already_steward")
      )
    ).toMatchObject({
      id: "app.garden.joinRequest.error.alreadySteward",
    });
  });

  it("rejects an unsigned steward create body before dispatching it", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      gardenJoinRequestTransport.create(
        GARDEN,
        { kind: "steward_access", displayName: "Maya", requestedVia: "admin_access" },
        proof,
        "https://agent.example"
      )
    ).rejects.toMatchObject({ outcomeUnknown: false, errorCode: "invalid_request" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not turn a malformed status response into an absent request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ok: true }))
    );
    await expect(
      gardenJoinRequestTransport.mine(
        GARDEN,
        { ...proof, action: "read_self" },
        "https://agent.example"
      )
    ).rejects.toMatchObject({ outcomeUnknown: false });
  });
  it("accepts an empty status read authorized by an explicit create grant", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ok: true, request: null }))
    );
    const grant = {
      ...proof,
      readSelf: {
        audience: "https://client.example",
        content: { displayName: "Maya", requestedVia: "garden_detail" as const },
      },
    };
    await expect(
      gardenJoinRequestTransport.mine(GARDEN, grant, "https://agent.example")
    ).resolves.toEqual({ ok: true, request: null });
    await expect(
      gardenJoinRequestTransport.create(
        GARDEN,
        grant.readSelf.content,
        grant,
        "https://agent.example"
      )
    ).rejects.toMatchObject({ outcomeUnknown: true });
  });

  it.each([
    ["request_not_saved", false],
    ["provider_unavailable", true],
    ["internal_error", true],
    [undefined, true],
  ])("classifies a create 503 with %s as outcomeUnknown=%s", async (errorCode, outcomeUnknown) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ok: false, errorCode }, { status: 503 }))
    );
    await expect(
      gardenJoinRequestTransport.create(
        GARDEN,
        { displayName: "Maya", requestedVia: "garden_detail" },
        proof,
        "https://agent.example"
      )
    ).rejects.toMatchObject({ status: 503, outcomeUnknown });
  });

  it.each([
    "not json",
    "null",
    '{"ok":false}',
    '{"ok":true}',
    '{"ok":true,"request":null}',
  ])("treats an unreadable successful create response as uncertain: %s", async (body) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status: 201 }))
    );
    await expect(
      gardenJoinRequestTransport.create(
        GARDEN,
        { displayName: "Maya", requestedVia: "garden_detail" },
        proof,
        "https://agent.example"
      )
    ).rejects.toMatchObject({ outcomeUnknown: true });
  });

  it("maps stable and local transport failures to locale message descriptors", () => {
    expect(
      gardenJoinRequestErrorMessage(
        new GardenJoinRequestTransportError("Already joined.", 409, "already_member")
      )
    ).toMatchObject({ id: "app.garden.joinRequest.error.alreadyMember" });
    expect(
      gardenJoinRequestErrorMessage(
        new GardenJoinRequestTransportError("The service could not be reached.")
      )
    ).toMatchObject({ id: "app.garden.joinRequest.error.unavailable" });
    expect(gardenJoinRequestErrorMessage(new Error("Raw fallback"))).toMatchObject({
      id: "app.garden.joinRequest.error.generic",
    });
  });

  it("sends a signed create request to the garden-scoped route", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true, request: { id: "request-1", state: "pending" } }), {
          status: 201,
          headers: { "content-type": "application/json" },
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    await gardenJoinRequestTransport.create(
      GARDEN,
      { displayName: "Maya", requestedVia: "garden_detail" },
      proof,
      "https://agent.example"
    );

    expect(fetchMock).toHaveBeenCalledWith(
      `https://agent.example/public/gardens/${GARDEN}/join-requests`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: expect.stringMatching(/^GG-JoinProof /),
          "Content-Type": "application/json",
        }),
      })
    );
  });

  it("preserves safe API errors for persistent UI feedback", async () => {
    const expectedError = {
      message: "Already joined.",
      status: 409,
      errorCode: "already_member",
      outcomeUnknown: false,
    } satisfies Partial<GardenJoinRequestTransportError>;

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ ok: false, errorCode: "already_member", message: "Already joined." }),
            { status: 409, headers: { "content-type": "application/json" } }
          )
      )
    );

    await expect(
      gardenJoinRequestTransport.create(
        GARDEN,
        { displayName: "Maya", requestedVia: "garden_detail" },
        proof,
        "https://agent.example"
      )
    ).rejects.toMatchObject(expectedError);
  });

  it("rejects insecure non-loopback targets before encoding or sending a proof", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      gardenJoinRequestTransport.create(
        GARDEN,
        { displayName: "Maya", requestedVia: "garden_detail" },
        proof,
        "http://agent.example"
      )
    ).rejects.toMatchObject({
      message: "The garden request service requires a secure HTTPS connection.",
      outcomeUnknown: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows explicit loopback HTTP targets for local development", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ ok: true, request: { id: "request-1", state: "pending" } }, { status: 201 })
    );
    vi.stubGlobal("fetch", fetchMock);

    await gardenJoinRequestTransport.create(
      GARDEN,
      { displayName: "Maya", requestedVia: "garden_detail" },
      proof,
      "http://127.0.0.1:3000"
    );

    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("reads the waiting count with its grant in the header, never the address bar", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true, waiting: 4 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await gardenJoinRequestTransport.count(
      GARDEN,
      "grant.token",
      {},
      "https://agent.example"
    );
    await gardenJoinRequestTransport.count(
      GARDEN,
      "grant.token",
      { kind: "garden_membership" },
      "https://agent.example"
    );

    expect(response.waiting).toBe(4);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://agent.example/public/gardens/${GARDEN}/join-requests/count`);
    expect(init.headers).toMatchObject({ Authorization: "GG-JoinCount grant.token" });
    // One queue's count names the queue, never the grant, in the address.
    const [queueUrl] = fetchMock.mock.calls[1] as unknown as [string];
    expect(queueUrl).toBe(
      `https://agent.example/public/gardens/${GARDEN}/join-requests/count?kind=garden_membership`
    );
    vi.unstubAllGlobals();
  });

  it("rejects a malformed count, and a queue carrying a malformed grant", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        Response.json(
          url.endsWith("/count")
            ? { ok: true, waiting: "4" }
            : { ok: true, items: [], rateLimitedRecently: false, countGrant: { token: 7 } }
        )
      )
    );

    await expect(
      gardenJoinRequestTransport.count(GARDEN, "grant.token", {}, "https://agent.example")
    ).rejects.toBeInstanceOf(GardenJoinRequestTransportError);
    await expect(
      gardenJoinRequestTransport.list(
        GARDEN,
        { limit: 25 },
        { ...proof, action: "list" },
        "https://agent.example"
      )
    ).rejects.toBeInstanceOf(GardenJoinRequestTransportError);
    vi.unstubAllGlobals();
  });

  it("reads a queue with the sign-in grant in the header, and refuses another kind's items (PRD-1694)", async () => {
    const steward = { id: "r", kind: "steward_access", state: "pending" };
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ ok: true, items: [steward], rateLimitedRecently: false })
    );
    vi.stubGlobal("fetch", fetchMock);
    await gardenJoinRequestTransport.listWithStewardGrant(
      GARDEN,
      { limit: 25, kind: "steward_access" },
      "steward.grant",
      "https://agent.example"
    );
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(
      `https://agent.example/public/gardens/${GARDEN}/join-requests?state=pending&limit=25&kind=steward_access`
    );
    expect(url).not.toContain("steward.grant");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "GG-JoinSteward steward.grant"
    );
    await expect(
      gardenJoinRequestTransport.listWithStewardGrant(
        GARDEN,
        { limit: 25, kind: "garden_membership" },
        "steward.grant",
        "https://agent.example"
      )
    ).rejects.toThrow("Invalid garden request queue.");
    vi.unstubAllGlobals();
  });

  it("trades the sign-in proof for a grant, and refuses a malformed answer", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ ok: true, grant: { token: "steward.grant", expiresAt: 4_000_000_000 } })
    );
    vi.stubGlobal("fetch", fetchMock);
    const signIn = {
      version: 1 as const,
      chainId: 42161,
      origin: "https://admin.greengoods.app",
      accountAddress: proof.accountAddress,
      nonce: proof.nonce,
      issuedAt: 1,
      expiresAt: 2,
      signature: "0x1234" as const,
    };
    await expect(
      gardenJoinRequestTransport.stewardGrant(signIn, "https://agent.example")
    ).resolves.toEqual({ token: "steward.grant", expiresAt: 4_000_000_000 });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://agent.example/public/join-requests/steward-grant",
      expect.objectContaining({ method: "POST" })
    );
    fetchMock.mockImplementationOnce(async () => Response.json({ ok: true, grant: { token: "" } }));
    await expect(
      gardenJoinRequestTransport.stewardGrant(signIn, "https://agent.example")
    ).rejects.toThrow("Invalid steward read grant.");
    vi.unstubAllGlobals();
  });

  it("answers a request at its own encoded address", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ ok: true, request: { id: "request/1", state: "declined" } })
    );
    vi.stubGlobal("fetch", fetchMock);
    await gardenJoinRequestTransport.resolve(
      GARDEN,
      "request/1",
      { action: "decline", expectedRevision: 0, reason: "Full" },
      { ...proof, action: "decline", requestId: "request/1", expectedRevision: 0 },
      "https://agent.example"
    );
    expect(fetchMock).toHaveBeenCalledWith(
      `https://agent.example/public/gardens/${GARDEN}/join-requests/request%2F1/resolve`,
      expect.objectContaining({ method: "POST" })
    );
    vi.unstubAllGlobals();
  });

  it("reads the server-owned activation state without sending a proof", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true, enabled: false }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(gardenJoinRequestTransport.availability("https://agent.example")).resolves.toEqual(
      { ok: true, enabled: false }
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "https://agent.example/public/features/garden-join-requests",
      expect.objectContaining({ headers: {} })
    );
  });

  it("keeps the timeout active while the response body is being read", async () => {
    vi.useFakeTimers();
    let requestSignal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        requestSignal = init?.signal ?? undefined;
        return {
          ok: true,
          status: 200,
          json: () =>
            new Promise((_resolve, reject) =>
              requestSignal?.addEventListener("abort", () => reject(new Error("aborted")))
            ),
        } as Response;
      })
    );

    const pending = gardenJoinRequestTransport.mine(GARDEN, proof, "https://agent.example");
    const rejection = expect(pending).rejects.toMatchObject({
      message: "The garden request service could not be reached.",
      outcomeUnknown: false,
    });
    await vi.advanceTimersByTimeAsync(10_000);

    expect(requestSignal?.aborted).toBe(true);
    await rejection;
    vi.useRealTimers();
  });
});
