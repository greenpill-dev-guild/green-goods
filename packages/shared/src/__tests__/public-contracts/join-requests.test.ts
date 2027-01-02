import { describe, expect, it } from "vitest";
import {
  buildGardenJoinProofMessage,
  buildGardenJoinRequestPath,
  buildGardenJoinRequestResolvePath,
  decodeGardenJoinAuthorization,
  encodeGardenJoinAuthorization,
  GARDEN_JOIN_REQUEST_ROUTES,
  validateCreateGardenJoinRequest,
  validateGardenJoinProofEnvelope,
} from "../../public-contracts/join-requests";
import { AWKWARD_TEXT, forSeededCases } from "../test-utils/seeded-cases";

const garden = "0x1111111111111111111111111111111111111111" as const;
const account = "0x2222222222222222222222222222222222222222" as const;
const issuedAt = 1_800_000_000;

const proof = {
  version: 1 as const,
  chainId: 11155111,
  gardenAddress: garden,
  accountAddress: account,
  action: "create" as const,
  nonce: `0x${"ab".repeat(32)}` as const,
  issuedAt,
  expiresAt: issuedAt + 300,
  signature: `0x${"cd".repeat(65)}` as const,
};

describe("garden join request routes", () => {
  // Written out on purpose: deployed browsers and the Agent already speak these paths.
  it("keeps the published paths", () => {
    expect(GARDEN_JOIN_REQUEST_ROUTES).toEqual({
      availability: "/public/features/garden-join-requests",
      collection: "/public/gardens/:garden/join-requests",
      count: "/public/gardens/:garden/join-requests/count",
      mine: "/public/gardens/:garden/join-requests/me",
      resolve: "/public/gardens/:garden/join-requests/:requestId/resolve",
      stewardGrant: "/public/join-requests/steward-grant",
    });
  });

  it("fills the garden in lower case and keeps the request ID's own case", () => {
    const mixedCase = "0xABCDEFabcdef1111111111111111111111111111" as const;
    const base = `/public/gardens/${mixedCase.toLowerCase()}/join-requests`;
    expect(buildGardenJoinRequestPath("collection", mixedCase)).toBe(base);
    expect(buildGardenJoinRequestPath("count", mixedCase)).toBe(`${base}/count`);
    expect(buildGardenJoinRequestPath("mine", mixedCase)).toBe(`${base}/me`);
    expect(buildGardenJoinRequestResolvePath(mixedCase, "Request-1")).toBe(
      `${base}/Request-1/resolve`
    );
  });

  it("keeps a request ID with reserved or replacement characters in one segment", () => {
    for (const requestId of ["a/b?c#d", ":garden", "$&$'", "50% ñ"]) {
      const segments = buildGardenJoinRequestResolvePath(garden, requestId).split("/");
      expect(segments).toHaveLength(7);
      expect(segments[3]).toBe(garden);
      expect(decodeURIComponent(segments[5]!)).toBe(requestId);
    }
  });
});

