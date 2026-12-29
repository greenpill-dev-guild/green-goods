/**
 * extractErrorMessage Tests
 *
 * Tests message extraction from all supported input types:
 * string, Error, object with message, primitives, null/undefined.
 */

import { describe, expect, it } from "vitest";
import { extractErrorMessage, withoutQuotedRequest } from "../../../utils/errors/extract-message";
import { passkeyServerRefusal } from "../../test-utils/passkey-server-refusal";

describe("extractErrorMessage", () => {
  describe("string inputs", () => {
    it("returns string errors as-is", () => {
      expect(extractErrorMessage("Simple error")).toBe("Simple error");
    });

    it("returns empty string as-is", () => {
      expect(extractErrorMessage("")).toBe("");
    });

    it("preserves whitespace in strings", () => {
      expect(extractErrorMessage("  leading and trailing  ")).toBe("  leading and trailing  ");
    });
  });

  describe("Error instances", () => {
    it("extracts message from Error objects", () => {
      expect(extractErrorMessage(new Error("Error instance"))).toBe("Error instance");
    });

    it("extracts message from TypeError", () => {
      expect(extractErrorMessage(new TypeError("type problem"))).toBe("type problem");
    });

    it("extracts message from RangeError", () => {
      expect(extractErrorMessage(new RangeError("out of range"))).toBe("out of range");
    });

    it("handles Error with empty message", () => {
      expect(extractErrorMessage(new Error(""))).toBe("");
    });
  });

  // Object with message property

  describe("object with message property", () => {
    it("extracts message from plain object", () => {
      expect(extractErrorMessage({ message: "Object error" })).toBe("Object error");
    });

    it("stringifies non-string message property", () => {
      expect(extractErrorMessage({ message: 42 })).toBe("42");
    });

    it("stringifies null message property", () => {
      expect(extractErrorMessage({ message: null })).toBe("null");
    });

    it("stringifies boolean message property", () => {
      expect(extractErrorMessage({ message: false })).toBe("false");
    });
  });

  // Other values (String(value) fallback)

  describe("other values", () => {
    it("stringifies numbers", () => {
      expect(extractErrorMessage(42)).toBe("42");
    });

    it("stringifies null", () => {
      expect(extractErrorMessage(null)).toBe("null");
    });

    it("stringifies undefined", () => {
      expect(extractErrorMessage(undefined)).toBe("undefined");
    });

    it("stringifies boolean", () => {
      expect(extractErrorMessage(true)).toBe("true");
    });

    it("stringifies object without message", () => {
      expect(extractErrorMessage({ code: 123 })).toBe("[object Object]");
    });

    it("stringifies array", () => {
      expect(extractErrorMessage(["a", "b"])).toBe("a,b");
    });

    it("stringifies bigint", () => {
      expect(extractErrorMessage(BigInt(999))).toBe("999");
    });
  });
});

describe("withoutQuotedRequest", () => {
  it("drops the address and the request a passkey server refusal quotes, and nothing else", async () => {
    const refusal = await passkeyServerRefusal({ userName: "cancel-ana", message: "Name taken." });
    expect(refusal.message).toContain("URL: https://agent.greengoods.app/public/passkeys/rpc");
    expect(refusal.message).toContain('"userName":"cancel-ana"');

    const text = withoutQuotedRequest(refusal.message);

    expect(text).not.toMatch(/cancel-ana|passkeys\/rpc|Request body/);
    expect(text).toContain("Details: Name taken.");
    expect(
      withoutQuotedRequest("Refused.\nURL: https://example\nRequest body: {…}\nDetails: Taken")
    ).toBe("Refused.\n\n\nDetails: Taken");
    expect(withoutQuotedRequest("No request is quoted here.")).toBe("No request is quoted here.");
  });

  it("keeps a typed line separator from ending the quoted request early", async () => {
    // JSON leaves U+2028 unescaped, and a plain `.` or `$` would treat it as the end of the line.
    const typed = `ana${String.fromCharCode(0x2028)}cancel`;
    const refusal = await passkeyServerRefusal({ userName: typed, message: "Name taken." });

    expect(withoutQuotedRequest(refusal.message)).not.toContain("cancel");
  });
});
