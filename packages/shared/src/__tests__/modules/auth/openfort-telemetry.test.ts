/** @vitest-environment happy-dom */

// TEST-QUALITY: allow-small-test-file - the one file that reads the installed Openfort package;
// every other Openfort test mocks it, so these two cases cannot join one.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The privacy policy names PostHog as the only error-report processor (PRD-1738). Openfort's SDK
 * reports its own errors to Sentry unless a client is created with `disableTelemetry`, and
 * `OpenfortProvider` (`OpenfortSignIn`) takes no option for it, so the installed package is
 * patched (`patches/`). An upgrade that drops the patch fails here.
 */
const build = join(
  dirname(createRequire(import.meta.url).resolve("@openfort/react/package.json")),
  "build"
);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith(".js") ? [path] : [];
  });
}

describe("the wallet dialog's Openfort client", () => {
  it("is created with Openfort's Sentry reporting off", async () => {
    const factory = join(build, "openfort", "core", "client.js");
    const { createOpenfortClient } = (await import(pathToFileURL(factory).href)) as {
      createOpenfortClient: (config: unknown) => { configuration: { disableTelemetry?: boolean } };
    };

    const client = createOpenfortClient({ baseConfiguration: { publishableKey: "pk_test_x" } });

    // The SDK skips its Sentry client only when this is set (core/errors/sentry.js `init`).
    expect(client.configuration.disableTelemetry).toBe(true);
  });

  it("is the only client the React package creates", () => {
    const creators = sources(build).filter((path) =>
      /new Openfort\(/.test(readFileSync(path, "utf8"))
    );

    expect(creators).toEqual([join(build, "openfort", "core", "client.js")]);
  });
});
