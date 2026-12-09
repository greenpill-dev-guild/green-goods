// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Script } from "forge-std/Script.sol";
import { PasskeyRecoveryExecutor } from "../src/modules/PasskeyRecoveryExecutor.sol";

/// @notice Deploys the standalone module without installing it on any account.
contract DeployPasskeyRecoveryExecutor is Script {
    error DeploymentInputsChanged();

    function run() external returns (PasskeyRecoveryExecutor executor) {
        address sender = vm.envAddress("PASSKEY_RECOVERY_EXECUTOR_SENDER");
        if (
            block.chainid != 42_161 || block.chainid != vm.envUint("PASSKEY_RECOVERY_EXECUTOR_CHAIN_ID")
                || vm.getNonce(sender) != vm.envUint("PASSKEY_RECOVERY_EXECUTOR_NONCE")
        ) {
            revert DeploymentInputsChanged();
        }
        (address validator, address implementation) =
            abi.decode(vm.envBytes("PASSKEY_RECOVERY_EXECUTOR_CONSTRUCTOR_ARGS"), (address, address));
        vm.startBroadcast(sender);
        executor = new PasskeyRecoveryExecutor(validator, implementation);
        vm.stopBroadcast();
        if (
            address(executor) != vm.envAddress("PASSKEY_RECOVERY_EXECUTOR_ADDRESS")
                || address(executor).codehash != vm.envBytes32("PASSKEY_RECOVERY_EXECUTOR_RUNTIME_HASH")
        ) {
            revert DeploymentInputsChanged();
        }
    }
}
