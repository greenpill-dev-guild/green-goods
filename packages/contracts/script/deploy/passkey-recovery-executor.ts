#!/usr/bin/env bun
import { AbiCoder, Interface, concat, keccak256, zeroPadBytes, zeroPadValue } from "ethers";
import { runStandaloneContract } from "../utils/standalone-contract";
import type { StandaloneContract } from "../utils/standalone-deployment";

const VALIDATOR = "0x7ab16Ff354AcB328452F1D445b3Ddee9a91e9e69";
const IMPLEMENTATION = "0xd6CEDDe84be40893d153Be9d467CD6aD37875b28";
const ROOT_ID = concat(["0x01", VALIDATOR]);
// Arbitrum One block 530014885, used in the recovery deployment rehearsal.
const DEPENDENCIES = [
  [VALIDATOR, "0x726d987ac55574f77f5184326631c5c51142f94c16c9b9281b751f97519c9eea"],
  [IMPLEMENTATION, "0x9c390b4a1d88a48a63dfb485bc4b6117f59e7f48e4138a93b870e1dd35e25fde"],
] as const;
const ABI = new Interface([
  "function PASSKEY_VALIDATOR() view returns (address)",
  "function KERNEL_IMPLEMENTATION() view returns (address)",
  "function ROOT_VALIDATION_ID() view returns (bytes21)",
  "function isModuleType(uint256) pure returns (bool)",
]);

type AstNode = { nodeType?: string; name?: string; id?: number; mutability?: string; nodes?: AstNode[] };
type ImmutableSpan = { start: number; length: number };

function materializeRuntime(artifact: unknown, template: string): string {
  const built = artifact as {
    ast?: AstNode;
    deployedBytecode?: { immutableReferences?: Record<string, ImmutableSpan[]> };
  };
  const references = built.deployedBytecode?.immutableReferences ?? {};
  const declarations =
    built.ast?.nodes?.find((node) => node.nodeType === "ContractDefinition" && node.name === "PasskeyRecoveryExecutor")
      ?.nodes ?? [];
  const values = {
    PASSKEY_VALIDATOR: zeroPadValue(VALIDATOR, 32),
    KERNEL_IMPLEMENTATION: zeroPadValue(IMPLEMENTATION, 32),
    ROOT_VALIDATION_ID: zeroPadBytes(ROOT_ID, 32),
  };
  const bytes = Buffer.from(template.slice(2), "hex");
  if (Object.keys(references).length !== Object.keys(values).length)
    throw new Error("Unexpected recovery executor immutable layout");

  for (const [name, value] of Object.entries(values)) {
    const declaration = declarations.find((node) => node.name === name && node.mutability === "immutable");
    const spans = declaration && references[String(declaration.id)];
    if (!spans?.length) throw new Error(`Missing recovery executor immutable ${name}`);
    for (const { start, length } of spans) {
      if (
        !Number.isSafeInteger(start) ||
        start < 0 ||
        length !== 32 ||
        start + length > bytes.length ||
        bytes.subarray(start, start + length).some((byte) => byte !== 0)
      )
        throw new Error(`Invalid recovery executor immutable slot for ${name}`);
      Buffer.from(value.slice(2), "hex").copy(bytes, start);
    }
  }
  return `0x${bytes.toString("hex")}`;
}

export const PASSKEY_RECOVERY_EXECUTOR: StandaloneContract = {
  noun: "passkey recovery executor",
  target: "src/modules/PasskeyRecoveryExecutor.sol:PasskeyRecoveryExecutor",
  script: "DeployPasskeyRecoveryExecutor",
  id: "PASSKEY_RECOVERY_EXECUTOR",
  slug: "passkey-recovery-executor",
  networks: ["arbitrum"],
  sources: [
    "script/deploy/passkey-recovery-executor.ts",
    "src/interfaces/IKernelPasskey.sol",
    "src/interfaces/IPasskeyRecoveryExecutor.sol",
    "src/lib/PasskeyRecoveryApprovals.sol",
  ],
  localhostSigner: "keystore",
  creation: {
    args: AbiCoder.defaultAbiCoder().encode(["address", "address"], [VALIDATOR, IMPLEMENTATION]),
    materializeRuntime,
  },
  requireFinalizedReceipt: true,
  async assertDependencies(getCode) {
    await Promise.all(
      DEPENDENCIES.map(async ([address, expected]) => {
        if (keccak256(await getCode(address)) !== expected)
          throw new Error(`Recovery executor dependency code does not match the Arbitrum pin at ${address}`);
      }),
    );
  },
  async assertAbi(call) {
    for (const [method, expected, args] of [
      ["PASSKEY_VALIDATOR", VALIDATOR, []],
      ["KERNEL_IMPLEMENTATION", IMPLEMENTATION, []],
      ["ROOT_VALIDATION_ID", ROOT_ID, []],
      ["isModuleType", true, [2]],
    ] as const) {
      const [value] = ABI.decodeFunctionResult(method, await call(ABI.encodeFunctionData(method, args)));
      if (value !== expected) throw new Error(`Unexpected recovery executor ${method} result`);
    }
  },
};

if (import.meta.main) runStandaloneContract(PASSKEY_RECOVERY_EXECUTOR, process.argv.slice(2));
