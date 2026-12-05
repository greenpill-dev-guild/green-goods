import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type SignIn = typeof import("../../../modules/app/signInAttempts");

// Each test is a fresh page: no press is pending and none came before.
async function freshPage(): Promise<{
  signIn: SignIn;
  events: Array<[string, Record<string, unknown>]>;
}> {
  vi.resetModules();
  const events: Array<[string, Record<string, unknown>]> = [];
  const { registerTelemetrySink } = await import("../../../modules/app/telemetry-sink");
  registerTelemetrySink({
    capture: (event, properties) => {
      if (event.startsWith("sign_in_")) events.push([event, properties]);
    },
    isReady: () => true,
  });
  return { signIn: await import("../../../modules/app/signInAttempts"), events };
}

const summary = (events: Array<[string, Record<string, unknown>]>) =>
  events.map(([event, properties]) => [
    event,
    properties.method,
    properties.is_new_account ?? null,
  ]);

describe("one sign-in per press (PRD-1601)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("succeeds only when the session begins, on one attempt id", async () => {
    const { signIn, events } = await freshPage();
    signIn.beginSignIn("passkey");
    signIn.completeSignIn();

    expect(summary(events)).toEqual([
      ["sign_in_started", "passkey", null],
      ["sign_in_succeeded", "passkey", false],
    ]);
    expect(events[1]![1].attempt_id).toBe(events[0]![1].attempt_id);
    expect(events[0]![1]).toMatchObject({ schema_version: 1 });
  });

  it("counts a press that creates an account as one sign-in, a new account's", async () => {
    const { signIn, events } = await freshPage();
    signIn.beginSignIn("passkey");
    signIn.markSignInNewAccount("passkey");
    // A registration's failure inside a sign-in press does not end it; the press's own ending does.
    signIn.endSignInWithout("passkey", "failed", { reason: "x", fromRegistration: true });
    signIn.completeSignIn();

    expect(summary(events)).toEqual([
      ["sign_in_started", "passkey", null],
      ["sign_in_succeeded", "passkey", true],
    ]);
  });

  it("ends a registration that was its own press when it fails", async () => {
    const { signIn, events } = await freshPage();
    signIn.markSignInNewAccount("passkey");
    signIn.endSignInWithout("passkey", "failed", { reason: "unknown", fromRegistration: true });

    expect(summary(events)).toEqual([
      ["sign_in_started", "passkey", true],
      ["sign_in_failed", "passkey", true],
    ]);
  });

  it("keeps a cancel apart from a failure, and names the press before as the retry's", async () => {
    const { signIn, events } = await freshPage();
    signIn.beginSignIn("passkey");
    signIn.endSignInWithout("passkey", "cancelled", { reason: "cancelled" });
    signIn.beginSignIn("passkey");
    signIn.endSignInWithout("passkey", "failed", { reason: "credential_not_found" });

    expect(events.map(([event]) => event)).toEqual([
      "sign_in_started",
      "sign_in_cancelled",
      "sign_in_started",
      "sign_in_failed",
    ]);
    expect(events[2]![1].retry_of_attempt_id).toBe(events[0]![1].attempt_id);
    expect(events[3]![1]).toMatchObject({ reason: "credential_not_found" });
  });

  it("records nothing for a session restored without a press", async () => {
    const { signIn, events } = await freshPage();
    signIn.completeSignIn();
    expect(events).toEqual([]);
  });

  it("ends a wallet press when the chooser closes, naming its last failure", async () => {
    const { signIn, events } = await freshPage();
    signIn.beginSignIn("wallet");
    signIn.noteSignInFailure("wallet", "connect_error");
    signIn.endSignInWithout("wallet", "failed");

    expect(events.at(-1)).toEqual([
      "sign_in_failed",
      expect.objectContaining({ method: "wallet", reason: "connect_error" }),
    ]);
  });

  it("records a wallet's late success, and none once the press is long over", async () => {
    const { signIn, events } = await freshPage();
    signIn.beginSignIn("wallet");
    signIn.endSignInWithout("wallet", "failed", { reason: "timeout" });
    vi.advanceTimersByTime(60_000);
    signIn.completeSignIn();
    expect(events.at(-1)).toEqual([
      "sign_in_succeeded",
      expect.objectContaining({ attempt_id: events[0]![1].attempt_id, late: true }),
    ]);

    signIn.beginSignIn("wallet");
    signIn.endSignInWithout("wallet", "failed", { reason: "timeout" });
    vi.advanceTimersByTime(6 * 60_000);
    const before = events.length;
    signIn.completeSignIn();
    expect(events).toHaveLength(before);
  });
});
