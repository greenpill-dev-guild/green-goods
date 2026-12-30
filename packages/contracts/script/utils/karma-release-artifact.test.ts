import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keccak256, toUtf8Bytes } from "ethers";
import { afterEach, expect, it } from "vitest";
import {
  assertKarmaCompilerInputs,
  buildFrozenKarmaArtifact,
  ISOLATED_KARMA_BUILD_ARGS,
  type KarmaCompilerArtifact,
  loadKarmaReleaseArtifact,
} from "./karma-release-artifact";
import { CONTRACTS_ROOT } from "./paths";
import { loadKarmaUpgradePin } from "./release-manifest";

const source = "Karma.sol";
const contents = "contract Karma {}";
const directories: string[] = [];
afterEach(() => {
  for (const root of directories.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "gg-karma-inputs-"));
  directories.push(root);
  writeFileSync(path.join(root, source), contents);
  const input = {
    bytecode: { object: "0x01" },
    metadata: {
      compiler: { version: "0.8.28" },
      settings: { viaIR: true, optimizer: { enabled: true, runs: 1 } },
      sources: { [source]: { keccak256: keccak256(toUtf8Bytes(contents)) } },
    },
  };
  const isolated = { ...structuredClone(input), bytecode: { object: "0x02" } };
  return { root, input, isolated };
}

it("accepts different codegen from identical Solidity inputs and settings", () => {
  const { input, isolated, root } = fixture();
  expect(() => assertKarmaCompilerInputs(input, isolated, root)).not.toThrow();
});

it("rejects a different compiler build or optimizer setting", () => {
  const { input, isolated, root } = fixture();
  const changedCompiler = structuredClone(input);
  changedCompiler.metadata.compiler.version = "0.8.29";
  expect(() => assertKarmaCompilerInputs(input, changedCompiler, root)).toThrow("compiler version or settings");

  const changedSettings = structuredClone(input);
  changedSettings.metadata.settings.optimizer.runs = 200;
  expect(() => assertKarmaCompilerInputs(changedSettings, isolated, root)).toThrow("compiler version or settings");
});

it("rejects a different transitive source hash", () => {
  const { input, isolated, root } = fixture();
  const changedInputs = structuredClone(input);
  changedInputs.metadata.sources[source].keccak256 = keccak256(toUtf8Bytes("other"));
  expect(() => assertKarmaCompilerInputs(changedInputs, isolated, root)).toThrow("current Solidity inputs");
});

it("rejects a source path that escapes the package", () => {
  const { input, root } = fixture();
  const outside = {
    ...input,
    metadata: { ...input.metadata, sources: { [`../${source}`]: input.metadata.sources[source] } },
  };
  expect(() => assertKarmaCompilerInputs(outside, outside, root)).toThrow("Invalid Karma compiler source path");
});

it("rejects current source bytes that differ from a stale artifact", () => {
  const { input, isolated, root } = fixture();
  writeFileSync(path.join(root, source), "contract Changed {}");
  expect(() => assertKarmaCompilerInputs(input, isolated, root)).toThrow("current Solidity source");
});

it("always loads the isolated artifact and fails closed when it is missing or drifted", () => {
  const { input, isolated, root } = fixture();
  const artifactPath = path.join(root, "karma-release", "Karma.sol", "KarmaGAPModule.json");

  // Even when the whole-repo artifact happens to match the expected hash, a missing isolated
  // artifact must fail closed rather than silently trusting whole-repo codegen.
  expect(() =>
    loadKarmaReleaseArtifact(input, keccak256(input.bytecode.object), { artifactPath, contractsRoot: root }),
  ).toThrow("Isolated Karma release artifact missing");

  mkdirSync(path.dirname(artifactPath), { recursive: true });
  writeFileSync(artifactPath, JSON.stringify(isolated));
  expect(
    loadKarmaReleaseArtifact(input, keccak256(isolated.bytecode.object), { artifactPath, contractsRoot: root }),
  ).toEqual(isolated);

  expect(() =>
    loadKarmaReleaseArtifact(input, keccak256(input.bytecode.object), { artifactPath, contractsRoot: root }),
  ).toThrow("does not match the reviewed creation-code pin");
});

