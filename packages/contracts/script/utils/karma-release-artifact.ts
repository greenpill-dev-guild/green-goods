import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { keccak256 } from "ethers";
import { CONTRACTS_ROOT, GENERATED_FOUNDRY_ROOT, getFoundryOutDir } from "./paths";
import { writeReleaseJsonAtomic } from "./release-artifacts";

const KARMA_ARTIFACT = "Karma.sol/KarmaGAPModule.json";
// This clean production source set reproduces the checked-in Karma creation-code pin.
const REVIEWED_KARMA_SOURCE_SET = "07ba94588b1fe45f024653526add66c2a6b06812";

export const FROZEN_KARMA_ARTIFACT_PATH = path.join(GENERATED_FOUNDRY_ROOT, "out", "karma-release", KARMA_ARTIFACT);

export interface KarmaCompilerArtifact {
  bytecode: { object: string };
  metadata?: {
    compiler: { version: string };
    settings: Record<string, unknown>;
    sources: Record<string, { keccak256: string }>;
  };
}

export function assertKarmaCompilerInputs(
  current: KarmaCompilerArtifact,
  frozen: KarmaCompilerArtifact,
  contractsRoot = CONTRACTS_ROOT,
): void {
  const metadata = current.metadata;
  if (
    !metadata?.compiler?.version ||
    !metadata.settings ||
    !isDeepStrictEqual(metadata.compiler, frozen.metadata?.compiler) ||
    !isDeepStrictEqual(metadata.settings, frozen.metadata?.settings)
  )
    throw new Error("Frozen Karma artifact differs from the current compiler version or settings");
  if (
    !metadata.sources ||
    !Object.keys(metadata.sources).length ||
    !isDeepStrictEqual(metadata.sources, frozen.metadata?.sources)
  )
    throw new Error("Frozen Karma artifact differs from the current Solidity inputs");

  // The current production artifact can be stale outside the fresh gate. Bind its reported
  // sources to the files the checkout would compile, including installed and submodule imports.
  for (const [source, { keccak256: expected }] of Object.entries(metadata.sources)) {
    const file = path.resolve(contractsRoot, source);
    const relative = path.relative(contractsRoot, file);
    if (
      !relative ||
      relative !== source ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    )
      throw new Error(`Invalid Karma compiler source path: ${source}`);
    if (keccak256(readFileSync(file)) !== expected)
      throw new Error(`Frozen Karma artifact differs from the current Solidity source: ${source}`);
  }
}

/** Use the historical compiler job only when the same sources and settings produce different bytes. */
export function loadKarmaReleaseArtifact<T extends KarmaCompilerArtifact>(current: T, expected: string): T {
  if (keccak256(current.bytecode.object) === expected) return current;
  if (!existsSync(FROZEN_KARMA_ARTIFACT_PATH)) {
    throw new Error("Frozen Karma artifact missing. Run `bun run --cwd packages/contracts test --suite release-gas`.");
  }
  const frozen = JSON.parse(readFileSync(FROZEN_KARMA_ARTIFACT_PATH, "utf8")) as T;
  assertKarmaCompilerInputs(current, frozen);
  if (keccak256(frozen.bytecode.object) !== expected)
    throw new Error("Frozen Karma artifact does not match the reviewed creation-code pin");
  return frozen;
}

export function buildFrozenKarmaArtifact(expected: string): void {
  const currentPath = path.join(getFoundryOutDir("production"), KARMA_ARTIFACT);
  const current = JSON.parse(readFileSync(currentPath, "utf8")) as KarmaCompilerArtifact;
  if (keccak256(current.bytecode.object) === expected) return;

  const root = mkdtempSync(path.join(tmpdir(), "gg-frozen-karma-"));
  const repoRoot = path.resolve(CONTRACTS_ROOT, "../..");
  const contracts = path.join(root, "packages", "contracts");
  const tar = path.join(root, "sources.tar");
  try {
    // Forge resolves the same production graph with the complete historical package present.
    execFileSync("git", ["archive", "--output", tar, REVIEWED_KARMA_SOURCE_SET, "packages/contracts"], {
      cwd: repoRoot,
      stdio: "inherit",
    });
    execFileSync("tar", ["-xf", tar, "-C", root], { stdio: "inherit" });
    copyFileSync(path.join(repoRoot, ".mise.toml"), path.join(root, ".mise.toml"));
    for (const input of ["foundry.toml", "foundry.lock", "remappings.txt"])
      copyFileSync(path.join(CONTRACTS_ROOT, input), path.join(contracts, input));
    // Foundry uses resolved remapping paths in compiler metadata. Keep submodule paths local
    // to the archived workspace so they resolve the same way as an ordinary production build.
    cpSync(path.join(CONTRACTS_ROOT, "lib"), path.join(contracts, "lib"), {
      recursive: true,
      filter: (source) => path.basename(source) !== ".git",
    });
    symlinkSync(path.join(CONTRACTS_ROOT, "node_modules"), path.join(contracts, "node_modules"), "dir");
    symlinkSync(path.join(repoRoot, "node_modules"), path.join(root, "node_modules"), "dir");

    const out = path.join(contracts, ".generated", "foundry", "out", "production");
    // Keep output and cache inside this workspace even if the calling build uses overrides.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(FOUNDRY|DAPP)_/.test(name)));
    execFileSync("forge", ["build", "--skip", "test", "--skip", "script"], {
      cwd: contracts,
      stdio: "inherit",
      env: { ...env, FOUNDRY_PROFILE: "production" },
    });
    const frozen = JSON.parse(readFileSync(path.join(out, KARMA_ARTIFACT), "utf8")) as KarmaCompilerArtifact;
    assertKarmaCompilerInputs(current, frozen);
    if (keccak256(frozen.bytecode.object) !== expected)
      throw new Error("The reviewed production source set did not reproduce the frozen Karma creation code");
    writeReleaseJsonAtomic(FROZEN_KARMA_ARTIFACT_PATH, frozen);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
