// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { VoucherServiceCodec as Codec } from "../../src/libraries/VoucherServiceCodec.sol";
import { VoucherServiceEscrowStorage as Store } from "../../src/libraries/VoucherServiceEscrowStorage.sol";
import { VoucherEscrowLib } from "../../src/lib/VoucherService/VoucherEscrowLib.sol";
import { VoucherRedemptionTransfers as Transfers } from "../../src/libraries/VoucherRedemptionTransfers.sol";
import { GnosisVoucherEscrow } from "../../src/modules/GnosisVoucherEscrow.sol";
import { VoucherServiceDestinationFixture } from "../helpers/VoucherServiceDestinationFixture.sol";

/// @notice Fictional local destination fixtures for taking the deposit when the authorization arrives
///         (PRD-1599). Refunds still follow only a source abort; no Gnosis timer refunds.
contract VoucherDepositIntakeTest is VoucherServiceDestinationFixture {
    bytes32 internal template;

    function setUp() public {
        _setUpDestination();
        // The fixture approves exactly 100; a capped allowance replaces it per test.
        vm.prank(HOLDER);
        token.approve(address(escrow), 0);
        token.mintFixture(HOLDER, 400);
        vm.prank(ISSUER);
        template = escrow.setStandingApproval(
            VoucherEscrowLib.templateOf(_authorization()), 5, 5, uint64(block.timestamp + 30 days)
        );
    }

    function testDepositIntake_authorizationUnderAnApprovalTakesTheDepositAtOnce() public {
        _cap(300);
        bytes32 setup = _authorize(1, HOLDER);
        Codec.SetupResult memory r = escrow.getSetupResult(setup);
        assertEq(uint8(r.phase), uint8(Codec.SetupPhase.Deposited));
        assertTrue(r.issuerApproved);
        assertTrue(r.actionSucceeded);
        assertEq(r.depositedUnits, 100);
        assertEq(r.depositReceiptHash, Codec.depositReceiptHash(_auth(1, HOLDER)));
        assertEq(uint8(escrow.getSetupExecution(setup).pendingAction), uint8(Codec.SetupAction.None));
        assertEq(token.allowance(HOLDER, address(escrow)), 200, "exactly the booking's units");
        assertEq(token.balanceOf(address(escrow)), 100);
        assertEq(_used(), 1);
    }

    function testDepositIntake_twoBookingsShareOneAllowanceWithoutSpendingTwice() public {
        _cap(150);
        bytes32 first = _authorize(1, HOLDER);
        bytes32 second = _authorize(2, HOLDER);
        assertEq(escrow.getSetupResult(first).depositedUnits, 100);
        Codec.SetupResult memory r = escrow.getSetupResult(second);
        assertEq(r.depositedUnits, 0);
        assertEq(uint8(r.phase), uint8(Codec.SetupPhase.Authorized));
        assertFalse(r.actionSucceeded, "the second booking waits, retryable");
        assertFalse(r.issuerApproved, "a failed intake takes no approval or capacity");
        assertEq(uint8(escrow.getSetupExecution(second).pendingAction), uint8(Codec.SetupAction.Deposit));
        assertEq(token.balanceOf(address(escrow)), 100);
        assertEq(token.allowance(HOLDER, address(escrow)), 50);
        assertEq(_used(), 1);
        // A retry with the same allowance changes nothing.
        vm.prank(HOLDER);
        escrow.retrySetupAction(second);
        assertEq(token.balanceOf(address(escrow)), 100);
        assertEq(escrow.getSetupResult(first).depositedUnits, 100);
        // The holder raises the cap and retries; only the second booking's units move.
        _cap(100);
        vm.prank(HOLDER);
        escrow.retrySetupAction(second);
        assertEq(escrow.getSetupResult(second).depositedUnits, 100);
        assertEq(token.balanceOf(address(escrow)), 200);
        assertEq(token.allowance(HOLDER, address(escrow)), 0);
        assertEq(_used(), 2);
    }

    function testDepositIntake_bookingLargerThanTheAllowanceStaysRetryableUntilTheCapIsRaised() public {
        _cap(60);
        bytes32 setup = _authorize(1, HOLDER);
        Codec.SetupResult memory r = escrow.getSetupResult(setup);
        assertEq(uint8(r.phase), uint8(Codec.SetupPhase.Authorized));
        assertFalse(r.actionSucceeded);
        assertTrue(r.failureHash != bytes32(0));
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(token.allowance(HOLDER, address(escrow)), 60);
        // The holder's own presentation waits on the same pending action.
        vm.expectRevert(GnosisVoucherEscrow.PendingRedemptionAction.selector);
        vm.prank(HOLDER);
        escrow.presentSetup(setup, _hash(1, HOLDER));
        _cap(500);
        vm.prank(HOLDER);
        escrow.retrySetupAction(setup);
        r = escrow.getSetupResult(setup);
        assertEq(r.depositedUnits, 100);
        assertTrue(r.actionSucceeded);
        assertEq(r.failureHash, bytes32(0));
    }

    function testDepositIntake_unlimitedAllowanceIsRefusedAndStaysRetryable() public {
        _cap(type(uint256).max);
        bytes32 setup = _authorize(1, HOLDER);
        assertEq(
            escrow.getSetupExecution(setup).failureReason,
            abi.encodeWithSelector(Transfers.UnlimitedVoucherAllowance.selector)
        );
        assertEq(token.balanceOf(address(escrow)), 0);
    }

    function testDepositIntake_withoutALiveApprovalNothingIsTakenAndTheIssuerApprovesAsBefore() public {
        _cap(300);
        vm.prank(ISSUER);
        escrow.revokeStandingApproval(template);
        bytes32 setup = _authorize(1, HOLDER);
        assertEq(uint8(escrow.getSetupExecution(setup).pendingAction), uint8(Codec.SetupAction.None));
        assertTrue(escrow.getSetupResult(setup).actionSucceeded);
        assertEq(token.balanceOf(address(escrow)), 0);
        vm.prank(ISSUER);
        escrow.approveSetupAuthorization(setup, _hash(1, HOLDER));
        vm.prank(HOLDER);
        escrow.presentSetup(setup, _hash(1, HOLDER));
        assertEq(escrow.getSetupResult(setup).depositedUnits, 100);
        assertEq(_used(), 0);
    }

    function testDepositIntake_pausedEscrowLeavesTheIntakeRetryable() public {
        _cap(300);
        vm.prank(GUARDIAN);
        escrow.pause();
        bytes32 setup = _authorize(1, HOLDER);
        assertEq(uint8(escrow.getSetupExecution(setup).pendingAction), uint8(Codec.SetupAction.Deposit));
        assertEq(
            escrow.getSetupExecution(setup).failureReason,
            abi.encodeWithSelector(GnosisVoucherEscrow.ExecutionPaused.selector)
        );
        vm.prank(COMMUNITY);
        escrow.unpause();
        vm.prank(HOLDER);
        escrow.retrySetupAction(setup);
        assertEq(escrow.getSetupResult(setup).depositedUnits, 100);
    }

    function testDepositIntake_aStewardDeclineRefundsThroughTheSourceAbort() public {
        _cap(300);
        bytes32 setup = _authorize(1, HOLDER);
        // The steward's Decline makes the source consent stale; the source's abort carries ClaimInvalid.
        _deliver(Codec.encodeDecision(_auth(1, HOLDER), _abort(1, HOLDER, Codec.AbortReason.ClaimInvalid)));
        _assertRefunded(setup);
    }

    function testDepositIntake_aPassedSourceDeadlineRefundsThroughTheSourceAbortOnly() public {
        _cap(300);
        bytes32 setup = _authorize(1, HOLDER);
        // Gnosis time passing the deadline refunds nothing on its own.
        vm.warp(acceptanceDeadline + 30 days);
        vm.expectRevert(GnosisVoucherEscrow.NoRetryableAction.selector);
        escrow.retrySetupAction(setup);
        assertEq(token.balanceOf(address(escrow)), 100);
        assertEq(uint8(escrow.getSetupResult(setup).phase), uint8(Codec.SetupPhase.Deposited));
        _deliver(Codec.encodeDecision(_auth(1, HOLDER), _abort(1, HOLDER, Codec.AbortReason.Deadline)));
        _assertRefunded(setup);
    }

    function testDepositIntake_aDecisionMessageNeverTakesADeposit() public {
        _cap(300);
        Codec.SetupAuthorization memory a = _auth(1, HOLDER);
        // An abort that arrives before its authorization records both and takes nothing.
        _deliver(Codec.encodeDecision(a, _abort(1, HOLDER, Codec.AbortReason.BuyerRequest)));
        assertEq(uint8(escrow.getSetupResult(Codec.setupId(a)).phase), uint8(Codec.SetupPhase.Aborted));
        assertEq(token.balanceOf(address(escrow)), 0);
        _deliver(Codec.encodeAuthorization(a));
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(_used(), 0);
    }

    function testDepositIntake_aBookingNamingAnotherHolderDrawsNothing() public {
        // The holder granted a capped allowance for their own bookings; another buyer names them as holder.
        _cap(300);
        bytes32 setup = _authorize(1, BUYER);
        assertEq(uint8(escrow.getSetupExecution(setup).pendingAction), uint8(Codec.SetupAction.None));
        assertEq(escrow.getSetupResult(setup).depositedUnits, 0);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(token.allowance(HOLDER, address(escrow)), 300, "nothing drawn");
        assertEq(_used(), 0);
        vm.expectRevert(GnosisVoucherEscrow.NoRetryableAction.selector);
        vm.prank(BUYER);
        escrow.retrySetupAction(setup);
        // Only the holder's own presentation takes it, under the same standing approval.
        vm.prank(HOLDER);
        escrow.presentSetup(setup, _hash(1, BUYER));
        assertEq(escrow.getSetupResult(setup).depositedUnits, 100);
        assertEq(_used(), 1);
    }

    function testDepositIntake_aWaitingDepositIsNeverTakenPastItsBookingDeadline() public {
        _cap(60);
        bytes32 setup = _authorize(1, HOLDER);
        assertEq(uint8(escrow.getSetupExecution(setup).pendingAction), uint8(Codec.SetupAction.Deposit));
        // Later the holder raises the allowance for another booking; the stale one must not draw it.
        _cap(500);
        vm.warp(acceptanceDeadline + 1);
        vm.expectRevert(GnosisVoucherEscrow.NoRetryableAction.selector);
        escrow.retrySetupAction(setup);
        vm.expectRevert(GnosisVoucherEscrow.NoRetryableAction.selector);
        vm.prank(HOLDER);
        escrow.retrySetupAction(setup);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(token.allowance(HOLDER, address(escrow)), 500);
        // The source's abort still closes it, refunding nothing because nothing was taken.
        _deliver(Codec.encodeDecision(_auth(1, HOLDER), _abort(1, HOLDER, Codec.AbortReason.Deadline)));
        assertEq(uint8(escrow.getSetupResult(setup).phase), uint8(Codec.SetupPhase.Aborted));
        assertEq(token.balanceOf(HOLDER), 500);
    }

    function _assertRefunded(bytes32 setup) internal {
        Codec.SetupResult memory r = escrow.getSetupResult(setup);
        assertEq(uint8(r.phase), uint8(Codec.SetupPhase.Aborted));
        assertEq(r.setupRefundedUnits, 100);
        assertEq(token.balanceOf(HOLDER), 500);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(escrow.unspentVoucherLiability(address(token)), 0);
        assertEq(_used(), 0);
    }

    function _used() internal view returns (uint64) {
        (Store.StandingApproval memory a,) = escrow.getStandingApproval(template, address(0));
        return a.used;
    }

    function _cap(uint256 units) internal {
        vm.prank(HOLDER);
        token.approve(address(escrow), units);
    }

    function _auth(uint256 commitmentId, address buyer) internal view returns (Codec.SetupAuthorization memory a) {
        a = _authorization();
        a.commitmentId = commitmentId;
        a.buyer = buyer;
        a.claimHash = keccak256(abi.encode("fictional pending consent", commitmentId, buyer));
    }

    function _hash(uint256 commitmentId, address buyer) internal view returns (bytes32) {
        return Codec.hash(_auth(commitmentId, buyer));
    }

    function _authorize(uint256 commitmentId, address buyer) internal returns (bytes32 setup) {
        Codec.SetupAuthorization memory a = _auth(commitmentId, buyer);
        _deliver(Codec.encodeAuthorization(a));
        setup = Codec.setupId(a);
    }

    function _abort(
        uint256 commitmentId,
        address buyer,
        Codec.AbortReason reason
    )
        internal
        view
        returns (Codec.SetupDecisionCommand memory c)
    {
        c.version = 2;
        c.setupId = Codec.setupId(_auth(commitmentId, buyer));
        c.authorizationHash = _hash(commitmentId, buyer);
        c.decision = Codec.SetupDecision.Abort;
        c.abortReason = reason;
    }
}
