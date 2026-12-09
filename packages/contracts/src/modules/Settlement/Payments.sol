// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { SettlementPaymentLib } from "../../lib/Settlement/PaymentLib.sol";
import { SettlementLifecycle } from "./Lifecycle.sol";

/// @title SettlementPayments
/// @notice One steward call that carries kept commitments from payout plan to CCIP dispatch.
/// @dev A thin shell over `SettlementPaymentLib`, which holds the behavior. The module hands the library its
///      storage slots and id counters, then moves the caller's payment list into the library call verbatim:
///      the list's encoding is relative to its own start, so it needs no re-encoding here, and the shell stays
///      inside the deployed-code limit.
abstract contract SettlementPayments is SettlementLifecycle {
    /// @notice Carries each kept commitment from its payout plan to dispatch in one steward call.
    function payCommitments(CommitmentPayment[] calldata payments) external override nonReentrant {
        if (payments.length == 0) revert NoCommitmentPayments();
        _requireNotPaused();
        SettlementPaymentLib.Context memory context;
        context.nextDisbursementId = _nextDisbursementId;
        context.nextBatchId = _nextBatchId;
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") {
            mstore(context, _planState.slot)
            mstore(add(context, 0x20), _disbursements.slot)
            mstore(add(context, 0x40), _batches.slot)
            mstore(add(context, 0x60), _settlementAccounts.slot)
            mstore(add(context, 0x80), _commandRecords.slot)
            mstore(add(context, 0xa0), _commandPayloads.slot)
            mstore(add(context, 0xc0), commandExecutionKeys.slot)
        }
        bytes memory head = abi.encodeWithSelector(SettlementPaymentLib.payCommitments.selector, context);
        // The decoder above already bounded this offset against the calldata.
        uint256 listOffset = uint256(bytes32(msg.data[4:36]));
        // solhint-disable-next-line avoid-low-level-calls
        (bool ok, bytes memory result) = address(SettlementPaymentLib)
            .delegatecall(bytes.concat(head, bytes32(head.length + 28), msg.data[4 + listOffset:]));
        uint256 nextDisbursementId;
        uint256 nextBatchId;
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") {
            // A failed run reverts with its own reason; a short answer is never read as the counters.
            if or(iszero(ok), lt(mload(result), 0x40)) { revert(add(result, 0x20), mload(result)) }
            nextDisbursementId := mload(add(result, 0x20))
            nextBatchId := mload(add(result, 0x40))
        }
        _nextDisbursementId = nextDisbursementId;
        _nextBatchId = nextBatchId;
    }
}
