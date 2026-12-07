// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { ICommitmentPoolingModule } from "../../src/interfaces/ICommitmentPoolingModule.sol";
import { ISettlementModule } from "../../src/interfaces/ISettlementModule.sol";
import { SettlementMessageCodec } from "../../src/libraries/SettlementMessageCodec.sol";
import { SettlementPayerTest } from "./SettlementPayer.t.sol";

/// @notice `payCommitments`: one steward call from kept commitment to dispatch, for one payout or many.
contract SettlementPaymentsTest is SettlementPayerTest {
    address internal constant GARDENER_A = address(0x9001);
    address internal constant GARDENER_B = address(0x9002);
    address internal constant GARDENER_C = address(0x9003);
    address internal constant STRANGER = address(0xBAD);
    bytes32 internal constant RECOGNITION_HASH = keccak256("recognition");

    function setUp() public override {
        super.setUp();
        pooling.setCanonicalRecognitionHash(RECOGNITION_HASH);
        vm.prank(OWNER);
        settlement.setGardenerDeliveryEnabled(true);
    }

    // ---------------------------------------------------------------------
    // One payout
    // ---------------------------------------------------------------------

    function testPayCommitments_singleGardenerGoesFromKeptToDispatchedInOneCall() public {
        _keep(1, PROVIDER_GARDEN);
        uint256 sentBefore = router.nonce();

        vm.prank(OWNER);
        uint256[] memory planIds = _pay(_payments(_default(1, GARDENER_A)));

        assertEq(planIds.length, 1);
        ISettlementModule.CommitmentPayoutPlan memory plan = settlement.getPayoutPlan(planIds[0]);
        assertTrue(plan.finalized, "finalized");
        assertEq(plan.preparedPayoutCount, 1, "prepared");
        ISettlementModule.Disbursement memory payout =
            settlement.getDisbursement(settlement.contributorPayoutOf(planIds[0], GARDENER_A).disbursementId);
        assertEq(uint8(payout.state), uint8(ISettlementModule.DisbursementState.Dispatched));
        assertEq(payout.recipient, GARDENER_A);
        assertEq(payout.amount, 100 ether);
        assertEq(payout.batchId, 0, "a single payout is not batched");
        assertEq(router.nonce() - sentBefore, 1, "one CCIP message");
    }

    function testPayCommitments_matchesTheStepByStepResult() public {
        _keep(1, PROVIDER_GARDEN);
        _keep(2, PROVIDER_GARDEN);

        vm.startPrank(OWNER);
        uint256 stepPlan = settlement.createCommitmentPayoutPlan(1, _recognition(GARDENER_A), RECOGNITION_HASH);
        settlement.finalizeCommitmentPayoutPlan(stepPlan);
        uint256 stepChild = settlement.prepareContributorPayout(stepPlan, GARDENER_A);
        settlement.dispatchDisbursement(stepChild);
        uint256 onePlan = _pay(_payments(_default(2, GARDENER_A)))[0];
        vm.stopPrank();

        ISettlementModule.CommitmentPayoutPlan memory stepped = settlement.getPayoutPlan(stepPlan);
        ISettlementModule.CommitmentPayoutPlan memory paid = settlement.getPayoutPlan(onePlan);
        assertEq(paid.contributorPayoutTotal, stepped.contributorPayoutTotal);
        assertEq(paid.payablePayoutCount, stepped.payablePayoutCount);
        assertEq(paid.preparedPayoutCount, stepped.preparedPayoutCount);
        ISettlementModule.Disbursement memory stepPayout = settlement.getDisbursement(stepChild);
        ISettlementModule.Disbursement memory onePayout =
            settlement.getDisbursement(settlement.contributorPayoutOf(onePlan, GARDENER_A).disbursementId);
        assertEq(onePayout.amount, stepPayout.amount);
        assertEq(onePayout.recipient, stepPayout.recipient);
        assertEq(uint8(onePayout.state), uint8(stepPayout.state));
    }

    function testPayCommitments_appliesTheStewardsSplitBeforeFinalizing() public {
        _keep(1, PROVIDER_GARDEN);
        ISettlementModule.CommitmentPayment memory payment = _default(1, GARDENER_A);
        payment.recognitionEntries = _recognitionPair(GARDENER_A, GARDENER_B);
        payment.payouts = new ISettlementModule.ContributorPayoutInput[](2);
        payment.payouts[0] = ISettlementModule.ContributorPayoutInput({ contributor: GARDENER_A, amount: 70 ether });
        payment.payouts[1] = ISettlementModule.ContributorPayoutInput({ contributor: GARDENER_B, amount: 30 ether });
        payment.reasonCID = "ipfs://split";
        _setBatchSizeLimit(2);

        vm.prank(OWNER);
        uint256 planId = _pay(_payments(payment))[0];

        assertEq(settlement.contributorPayoutOf(planId, GARDENER_A).amount, 70 ether);
        assertEq(settlement.contributorPayoutOf(planId, GARDENER_B).amount, 30 ether);
        ISettlementModule.Disbursement memory a =
            settlement.getDisbursement(settlement.contributorPayoutOf(planId, GARDENER_A).disbursementId);
        ISettlementModule.Disbursement memory b =
            settlement.getDisbursement(settlement.contributorPayoutOf(planId, GARDENER_B).disbursementId);
        assertEq(a.amount, 70 ether);
        assertEq(b.amount, 30 ether);
        assertTrue(a.batchId != 0 && a.batchId == b.batchId, "both contributors share one batch");
        assertEq(a.commandMessageId, b.commandMessageId, "one CCIP message");
    }

    function testPayCommitments_refusesASplitForAFinalizedPlan() public {
        _keep(1, PROVIDER_GARDEN);
        vm.startPrank(OWNER);
        uint256 planId = settlement.createCommitmentPayoutPlan(1, _recognition(GARDENER_A), RECOGNITION_HASH);
        settlement.finalizeCommitmentPayoutPlan(planId);
        ISettlementModule.CommitmentPayment memory payment = _default(1, GARDENER_A);
        payment.payouts = new ISettlementModule.ContributorPayoutInput[](1);
        payment.payouts[0] = ISettlementModule.ContributorPayoutInput({ contributor: GARDENER_A, amount: 100 ether });
        vm.expectRevert(abi.encodeWithSelector(ISettlementModule.PayoutPlanFinalized.selector, planId));
        _pay(_payments(payment));
        vm.stopPrank();
    }

    // ---------------------------------------------------------------------
    // Resuming and never sending twice
    // ---------------------------------------------------------------------

    function testPayCommitments_resumesAPlanStartedStepByStep() public {
        _keep(1, PROVIDER_GARDEN);
        vm.startPrank(OWNER);
        uint256 planId = settlement.createCommitmentPayoutPlan(1, _recognition(GARDENER_A), RECOGNITION_HASH);
        settlement.finalizeCommitmentPayoutPlan(planId);
        uint256 childId = settlement.prepareContributorPayout(planId, GARDENER_A);
        uint256 sentBefore = router.nonce();
        // The recognition arguments are ignored once the plan exists.
        ISettlementModule.CommitmentPayment memory payment = _default(1, GARDENER_A);
        payment.recognitionSnapshotHash = keccak256("stale");
        uint256 resumed = _pay(_payments(payment))[0];
        vm.stopPrank();

        assertEq(resumed, planId, "the existing plan is kept");
        assertEq(settlement.contributorPayoutOf(planId, GARDENER_A).disbursementId, childId, "no second payout");
        assertEq(uint8(settlement.getDisbursement(childId).state), uint8(ISettlementModule.DisbursementState.Dispatched));
        assertEq(router.nonce() - sentBefore, 1);
    }

    function testPayCommitments_aSecondCallSendsNothing() public {
        _keep(1, PROVIDER_GARDEN);
        vm.startPrank(OWNER);
        uint256 planId = _pay(_payments(_default(1, GARDENER_A)))[0];
        uint256 childId = settlement.contributorPayoutOf(planId, GARDENER_A).disbursementId;
        bytes32 firstMessage = settlement.getDisbursement(childId).commandMessageId;
        uint256 sentBefore = router.nonce();
        _pay(_payments(_default(1, GARDENER_A)));
        vm.stopPrank();

        assertEq(router.nonce(), sentBefore, "no second CCIP message");
        assertEq(settlement.getDisbursement(childId).commandMessageId, firstMessage);
        assertEq(settlement.getDisbursement(childId).attempt, 0);
    }

    function testPayCommitments_leavesAFailedPayoutForADeliberateRequeue() public {
        _keep(1, PROVIDER_GARDEN);
        vm.prank(OWNER);
        uint256 planId = _pay(_payments(_default(1, GARDENER_A)))[0];
        uint256 childId = settlement.contributorPayoutOf(planId, GARDENER_A).disbursementId;
        ISettlementModule.Disbursement memory dispatched = settlement.getDisbursement(childId);
        router.deliver(
            address(settlement),
            keccak256("failure-ack"),
            1,
            address(0x8000),
            SettlementMessageCodec.encodeAcknowledgment(
                1,
                dispatched.executionKey,
                dispatched.commandMessageId,
                false,
                uint8(ISettlementModule.FailureCode.InvalidRecipient)
            )
        );
        assertEq(uint8(settlement.getDisbursement(childId).state), uint8(ISettlementModule.DisbursementState.Failed));

        uint256 sentBefore = router.nonce();
        vm.prank(OWNER);
        _pay(_payments(_default(1, GARDENER_A)));

        assertEq(router.nonce(), sentBefore, "a verified failure is not re-sent implicitly");
        assertEq(uint8(settlement.getDisbursement(childId).state), uint8(ISettlementModule.DisbursementState.Failed));
    }

    // ---------------------------------------------------------------------
    // Many payouts
    // ---------------------------------------------------------------------

    function testPayCommitments_bulkSendsOneMessageWithinTheBatchLimit() public {
        _keep(1, PROVIDER_GARDEN);
        _keep(2, PROVIDER_GARDEN);
        _keep(3, PROVIDER_GARDEN);
        _setBatchSizeLimit(3);
        uint256 sentBefore = router.nonce();

        vm.prank(OWNER);
        uint256[] memory planIds =
            _pay(_payments(_default(1, GARDENER_A), _default(2, GARDENER_B), _default(3, GARDENER_C)));

        assertEq(router.nonce() - sentBefore, 1, "one CCIP message for three payouts");
        uint256 batchId = _payoutOf(planIds[0], GARDENER_A).batchId;
        assertTrue(batchId != 0);
        assertEq(_payoutOf(planIds[1], GARDENER_B).batchId, batchId);
        assertEq(_payoutOf(planIds[2], GARDENER_C).batchId, batchId);
        assertEq(uint8(settlement.getBatch(batchId).state), uint8(ISettlementModule.DisbursementState.Dispatched));
    }

    function testPayCommitments_bulkSplitsAtTheBatchLimit() public {
        _keep(1, PROVIDER_GARDEN);
        _keep(2, PROVIDER_GARDEN);
        _keep(3, PROVIDER_GARDEN);
        _setBatchSizeLimit(2);
        uint256 sentBefore = router.nonce();

        vm.prank(OWNER);
        uint256[] memory planIds =
            _pay(_payments(_default(1, GARDENER_A), _default(2, GARDENER_B), _default(3, GARDENER_C)));

        assertEq(router.nonce() - sentBefore, 2, "a batch of two and a single");
        assertEq(_payoutOf(planIds[0], GARDENER_A).batchId, _payoutOf(planIds[1], GARDENER_B).batchId);
        assertEq(_payoutOf(planIds[2], GARDENER_C).batchId, 0);
        assertEq(uint8(_payoutOf(planIds[2], GARDENER_C).state), uint8(ISettlementModule.DisbursementState.Dispatched));
    }

    function testPayCommitments_sameGardenerTwiceIsNeverInOneBatch() public {
        _keep(1, PROVIDER_GARDEN);
        _keep(2, PROVIDER_GARDEN);
        _setBatchSizeLimit(4);
        uint256 sentBefore = router.nonce();

        vm.prank(OWNER);
        uint256[] memory planIds = _pay(_payments(_default(1, GARDENER_A), _default(2, GARDENER_A)));

        assertEq(router.nonce() - sentBefore, 2, "one message per payout to the same recipient");
        ISettlementModule.Disbursement memory first = _payoutOf(planIds[0], GARDENER_A);
        ISettlementModule.Disbursement memory second = _payoutOf(planIds[1], GARDENER_A);
        assertTrue(first.commandMessageId != second.commandMessageId);
        assertEq(first.amount + second.amount, 200 ether);
    }

    function testPayCommitments_withoutABatchLimitEachPayoutIsItsOwnMessage() public {
        _keep(1, PROVIDER_GARDEN);
        _keep(2, PROVIDER_GARDEN);
        uint256 sentBefore = router.nonce();

        vm.prank(OWNER);
        uint256[] memory planIds = _pay(_payments(_default(1, GARDENER_A), _default(2, GARDENER_B)));

        assertEq(router.nonce() - sentBefore, 2);
        assertEq(_payoutOf(planIds[0], GARDENER_A).batchId, 0);
        assertEq(_payoutOf(planIds[1], GARDENER_B).batchId, 0);
    }

    function testPayCommitments_payoutsFromDifferentGardensAreNotBatchedTogether() public {
        _keep(1, PROVIDER_GARDEN);
        _keep(2, PROTOCOL_GARDEN);
        hats.setSteward(PROTOCOL_GARDEN, OWNER, true);
        _setBatchSizeLimit(4);
        uint256 sentBefore = router.nonce();

        vm.prank(OWNER);
        uint256[] memory planIds = _pay(_payments(_default(1, GARDENER_A), _default(2, GARDENER_B)));

        assertEq(router.nonce() - sentBefore, 2);
        assertTrue(_payoutOf(planIds[0], GARDENER_A).executorGarden != _payoutOf(planIds[1], GARDENER_B).executorGarden);
    }

    function testPayCommitments_isAllOrNothing() public {
        _keep(1, PROVIDER_GARDEN);
        ICommitmentPoolingModule.Commitment memory open = _individualRequest(PROVIDER_GARDEN, PROVIDER_GARDEN);
        open.state = ICommitmentPoolingModule.CommitmentState.Accepted;
        pooling.setCommitment(2, open);
        _setBatchSizeLimit(4);
        uint256 sentBefore = router.nonce();

        vm.prank(OWNER);
        vm.expectRevert();
        _pay(_payments(_default(1, GARDENER_A), _default(2, GARDENER_B)));

        assertEq(router.nonce(), sentBefore, "nothing sent");
        assertEq(settlement.payoutPlanOfCommitment(1), 0, "no plan left behind");
    }

    // ---------------------------------------------------------------------
    // Guards
    // ---------------------------------------------------------------------

    function testPayCommitments_requiresThePayingGardensSteward() public {
        _keep(1, PROVIDER_GARDEN);
        vm.prank(STRANGER);
        vm.expectRevert(abi.encodeWithSelector(ISettlementModule.NotSettlementSteward.selector, STRANGER, PROVIDER_GARDEN));
        _pay(_payments(_default(1, GARDENER_A)));
    }

    function testPayCommitments_dispatcherAloneCannotPay() public {
        _keep(1, PROVIDER_GARDEN);
        vm.startPrank(OWNER);
        settlement.setPaused(true);
        settlement.setDispatcher(STRANGER);
        settlement.setPaused(false);
        vm.stopPrank();
        vm.prank(STRANGER);
        vm.expectRevert(abi.encodeWithSelector(ISettlementModule.NotSettlementSteward.selector, STRANGER, PROVIDER_GARDEN));
        _pay(_payments(_default(1, GARDENER_A)));
    }

    function testPayCommitments_refusesWhilePaused() public {
        _keep(1, PROVIDER_GARDEN);
        vm.startPrank(OWNER);
        settlement.setPaused(true);
        vm.expectRevert(ISettlementModule.SourceMustBePaused.selector);
        _pay(_payments(_default(1, GARDENER_A)));
        vm.stopPrank();
    }

    function testPayCommitments_refusesWhileGardenerDeliveryIsOff() public {
        _keep(1, PROVIDER_GARDEN);
        vm.startPrank(OWNER);
        settlement.setGardenerDeliveryEnabled(false);
        vm.expectRevert(ISettlementModule.GardenerDeliveryDisabled.selector);
        _pay(_payments(_default(1, GARDENER_A)));
        vm.stopPrank();
    }

    function testPayCommitments_refusesAnEmptyList() public {
        vm.prank(OWNER);
        vm.expectRevert(ISettlementModule.NoCommitmentPayments.selector);
        _pay(new ISettlementModule.CommitmentPayment[](0));
    }

    // ---------------------------------------------------------------------
    // Cost, for the before-and-after record (mock router, Hats and pooling)
    // ---------------------------------------------------------------------

    function testPayCommitments_gasAgainstTheFourSteps() public {
        _keep(1, PROVIDER_GARDEN);
        _keep(2, PROVIDER_GARDEN);

        vm.startPrank(OWNER);
        uint256 start = gasleft();
        uint256 planId = settlement.createCommitmentPayoutPlan(1, _recognition(GARDENER_A), RECOGNITION_HASH);
        uint256 createGas = start - gasleft();
        start = gasleft();
        settlement.finalizeCommitmentPayoutPlan(planId);
        uint256 finalizeGas = start - gasleft();
        start = gasleft();
        uint256 childId = settlement.prepareContributorPayout(planId, GARDENER_A);
        uint256 prepareGas = start - gasleft();
        start = gasleft();
        settlement.dispatchDisbursement(childId);
        uint256 dispatchGas = start - gasleft();
        start = gasleft();
        _pay(_payments(_default(2, GARDENER_A)));
        uint256 oneCallGas = start - gasleft();
        vm.stopPrank();

        uint256 stepsGas = createGas + finalizeGas + prepareGas + dispatchGas;
        emit log_named_uint("four steps, execution gas", stepsGas);
        emit log_named_uint("payCommitments, execution gas", oneCallGas);
        // Execution gas only: each step sent alone also pays the 21,000 intrinsic gas and its own calldata.
        assertLt(oneCallGas, stepsGas, "one call costs less than the four steps");
    }

    // ---------------------------------------------------------------------
    // Fixtures
    // ---------------------------------------------------------------------

    /// @dev Pays, then reads each commitment's plan back; a prank set before this applies to the payment.
    function _pay(ISettlementModule.CommitmentPayment[] memory payments) internal returns (uint256[] memory planIds) {
        settlement.payCommitments(payments);
        planIds = new uint256[](payments.length);
        for (uint256 index; index < payments.length; ++index) {
            planIds[index] = settlement.payoutPlanOfCommitment(payments[index].commitmentId);
        }
    }

    function _keep(uint256 commitmentId, address payer) internal {
        pooling.setCommitment(commitmentId, _individualRequest(payer, payer));
    }

    function _setBatchSizeLimit(uint16 limit) internal {
        vm.startPrank(OWNER);
        settlement.setPaused(true);
        settlement.setBatchSizeLimit(limit);
        settlement.setPaused(false);
        vm.stopPrank();
    }

    function _payoutOf(uint256 planId, address contributor) internal view returns (ISettlementModule.Disbursement memory) {
        return settlement.getDisbursement(settlement.contributorPayoutOf(planId, contributor).disbursementId);
    }

    function _default(
        uint256 commitmentId,
        address contributor
    )
        internal
        pure
        returns (ISettlementModule.CommitmentPayment memory payment)
    {
        payment.commitmentId = commitmentId;
        payment.recognitionEntries = _recognition(contributor);
        payment.recognitionSnapshotHash = RECOGNITION_HASH;
    }

    function _payments(ISettlementModule.CommitmentPayment memory a)
        internal
        pure
        returns (ISettlementModule.CommitmentPayment[] memory payments)
    {
        payments = new ISettlementModule.CommitmentPayment[](1);
        payments[0] = a;
    }

    function _payments(
        ISettlementModule.CommitmentPayment memory a,
        ISettlementModule.CommitmentPayment memory b
    )
        internal
        pure
        returns (ISettlementModule.CommitmentPayment[] memory payments)
    {
        payments = new ISettlementModule.CommitmentPayment[](2);
        payments[0] = a;
        payments[1] = b;
    }

    function _payments(
        ISettlementModule.CommitmentPayment memory a,
        ISettlementModule.CommitmentPayment memory b,
        ISettlementModule.CommitmentPayment memory c
    )
        internal
        pure
        returns (ISettlementModule.CommitmentPayment[] memory payments)
    {
        payments = new ISettlementModule.CommitmentPayment[](3);
        payments[0] = a;
        payments[1] = b;
        payments[2] = c;
    }

    function _recognition(address contributor) internal pure returns (ISettlementModule.RecognitionEntry[] memory entries) {
        entries = new ISettlementModule.RecognitionEntry[](1);
        entries[0] = ISettlementModule.RecognitionEntry({ contributor: contributor, recognitionWeightBps: 10_000 });
    }

    function _recognitionPair(
        address first,
        address second
    )
        internal
        pure
        returns (ISettlementModule.RecognitionEntry[] memory entries)
    {
        entries = new ISettlementModule.RecognitionEntry[](2);
        entries[0] = ISettlementModule.RecognitionEntry({ contributor: first, recognitionWeightBps: 5000 });
        entries[1] = ISettlementModule.RecognitionEntry({ contributor: second, recognitionWeightBps: 5000 });
    }

    function _individualRequest(
        address payer,
        address provider
    )
        internal
        pure
        returns (ICommitmentPoolingModule.Commitment memory commitment)
    {
        commitment = _gardenRequest(payer, provider);
        commitment.claimType = ICommitmentPoolingModule.ClaimType.Individual;
        commitment.counterpartyKind = ICommitmentPoolingModule.ClaimType.Individual;
    }
}
