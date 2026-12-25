import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { writeReason } from "./qa-cdp";
import { parseBitwardenPasskey, QA_PASSKEY_ENV, takeQaPasskey } from "./qa-passkey";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" });

/** One passkey in the shape Bitwarden's JSON export gives it. */
function exported(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    credentialId: "4f9d1c2e-8b3a-4c5d-9e6f-0a1b2c3d4e5f",
    keyType: "public-key",
    keyAlgorithm: "ECDSA",
    keyCurve: "P-256",
    keyValue: Buffer.from(pkcs8).toString("base64url"),
    rpId: "greengoods.app",
    userHandle: Buffer.from("qa-user-handle").toString("base64url"),
    userName: "qa-gardener",
    counter: "0",
    rpName: "Green Goods",
    userDisplayName: "qa-gardener",
    discoverable: "true",
    creationDate: "2026-11-01T00:00:00.000Z",
    ...overrides,
  });
}

describe("the QA passkey", () => {
  it("reads Bitwarden's export: GUID id, base64url key and user handle", () => {
    const passkey = parseBitwardenPasskey(exported());
    expect(passkey.userName).toBe("qa-gardener");
    expect(passkey.rpId).toBe("greengoods.app");
    expect(Buffer.from(passkey.credentialId).toString("hex")).toBe(
      "4f9d1c2e8b3a4c5d9e6f0a1b2c3d4e5f"
    );
    expect(Buffer.from(passkey.privateKey).equals(Buffer.from(pkcs8))).toBe(true);
    expect(Buffer.from(passkey.userHandle ?? []).toString()).toBe("qa-user-handle");
    expect(passkey.signCount).toBe(0);
  });

  it("reads an imported passkey's b64.-prefixed id", () => {
    const id = Buffer.from([1, 2, 3, 250]).toString("base64url");
    const passkey = parseBitwardenPasskey(exported({ credentialId: `b64.${id}` }));
    expect([...passkey.credentialId]).toEqual([1, 2, 3, 250]);
  });

  it("names the wrong field and never echoes a value", () => {
    const secret = Buffer.from(pkcs8).toString("base64url");
    for (const [json, message] of [
      ["{not json", /not JSON/],
      [exported({ keyValue: "" }), /no keyValue/],
      [exported({ userName: undefined }), /no userName/],
      [exported({ keyCurve: "P-384" }), /P-256/],
      [exported({ credentialId: "not-an-id" }), /credentialId/],
      [exported({ counter: "-1" }), /counter/],
    ] as const) {
      expect(() => parseBitwardenPasskey(json)).toThrow(message);
      try {
        parseBitwardenPasskey(json);
      } catch (error) {
        expect(String(error)).not.toContain(secret);
      }
    }
  });

  it("takes the passkey out of the environment", () => {
    const env: NodeJS.ProcessEnv = { [QA_PASSKEY_ENV]: exported() };
    expect(takeQaPasskey(env).userName).toBe("qa-gardener");
    expect(env[QA_PASSKEY_ENV]).toBeUndefined();
    expect(() => takeQaPasskey(env)).toThrow(QA_PASSKEY_ENV);
  });
});

describe("passkey registration counts as a write", () => {
  const rpc = (method: string) => ({
    method: "POST",
    url: "https://api.pimlico.io/v2/passkey-server",
    postData: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
  });

  it("refuses registration and lets lookups and sign-in challenges through", () => {
    expect(writeReason(rpc("pks_startRegistration"))).toMatch(/pks_startRegistration/);
    expect(writeReason(rpc("pks_verifyRegistration"))).toMatch(/pks_verifyRegistration/);
    expect(writeReason(rpc("pks_getCredentials"))).toBeNull();
    expect(writeReason(rpc("pks_startAuthentication"))).toBeNull();
  });
});