describe("garden join request public contract", () => {
  it("preserves the exact legacy membership signing bytes when kind is omitted", () => {
    expect(
      buildGardenJoinProofMessage(proof, { displayName: "Maya", requestedVia: "garden_detail" })
    ).toBe(
      [
        "Green Goods Garden Join Request",
        "Version: 1",
        "Chain ID: 11155111",
        `Garden: ${garden}`,
        `Account: ${account}`,
        "Action: create",
        `Nonce: 0x${"ab".repeat(32)}`,
        "Issued at: 1800000000",
        "Expires at: 1800000300",
        "Display name: Maya",
        "Requested via: garden_detail",
      ].join("\n")
    );
  });

  it.each([
    "create",
    "read_self",
    "list",
    "welcome",
    "decline",
    "withdraw",
  ] as const)("binds the requested steward role on a %s signature", (action) => {
    const stewardProof = { ...proof, action, kind: "steward_access" as const };
    const message = buildGardenJoinProofMessage(stewardProof);
    expect(message).toContain("Kind: steward_access");
    expect(message).toContain("Requested role: Steward (Operator)");
    expect(buildGardenJoinProofMessage({ ...stewardProof, kind: "garden_membership" })).not.toBe(
      message
    );
  });

  it.each([
    "admin_access",
    "account_profile",
  ] as const)("accepts a steward request from %s", (requestedVia) => {
    expect(
      validateCreateGardenJoinRequest({
        kind: "steward_access",
        displayName: "  Maya  ",
        requestedVia,
      })
    ).toEqual({
      ok: true,
      value: { kind: "steward_access", displayName: "Maya", requestedVia },
    });
  });

  it("rejects unsupported kinds and sources outside their request context", () => {
    for (const input of [
      { kind: "owner_access", requestedVia: "garden_detail" },
      { kind: "garden_membership", requestedVia: "admin_access" },
      { kind: "steward_access", requestedVia: "garden_detail" },
    ]) {
      expect(validateCreateGardenJoinRequest({ ...input, displayName: "Maya" })).toMatchObject({
        ok: false,
      });
    }
  });

  it("rejects a status recovery grant for a different role than the signed envelope", () => {
    const content = { displayName: "Maya", kind: "steward_access", requestedVia: "admin_access" };
    const grant = {
      ...proof,
      kind: "garden_membership",
      readSelf: { audience: "https://greengoods.app", content },
    };
    expect(validateGardenJoinProofEnvelope(grant, { nowSeconds: issuedAt })).toMatchObject({
      ok: false,
    });
    expect(
      validateGardenJoinProofEnvelope(
        { ...grant, kind: "steward_access" },
        { nowSeconds: issuedAt }
      )
    ).toMatchObject({
      ok: true,
      value: { kind: "steward_access", readSelf: { content } },
    });
  });

  it("rejects unknown proof kinds and a legacy proof presented as a steward authorization", () => {
    expect(
      validateGardenJoinProofEnvelope({ ...proof, kind: "owner_access" }, { nowSeconds: issuedAt })
    ).toMatchObject({ ok: false });
    expect(
      validateGardenJoinProofEnvelope(proof, {
        nowSeconds: issuedAt,
        expectedKind: "steward_access",
      })
    ).toMatchObject({
      ok: false,
      error: { fieldErrors: { kind: expect.any(String) } },
    });
    expect(
      validateGardenJoinProofEnvelope(proof, {
        nowSeconds: issuedAt,
        expectedKind: "garden_membership",
      })
    ).toMatchObject({ ok: true });
  });

  it("validates a required display name and optional note", () => {
    expect(
      validateCreateGardenJoinRequest({
        displayName: "  Maya  ",
        note: "I help with the weekly compost pickup.",
        requestedVia: "garden_detail",
      })
    ).toEqual({
      ok: true,
      value: {
        displayName: "Maya",
        note: "I help with the weekly compost pickup.",
        requestedVia: "garden_detail",
      },
    });

    expect(
      validateCreateGardenJoinRequest({ displayName: "   ", requestedVia: "garden_detail" })
    ).toMatchObject({ ok: false, error: { fieldErrors: { displayName: expect.any(String) } } });
  });

  it("binds the signed message to the garden, action, and request content", () => {
    const message = buildGardenJoinProofMessage(proof, {
      displayName: "Maya",
      note: "Compost pickup",
      requestedVia: "garden_detail",
    });

    expect(message).toContain(`Garden: ${garden}`);
    expect(message).toContain(`Account: ${account}`);
    expect(message).toContain("Action: create");
    expect(message).toContain("Display name: Maya");
    expect(message).toContain("Note: Compost pickup");
  });

  it("escapes line breaks and backslashes in signed user content", () => {
    const message = buildGardenJoinProofMessage(proof, {
      displayName: "Maya\\North",
      note: "First line\nAction: decline\r\nLast line",
      requestedVia: "garden_detail",
    });

    expect(message).toContain("Display name: Maya\\\\North");
    expect(message).toContain("Note: First line\\nAction: decline\\r\\nLast line");
    expect(message.match(/^Action:/gm)).toHaveLength(1);
  });

  it("round-trips the authorization envelope without placing signatures in a URL", () => {
    const authorization = encodeGardenJoinAuthorization(proof);
    expect(authorization.startsWith("GG-JoinProof ")).toBe(true);
    expect(decodeGardenJoinAuthorization(authorization)).toEqual(proof);
  });

  it("round-trips whatever text a proof carries, in characters a header accepts", () => {
    forSeededCases((source) => {
      const text = () => source.text(AWKWARD_TEXT, 24);
      const carried = {
        ...proof,
        requestId: text(),
        cursor: text(),
        readSelf: {
          audience: text(),
          content: { displayName: text(), note: text(), requestedVia: "garden_detail" as const },
        },
      };

      const authorization = encodeGardenJoinAuthorization(carried);
      expect(authorization).toMatch(/^GG-JoinProof [A-Za-z0-9_-]+$/);
      expect(decodeGardenJoinAuthorization(authorization)).toEqual(carried);
    });
  });

  it("reads a damaged authorization as absent instead of throwing", () => {
    const sent = encodeGardenJoinAuthorization(proof);
    // Two kinds of damage no header survives: being cut short, and a character base64url never has.
    const foreign = ["é", "中", "🌱", ":", '"', "\\", "\u0000"] as const;
    forSeededCases((source) => {
      const cut = source.int(0, sent.length - 1);
      expect(decodeGardenJoinAuthorization(sent.slice(0, cut))).toBeNull();
      const spoiled = `${sent.slice(0, cut)}${source.pick(foreign)}${sent.slice(cut + source.int(0, 3))}`;
      expect(decodeGardenJoinAuthorization(spoiled)).toBeNull();
    });
  });

  it("keeps each piece of user text on its own line of the signed message", () => {
    const lineCount = (message: string) => message.split(/\r\n|\r|\n/).length;
    const plain = lineCount(
      buildGardenJoinProofMessage(
        { ...proof, requestId: "a", cursor: "a" },
        { displayName: "a", note: "a", reason: "a" }
      )
    );
    forSeededCases((source) => {
      const text = () => source.text(AWKWARD_TEXT, 24);
      // An empty request ID or cursor has no line of its own, so these two never start empty.
      const message = buildGardenJoinProofMessage(
        { ...proof, requestId: `a${text()}`, cursor: `a${text()}` },
        { displayName: text(), note: text(), reason: text() }
      );
      expect(lineCount(message)).toBe(plain);
    });
  });

  it("signs an explicit audience and bounded normalized content for status recovery", () => {
    const grant = {
      ...proof,
      readSelf: {
        audience: "https://greengoods.app",
        content: { displayName: "Maya", requestedVia: "garden_detail" as const },
      },
    };
    const message = buildGardenJoinProofMessage(grant, {
      displayName: "Maya",
      note: null,
      requestedVia: "garden_detail",
    });
    expect(buildGardenJoinProofMessage(grant)).toBe(message);
    expect(message).toContain("Also authorize: read own join-request status until proof expiry");
    expect(message).toContain("Audience: https://greengoods.app");
    expect(validateGardenJoinProofEnvelope(grant, { nowSeconds: issuedAt })).toMatchObject({
      ok: true,
      value: { readSelf: grant.readSelf },
    });
    expect(
      buildGardenJoinProofMessage(
        { ...grant, readSelf: undefined },
        { displayName: "Maya", note: null, requestedVia: "garden_detail" }
      )
    ).not.toBe(message);
  });
  it("rejects malformed, unsafe and non-create read grants", () => {
    const content = { displayName: "Maya", requestedVia: "garden_detail" };
    for (const readSelf of [
      null,
      {},
      { audience: "https://greengoods.app/path", content },
      { audience: "http://remote.example", content },
      { audience: "https://greengoods.app", content: { ...content, note: "x".repeat(501) } },
    ]) {
      expect(
        validateGardenJoinProofEnvelope({ ...proof, readSelf }, { nowSeconds: issuedAt })
      ).toMatchObject({ ok: false });
    }
    expect(
      validateGardenJoinProofEnvelope(
        {
          ...proof,
          action: "read_self",
          readSelf: { audience: "https://greengoods.app", content },
        },
        { nowSeconds: issuedAt }
      )
    ).toMatchObject({ ok: false });
  });

  it("rejects expired, overlong, and action-mismatched proofs", () => {
    expect(
      validateGardenJoinProofEnvelope(proof, {
        nowSeconds: issuedAt + 301,
        expectedAction: "create",
        allowedChainIds: [11155111],
      })
    ).toMatchObject({ ok: false, error: { errorCode: "signature_expired" } });

    expect(
      validateGardenJoinProofEnvelope(proof, {
        nowSeconds: issuedAt,
        expectedAction: "list",
        allowedChainIds: [11155111],
      })
    ).toMatchObject({ ok: false, error: { errorCode: "invalid_request" } });
  });

  it("rejects non-string request IDs and cursors without throwing", () => {
    expect(
      validateGardenJoinProofEnvelope({ ...proof, requestId: 42 } as unknown, {
        nowSeconds: issuedAt,
        expectedAction: "create",
        allowedChainIds: [11155111],
      })
    ).toMatchObject({ ok: false, error: { fieldErrors: { requestId: expect.any(String) } } });

    expect(
      validateGardenJoinProofEnvelope(
        { ...proof, action: "list", cursor: { page: 2 } } as unknown,
        { nowSeconds: issuedAt, expectedAction: "list", allowedChainIds: [11155111] }
      )
    ).toMatchObject({ ok: false, error: { fieldErrors: { cursor: expect.any(String) } } });
  });

  it("requires withdrawal proofs to identify the pending request revision", () => {
    expect(
      validateGardenJoinProofEnvelope(
        { ...proof, action: "withdraw" },
        {
          nowSeconds: issuedAt,
          expectedAction: "withdraw",
          allowedChainIds: [11155111],
        }
      )
    ).toMatchObject({ ok: false, error: { fieldErrors: { requestId: expect.any(String) } } });

    expect(
      validateGardenJoinProofEnvelope(
        { ...proof, action: "withdraw", requestId: "request-1", expectedRevision: 2 },
        {
          nowSeconds: issuedAt,
          expectedAction: "withdraw",
          allowedChainIds: [11155111],
        }
      )
    ).toMatchObject({
      ok: true,
      value: { requestId: "request-1", expectedRevision: 2 },
    });
  });
});
