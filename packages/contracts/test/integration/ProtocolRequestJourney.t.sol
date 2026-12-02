// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import {AttestationRequest, AttestationRequestData, Attestation} from "@eas/IEAS.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {ICommitmentPoolingModule as Pool} from "../../src/interfaces/ICommitmentPoolingModule.sol";
import {ISettlementModule as Settlement} from "../../src/interfaces/ISettlementModule.sol";
import {MockGardenAccessControl} from "../../src/mocks/GardenAccessControl.sol";
import {NotGardenOperator} from "../../src/CommonErrors.sol";
import {WorkResolver} from "../../src/resolvers/Work.sol";
import {WorkApprovalResolver, SelfAttestation} from "../../src/resolvers/WorkApproval.sol";
import {CommitmentPoolingFixture} from "../helpers/CommitmentPoolingFixture.sol";

/// @notice The protocol half of the catalog's service-relay journey, ending at the earned payout preview.
/// @dev Runs on Foundry's ephemeral EVM. MockEAS stores attestations; the test delivers its callbacks
/// to the production resolvers. The same pooling module supplies the settlement module's reads.
contract ProtocolRequestJourneyTest is CommitmentPoolingFixture {
    address internal constant PAYER_SAFE = address(0x1001);
    address internal constant PROVIDER_SAFE = address(0x2001);
    address internal constant REWARD_TOKEN = address(0x3001);
    uint256 internal constant REWARD = 1 ether;
    WorkResolver private workResolver;
    WorkApprovalResolver private reviewResolver;
    Settlement private settlement;
    uint256 private protocolPool;
    uint256 private cycle;

    function setUp() public {
        _setUpProductionFixture();
        _registerActions(1);
        hats.setGardener(ROOT_GARDEN, CREATOR, true);
        hats.setOperator(ROOT_GARDEN, CREATOR, true);
        hats.setOperator(POOL_GARDEN, CLAIMANT, true);
        protocolPool = module.registerPool(ROOT_GARDEN, Pool.PoolType.Protocol);
        module.setProviderOpenCommitmentCap(protocolPool, 1);
        module.setPoolCharter(protocolPool, "protocol-charter");
        module.markPoolReady(protocolPool);
        module.openPool(protocolPool);
        vm.startPrank(CREATOR);
        cycle = module.seedCycle(
            protocolPool, Pool.CycleType.Season, uint64(block.timestamp), uint64(block.timestamp + 7 days), "season"
        );
        module.openCycle(
            cycle, Pool.AllocationBps(5000, 2000, 1000, 1000, 500, 500), Pool.RecognitionPolicy(2000, 8000)
        );
        vm.stopPrank();

        vm.etch(POOL_GARDEN, type(MockGardenAccessControl).runtimeCode);
        MockGardenAccessControl(POOL_GARDEN).setGardener(CLAIMANT, true);
        MockGardenAccessControl(POOL_GARDEN).setOperator(CLAIMANT, true);
        MockGardenAccessControl(POOL_GARDEN).setOperator(CREATOR, true);
        MockGardenAccessControl(POOL_GARDEN).setEvaluator(EVALUATOR, true);
        actions.setGardenToken(address(this));
        actions.setGardenDomainsFromMint(POOL_GARDEN, 1);
        address workImpl = address(new WorkResolver(address(mockEAS), address(actions)));
        workResolver = WorkResolver(
            payable(address(new ERC1967Proxy(workImpl, abi.encodeCall(WorkResolver.initialize, (address(this))))))
        );
        address reviewImpl = address(new WorkApprovalResolver(address(mockEAS), address(actions)));
        reviewResolver = WorkApprovalResolver(
            payable(address(
                    new ERC1967Proxy(reviewImpl, abi.encodeCall(WorkApprovalResolver.initialize, (address(this))))
                ))
        );
        workResolver.setSchemaUID(WORK_SCHEMA_UID);
        reviewResolver.setSchemaUID(WORK_APPROVAL_SCHEMA_UID);
        reviewResolver.setCommitmentModule(address(module));
        module.setPaused(true);
        module.setWorkApprovalResolver(address(reviewResolver));
        module.setPaused(false);

        address impl = deployCode(
            "SettlementModule.sol:SettlementModule", abi.encode(address(0x4001), uint64(42_161), uint64(42_220))
        );
        settlement = Settlement(
            address(
                new ERC1967Proxy(
                    impl,
                    abi.encodeCall(
                        Settlement.initialize,
                        (address(this), address(hats), address(module), ROOT_GARDEN, REWARD_TOKEN)
                    )
                )
            )
        );
        _bind(ROOT_GARDEN, PAYER_SAFE);
        _bind(POOL_GARDEN, PROVIDER_SAFE);
        settlement.setCcipRoute(1, address(0x4002), 500_000, 1, 0);
        settlement.setFeeReserveMinimum(1);
        vm.deal(address(settlement), 1);
        settlement.setPaused(false);
    }

    function _bind(address garden, address safe) private {
        settlement.registerSettlementAccount(
            garden,
            42_220,
            safe,
            [address(1), address(2), address(3)],
            address(4),
            bytes32(uint256(1)),
            bytes32(uint256(2)),
            bytes32(uint256(3))
        );
    }

    function testIntegration_ProtocolRequest_fromGardenClaimThroughEarnedPayoutPreview() public {
        // ADM-139: a single Garden work row in an open protocol cycle.
        Pool.CreateCommitmentParams memory p = _baseParams(keccak256("service-relay"));
        p.poolId = protocolPool;
        p.cycleId = cycle;
        p.direction = Pool.CommitmentDirection.Request;
        p.commitmentType = Pool.CommitmentType.DomainImpact;
        p.claimType = Pool.ClaimType.Garden;
        p.claimMode = Pool.ClaimMode.ApprovalGated;
        p.requirements = new Pool.CommitmentRequirementInput[](1);
        p.requirements[0] = Pool.CommitmentRequirementInput(0, 1);
        p.consideration =
            Pool.DeclaredConsideration(Pool.ConsiderationRail.CeloSettlement, address(0), address(0), REWARD);
        vm.prank(CREATOR);
        uint256 id = module.createCommitment(p);
        assertEq(module.getCommitment(id).cycleId, cycle);
        assertEq(module.getRequirement(id, 0).requiredCount, 1);

        // PWA-047, ADM-040: the garden claims. The authenticated member remains its lead.
        vm.prank(CLAIMANT);
        module.claimCommitment(id, Pool.ClaimType.Garden, POOL_GARDEN);
        Pool.PendingClaim memory pending = module.getPendingClaim(id, POOL_GARDEN);
        assertTrue(pending.active);
        assertEq(pending.requestedBy, CLAIMANT);
        assertEq(pending.claimant, POOL_GARDEN);
        assertEq(uint8(pending.kind), uint8(Pool.ClaimType.Garden));
        assertEq(uint8(module.getCommitment(id).state), uint8(Pool.CommitmentState.Requested));
        vm.prank(CREATOR);
        module.acceptClaim(id, POOL_GARDEN);
        assertFalse(module.getPendingClaim(id, POOL_GARDEN).active);
        Pool.Commitment memory accepted = module.getCommitment(id);
        assertEq(uint8(accepted.state), uint8(Pool.CommitmentState.Accepted));
        assertEq(accepted.leadProvider, CLAIMANT);
        assertEq(accepted.providerGarden, POOL_GARDEN);
        assertEq(accepted.poolId, protocolPool);

        // PWA-048, ADM-041: resolve and link the member's evidence. Only the independent
        // review advances the row. The creator never joins the contributor roster.
        bytes32 work = _submitWork();
        vm.prank(CLAIMANT);
        module.linkWork(id, work, 0, keccak256(abi.encode(id, work)));
        assertEq(module.getRequirement(id, 0).approvedCount, 0);
        assertEq(uint8(module.getCommitment(id).state), uint8(Pool.CommitmentState.Accepted));
        _reviewWork(work);
        assertEq(module.getRequirement(id, 0).approvedCount, 1);
        assertEq(module.getContributor(id, CLAIMANT).approvedWorkCredits, 1);
        assertFalse(module.getContributor(id, CREATOR).active);
        assertEq(uint8(module.getCommitment(id).state), uint8(Pool.CommitmentState.ReadyForConfirmation));

        // ADM-042: the creator confirms the original Request after its Work qualifies.
        vm.prank(CREATOR);
        module.confirmFulfillment(id);
        Pool.Commitment memory fulfilled = module.getCommitment(id);
        assertEq(uint8(fulfilled.state), uint8(Pool.CommitmentState.Fulfilled));
        assertEq(fulfilled.providerGarden, POOL_GARDEN);
        assertEq(fulfilled.poolId, protocolPool);
        assertEq(module.getLinkedWorkUIDs(id).length, 1);
        assertEq(module.getLinkedWorkUIDs(id)[0], work);

        // ADM-043, preview only. Simulate the actual plan builder, read back the beneficiary,
        // then discard the simulation. No disbursement is prepared or dispatched.
        uint256 beforePreview = vm.snapshot();
        vm.prank(CREATOR);
        uint256 planId = settlement.createCommitmentPayoutPlan(id, new Settlement.RecognitionEntry[](0), bytes32(0));
        Settlement.CommitmentPayoutPlan memory plan = settlement.getPayoutPlan(planId);
        assertEq(plan.commitmentId, id);
        assertEq(plan.payerGarden, ROOT_GARDEN);
        assertEq(plan.source, PAYER_SAFE);
        assertEq(uint8(plan.payoutKind), uint8(Settlement.DisbursementKind.GardenBeneficiary));
        assertEq(plan.beneficiaryGarden, POOL_GARDEN);
        assertEq(plan.beneficiaryRecipient, PROVIDER_SAFE);
        assertEq(plan.token, REWARD_TOKEN);
        assertEq(plan.beneficiaryAmount, REWARD);
        assertEq(plan.beneficiaryDisbursementId, 0);
        assertTrue(vm.revertTo(beforePreview));
        assertEq(settlement.payoutPlanOfCommitment(id), 0);
    }

    function _submitWork() private returns (bytes32 uid) {
        string[] memory media = new string[](1);
        media[0] = "ipfs://local-work-evidence";
        vm.prank(CLAIMANT);
        uid = mockEAS.attest(
            AttestationRequest(
                WORK_SCHEMA_UID,
                AttestationRequestData(
                    POOL_GARDEN,
                    0,
                    false,
                    bytes32(0),
                    abi.encode(uint256(0), "Garden work", "", "local-work-record", media),
                    0
                )
            )
        );
        Attestation memory evidence = mockEAS.getAttestation(uid);
        vm.prank(address(mockEAS));
        assertTrue(workResolver.attest(evidence));
    }

    function _reviewWork(bytes32 work) private {
        bytes memory data = abi.encode(uint256(0), work, true, "Evidence reviewed", uint8(2), uint8(1), "");
        vm.prank(CREATOR);
        bytes32 uid = mockEAS.attest(
            AttestationRequest(
                WORK_APPROVAL_SCHEMA_UID, AttestationRequestData(POOL_GARDEN, 0, false, bytes32(0), data, 0)
            )
        );
        Attestation memory decision = mockEAS.getAttestation(uid);
        Attestation memory evaluatorReview = mockEAS.getAttestation(uid);
        evaluatorReview.attester = EVALUATOR;
        vm.expectRevert(NotGardenOperator.selector);
        vm.prank(address(mockEAS));
        reviewResolver.attest(evaluatorReview);
        Attestation memory selfReview = mockEAS.getAttestation(uid);
        selfReview.attester = CLAIMANT;
        vm.expectRevert(SelfAttestation.selector);
        vm.prank(address(mockEAS));
        reviewResolver.attest(selfReview);
        vm.prank(address(mockEAS));
        assertTrue(reviewResolver.attest(decision));
    }
}
