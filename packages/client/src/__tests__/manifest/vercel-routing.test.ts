import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import vercelConfig from "../../../vercel.json";

describe("client Vercel public social shell routing", () => {
  const spaFallbackRewrite = {
    source: "/:path((?!assets/|\\.well-known/webauthn$).*)",
    destination: "/index.html",
  };
  const noStoreHeader = {
    key: "Cache-Control",
    value: "no-cache, no-store, must-revalidate",
  };

  it("serves generated shells and API proxies before the catch-all SPA rewrite", () => {
    const rewrites = vercelConfig.rewrites;
    const catchAllIndex = rewrites.findIndex(
      (rewrite) => rewrite.source === spaFallbackRewrite.source
    );

    expect(catchAllIndex).toBeGreaterThan(0);
    expect(rewrites.slice(0, catchAllIndex)).toEqual([
      { source: "/fund", destination: "/fund/index.html" },
      { source: "/impact", destination: "/impact/index.html" },
      { source: "/actions", destination: "/actions/index.html" },
      { source: "/gardens", destination: "/gardens/index.html" },
      { source: "/gardens/:path*", destination: "/gardens/index.html" },
      { source: "/cookies", destination: "/cookies/index.html" },
      { source: "/glossary", destination: "/glossary/index.html" },
      { source: "/strategy", destination: "/strategy/index.html" },
      { source: "/contact", destination: "/contact/index.html" },
      {
        source: "/api/messaging/:path*",
        destination: "https://agent.greengoods.app/messaging/:path*",
      },
      {
        source: "/api/beta/sponsorship",
        has: [{ type: "host", value: "beta.greengoods.app" }],
        destination: "https://green-goods-agent-staging.fly.dev/api/beta/sponsorship",
      },
      {
        source: "/api/beta/sponsorship/challenge",
        has: [{ type: "host", value: "beta.greengoods.app" }],
        destination: "https://green-goods-agent-staging.fly.dev/api/beta/sponsorship/challenge",
      },
    ]);
  });

  it("keeps reporting ceremony pages and their API private to the browser that opened them", () => {
    const privateHeaders = [
      { key: "Cache-Control", value: "no-store" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ];
    expect(vercelConfig.headers).toContainEqual({
      source: "/agent/reporting/:path*",
      headers: privateHeaders,
    });
    expect(vercelConfig.headers).toContainEqual({
      source: "/api/messaging/:path*",
      headers: privateHeaders,
    });
  });

  it("keeps PWA routes on the SPA fallback path", () => {
    const rewriteSources = vercelConfig.rewrites.map((rewrite) => rewrite.source);

    expect(rewriteSources).not.toContain("/home");
    expect(rewriteSources).not.toContain("/home/:path*");
    expect(vercelConfig.rewrites.at(-1)).toEqual(spaFallbackRewrite);
  });

  it("keeps both hashed assets and the WebAuthn origin file out of the SPA fallback", () => {
    const fallback = vercelConfig.rewrites.at(-1);
    expect(fallback).toEqual(spaFallbackRewrite);
    const pathPattern = new RegExp(fallback!.source.replace(/^\/:path\((.*)\)$/, "^/$1$"));

    expect(pathPattern.test("/home/login")).toBe(true);
    expect(pathPattern.test("/assets/missing-123.js")).toBe(false);
    expect(pathPattern.test("/.well-known/webauthn")).toBe(false);
  });

  it("serves the WebAuthn related-origin policy as JSON", () => {
    expect(vercelConfig.headers).toContainEqual({
      source: "/.well-known/webauthn",
      headers: [{ key: "Content-Type", value: "application/json" }],
    });

    const document = readFileSync(
      new URL("../../../public/.well-known/webauthn", import.meta.url),
      "utf8"
    );
    expect(JSON.parse(document)).toMatchObject({
      origins: expect.arrayContaining(["https://greengoods.app", "https://beta.greengoods.app"]),
    });
  });

  it.each([
    "/cookies",
    "/glossary",
    "/strategy",
    "/contact",
  ])("serves the %s editorial shell without route-level browser caching", (source) => {
    expect(vercelConfig.headers).toContainEqual({
      source,
      headers: [noStoreHeader],
    });
  });
});
