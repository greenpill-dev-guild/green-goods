import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { keccak256, toUtf8Bytes } from "ethers";
import { afterEach, expect, it } from "vitest";
import { assertKarmaCompilerInputs } from "./karma-release-artifact";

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
  const frozen = { ...structuredClone(input), bytecode: { object: "0x02" } };
  return { root, input, frozen };
}

it("accepts different codegen from identical Solidity inputs and settings", () => {
  const { input, frozen, root } = fixture();
  expect(() => assertKarmaCompilerInputs(input, frozen, root)).not.toThrow();
});

it("rejects a different compiler build or optimizer setting", () => {
  const { input, frozen, root } = fixture();
  const changedCompiler = structuredClone(input);
  changedCompiler.metadata.compiler.version = "0.8.29";
  expect(() => assertKarmaCompilerInputs(input, changedCompiler, root)).toThrow("compiler version or settings");

  const changedSettings = structuredClone(input);
  changedSettings.metadata.settings.optimizer.runs = 200;
  expect(() => assertKarmaCompilerInputs(changedSettings, frozen, root)).toThrow("compiler version or settings");
});

it("rejects a different transitive source hash", () => {
  const { input, frozen, root } = fixture();
  const changedInputs = structuredClone(input);
  changedInputs.metadata.sources[source].keccak256 = keccak256(toUtf8Bytes("other"));
  expect(() => assertKarmaCompilerInputs(changedInputs, frozen, root)).toThrow("current Solidity inputs");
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
  const { input, frozen, root } = fixture();
  writeFileSync(path.join(root, source), "contract Changed {}");
  expect(() => assertKarmaCompilerInputs(input, frozen, root)).toThrow("current Solidity source");
});