it("strips Foundry overrides, rejects unrelated compiled inputs, and writes the isolated artifact", async () => {
  const { input, isolated, root } = fixture();
  const prodOut = path.join(root, "prod-out");
  const karmaArtifact = path.join(prodOut, "Karma.sol", "KarmaGAPModule.json");
  mkdirSync(path.dirname(karmaArtifact), { recursive: true });
  writeFileSync(karmaArtifact, JSON.stringify(input));

  const outputPath = path.join(root, "out", "karma-release", "Karma.sol", "KarmaGAPModule.json");
  const tempRoot = path.join(root, "scratch");
  const expectedHash = keccak256(isolated.bytecode.object);

  const priorOut = process.env.FOUNDRY_OUT;
  const priorDapp = process.env.DAPP_SOLC;
  process.env.FOUNDRY_OUT = "/should-not-leak";
  process.env.DAPP_SOLC = "should-not-leak";
  try {
    let seenEnv: NodeJS.ProcessEnv | undefined;
    await buildFrozenKarmaArtifact(
      expectedHash,
      async (_cwd, env) => {
        seenEnv = env;
        const outFile = path.join(env.FOUNDRY_OUT!, "Karma.sol", "KarmaGAPModule.json");
        mkdirSync(path.dirname(outFile), { recursive: true });
        writeFileSync(outFile, JSON.stringify(isolated));
        mkdirSync(env.FOUNDRY_CACHE_PATH!, { recursive: true });
        writeFileSync(
          path.join(env.FOUNDRY_CACHE_PATH!, "solidity-files-cache.json"),
          JSON.stringify({ files: { [source]: {} } }),
        );
      },
      { contractsRoot: root, productionOutDir: prodOut, artifactOutputPath: outputPath, tempRoot },
    );

    expect(seenEnv?.FOUNDRY_PROFILE).toBe("production");
    expect(seenEnv?.FOUNDRY_OUT).not.toBe("/should-not-leak");
    expect(seenEnv?.DAPP_SOLC).toBeUndefined();
    expect(existsSync(outputPath)).toBe(true);
    expect(JSON.parse(readFileSync(outputPath, "utf8"))).toEqual(isolated);

    // If an unrelated source enters the isolated build cache, fail closed.
    await expect(
      buildFrozenKarmaArtifact(
        expectedHash,
        async (_cwd, env) => {
          const outFile = path.join(env.FOUNDRY_OUT!, "Karma.sol", "KarmaGAPModule.json");
          mkdirSync(path.dirname(outFile), { recursive: true });
          writeFileSync(outFile, JSON.stringify(isolated));
          mkdirSync(env.FOUNDRY_CACHE_PATH!, { recursive: true });
          writeFileSync(
            path.join(env.FOUNDRY_CACHE_PATH!, "solidity-files-cache.json"),
            JSON.stringify({ files: { [source]: {}, "src/Unrelated.sol": {} } }),
          );
        },
        { contractsRoot: root, productionOutDir: prodOut, artifactOutputPath: outputPath, tempRoot },
      ),
    ).rejects.toThrow("Isolated Karma build compiled unrelated inputs: src/Unrelated.sol");
  } finally {
    if (priorOut === undefined) delete process.env.FOUNDRY_OUT;
    else process.env.FOUNDRY_OUT = priorOut;
    if (priorDapp === undefined) delete process.env.DAPP_SOLC;
    else process.env.DAPP_SOLC = priorDapp;
  }
});

