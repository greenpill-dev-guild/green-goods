// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { VoucherServiceCodec as Codec } from "../../src/libraries/VoucherServiceCodec.sol";
import { VoucherEscrowLib as Standing } from "../../src/lib/VoucherService/VoucherEscrowLib.sol";
import { VoucherServiceEscrowStorage as Store } from "../../src/libraries/VoucherServiceEscrowStorage.sol";
import { VoucherRedemptionReceiver } from "../../src/modules/VoucherRedemptionReceiver.sol";
import { GnosisVoucherEscrow } from "../../src/modules/GnosisVoucherEscrow.sol";
import { VoucherServiceDestinationFixture } from "../helpers/VoucherServiceDestinationFixture.sol";

/// @notice Fictional local destination fixtures for the issuer's standing approval per offer template.
contract VoucherStandingApprovalTest is VoucherServiceDestinationFixture {
    address internal constant OTHER_BUYER = address(0x4001);
    bytes32 internal template;

    function setUp() public {
        _setUpDestination();
        token.mintFixture(HOLDER, 400);
        vm.prank(HOLDER);
        token.approve(address(escrow), 500);
        template = _set(3, 2, uint64(block.timestamp + 30 days));
    }

    function testStandingApproval_bookingWithinCapacityDepositsWithoutPerBookingApproval() public {
        bytes32 setup = _book(1, BUYER);
        Codec.SetupResult memory r = escrow.getSetupResult(setup);
        assertTrue(r.issuerApproved);
        assertEq(r.depositedUnits, 100);
        assertEq(uint8(r.phase), uint8(Codec.SetupPhase.Deposited));
        assertEq(_approval().used, 1);
        assertEq(_buyerUsed(BUYER), 1);
        assertEq(escrow.standingUse(setup), template);
        assertEq(token.balanceOf(address(escrow)), 100);
    }

    function testStandingApproval_bookingPastCapacityNeedsTheIssuer() public {
        _book(1, BUYER);
        _book(2, BUYER);
        _book(3, OTHER_BUYER);
        bytes32 setup = _authorize(4, OTHER_BUYER);
        vm.expectRevert(VoucherRedemptionReceiver.IssuerApprovalRequired.selector);
        vm.prank(HOLDER);
        escrow.presentSetup(setup, _hash(4, OTHER_BUYER));
        assertEq(_approval().used, 3);
        // A per-booking approval still works and takes no capacity.
        vm.prank(ISSUER);
        escrow.approveSetupAuthorization(setup, _hash(4, OTHER_BUYER));
        vm.prank(HOLDER);
        escrow.presentSetup(setup, _hash(4, OTHER_BUYER));
        assertEq(escrow.getSetupResult(setup).depositedUnits, 100);
        assertEq(_approval().used, 3);
        assertEq(escrow.standingUse(setup), bytes32(0));
    }

    function testStandingApproval_perBuyerLimitKeysOnBuyerNotHolder() public {
        _book(1, BUYER);
        _book(2, BUYER);
        bytes32 setup = _authorize(3, BUYER);
        vm.expectRevert(VoucherRedemptionReceiver.IssuerApprovalRequired.selector);
        vm.prank(HOLDER);
        escrow.presentSetup(setup, _hash(3, BUYER));
        // Same holder, different buyer: room remains.
        _book(4, OTHER_BUYER);
        assertEq(_buyerUsed(BUYER), 2);
        assertEq(_buyerUsed(OTHER_BUYER), 1);
    }

    function testStandingApproval_revocationStopsNewBookingsOnly() public {
        bytes32 first = _book(1, BUYER);
        vm.expectRevert(Standing.IssuerOnly.selector);
        vm.prank(COMMUNITY);
        escrow.revokeStandingApproval(template);
        vm.expectEmit(true, true, false, false, address(escrow));
        emit Standing.StandingApprovalRevoked(template, ISSUER);
        vm.prank(ISSUER);
        escrow.revokeStandingApproval(template);
        assertTrue(_approval().revoked);
        bytes32 setup = _authorize(2, OTHER_BUYER);
        vm.expectRevert(VoucherRedemptionReceiver.IssuerApprovalRequired.selector);
        vm.prank(HOLDER);
        escrow.presentSetup(setup, _hash(2, OTHER_BUYER));
        assertEq(escrow.getSetupResult(first).depositedUnits, 100, "earlier deposit is untouched");
        // Setting again lifts the revocation and keeps the count.
        _set(3, 2, uint64(block.timestamp + 1 days));
        vm.prank(HOLDER);
        escrow.presentSetup(setup, _hash(2, OTHER_BUYER));
        assertEq(_approval().used, 2);
    }

    function testStandingApproval_expiryStopsNewBookings() public {
        vm.warp(_approval().expiresAt);
        bytes32 setup = _authorize(1, BUYER);
        vm.expectRevert(VoucherRedemptionReceiver.IssuerApprovalRequired.selector);
        vm.prank(HOLDER);
        escrow.presentSetup(setup, _hash(1, BUYER));
        assertEq(_approval().used, 0);
    }

    function testStandingApproval_abortRefundGivesCapacityBack() public {
        _book(1, BUYER);
        bytes32 setup = _book(2, BUYER);
        _book(3, OTHER_BUYER);
        _deliver(Codec.encodeDecision(_auth(2, BUYER), _abort(2, BUYER)));
        assertEq(uint8(escrow.getSetupResult(setup).phase), uint8(Codec.SetupPhase.Aborted));
        assertTrue(escrow.getSetupResult(setup).issuerApproved, "approval stays a recorded fact");
        assertEq(_approval().used, 2);
        assertEq(_buyerUsed(BUYER), 1);
        assertEq(escrow.standingUse(setup), bytes32(0));
        assertEq(token.balanceOf(HOLDER), 300);
        _book(4, BUYER);
        assertEq(_approval().used, 3);
    }

    function testStandingApproval_failedAbortRefundKeepsCapacityUntilItSucceeds() public {
        bytes32 setup = _book(1, BUYER);
        token.configureFailure(HOLDER, 0, false);
        _deliver(Codec.encodeDecision(_auth(1, BUYER), _abort(1, BUYER)));
        assertEq(uint8(escrow.getSetupResult(setup).phase), uint8(Codec.SetupPhase.AbortRefundPending));
        assertEq(_approval().used, 1);
        token.configureFailure(address(0), 0, false);
        escrow.retrySetupAction(setup);
        assertEq(_approval().used, 0);
        assertEq(_buyerUsed(BUYER), 0);
    }

    function testStandingApproval_failedDepositTakesNoCapacity() public {
        token.configureFailure(address(escrow), 0, false);
        bytes32 setup = _authorize(1, BUYER);
        vm.prank(HOLDER);
        escrow.presentSetup(setup, _hash(1, BUYER));
        assertFalse(escrow.getSetupResult(setup).actionSucceeded);
        assertFalse(escrow.getSetupResult(setup).issuerApproved);
        assertEq(_approval().used, 0);
        token.configureFailure(address(0), 0, false);
        vm.prank(HOLDER);
        escrow.retrySetupAction(setup);
        assertTrue(escrow.getSetupResult(setup).issuerApproved);
        assertEq(_approval().used, 1);
    }

    function testStandingApproval_otherTermsDoNotMatchTheTemplate() public {
        Codec.SetupAuthorization memory a = _auth(1, BUYER);
        a.serviceTermsRef = keccak256("fictional different terms");
        _deliver(Codec.encodeAuthorization(a));
        vm.expectRevert(VoucherRedemptionReceiver.IssuerApprovalRequired.selector);
        vm.prank(HOLDER);
        escrow.presentSetup(Codec.setupId(a), Codec.hash(a));
    }

    function testStandingApproval_onlyTheTokenIssuerSetsValidTerms() public {
        Standing.OfferTemplate memory t = Standing.templateOf(_authorization());
        vm.expectRevert(Standing.IssuerOnly.selector);
        vm.prank(COMMUNITY);
        escrow.setStandingApproval(t, 3, 1, uint64(block.timestamp + 1 days));
        vm.startPrank(ISSUER);
        vm.expectRevert(GnosisVoucherEscrow.InvalidStandingApproval.selector);
        escrow.setStandingApproval(t, 3, 4, uint64(block.timestamp + 1 days));
        vm.expectRevert(GnosisVoucherEscrow.InvalidStandingApproval.selector);
        escrow.setStandingApproval(t, 3, 1, uint64(block.timestamp));
        t.sourceModule = address(0xBAD);
        vm.expectRevert(GnosisVoucherEscrow.InvalidStandingApproval.selector);
        escrow.setStandingApproval(t, 3, 1, uint64(block.timestamp + 1 days));
        vm.stopPrank();
        token.rotateOwnerFixture(COMMUNITY);
        t = Standing.templateOf(_authorization());
        vm.expectRevert(Standing.WrongVoucherIssuer.selector);
        vm.prank(ISSUER);
        escrow.setStandingApproval(t, 3, 1, uint64(block.timestamp + 1 days));
    }

    /// @dev The Hub computes the same id (voucher-standing-approval.test.ts pins this vector).
    function testStandingApproval_templateIdMatchesTheHubEncoding() public {
        Standing.OfferTemplate memory t = Standing.OfferTemplate(
            42_161,
            address(0x6000),
            address(0x7000),
            address(0x9000),
            address(0x3000),
            address(0xe001),
            100,
            10,
            keccak256("fictional lessons"),
            keccak256("fictional ten lesson terms"),
            keccak256("fictional mutual return"),
            1
        );
        assertEq(Standing.templateId(t), 0xbf485999dcb4d3d9444e63fa4919d2701a4ab0ec3aa044bc1aae4e6c6577631d);
    }

    function _approval() internal view returns (Store.StandingApproval memory a) {
        (a,) = escrow.getStandingApproval(template, address(0));
    }

    function _buyerUsed(address buyer) internal view returns (uint64 used) {
        (, used) = escrow.getStandingApproval(template, buyer);
    }

    function _set(uint64 capacity, uint64 perBuyer, uint64 expiresAt) internal returns (bytes32 t) {
        vm.prank(ISSUER);
        t = escrow.setStandingApproval(Standing.templateOf(_authorization()), capacity, perBuyer, expiresAt);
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

    function _book(uint256 commitmentId, address buyer) internal returns (bytes32 setup) {
        setup = _authorize(commitmentId, buyer);
        if (escrow.getSetupResult(setup).depositedUnits != 0) return setup;
        vm.prank(HOLDER);
        escrow.presentSetup(setup, _hash(commitmentId, buyer));
        assertEq(escrow.getSetupResult(setup).depositedUnits, 100);
    }

    function _abort(uint256 commitmentId, address buyer) internal view returns (Codec.SetupDecisionCommand memory c) {
        c.version = 2;
        c.setupId = Codec.setupId(_auth(commitmentId, buyer));
        c.authorizationHash = _hash(commitmentId, buyer);
        c.decision = Codec.SetupDecision.Abort;
        c.abortReason = Codec.AbortReason.ClaimInvalid;
    }
}
