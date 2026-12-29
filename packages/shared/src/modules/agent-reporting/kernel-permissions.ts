import type { Hex } from "viem";
import type { GrantPolicy, RevocationDescriptor } from "./grants";

// The validator builders live in grant-permission-validator.ts, which kernel-activation.ts and
// kernel-executor.ts import directly, so this public entry re-exports them without an import loop.
export {
  grantPermissionValidator,
  grantPolicies,
  publicGrantSigner,
  verifiedGrantPermissionValidator,
} from "./grant-permission-validator";
export { signGrantedKernelOperation } from "./kernel-executor";
export {
  createGrantedKernelActivationAccount,
  signGrantedKernelActivation,
} from "./kernel-activation";
export {
  createPermissionReader,
  KERNEL_PERMISSION_ABI,
  permissionValidationId,
} from "./permission-management";

/** Non-secret facts the owner saves before enablement to find and revoke this permission. */
export function grantRevocationDescriptor(input: {
  policy: GrantPolicy;
  permissionId: Hex;
  validatorAddress: Hex;
  validatorCodeHash: Hex;
  policyDigest: Hex;
}): RevocationDescriptor {
  const { policy } = input;
  return {
    version: 1,
    chainId: policy.chainId,
    account: policy.account,
    kernelVersion: "0.3.1",
    entryPointVersion: "0.7",
    moduleRef: policy.moduleRef,
    validatorAddress: input.validatorAddress,
    validatorCodeHash: input.validatorCodeHash,
    permissionId: input.permissionId,
    signerAddress: policy.signerAddress,
    purpose: policy.purpose,
    gardenAddress: policy.gardenAddress,
    validUntil: policy.validUntil,
    policyDigest: input.policyDigest,
  };
}
