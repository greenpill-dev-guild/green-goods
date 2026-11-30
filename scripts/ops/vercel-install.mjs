#!/usr/bin/env node
/**
 * Vercel install step for the five Green Goods sites: the frozen install, with the Bun this
 * repository pins.
 *
 * Vercel's build image brings its own Bun, and it can trail the one `package.json` pins in
 * `packageManager`. A lockfile the pinned Bun wrote can then read as changed to the image's Bun,
 * and `bun install --frozen-lockfile` fails every deploy. That stopped the beta App, the beta Hub
 * and the QA app from deploying from 28 November 2026: the image had Bun 1.3.14, the repository
 * pins 1.4.4.
 *
 * When the image's Bun is not the pinned version, this installs the pinned one from npm into a
 * temporary folder (npm checks the package's integrity) and runs the install with it. It uses the
 * platform binary npm unpacks under `@oven/`, because Bun's own postinstall, which links
 * `.bin/bun`, does not run where npm skips install scripts. The lockfile stays frozen either way.
 * Arguments pass through to `bun install`.
 *
 * Runs from the repository root. Callers: `installCommand` in docs/vercel.json and
 * packages/{admin,client,qa,shared}/vercel.json.
 *
 *   node scripts/ops/vercel-install.mjs [--filter <workspace>]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The exact Bun version `packageManager` pins ("bun@1.4.4"), or null when it pins none. */
export function pinnedBun(packageJson) {
  return /^bun@(\d+\.\d+\.\d+)$/.exec(packageJson?.packageManager ?? "")?.[1] ?? null;
}

function versionOf(bin) {
  try {
    return execFileSync(bin, ["--version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function main(args) {
  const pinned = pinnedBun(JSON.parse(readFileSync("package.json", "utf8")));
  if (!pinned) {
    console.error('vercel-install: package.json "packageManager" names no exact bun@x.y.z');
    process.exit(1);
  }
  let bun = "bun";
  const found = versionOf(bun);
  if (found !== pinned) {
    console.log(`vercel-install: the image has Bun ${found ?? "none"}; installing the pinned Bun ${pinned}`);
    const prefix = mkdtempSync(join(tmpdir(), "bun-pinned-"));
    // From an empty folder, so the repository's own npm settings and overrides do not apply.
    execFileSync(
      "npm",
      ["install", "--no-save", "--no-audit", "--no-fund", "--prefix", prefix, `bun@${pinned}`],
      { cwd: prefix, stdio: "inherit" }
    );
    const oven = join(prefix, "node_modules", "@oven");
    const candidates = [
      join(prefix, "node_modules", ".bin", "bun"),
      ...(existsSync(oven) ? readdirSync(oven).sort().map((pkg) => join(oven, pkg, "bin", "bun")) : []),
    ];
    const runs = candidates.find((bin) => existsSync(bin) && versionOf(bin) === pinned);
    if (!runs) {
      console.error(`vercel-install: npm unpacked no Bun ${pinned} that runs here`);
      process.exit(1);
    }
    bun = runs;
  }
  console.log(`vercel-install: bun install --frozen-lockfile ${args.join(" ")} with Bun ${pinned}`.trim());
  execFileSync(bun, ["install", "--frozen-lockfile", ...args], { stdio: "inherit" });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
