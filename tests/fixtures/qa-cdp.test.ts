import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertLoopbackEndpoint,
  isMemberEmailRead,
  KEPT_LOCAL,
  loadQaProfile,
  pickAppWindow,
  writeReason,
} from "./qa-cdp";

describe("QA browser connection", () => {
  it("keeps the debugging endpoint on loopback", () => {
    expect(assertLoopbackEndpoint("http://127.0.0.1:9333").port).toBe("9333");
    expect(assertLoopbackEndpoint("http://localhost:9333").hostname).toBe("localhost");
    expect(() => assertLoopbackEndpoint("http://192.0.2.10:9333")).toThrow(/loopback/);
    expect(() => assertLoopbackEndpoint("http://0.0.0.0:9333")).toThrow(/loopback/);
    expect(() => assertLoopbackEndpoint("https://127.0.0.1:9333")).toThrow(/loopback/);
    expect(() => assertLoopbackEndpoint("http://127.0.0.1")).toThrow(/port/);
  });

  it("needs an endpoint and lets the environment name it", () => {
    expect(() => loadQaProfile({})).toThrow(/GREEN_GOODS_PWA_CDP_ENDPOINT/);
    const profile = loadQaProfile({ GREEN_GOODS_PWA_CDP_ENDPOINT: "http://127.0.0.1:9333" });
    expect(profile.appOrigin).toBe("https://greengoods.app");
  });

  it("needs no endpoint for a run that launches its own browser", () => {
    expect(loadQaProfile({}, { needsCdp: false }).cdpEndpoint).toBe("");
    expect(() =>
      loadQaProfile({ GREEN_GOODS_PWA_CDP_ENDPOINT: "http://192.0.2.10:9333" }, { needsCdp: false })
    ).toThrow(/loopback/);
  });

  it("reads the expected chain and signer, lower case, from the environment", () => {
    const profile = loadQaProfile(
      {
        GREEN_GOODS_QA_CHAIN_ID: "42161",
        GREEN_GOODS_QA_SIGNER: "0x027EFCF069847641BBE1E76DCA2379BD2E428C2F",
      },
      { needsCdp: false }
    );
    expect(profile.chainId).toBe(42161);
    expect(profile.signer).toBe("0x027efcf069847641bbe1e76dca2379bd2e428c2f");
    expect(loadQaProfile({}, { needsCdp: false }).chainId).toBeUndefined();
    expect(() =>
      loadQaProfile({ GREEN_GOODS_QA_CHAIN_ID: "arbitrum" }, { needsCdp: false })
    ).toThrow(/positive integer/);
  });

  it("uses the assessment handoff for the profile chain only", () => {
    const assessment = { uid: "0x" + "a".repeat(64), title: "Starting assessment" };
    const file = writeSettings({ chainId: 42161, startingAssessment: assessment });
    const env = { GREEN_GOODS_QA_CONFIG: file };
    const options = { needsCdp: false };

    expect(loadQaProfile(env, options).startingAssessment).toEqual(assessment);
    expect(
      loadQaProfile({ ...env, GREEN_GOODS_QA_CHAIN_ID: "42161" }, options).startingAssessment
    ).toEqual(assessment);
    const otherChain = loadQaProfile({ ...env, GREEN_GOODS_QA_CHAIN_ID: "421614" }, options);
    expect(otherChain.chainId).toBe(421614);
    expect(otherChain.startingAssessment).toBeUndefined();
  });

  it("ignores an assessment handoff without a profile chain", () => {
    const file = writeSettings({
      startingAssessment: { uid: "0x" + "a".repeat(64), title: "Starting assessment" },
    });
    const profile = loadQaProfile(
      { GREEN_GOODS_QA_CONFIG: file, GREEN_GOODS_QA_CHAIN_ID: "42161" },
      { needsCdp: false }
    );
    expect(profile.startingAssessment).toBeUndefined();
  });
});

describe("finding the installed app window", () => {
  const origin = "https://greengoods.app";
  const page = (name: string, url: string, standalone: boolean) => ({
    page: name,
    facts: { url, standalone },
  });

  it("picks the standalone window and keeps same-origin tabs apart", () => {
    const choice = pickAppWindow(
      [
        page("tab", `${origin}/`, false),
        page("app", `${origin}/home`, true),
        page("hub", "https://hub.greengoods.app/", false),
        page("other-app", "https://example.org/", true),
      ],
      origin
    );
    expect(choice.app).toBe("app");
    expect(choice.tabs).toEqual(["tab"]);
  });

  it("refuses to guess when no window or several windows are installed", () => {
    expect(() => pickAppWindow([page("tab", `${origin}/home`, false)], origin)).toThrow(
      /No installed/
    );
    expect(() =>
      pickAppWindow(
        [page("a", `${origin}/home`, true), page("b", `${origin}/home/x`, true)],
        origin
      )
    ).toThrow(/exactly one/);
  });
});

