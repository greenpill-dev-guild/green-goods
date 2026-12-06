// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { Test } from "forge-std/Test.sol";
import { Client } from "@chainlink/contracts-ccip/contracts/libraries/Client.sol";
import { ICLCGiftableToken } from "../../src/interfaces/ICLCGiftableToken.sol";
import { VoucherServiceCodec as Codec } from "../../src/libraries/VoucherServiceCodec.sol";
import { VoucherServiceEscrowStorage as Store } from "../../src/libraries/VoucherServiceEscrowStorage.sol";
import { VoucherEscrowLib } from "../../src/lib/VoucherService/VoucherEscrowLib.sol";
import { GnosisVoucherEscrow } from "../../src/modules/GnosisVoucherEscrow.sol";

/// @notice Rehearses the in-place upgrade of the live Gnosis voucher escrow proxy against pinned Gnosis
///         state, then runs a standing-approval booking and an abort refund with the live GGV voucher.
/// @dev The owner (the Green Goods AccessManager) is pranked: the real upgrade is a Safe-scheduled
///      AccessManager execution, which this rehearsal does not sign or send. The booking's source fields
///      are fictional stand-ins delivered by pranking the live CCIP router.
contract GnosisVoucherEscrowUpgradeForkTest is Test {
    uint256 internal constant GNOSIS_BLOCK = 49_642_817;
    bytes32 internal constant IMPLEMENTATION_SLOT = 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;
    GnosisVoucherEscrow internal constant ESCROW = GnosisVoucherEscrow(payable(0x742c8935d314363e8c16df5b0791525109Fb9387));
    address internal constant LIVE_IMPLEMENTATION = 0x988ea667E47f5079d8d6c3Fd6cD3743E34bc1E4E;
    bytes32 internal constant LIVE_IMPLEMENTATION_RUNTIME =
        0xfc6b433991381543d8dfcbb0dfd949ed9cf4e0a912a7c107ba1579cd48155d12;
    address internal constant ACCESS_MANAGER = 0xfBf07b2d0e5eA8249756F205e5214B9d7cDF4e66;
    address internal constant ROUTER = 0x4aAD6071085df840abD9Baf1697d5D5992bDadce;
    address internal constant SOURCE = 0xB9D3fBeaEb9Ba5635ce2FCb630af7c55c11f9BE6;
    address internal constant GGV = 0xbaF8c6f7c0cA8310Df725D90023C188FA8f1B590;
    address internal constant TECH_AND_SUN = 0xB89300F212fcbdF3D5b73eADE290b3c0d6292143;
    address internal constant GREEN_GOODS_SAFE = 0x1B9Ac97Ea62f69521A14cbe6F45eb24aD6612C19;
    uint256 internal constant UNITS = 10e6;

    struct Snapshot {
        address owner;
        address guardian;
        uint64 remoteChainSelector;
        uint256 remoteChainId;
        address remotePeer;
        bool paused;
        uint256 ggvLiability;
        uint256 techAndSunLiability;
        uint256 ggvCustody;
    }

    address internal holder = makeAddr("fictional voucher holder");
    address internal buyer = makeAddr("fictional garden member");
    uint256 internal messages;

    function setUp() public {
        string memory rpc = "https://rpc.gnosischain.com";
        try vm.envString("GNOSIS_RPC_URL") returns (string memory configured) {
            rpc = configured;
        } catch { }
        vm.createSelectFork(rpc, GNOSIS_BLOCK);
        assertEq(block.chainid, 100, "expected Gnosis");
        assertEq(_implementation(), LIVE_IMPLEMENTATION, "expected the pinned live implementation");
        assertEq(LIVE_IMPLEMENTATION.codehash, LIVE_IMPLEMENTATION_RUNTIME);
        assertEq(ESCROW.owner(), ACCESS_MANAGER);
    }

    function testGnosisVoucherEscrowUpgrade_inPlaceUpgradeKeepsLiveEndpointAndLedger() public {
        Snapshot memory before = _snapshot();
        address next = _upgrade();
        Snapshot memory afterUpgrade = _snapshot();
        assertEq(_implementation(), next);
        assertEq(afterUpgrade.owner, before.owner);
        assertEq(afterUpgrade.guardian, before.guardian);
        assertEq(afterUpgrade.remoteChainSelector, before.remoteChainSelector);
        assertEq(afterUpgrade.remoteChainId, before.remoteChainId);
        assertEq(afterUpgrade.remotePeer, before.remotePeer);
        assertEq(afterUpgrade.remotePeer, SOURCE);
        assertEq(afterUpgrade.paused, before.paused, "pause state restored");
        assertEq(afterUpgrade.ggvLiability, before.ggvLiability);
        assertEq(afterUpgrade.techAndSunLiability, before.techAndSunLiability);
        assertEq(afterUpgrade.ggvCustody, before.ggvCustody);
        assertEq(ESCROW.CCIP_ROUTER(), ROUTER);
        assertEq(ESCROW.scheduledImplementation(), address(0));
    }

    function testGnosisVoucherEscrowUpgrade_laterUpgradesWaitADay() public {
        _upgrade();
        assertEq(ESCROW.UPGRADE_DELAY(), 24 hours);
        address after_ = address(new GnosisVoucherEscrow(ROUTER));
        vm.startPrank(ACCESS_MANAGER);
        ESCROW.pause();
        ESCROW.scheduleUpgrade(after_);
        vm.expectRevert(bytes4(keccak256("UpgradeNotReady()")));
        ESCROW.upgradeTo(after_);
        vm.warp(block.timestamp + 24 hours);
        ESCROW.upgradeTo(after_);
        vm.stopPrank();
        assertEq(_implementation(), after_);
    }

    function testGnosisVoucherEscrowUpgrade_standingApprovalBookingAndAbortOnTheUpgradedEscrow() public {
        _upgrade();
        assertEq(ICLCGiftableToken(GGV).owner(), GREEN_GOODS_SAFE, "GGV issuer");
        Codec.SetupAuthorization memory a = _authorization(1);
        vm.prank(GREEN_GOODS_SAFE);
        bytes32 template =
            ESCROW.setStandingApproval(VoucherEscrowLib.templateOf(a), 2, 1, uint64(block.timestamp + 14 days));

        vm.prank(GREEN_GOODS_SAFE);
        ICLCGiftableToken(GGV).mintTo(holder, 3 * UNITS);
        vm.prank(holder);
        ICLCGiftableToken(GGV).approve(address(ESCROW), 3 * UNITS);
        uint256 custody = ICLCGiftableToken(GGV).balanceOf(address(ESCROW));

        // The authorization's arrival takes the deposit from the capped allowance (PRD-1599).
        bytes32 setup = _deliverAuthorization(a);
        Codec.SetupResult memory r = ESCROW.getSetupResult(setup);
        assertTrue(r.issuerApproved);
        assertEq(r.depositedUnits, UNITS);
        assertEq(ICLCGiftableToken(GGV).balanceOf(address(ESCROW)), custody + UNITS);
        assertEq(ICLCGiftableToken(GGV).allowance(holder, address(ESCROW)), 2 * UNITS, "capped allowance decrements");
        (Store.StandingApproval memory approval, uint64 buyerUsed) = ESCROW.getStandingApproval(template, buyer);
        assertEq(approval.used, 1);
        assertEq(buyerUsed, 1);

        _deliver(Codec.encodeDecision(a, _abort(a)));
        r = ESCROW.getSetupResult(setup);
        assertEq(uint8(r.phase), uint8(Codec.SetupPhase.Aborted));
        assertEq(r.setupRefundedUnits, UNITS);
        assertEq(ICLCGiftableToken(GGV).balanceOf(holder), 3 * UNITS);
        assertEq(ICLCGiftableToken(GGV).balanceOf(address(ESCROW)), custody);
        (approval, buyerUsed) = ESCROW.getStandingApproval(template, buyer);
        assertEq(approval.used, 0, "abort refund gives capacity back");
        assertEq(buyerUsed, 0);
    }

    function _upgrade() internal returns (address next) {
        next = address(new GnosisVoucherEscrow(ROUTER));
        bool wasPaused = ESCROW.paused();
        vm.startPrank(ACCESS_MANAGER);
        if (!wasPaused) ESCROW.pause();
        ESCROW.scheduleUpgrade(next);
        ESCROW.upgradeTo(next);
        if (!wasPaused) ESCROW.unpause();
        vm.stopPrank();
    }

    function _snapshot() internal view returns (Snapshot memory s) {
        s.owner = ESCROW.owner();
        s.guardian = ESCROW.guardian();
        s.remoteChainSelector = ESCROW.remoteChainSelector();
        s.remoteChainId = ESCROW.remoteChainId();
        s.remotePeer = ESCROW.remotePeer();
        s.paused = ESCROW.paused();
        s.ggvLiability = ESCROW.unspentVoucherLiability(GGV);
        s.techAndSunLiability = ESCROW.unspentVoucherLiability(TECH_AND_SUN);
        s.ggvCustody = ICLCGiftableToken(GGV).balanceOf(address(ESCROW));
    }

    function _implementation() internal view returns (address) {
        return address(uint160(uint256(vm.load(address(ESCROW), IMPLEMENTATION_SLOT))));
    }

    function _authorization(uint256 commitmentId) internal view returns (Codec.SetupAuthorization memory a) {
        a.version = Codec.VERSION;
        a.sourceChainId = ESCROW.remoteChainId();
        a.sourceModule = SOURCE;
        a.coreModule = address(0xC0DE);
        a.commitmentId = commitmentId;
        a.termsRevision = 1;
        a.termsHash = keccak256("fictional hub day terms");
        a.claimHash = keccak256(abi.encode("fictional pending consent", commitmentId));
        a.requestNonce = 1;
        a.buyer = buyer;
        a.holder = holder;
        a.buyerGarden = address(0xB0B);
        a.providerGarden = address(0xF00D);
        a.destinationChainId = 100;
        a.destinationEscrow = address(ESCROW);
        a.issuer = GREEN_GOODS_SAFE;
        a.token = GGV;
        a.voucherUnits = UNITS;
        a.serviceUnits = 1;
        a.unitLabelHash = keccak256("fictional hub day");
        a.serviceTermsRef = keccak256("fictional hub day service terms");
        a.remedyTermsRef = keccak256("fictional mutual return");
        a.acceptanceDeadline = uint64(block.timestamp + 7 days);
        a.remedyPolicy = Codec.MUTUAL_CONSENT;
    }

    function _abort(Codec.SetupAuthorization memory a) internal pure returns (Codec.SetupDecisionCommand memory c) {
        c.version = Codec.VERSION;
        c.setupId = Codec.setupId(a);
        c.authorizationHash = Codec.hash(a);
        c.decision = Codec.SetupDecision.Abort;
        c.abortReason = Codec.AbortReason.ClaimInvalid;
    }

    function _deliverAuthorization(Codec.SetupAuthorization memory a) internal returns (bytes32) {
        _deliver(Codec.encodeAuthorization(a));
        return Codec.setupId(a);
    }

    function _deliver(bytes memory data) internal {
        Client.Any2EVMMessage memory message = Client.Any2EVMMessage({
            messageId: keccak256(abi.encode("fictional rehearsal transport", ++messages)),
            sourceChainSelector: ESCROW.remoteChainSelector(),
            sender: abi.encode(SOURCE),
            data: data,
            destTokenAmounts: new Client.EVMTokenAmount[](0)
        });
        vm.prank(ROUTER);
        ESCROW.ccipReceive(message);
    }
}
