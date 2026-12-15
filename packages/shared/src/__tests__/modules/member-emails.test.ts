import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GardenJoinRequestTransportError,
  MemberEmailGrantError,
  readMemberEmails,
  resolveMemberEmailAccount,
} from "../../modules/garden-join-requests";
import { memberEmailFailureId } from "../../modules/garden-join-requests/member-emails";
import { normalizeMemberEmail } from "../../public-contracts/member-emails";
import { useJoinRequestCountGrantStore } from "../../stores/useJoinRequestCountGrantStore";

const SCOPE = "42161:0x2222222222222222222222222222222222222222";
const GARDEN = "0x1111111111111111111111111111111111111111" as const;
const MEMBER = "0x3333333333333333333333333333333333333333" as const;
const FAR_FUTURE = Math.floor(Date.now() / 1000) + 3600;

function keepGrant(token = "steward-token") {
  useJoinRequestCountGrantStore
    .getState()
    .keepStewardGrant(SCOPE, { token, expiresAt: FAR_FUTURE });
}

afterEach(() => {
  useJoinRequestCountGrantStore.getState().clearAll();
  vi.unstubAllGlobals();
});

describe("adding members by email through the steward read grant", () => {
  it("asks for an email's account with the grant in the header and returns its address", async () => {
    keepGrant();
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ ok: true, address: MEMBER, created: true })
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await resolveMemberEmailAccount(SCOPE, {
      chainId: 42161,
      garden: GARDEN,
      email: "amara@example.org",
    });

    expect(result).toMatchObject({ address: MEMBER, created: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(new URL(url).pathname).toBe("/public/member-emails/account");
    expect(new Headers(init.headers).get("authorization")).toBe("GG-JoinSteward steward-token");
    // The email travels in the body, never the address bar.
    expect(url).not.toContain("amara");
  });

  it("sends nothing without a grant, and forgets one the service refuses", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json(
        { ok: false, errorCode: "grant_required", message: "Sign in." },
        { status: 401 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);
    const input = { chainId: 42161, garden: GARDEN, addresses: [MEMBER] };

    await expect(readMemberEmails(SCOPE, input)).rejects.toMatchObject({ reason: "none" });
    expect(fetchMock).not.toHaveBeenCalled();

    keepGrant();
    await expect(readMemberEmails(SCOPE, input)).rejects.toBeInstanceOf(MemberEmailGrantError);
    expect(useJoinRequestCountGrantStore.getState().stewardGrantByScope[SCOPE]).toBeUndefined();
  });

  it("refuses a read that answers anything but addresses and emails", async () => {
    keepGrant();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ok: true, emails: { "not-an-address": "a@b.co" } }))
    );
    await expect(
      readMemberEmails(SCOPE, { chainId: 42161, garden: GARDEN, addresses: [MEMBER] })
    ).rejects.toThrow("Invalid member emails.");
  });

  it("says why an email could not be added, in the steward's words", () => {
    const refused = (status: number, errorCode?: "account_not_ready" | "provider_unavailable") =>
      new GardenJoinRequestTransportError("refused", status, errorCode);
    expect(memberEmailFailureId(new MemberEmailGrantError("none"))).toBe(
      "admin.addMember.email.signInAgain"
    );
    expect(memberEmailFailureId(refused(409, "account_not_ready"))).toBe(
      "admin.addMember.email.notReady"
    );
    // A burst of adds is a wait, not a failure.
    expect(memberEmailFailureId(refused(429))).toBe("admin.addMember.email.rateLimited");
    expect(memberEmailFailureId(refused(503))).toBe("admin.addMember.email.unavailable");
    expect(memberEmailFailureId(refused(500))).toBe("admin.addMember.email.failed");
  });

  it("agrees with the agent on what counts as an email", () => {
    expect(normalizeMemberEmail("  Amara@Example.ORG ")).toBe("amara@example.org");
    expect(normalizeMemberEmail("amara.eth")).toBeNull();
    expect(normalizeMemberEmail("0x3333333333333333333333333333333333333333")).toBeNull();
    expect(normalizeMemberEmail(`${"a".repeat(250)}@x.io`)).toBeNull();
  });
});
