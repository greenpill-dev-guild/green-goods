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
 * temporary folder (npm checks the package's integrity against the registry) and runs the install
 * with it. npm runs no install scripts there, so Bun's own postinstall never runs with the build's
 * environment; the install uses the platform binary npm unpacks under `@oven/` instead. The
 * lockfile stays frozen either way. Arguments pass through to `bun install`.
 *
 * Only the install uses the pinned Bun. The build commands after it still run on the image's Bun,
 * as they did before.
 *
 * Runs from the repository root. Callers: `installCommand` in docs/vercel.json and
 * packages/{admin,client,qa,shared}/vercel.json.
 *
 *   node scripts/ops/vercel-install.mjs [--filter <workspace>]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from "node:fs";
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

/**
 * The platform Bun npm unpacked under `<prefix>/node_modules/@oven/*`: the first binary whose
 * `--version` is the pinned version, or null when none runs here. `versionOf` is injected so the
 * choice can be tested without real binaries.
 */
export function pickBun(prefix, pinned, versionOf) {
  const oven = join(prefix, "node_modules", "@oven");
  if (!existsSync(oven)) return { bun: null, tried: [] };
  const tried = readdirSync(oven)
    .sort()
    .map((pkg) => join(oven, pkg, "bin", "bun"))
    .filter((bin) => existsSync(bin));
  return { bun: tried.find((bin) => versionOf(bin) === pinned) ?? null, tried };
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
      [
        "install",
        "--no-save",
        "--no-audit",
        "--no-fund",
        "--ignore-scripts",
        "--prefix",
        prefix,
        `bun@${pinned}`,
      ],
      { cwd: prefix, stdio: "inherit" }
    );
    const picked = pickBun(prefix, pinned, versionOf);
    if (!picked.bun) {
      console.error(
        `vercel-install: npm unpacked no Bun ${pinned} that runs here (tried: ${picked.tried.join(", ") || "none"})`
      );
      process.exit(1);
    }
    bun = picked.bun;
  }
  console.log(`vercel-install: bun install --frozen-lockfile ${args.join(" ")} with Bun ${pinned}`.trim());
  execFileSync(bun, ["install", "--frozen-lockfile", ...args], { stdio: "inherit" });
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