it("keeps the pinned Karma creation-code hash stable when an unrelated EIP-712 contract is added under src/", async () => {
  const workspace = mkdtempSync(path.join(tmpdir(), "gg-karma-eip712-isolation-"));
  directories.push(workspace);
  const repoRoot = path.resolve(CONTRACTS_ROOT, "../..");
  const tmpContracts = path.join(workspace, "packages", "contracts");
  mkdirSync(tmpContracts, { recursive: true });

  for (const configFile of ["foundry.toml", "foundry.lock", "remappings.txt"]) {
    copyFileSync(path.join(CONTRACTS_ROOT, configFile), path.join(tmpContracts, configFile));
  }
  cpSync(path.join(CONTRACTS_ROOT, "src"), path.join(tmpContracts, "src"), { recursive: true });
  symlinkSync(path.join(CONTRACTS_ROOT, "lib"), path.join(tmpContracts, "lib"), "dir");
  symlinkSync(path.join(CONTRACTS_ROOT, "node_modules"), path.join(tmpContracts, "node_modules"), "dir");
  symlinkSync(path.join(repoRoot, "node_modules"), path.join(workspace, "node_modules"), "dir");

  // Reproduce the PRD-1582 trigger: an unrelated contract importing OpenZeppelin EIP712 and
  // SignatureChecker under src/.
  const unrelatedPath = "src/UnrelatedEip712IsolationProbe.sol";
  writeFileSync(
    path.join(tmpContracts, unrelatedPath),
    [
      "// SPDX-License-Identifier: MIT",
      "pragma solidity ^0.8.25;",
      'import { EIP712 } from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";',
      'import { SignatureChecker } from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";',
      "contract UnrelatedEip712IsolationProbe is EIP712 {",
      '    constructor() EIP712("IsolationProbe", "1") {}',
      "    function verify(address signer, bytes32 digest, bytes memory sig) external view returns (bool) {",
      "        return SignatureChecker.isValidSignatureNow(signer, digest, sig);",
      "    }",
      "}",
      "",
    ].join("\n"),
  );

  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(FOUNDRY|DAPP)_/.test(name)));
  const combinedOut = path.join(workspace, "combined-out");
  const combinedCache = path.join(workspace, "combined-cache");
  // Compile Karma alongside the unrelated EIP-712 contract to simulate the full production build
  // in the same workspace.
  execFileSync(
    "forge",
    ["build", "-q", "--force", "--skip", "test", "--skip", "script", "--", "src/modules/Karma.sol", unrelatedPath],
    {
      cwd: tmpContracts,
      stdio: "pipe",
      env: {
        ...cleanEnv,
        FOUNDRY_PROFILE: "production",
        FOUNDRY_OUT: combinedOut,
        FOUNDRY_CACHE_PATH: combinedCache,
      },
    },
  );

  const pin = loadKarmaUpgradePin();
  const isolatedOutputPath = path.join(workspace, "karma-release", "Karma.sol", "KarmaGAPModule.json");
  const isolated = await buildFrozenKarmaArtifact(
    pin.expectedImplementationCreationCodeHash,
    async (cwd, env) => {
      execFileSync("forge", [...ISOLATED_KARMA_BUILD_ARGS], { cwd, env, stdio: "pipe" });
    },
    {
      contractsRoot: tmpContracts,
      productionOutDir: combinedOut,
      artifactOutputPath: isolatedOutputPath,
      tempRoot: path.join(workspace, "scratch"),
    },
  );

  expect(keccak256(isolated.bytecode.object)).toBe(pin.expectedImplementationCreationCodeHash);
  const sources = Object.keys(isolated.metadata?.sources ?? {});
  expect(sources).toContain("src/modules/Karma.sol");
  expect(sources).not.toContain(unrelatedPath);
  expect(sources.some((entry) => entry.includes("EIP712") || entry.includes("SignatureChecker"))).toBe(false);

  const combinedKarma = JSON.parse(
    readFileSync(path.join(combinedOut, "Karma.sol", "KarmaGAPModule.json"), "utf8"),
  ) as KarmaCompilerArtifact;
  const loaded = loadKarmaReleaseArtifact(combinedKarma, pin.expectedImplementationCreationCodeHash, {
    artifactPath: isolatedOutputPath,
    contractsRoot: tmpContracts,
  });
  expect(keccak256(loaded.bytecode.object)).toBe(pin.expectedImplementationCreationCodeHash);
}, 120_000);
