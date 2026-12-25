import {
  PUBLIC_AGENT_ROUTES,
  validatePublicUploadSignRequest,
} from "@green-goods/shared/public-contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer } from "../api/server";
import { InMemoryPublicRateLimiter, resolveAllowedOrigins } from "../api/public-protection";
import { initAgentAnalytics, resetAgentAnalyticsForTests } from "../services/analytics";
import {
  DEFAULT_UPLOAD_SIGN_ALLOWED_MIME_TYPES,
  DEFAULT_UPLOAD_SIGN_MAX_FILE_SIZE,
} from "../services/pinata-upload-signer";
import { mockPostHog } from "./setup";

const ORIGIN = "https://greengoods.app";
const LOCAL_ADMIN_ORIGIN = "https://127.0.0.1:3002";
const NOW = Date.parse("2026-04-28T12:00:00.000Z");

function jsonHeaders(extra: Record<string, string> = {}) {
  return {
    origin: ORIGIN,
    "content-type": "application/json",
    ...extra,
  };
}

function validRequest(overrides: Record<string, unknown> = {}) {
  return {
    filename: "leaf-photo.png",
    mimeType: "image/png",
    size: 42_000,
    source: "upload-signer-test",
    category: "file_upload",
    gardenAddress: "0x1111111111111111111111111111111111111111",
    ...overrides,
  };
}

