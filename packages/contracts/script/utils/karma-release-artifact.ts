import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { keccak256 } from "ethers";
import { CONTRACTS_ROOT, GENERATED_FOUNDRY_ROOT, getFoundryOutDir } from "./paths";
import { writeReleaseJsonAtomic } from "./release-artifacts";

const KARMA_ARTIFACT = "Karma.sol/KarmaGAPModule.json";
const KARMA_SOURCE_PATH = "src/modules/Karma.sol";

// Compile only KarmaGAPModule and its transitive imports into a fresh output and cache directory
// so via-IR code generation never depends on unrelated contracts under packages/contracts/src.
export const ISOLATED_KARMA_BUILD_ARGS = [
  "build",
  "-q",
  "--force",
  "--skip",
  "test",
  "--skip",
  "script",
  "--",
  KARMA_SOURCE_PATH,
] as const;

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
  isolated: KarmaCompilerArtifact,
  contractsRoot = CONTRACTS_ROOT,
): void {
  const metadata = current.metadata;
  if (
    !metadata?.compiler?.version ||
    !metadata.settings ||
    !isDeepStrictEqual(metadata.compiler, isolated.metadata?.compiler) ||
    !isDeepStrictEqual(metadata.settings, isolated.metadata?.settings)
  )
    throw new Error("Isolated Karma artifact differs from the current compiler version or settings");
  if (
    !metadata.sources ||
    !Object.keys(metadata.sources).length ||
    !isDeepStrictEqual(metadata.sources, isolated.metadata?.sources)
  )
    throw new Error("Isolated Karma artifact differs from the current Solidity inputs");

  // Production and isolated artifacts can be stale outside the fresh gate. Bind their reported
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
      throw new Error(`Isolated Karma artifact differs from the current Solidity source: ${source}`);
  }
}

function assertIsolatedKarmaCacheInputs(cacheFile: string, isolated: KarmaCompilerArtifact): void {
  if (!existsSync(cacheFile)) throw new Error("Isolated Karma build cache missing");
  const cache = JSON.parse(readFileSync(cacheFile, "utf8")) as { files?: Record<string, unknown> };
  const expectedSources = new Set(Object.keys(isolated.metadata?.sources ?? {}));
  const compiled = new Set(Object.keys(cache?.files ?? {}));
  const missing = [...expectedSources].filter((source) => !compiled.has(source));
  if (missing.length > 0) {
    throw new Error(`Isolated Karma build cache missing inputs: ${missing.sort().join(", ")}`);
  }
  const unexpected = [...compiled].filter((source) => !expectedSources.has(source));
  if (unexpected.length > 0) {
    throw new Error(`Isolated Karma build compiled unrelated inputs: ${unexpected.sort().join(", ")}`);
  }
}

/**
 * Load the KarmaGAPModule release artifact built from its own isolated production input set,
 * never falling back to whole-repo production bytecode whose via-IR output can shift when
 * unrelated contracts enter packages/contracts/src.
 */
export function loadKarmaReleaseArtifact<T extends KarmaCompilerArtifact>(
  current: T,
  expected: string,
  {
    artifactPath = FROZEN_KARMA_ARTIFACT_PATH,
    contractsRoot = CONTRACTS_ROOT,
  }: { artifactPath?: string; contractsRoot?: string } = {},
): T {
  if (!existsSync(artifactPath)) {
    throw new Error(
      "Isolated Karma release artifact missing. Run `bun run --cwd packages/contracts test --suite release-gas`.",
    );
  }
  const isolated = JSON.parse(readFileSync(artifactPath, "utf8")) as T;
  assertKarmaCompilerInputs(current, isolated, contractsRoot);
  const actual = keccak256(isolated.bytecode.object);
  if (actual !== expected) {
    throw new Error(
      `Isolated Karma release artifact (${actual}) does not match the reviewed creation-code pin (${expected})`,
    );
  }
  return isolated;
}

export async function buildFrozenKarmaArtifact(
  expected: string,
  buildIsolatedKarma: (cwd: string, env: NodeJS.ProcessEnv) => Promise<void>,
  {
    contractsRoot = CONTRACTS_ROOT,
    productionOutDir = getFoundryOutDir("production"),
    artifactOutputPath = FROZEN_KARMA_ARTIFACT_PATH,
    tempRoot = GENERATED_FOUNDRY_ROOT,
  }: {
    contractsRoot?: string;
    productionOutDir?: string;
    artifactOutputPath?: string;
    tempRoot?: string;
  } = {},
): Promise<KarmaCompilerArtifact> {
  const currentPath = path.join(productionOutDir, KARMA_ARTIFACT);
  const current = JSON.parse(readFileSync(currentPath, "utf8")) as KarmaCompilerArtifact;

  mkdirSync(tempRoot, { recursive: true });
  const scratch = mkdtempSync(path.join(tempRoot, "karma-release-build-"));
  const outDir = path.join(scratch, "out");
  const cacheDir = path.join(scratch, "cache");
  try {
    // Strip caller FOUNDRY_* and DAPP_* overrides so the isolated build always runs under the
    // production profile into a clean, empty output and cache directory.
    const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(FOUNDRY|DAPP)_/.test(name)));
    const env: NodeJS.ProcessEnv = {
      ...baseEnv,
      FOUNDRY_PROFILE: "production",
      FOUNDRY_OUT: outDir,
      FOUNDRY_CACHE_PATH: cacheDir,
    };
    await buildIsolatedKarma(contractsRoot, env);
    const isolated = JSON.parse(readFileSync(path.join(outDir, KARMA_ARTIFACT), "utf8")) as KarmaCompilerArtifact;
    assertKarmaCompilerInputs(current, isolated, contractsRoot);
    assertIsolatedKarmaCacheInputs(path.join(cacheDir, "solidity-files-cache.json"), isolated);
    const actual = keccak256(isolated.bytecode.object);
    if (actual !== expected) {
      throw new Error(
        `Isolated Karma build (${actual}) did not reproduce the reviewed creation-code pin (${expected})`,
      );
    }
    writeReleaseJsonAtomic(artifactOutputPath, isolated);
    return isolated;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