describe("telling reads from writes", () => {
  const rpc = (method: string) => JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] });

  it("treats reads as reads", () => {
    expect(writeReason({ method: "GET", url: "https://greengoods.app/home" })).toBeNull();
    expect(
      writeReason({ method: "POST", url: "https://arb1.example/rpc", postData: rpc("eth_call") })
    ).toBeNull();
    expect(
      writeReason({
        method: "POST",
        url: "https://indexer.example/v1/graphql",
        postData: JSON.stringify({ query: "query Gardens { gardens { id } }" }),
      })
    ).toBeNull();
  });

  it("names sends, signatures, mutations and unknown writes", () => {
    expect(
      writeReason({
        method: "POST",
        url: "https://arb1.example/rpc",
        postData: rpc("eth_sendRawTransaction"),
      })
    ).toMatch(/eth_sendRawTransaction/);
    expect(
      writeReason({
        method: "POST",
        url: "https://bundler.example/",
        postData: JSON.stringify([
          JSON.parse(rpc("eth_chainId")),
          JSON.parse(rpc("eth_sendUserOperation")),
        ]),
      })
    ).toMatch(/eth_sendUserOperation/);
    expect(
      writeReason({
        method: "POST",
        url: "https://indexer.example/v1/graphql",
        postData: JSON.stringify({ query: "mutation { x }" }),
      })
    ).toMatch(/mutation/);
    expect(
      writeReason({ method: "POST", url: "https://upload.example/", postData: "binary" })
    ).toMatch(/not JSON/);
    expect(writeReason({ method: "PUT", url: "https://upload.example/file" })).toMatch(/PUT/);
  });

  it("fails closed for any JSON-RPC method it does not know as a read", () => {
    for (const method of [
      "eth_signTypedData_v3",
      "eth_signTypedData",
      "eth_signTransaction",
      "wallet_grantPermissions",
    ]) {
      expect(
        writeReason({ method: "POST", url: "https://arb1.example/rpc", postData: rpc(method) })
      ).toMatch(new RegExp(method));
    }
    expect(
      writeReason({
        method: "POST",
        url: "https://directory.example/rpc",
        postData: rpc("pks_getCredentials"),
      })
    ).toBeNull();
  });

  it("judges GraphQL by the operation the request selects", () => {
    const graphql = (body: Record<string, unknown>) =>
      writeReason({
        method: "POST",
        url: "https://indexer.example/v1/graphql",
        postData: JSON.stringify(body),
      });
    expect(graphql({ query: "# a comment first\nmutation { x }" }), "a commented mutation").toMatch(
      /mutation/
    );
    const both = "query Read { a } mutation Write { b }";
    expect(graphql({ query: both, operationName: "Write" })).toMatch(/mutation/);
    expect(graphql({ query: both, operationName: "Read" })).toBeNull();
    expect(graphql({ query: both }), "two operations and none selected").toMatch(
      /selected operation/
    );
    expect(graphql({ query: "query {" }), "a document that does not parse").toMatch(
      /does not parse/
    );
    expect(graphql({ query: "{ gardens { id } }" }), "the query shorthand").toBeNull();
  });
});

describe("analytics kept local", () => {
  it("answers analytics and error reports, and nothing else on those companies' sites", () => {
    expect(KEPT_LOCAL.test("https://us.i.posthog.com/e/")).toBe(true);
    // A wallet SDK's own error report (Openfort's ingest host), or an older deployed build's.
    expect(
      KEPT_LOCAL.test(
        "https://o4504593015242752.ingest.us.sentry.io/api/4509292415287296/envelope/"
      )
    ).toBe(true);
    expect(KEPT_LOCAL.test("https://sentry.io.example.com/api/1/envelope/")).toBe(false);
    expect(KEPT_LOCAL.test("https://cca-lite.coinbase.com/metrics")).toBe(true);
    expect(KEPT_LOCAL.test("https://pulse.walletconnect.org/e")).toBe(true);
    expect(KEPT_LOCAL.test("https://relay.walletconnect.org/")).toBe(false);
    expect(KEPT_LOCAL.test("https://api.coinbase.com/rpc/v2/")).toBe(false);
    expect(KEPT_LOCAL.test("https://hub.greengoods.app/")).toBe(false);
  });

  it("answers Cloudflare's page-speed beacon on our hosts, and no other path or host", () => {
    expect(KEPT_LOCAL.test("https://beta.greengoods.app/cdn-cgi/rum?")).toBe(true);
    expect(KEPT_LOCAL.test("https://docs.greengoods.app/cdn-cgi/rum")).toBe(true);
    expect(KEPT_LOCAL.test("https://beta.greengoods.app/cdn-cgi/rum/other")).toBe(false);
    expect(KEPT_LOCAL.test("https://beta.greengoods.app/api/works")).toBe(false);
    expect(KEPT_LOCAL.test("https://example.com/cdn-cgi/rum")).toBe(false);
    expect(KEPT_LOCAL.test("https://greengoods.app.example.com/cdn-cgi/rum")).toBe(false);
  });
});

describe("member emails", () => {
  it("names only the Hub's read, so adding or telling a member still counts as a write", () => {
    const url = "https://agent.greengoods.app/public/member-emails";
    expect(isMemberEmailRead({ method: "POST", url: `${url}/read` })).toBe(true);
    for (const path of ["account", "notice", "read/all"]) {
      const request = { method: "POST", url: `${url}/${path}` };
      expect(isMemberEmailRead(request)).toBe(false);
      expect(writeReason(request)).toBe("POST agent.greengoods.app");
    }
  });
});

describe("settings origins", () => {
  it("compares origins only, whatever the settings file spells", () => {
    const profile = loadQaProfile({
      GREEN_GOODS_PWA_CDP_ENDPOINT: "http://127.0.0.1:9333",
      GREEN_GOODS_QA_CONFIG: writeSettings({
        appOrigin: "https://greengoods.app/",
        hubOrigin: "https://hub.greengoods.app/hub",
      }),
    });
    expect(profile.appOrigin).toBe("https://greengoods.app");
    expect(profile.hubOrigin).toBe("https://hub.greengoods.app");
  });
});

function writeSettings(settings: Record<string, unknown>): string {
  const file = join(mkdtempSync(join(tmpdir(), "qa-settings-")), "profile.json");
  writeFileSync(file, JSON.stringify(settings));
  return file;
}
