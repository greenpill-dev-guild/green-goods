import { execFileSync } from "node:child_process";
import { relative, resolve } from "node:path";
import type { Plugin } from "vite";

const projects = {
  client: { env: "POSTHOG_CLIENT_ENV_ID", id: "163591" },
  admin: { env: "POSTHOG_ADMIN_ENV_ID", id: "262122" },
} as const;

export function stagingPostHogSourceMaps(
  command: string,
  root: string,
  app: keyof typeof projects,
  version: string,
  keepMapsForSentry: boolean
): Plugin | undefined {
  if (
    command !== "build" ||
    process.env.VERCEL !== "1" ||
    process.env.VERCEL_ENV === "production" ||
    process.env.VERCEL_TARGET_ENV !== "staging"
  ) {
    return;
  }

  // Hub Staging still has the original differently cased secret name.
  const token =
    process.env.POSTHOG_CLI_TOKEN?.trim() ||
    (app === "admin" ? process.env.POStHOG_CLI_TOKEN?.trim() : undefined);
  if (!token) {
    console.warn("Staging PostHog source maps skipped: POSTHOG_CLI_TOKEN is missing");
    return;
  }

  const project = projects[app];
  const deployment = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL || version;
  const shouldMap = (moduleIds: readonly string[]) =>
    app === "admin" ||
    moduleIds.some((id) =>
      /^packages\/(client|shared|contracts)\/(?!node_modules\/)/.test(relative(root, id))
    );

  return {
    name: "staging-posthog-sourcemaps",
    augmentChunkHash({ moduleIds }) {
      // Debug IDs are injected after hashing. Give each deployment's instrumented chunks fresh URLs.
      if (shouldMap(moduleIds)) return `posthog-staging:${deployment}`;
    },
    writeBundle: {
      // Inject into emitted assets before Sentry or Vite PWA finalizes them.
      order: "pre",
      sequential: true,
      handler(_options, bundle) {
        // The installed App loads hundreds of dependency chunks during startup.
        // Map every chunk that contains Green Goods code while keeping the startup budget.
        const include =
          app === "client"
            ? Object.values(bundle).flatMap((output) =>
                output.type === "chunk" && shouldMap(output.moduleIds)
                  ? ["--include", "**/" + output.fileName]
                  : []
              )
            : [];
        if (app === "client" && include.length === 0) {
          this.error("No first-party App chunks found for the PostHog source maps");
        }

        execFileSync(
          process.execPath,
          [
            resolve(root, "scripts/ops/upload-sourcemaps.js"),
            "--deploy",
            "--app",
            app,
            "--env",
            "staging",
            "--version",
            version,
            ...include,
            ...(keepMapsForSentry ? ["--keep-maps"] : []),
          ],
          {
            cwd: root,
            env: { ...process.env, POSTHOG_CLI_TOKEN: token, [project.env]: project.id },
            stdio: "inherit",
          }
        );
      },
    },
  };
}