describe("upload signing API", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllEnvs();
  });

  it("allows Cookie Jar image uploads without granting access to other public routes", async () => {
    const origin = "https://cookies.greengoods.app";
    const app = createServer(
      {
        isAIReady: () => true,
        allowedOrigins: new Set([ORIGIN]),
        uploadSigning: {
          pinataJwt: "test-only",
          fetch: vi
            .fn<typeof fetch>()
            .mockResolvedValue(
              new Response(
                JSON.stringify({ data: "https://uploads.pinata.test/v3/files/signed" }),
                { status: 200 }
              )
            ),
        },
      },
      { logger: false }
    );
    const preflight = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "OPTIONS",
      headers: { origin },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(origin);
    const upload = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "POST",
      headers: jsonHeaders({ origin }),
      body: JSON.stringify(validRequest()),
    });
    expect(upload.status).toBe(200);
    const unrelated = await app.request(PUBLIC_AGENT_ROUTES.subscribe, {
      method: "OPTIONS",
      headers: { origin },
    });
    expect(unrelated.status).toBe(403);
  });

  it.each([
    "http://127.0.0.1:3041",
    "http://localhost:3041",
  ])("allows %s for upload signing only in development", async (origin) => {
    const app = createServer(
      { isAIReady: () => true, allowedOrigins: new Set([ORIGIN]) },
      { logger: false }
    );
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("NODE_ENV", "production");
    const preflight = () =>
      app.request(PUBLIC_AGENT_ROUTES.uploadSign, { method: "OPTIONS", headers: { origin } });
    expect((await preflight()).status).toBe(403);
    vi.stubEnv("APP_ENV", "development");
    const response = await preflight();
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
  });

  it("returns a constrained Pinata signed upload URL for an allowed browser origin", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: "https://uploads.pinata.test/v3/files/signed" }), {
        status: 200,
      })
    );
    const app = createServer(
      {
        isAIReady: () => true,
        allowedOrigins: new Set([ORIGIN]),
        publicRateLimiter: new InMemoryPublicRateLimiter(),
        now: () => NOW,
        uploadSigning: {
          pinataJwt: "pinata-secret",
          pinataUploadsApiBaseUrl: "https://uploads.pinata.test/v3",
          ttlSeconds: 45,
          maxFileSize: 1_000_000,
          allowedMimeTypes: ["image/*", "application/json"],
          fetch: fetchMock,
        },
      },
      { logger: false }
    );

    const response = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(validRequest()),
    });

    const body = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(body).toEqual({
      ok: true,
      url: "https://uploads.pinata.test/v3/files/signed",
      expiresAt: Math.floor(NOW / 1000) + 45,
      maxFileSize: 1_000_000,
      allowedMimeTypes: ["image/*", "application/json"],
    });

    expect(fetchMock).toHaveBeenCalledWith("https://uploads.pinata.test/v3/files/sign", {
      method: "POST",
      headers: {
        Authorization: "Bearer pinata-secret",
        "Content-Type": "application/json",
      },
      body: expect.any(String),
    });
    const pinataBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(pinataBody).toMatchObject({
      date: Math.floor(NOW / 1000),
      expires: 45,
      max_file_size: 1_000_000,
      allow_mime_types: ["image/*", "application/json"],
      filename: "leaf-photo.png",
      keyvalues: {
        category: "file_upload",
        source: "upload-signer-test",
        gardenAddress: "0x1111111111111111111111111111111111111111",
      },
    });
  });

  it("signs JSON metadata uploads from the local admin origin when development defaults are enabled", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: "https://uploads.pinata.test/v3/files/signed" }), {
        status: 200,
      })
    );
    const app = createServer(
      {
        isAIReady: () => true,
        allowedOrigins: resolveAllowedOrigins(undefined, {
          includeDevelopmentDefaults: true,
        }),
        publicRateLimiter: new InMemoryPublicRateLimiter(),
        now: () => NOW,
        uploadSigning: {
          pinataJwt: "pinata-secret",
          pinataUploadsApiBaseUrl: "https://uploads.pinata.test/v3",
          ttlSeconds: 45,
          maxFileSize: 1_000_000,
          allowedMimeTypes: ["image/*", "application/json"],
          fetch: fetchMock,
        },
      },
      { logger: false }
    );

    const preflight = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "OPTIONS",
      headers: { origin: LOCAL_ADMIN_ORIGIN },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(LOCAL_ADMIN_ORIGIN);

    const response = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "POST",
      headers: jsonHeaders({ origin: LOCAL_ADMIN_ORIGIN }),
      body: JSON.stringify(
        validRequest({
          filename: "metadata.json",
          mimeType: "application/json",
          size: 128,
          category: "json_upload",
        })
      ),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(LOCAL_ADMIN_ORIGIN);

    const pinataBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(pinataBody).toMatchObject({
      filename: "metadata.json",
      allow_mime_types: ["image/*", "application/json"],
      keyvalues: {
        category: "json_upload",
        source: "upload-signer-test",
        gardenAddress: "0x1111111111111111111111111111111111111111",
      },
    });
  });

  it("signs the documents work and proof carry by default, and still refuses a web page", () => {
    const config = {
      allowedMimeTypes: DEFAULT_UPLOAD_SIGN_ALLOWED_MIME_TYPES,
      maxFileSize: DEFAULT_UPLOAD_SIGN_MAX_FILE_SIZE,
      isAddress: (value: unknown) => typeof value === "string" && /^0x[0-9a-f]{40}$/i.test(value),
    };
    for (const [filename, mimeType] of [
      ["certificate.pdf", "application/pdf"],
      ["report.md", "text/markdown"],
      ["notes.txt", "text/plain"],
      ["permit.doc", "application/msword"],
      ["permit.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ]) {
      expect(validatePublicUploadSignRequest(validRequest({ filename, mimeType }), config).ok).toBe(
        true
      );
    }
    expect(
      validatePublicUploadSignRequest(
        validRequest({ filename: "page.html", mimeType: "text/html" }),
        config
      ).ok
    ).toBe(false);
  });
  it("rejects invalid upload contract fields before signing", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const app = createServer(
      {
        isAIReady: () => true,
        allowedOrigins: new Set([ORIGIN]),
        publicRateLimiter: new InMemoryPublicRateLimiter(),
        uploadSigning: {
          pinataJwt: "pinata-secret",
          maxFileSize: 100,
          allowedMimeTypes: ["application/json"],
          fetch: fetchMock,
        },
      },
      { logger: false }
    );

    for (const request of [
      validRequest({ mimeType: "text/html" }),
      validRequest({ size: 101, mimeType: "application/json" }),
      validRequest({ filename: "../metadata.json", mimeType: "application/json", size: 10 }),
      validRequest({ category: "avatar_upload" }),
      validRequest({ gardenAddress: "not-an-address" }),
    ]) {
      const response = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify(request),
      });

      expect(response.status).toBe(400);
      expect((await response.json()).errorCode).toBe("invalid_request");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns a generic unavailable error when Pinata signing is not configured", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const app = createServer(
      {
        isAIReady: () => true,
        allowedOrigins: new Set([ORIGIN]),
        uploadSigning: { fetch: fetchMock },
      },
      { logger: false }
    );

    const response = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(validRequest()),
    });

    expect(response.status).toBe(503);
    expect((await response.json()).errorCode).toBe("provider_unavailable");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed when the upload origin allowlist is not configured", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const app = createServer(
      {
        isAIReady: () => true,
        uploadSigning: {
          pinataJwt: "pinata-secret",
          fetch: fetchMock,
        },
      },
      { logger: false }
    );

    const response = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(validRequest()),
    });

    expect(response.status).toBe(403);
    expect((await response.json()).errorCode).toBe("origin_not_allowed");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("enforces origin policy, CORS preflight, and upload-sign rate limits", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: "https://uploads.pinata.test/v3/files/signed" }), {
        status: 200,
      })
    );
    const app = createServer(
      {
        isAIReady: () => true,
        allowedOrigins: new Set([ORIGIN]),
        publicRateLimiter: new InMemoryPublicRateLimiter(),
        uploadSigning: {
          pinataJwt: "pinata-secret",
          rateLimit: 1,
          rateLimitWindowMs: 60_000,
          fetch: fetchMock,
        },
      },
      { logger: false }
    );

    const preflight = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "OPTIONS",
      headers: { origin: ORIGIN },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(ORIGIN);

    const rejectedOrigin = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "POST",
      headers: jsonHeaders({ origin: "https://evil.example" }),
      body: JSON.stringify(validRequest()),
    });
    expect(rejectedOrigin.status).toBe(403);
    expect((await rejectedOrigin.json()).errorCode).toBe("origin_not_allowed");

    const first = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(validRequest()),
    });
    const second = await app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(validRequest()),
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect((await second.json()).errorCode).toBe("rate_limited");
  });

  it("records one outcome per signing request, and none for a refused origin or a request past its quota (PRD-1561)", async () => {
    resetAgentAnalyticsForTests();
    mockPostHog.capture.mockReset();
    initAgentAnalytics({ apiKey: "phc_agent_test", enabled: true });
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: "https://uploads.pinata.test/v3/files/signed" }), {
        status: 200,
      })
    );
    const app = createServer(
      {
        isAIReady: () => true,
        allowedOrigins: new Set([ORIGIN]),
        publicRateLimiter: new InMemoryPublicRateLimiter(),
        uploadSigning: { pinataJwt: "pinata-secret", rateLimit: 2, fetch: fetchMock },
      },
      { logger: false }
    );
    const sign = (body: unknown, headers = jsonHeaders()) =>
      app.request(PUBLIC_AGENT_ROUTES.uploadSign, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });

    expect(
      (await sign(validRequest(), jsonHeaders({ origin: "https://evil.example" }))).status
    ).toBe(403);
    expect((await sign(validRequest({ mimeType: "text/html" }))).status).toBe(400);
    expect(
      (await sign(validRequest({ attemptId: "5f0c2e1a-9b7d-4c3e-8a21-0d6f4b9e7c10" }))).status
    ).toBe(200);
    // Malformed and valid requests spend the caller's quota before they are recorded, so a flood
    // past it records nothing.
    expect((await sign(validRequest({ size: -1 }))).status).toBe(429);
    expect((await sign(validRequest())).status).toBe(429);
    const unconfigured = createServer(
      {
        isAIReady: () => true,
        allowedOrigins: new Set([ORIGIN]),
        uploadSigning: { fetch: fetchMock },
      },
      { logger: false }
    );
    const outage = await unconfigured.request(PUBLIC_AGENT_ROUTES.uploadSign, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(validRequest()),
    });
    expect(outage.status).toBe(503);

    try {
      expect(
        mockPostHog.capture.mock.calls.map(([{ event, properties }]) => ({ event, ...properties }))
      ).toMatchObject([
        { event: "upload_sign_ended", outcome: "failed", reason: "invalid_request" },
        {
          event: "upload_sign_ended",
          outcome: "confirmed",
          reason: undefined,
          category: "file_upload",
          mime_type: "image/png",
          // The App's attempt the upload belongs to (PRD-1601).
          attempt_id: "5f0c2e1a-9b7d-4c3e-8a21-0d6f4b9e7c10",
          schema_version: 1,
          garden_address: validRequest().gardenAddress.toLowerCase(),
        },
        // An outage is recorded with what was to be uploaded, and its garden.
        {
          event: "upload_sign_ended",
          outcome: "failed",
          reason: "provider_unavailable",
          category: "file_upload",
          mime_type: "image/png",
          garden_address: validRequest().gardenAddress.toLowerCase(),
        },
      ]);
    } finally {
      resetAgentAnalyticsForTests();
    }
  });
});
