// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { ECDSA } from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

import { IPasskeyRecoveryExecutor } from "../interfaces/IPasskeyRecoveryExecutor.sol";

abstract contract PasskeyRecoveryApprovals is IPasskeyRecoveryExecutor {
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant ENROLLMENT_TYPEHASH =
        keccak256("GuardianEnrollment(address account,address guardian,uint48 delay,uint32 generation,uint256 deadline)");
    bytes32 private constant RECOVERY_TYPEHASH = keccak256(
        "RecoveryRequest(address account,uint256 pubKeyX,uint256 pubKeyY,"
        "bytes32 authenticatorIdHash,uint32 generation,uint256 deadline)"
    );
    bytes4 private constant ERC1271_MAGIC = 0x1626ba7e;

    /// @notice The guardian consents to these enrollment terms at the account's next generation.
    function enrollmentDigest(
        address account,
        address guardian,
        uint48 delay,
        uint32 generation,
        uint256 deadline
    )
        public
        view
        returns (bytes32)
    {
        return _typedDigest(keccak256(abi.encode(ENROLLMENT_TYPEHASH, account, guardian, delay, generation, deadline)));
    }

    /// @notice The digest a guardian signs to approve one recovery.
    function recoveryDigest(
        address account,
        PasskeyKey calldata key,
        uint32 generation,
        uint256 deadline
    )
        public
        view
        returns (bytes32)
    {
        return _typedDigest(
            keccak256(
                abi.encode(
                    RECOVERY_TYPEHASH, account, key.pubKeyX, key.pubKeyY, key.authenticatorIdHash, generation, deadline
                )
            )
        );
    }

    function _guardianSigned(address guardian, bytes32 digest, bytes memory signature) internal view returns (bool) {
        (address signer, ECDSA.RecoverError recoverError) = ECDSA.tryRecover(digest, signature);
        if (recoverError == ECDSA.RecoverError.NoError && signer == guardian) return true;
        if (guardian.code.length == 0) return false;
        (bool ok, bytes memory answer) = guardian.staticcall(abi.encodeWithSelector(ERC1271_MAGIC, digest, signature));
        return ok && answer.length == 32 && abi.decode(answer, (bytes32)) == bytes32(ERC1271_MAGIC);
    }

    function _typedDigest(bytes32 structHash) private view returns (bytes32) {
        bytes32 domainSeparator = keccak256(
            abi.encode(
                DOMAIN_TYPEHASH, keccak256("Green Goods Passkey Recovery"), keccak256("1"), block.chainid, address(this)
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
    }
}
