import { describe, expect, it } from "vitest";
import {
  redactTelemetryString,
  sanitizeTelemetryValue,
} from "../../../modules/app/telemetry-redaction";
import { passkeyServerRefusal } from "../../test-utils/passkey-server-refusal";

describe("telemetry redaction", () => {
  it("removes quoted passkey requests from error messages and stacks", async () => {
    const userName = "private-name-marker";
    const error = await passkeyServerRefusal({
      userName,
      message: "That name is already registered.",
    });
    const redacted = JSON.stringify(sanitizeTelemetryValue(error));

    expect(error.message).toContain(userName);
    expect(redacted).not.toContain(userName);
    expect(redacted).not.toContain("Request body:");
    expect(redacted).toContain("That name is already registered.");
  });

  it("redacts wallet addresses, emails, tokens, and URL query strings", () => {
    const redacted = redactTelemetryString(
      "alice@example.com hit https://greengoods.app/home?wallet=0x1111111111111111111111111111111111111111#private with eyJabc.def.ghi"
    );

    expect(redacted).toContain("[REDACTED_EMAIL]");
    expect(redacted).toContain("[REDACTED_TOKEN]");
    expect(redacted).toContain("https://greengoods.app/home");
    expect(redacted).not.toContain("alice@example.com");
    expect(redacted).not.toContain("wallet=");
    expect(redacted).not.toContain("#private");
    expect(redacted).not.toContain("0x1111111111111111111111111111111111111111");
  });

  it.each([
    [
      "an email inside a sensitive assignment",
      "token=alice@example.org/secret",
      "token=[REDACTED]",
    ],
    [
      "an email inside a URL query",
      "https://example.org/?email=alice@example.org#private-note",
      "https://example.org/",
    ],
    [
      "an encoded email and space inside a URL query",
      "https://example.org/?note=alice%40example.com%20private-note",
      "https://example.org/",
    ],
    [
      "encoded spaces inside a sensitive assignment",
      "token=prefix%20secret%20alice%40example.com",
      "token=[REDACTED]",
    ],
  ])("masks the whole value of %s", (_case, input, expected) => {
    expect(redactTelemetryString(input)).toBe(expected);
  });

  it.each([
    "token%3Dabc%20alice%40example.com",
    "token%3Dalice%40example.com%2Fsecret",
  ])("masks the value of the percent-encoded assignment %s", (input) => {
    const redacted = redactTelemetryString(input);

    expect(redacted).not.toMatch(/abc|alice|secret/);
    expect(redacted).toContain("[REDACTED");
  });

  it.each([
    [
      "after an escaped newline in quoted JSON",
      'Request failed: {"detail":"Account\\njane@example.org exists"}',
    ],
    ["after an at sign", "follow @jane@example.org"],
    ["after a backslash", "path\\jane@example.org"],
  ])("redacts an email %s", (_case, input) => {
    const redacted = redactTelemetryString(input);

    expect(redacted).not.toContain("jane@example.org");
    expect(redacted).toContain("[REDACTED_EMAIL]");
  });

  it("keeps reporting routes but drops their chat link locators", () => {
    const redacted = redactTelemetryString(
      "navigation to /agent/reporting/Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFi from https://www.greengoods.app/agent/reporting/recover/Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFi"
    );

    expect(redacted).toBe(
      "navigation to /agent/reporting/:requestId from https://www.greengoods.app/agent/reporting/recover/:requestId"
    );
  });

  it("redacts sensitive object keys recursively", () => {
    const redacted = sanitizeTelemetryValue({
      route: "/api/messages",
      senderPlatformId: "123456789",
      metadata: {
        userName: "private-name-marker",
        email: "alice@example.com",
        safeCount: 2,
        walletAddress: "0x1111111111111111111111111111111111111111",
      },
    });

    expect(redacted).toEqual({
      route: "/api/messages",
      senderPlatformId: "[REDACTED]",
      metadata: {
        userName: "[REDACTED]",
        email: "[REDACTED]",
        safeCount: 2,
        walletAddress: "[REDACTED]",
      },
    });
  });
});
