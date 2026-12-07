import { describe, expect, it } from "vitest";
import {
  PUBLIC_UPLOAD_SIGN_ALLOWED_CATEGORIES,
  validatePublicUploadSignRequest,
} from "../../public-contracts/upload-signing";

const VALID_ADDRESS = "0x1111111111111111111111111111111111111111";

function isAddress(value: unknown): boolean {
  return typeof value === "string" && /^0x[a-fA-F0-9]{40}$/.test(value);
}

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    filename: " leaf-photo.png ",
    mimeType: " IMAGE/PNG ",
    size: 42_000,
    source: " upload-signer-test ",
    category: "file_upload",
    gardenAddress: VALID_ADDRESS,
    ...overrides,
  };
}

describe("public upload-signing contract validation", () => {
  const config = {
    allowedMimeTypes: ["image/*", "application/json"],
    maxFileSize: 1_000_000,
    isAddress,
  };

  it("normalizes a valid browser upload request", () => {
    const result = validatePublicUploadSignRequest(validBody(), config);

    expect(result).toEqual({
      ok: true,
      request: {
        filename: "leaf-photo.png",
        mimeType: "image/png",
        size: 42_000,
        source: "upload-signer-test",
        category: "file_upload",
        gardenAddress: VALID_ADDRESS,
      },
    });
  });

  it("keeps the allowed category list as the shared public contract", () => {
    expect(PUBLIC_UPLOAD_SIGN_ALLOWED_CATEGORIES).toEqual(["file_upload", "json_upload"]);
  });

  it("rejects invalid request body, filename, size, category, and garden address", () => {
    for (const body of [
      undefined,
      validBody({ filename: "../metadata.json" }),
      validBody({ size: 0 }),
      validBody({ size: 1_000_001 }),
      validBody({ category: "avatar_upload" }),
      validBody({ gardenAddress: "not-an-address" }),
    ]) {
      const result = validatePublicUploadSignRequest(body, config);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.errorCode).toBe("invalid_request");
      }
    }
  });

  it("keeps the App's attempt id, and drops one that is not an id without refusing the upload", () => {
    const kept = validatePublicUploadSignRequest(
      { ...validBody(), attemptId: "5f0c2e1a-9b7d-4c3e-8a21-0d6f4b9e7c10" },
      config
    );
    expect(kept).toMatchObject({
      ok: true,
      request: { attemptId: "5f0c2e1a-9b7d-4c3e-8a21-0d6f4b9e7c10" },
    });
    const fallback = validatePublicUploadSignRequest(
      { ...validBody(), attemptId: "attempt_mfx3k2a_9c1ms0j5" },
      config
    );
    expect(fallback.ok && fallback.request.attemptId).toBe("attempt_mfx3k2a_9c1ms0j5");
    const address = `0x${"ab".repeat(20)}`;
    for (const attemptId of ["", "short", "has spaces in it", 42, null, "x".repeat(65), address]) {
      const dropped = validatePublicUploadSignRequest({ ...validBody(), attemptId }, config);
      expect(dropped.ok).toBe(true);
      expect(dropped.ok && dropped.request).not.toHaveProperty("attemptId");
    }
  });

  it("drops optional source values that are empty or too long", () => {
    expect(validatePublicUploadSignRequest(validBody({ source: "   " }), config)).toMatchObject({
      ok: true,
      request: { source: undefined },
    });

    expect(
      validatePublicUploadSignRequest(validBody({ source: "x".repeat(81) }), config)
    ).toMatchObject({
      ok: true,
      request: { source: undefined },
    });
  });
});
