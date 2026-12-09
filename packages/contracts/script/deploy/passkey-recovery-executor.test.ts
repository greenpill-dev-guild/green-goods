import { AbiCoder, Interface, concat, zeroPadBytes, zeroPadValue } from "ethers";
import { expect, it } from "vitest";
import {
  standaloneBytecode,
  standaloneDeploymentPlan,
  verifyStandaloneDeployment,
} from "../utils/standalone-deployment";
import { PASSKEY_RECOVERY_EXECUTOR } from "./passkey-recovery-executor";

const validator = "0x7ab16Ff354AcB328452F1D445b3Ddee9a91e9e69";
const implementation = "0xd6CEDDe84be40893d153Be9d467CD6aD37875b28";
const args = AbiCoder.defaultAbiCoder().encode(["address", "address"], [validator, implementation]);
const contract = PASSKEY_RECOVERY_EXECUTOR;

function buildArtifact() {
  return {
    bytecode: { object: "0x6000" },
    deployedBytecode: {
      object: `0x60${"00".repeat(96)}`,
      immutableReferences: {
        "39": [{ start: 1, length: 32 }],
        "47": [{ start: 33, length: 32 }],
        "65": [{ start: 65, length: 32 }],
      },
    },
    ast: {
      nodes: [
        {
          nodeType: "ContractDefinition",
          name: "PasskeyRecoveryExecutor",
          nodes: [
            { id: 39, name: "PASSKEY_VALIDATOR", mutability: "immutable" },
            { id: 47, name: "KERNEL_IMPLEMENTATION", mutability: "immutable" },
            { id: 65, name: "ROOT_VALIDATION_ID", mutability: "immutable" },
          ],
        },
      ],
    },
  };
}

it("binds the constructor and writes the validator, Kernel implementation and encoded root into runtime", () => {
  expect(standaloneBytecode(contract, buildArtifact())).toEqual({
    creationCode: concat(["0x6000", args]),
    runtimeCode: concat([
      "0x60",
      zeroPadValue(validator, 32),
      zeroPadValue(implementation, 32),
      zeroPadBytes(concat(["0x01", validator]), 32),
    ]),
  });
});

it("rejects malformed immutable locations and substituted dependency code", async () => {
  const artifact = buildArtifact();
  artifact.deployedBytecode.immutableReferences["47"][0].start = 8;
  expect(() => standaloneBytecode(contract, artifact)).toThrow("Invalid recovery executor immutable slot");
  await expect(contract.assertDependencies!(() => Promise.resolve("0x6000"))).rejects.toThrow("Arbitrum pin");
});

const bytecode = standaloneBytecode(contract, buildArtifact());
const plan = standaloneDeploymentPlan(contract, {
  ...bytecode,
  network: "arbitrum",
  chainId: 42161,
  sender: "0x0000000000000000000000000000000000001447",
  nonce: 0,
  commit: "a".repeat(40),
});
const hash = `0x${"1".repeat(64)}`;
const blockHash = `0x${"2".repeat(64)}`;
const abi = new Interface([
  "function PASSKEY_VALIDATOR() view returns (address)",
  "function KERNEL_IMPLEMENTATION() view returns (address)",
  "function ROOT_VALIDATION_ID() view returns (bytes21)",
  "function isModuleType(uint256) pure returns (bool)",
]);
const answers = {
  PASSKEY_VALIDATOR: validator,
  KERNEL_IMPLEMENTATION: implementation,
  ROOT_VALIDATION_ID: concat(["0x01", validator]),
  isModuleType: true,
};

function provider(finalized: number, canonicalHash: string) {
  return {
    getNetwork: async () => ({ chainId: 42161n }),
    getTransaction: async () => ({
      hash,
      from: plan.deployer,
      nonce: 0,
      to: null,
      value: 0n,
      data: plan.creationCode,
    }),
    getTransactionReceipt: async () => ({
      hash,
      status: 1,
      contractAddress: plan.address,
      blockNumber: 5,
      blockHash,
    }),
    getBlock: async (tag: string | number) => (tag === "finalized" ? { number: finalized } : { hash: canonicalHash }),
    getCode: async () => bytecode.runtimeCode,
    call: async ({ data }: { data: string }) => {
      const request = abi.parseTransaction({ data });
      if (!request || !(request.name in answers)) throw new Error("Unexpected executor readback");
      const value =
        request.name === "isModuleType" ? request.args[0] === 2n : answers[request.name as keyof typeof answers];
      return abi.encodeFunctionResult(request.name, [value]);
    },
  } as unknown as Parameters<typeof verifyStandaloneDeployment>[1];
}

it("declines a receipt before finality or when its block is no longer canonical", async () => {
  await expect(verifyStandaloneDeployment(contract, provider(4, blockHash), plan, hash)).rejects.toThrow("finality");
  await expect(verifyStandaloneDeployment(contract, provider(5, hash), plan, hash)).rejects.toThrow("finality");
});

it("accepts a canonical finalized receipt, with matching runtime and executor readbacks", async () => {
  const reviewedContract = { ...contract, assertDependencies: undefined };
  await expect(verifyStandaloneDeployment(reviewedContract, provider(5, blockHash), plan, hash)).resolves.toMatchObject(
    {
      kind: "PASSKEY_RECOVERY_EXECUTOR_DEPLOYMENT",
      address: plan.address,
      runtimeCodeHash: plan.runtimeCodeHash,
      transactionHash: hash,
      blockNumber: 5,
      blockHash,
      commit: plan.commit,
    },
  );
});
