// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { IHatsModule } from "../../interfaces/IHatsModule.sol";
import { ISettlementModule } from "../../interfaces/ISettlementModule.sol";
import { SettlementFundingLib } from "./FundingLib.sol";
import { SettlementLifecycleLib } from "./LifecycleLib.sol";
import { SettlementPlanLib } from "./PlanLib.sol";

/// @notice One steward call that carries kept commitments from payout plan to CCIP dispatch.
/// @dev Reached only by the SettlementModule's DELEGATECALL from `payCommitments`, which hands over its storage
///      slots and id counters; a direct CALL hits the compiler's library call protection. Configuration is read
///      back through the module's own getters, so nothing here guesses at its storage layout.
///      The library composes the deployed plan and lifecycle libraries in the order the step-by-step
///      entrypoints take, under the same guards: every call re-checks the payer garden's steward, its
///      settlement account, the pause switch and gardener delivery exactly as it does one step at a time.
///      Resumable by construction: a commitment with a plan keeps it, a finalized plan is not finalized again,
///      a prepared payout returns its existing disbursement, and only disbursements still queued outside a
///      batch are dispatched. A dispatched, confirmed, failed or canceled payout is left alone; a failure goes
///      through `requeue` deliberately, never through this call. The call is atomic.
library SettlementPaymentLib {
    /// @notice The module's storage slots and the ids it will hand out next.
    struct Context {
        uint256 planStateSlot;
        uint256 disbursementsSlot;
        uint256 batchesSlot;
        uint256 accountsSlot;
        uint256 recordsSlot;
        uint256 payloadsSlot;
        uint256 executionKeysSlot;
        uint256 nextDisbursementId;
        uint256 nextBatchId;
    }

    /// @dev What a run carries between steps, built once from the module's getters.
    struct Run {
        Context context;
        SettlementPlanLib.RuntimeConfig plan;
        SettlementPlanLib.PreparationConfig preparation;
        SettlementLifecycleLib.RuntimeConfig lifecycle;
        uint256[] queued;
        uint256 queuedCount;
    }

    /// @return nextDisbursementId The module's next disbursement id after this run.
    /// @return nextBatchId The module's next batch id after this run.
    function payCommitments(
        Context memory context,
        ISettlementModule.CommitmentPayment[] calldata payments
    )
        public
        returns (uint256 nextDisbursementId, uint256 nextBatchId)
    {
        uint256 count = payments.length;
        if (count == 0) revert ISettlementModule.NoCommitmentPayments();
        Run memory run = _run(context, count);
        for (uint256 index; index < count; ++index) {
            uint256 payoutPlanId = _planFor(run, payments[index]);
            _prepare(run, payoutPlanId);
        }
        _dispatchQueued(run);
        return (run.context.nextDisbursementId, run.context.nextBatchId);
    }

    function _run(Context memory context, uint256 count) private view returns (Run memory run) {
        ISettlementModule module = ISettlementModule(address(this));
        run.context = context;
        run.plan = SettlementPlanLib.RuntimeConfig({
            hatsModule: module.hatsModule(),
            poolingModule: module.commitmentPoolingModule(),
            gDollarToken: module.gDollarToken(),
            destinationEvmChainId: module.DESTINATION_EVM_CHAIN_ID()
        });
        run.preparation = SettlementPlanLib.PreparationConfig({
            hatsModule: run.plan.hatsModule,
            poolingModule: run.plan.poolingModule,
            gDollarToken: run.plan.gDollarToken,
            destinationEvmChainId: run.plan.destinationEvmChainId,
            paused: module.paused(),
            gardenerDeliveryEnabled: module.gardenerDeliveryEnabled()
        });
        run.lifecycle = SettlementLifecycleLib.RuntimeConfig({
            router: module.CCIP_ROUTER(),
            sourceChainSelector: module.SOURCE_CHAIN_SELECTOR(),
            destinationEvmChainId: run.plan.destinationEvmChainId,
            feeReserveMinimum: module.feeReserveMinimum(),
            batchSizeLimit: module.batchSizeLimit(),
            protocolGarden: module.protocolGarden(),
            poolingModule: run.plan.poolingModule,
            gDollarToken: run.plan.gDollarToken,
            route: module.ccipRoute()
        });
        // Every plan holds at most MAX_PAYOUT_CONTRIBUTORS rows, or one beneficiary row.
        run.queued = new uint256[](count * SettlementPlanLib.MAX_PAYOUT_CONTRIBUTORS);
    }

    /// @dev Create the plan with the recognition default unless one exists, apply the steward's split when one
    ///      is given, and finalize it unless it is already final.
    function _planFor(
        Run memory run,
        ISettlementModule.CommitmentPayment calldata payment
    )
        private
        returns (uint256 payoutPlanId)
    {
        SettlementPlanLib.State storage plans = _plans(run.context);
        mapping(address => ISettlementModule.SettlementAccount) storage accounts = _accounts(run.context);
        payoutPlanId = plans.payoutPlanOfCommitment[payment.commitmentId];
        if (payoutPlanId == 0) {
            payoutPlanId = SettlementPlanLib.createCommitmentPayoutPlan(
                plans, accounts, run.plan, payment.commitmentId, payment.recognitionEntries, payment.recognitionSnapshotHash
            );
        }
        if (payment.payouts.length != 0) {
            // Refuses a finalized plan by name: a split is never silently dropped.
            SettlementPlanLib.setContributorPayouts(
                plans, accounts, run.plan, payoutPlanId, payment.gardenRetainedAmount, payment.payouts, payment.reasonCID
            );
        }
        if (!plans.payoutPlans[payoutPlanId].finalized) {
            SettlementPlanLib.finalizeCommitmentPayoutPlan(plans, accounts, run.plan, payoutPlanId);
            SettlementFundingLib.closeIfPlanComplete(plans, payoutPlanId);
        }
    }

    /// @dev Prepare every payable payout of a finalized plan and keep the ones still queued outside a batch.
    function _prepare(Run memory run, uint256 payoutPlanId) private {
        SettlementPlanLib.State storage plans = _plans(run.context);
        ISettlementModule.CommitmentPayoutPlan storage plan = plans.payoutPlans[payoutPlanId];
        if (plan.payoutKind == ISettlementModule.DisbursementKind.GardenBeneficiary) {
            (uint256 disbursementId, bool created) = SettlementPlanLib.prepareGardenBeneficiaryPayout(
                plans,
                _disbursements(run.context),
                _accounts(run.context),
                run.preparation,
                run.context.nextDisbursementId,
                payoutPlanId
            );
            if (created) run.context.nextDisbursementId = disbursementId + 1;
            _keepIfQueued(run, disbursementId);
            return;
        }
        address[] storage contributors = plan.contributorOrder;
        uint256 length = contributors.length;
        for (uint256 index; index < length; ++index) {
            address contributor = contributors[index];
            // A row edited to zero is not payable; the module refuses to prepare it.
            if (plans.contributorPayouts[payoutPlanId][contributor].amount == 0) continue;
            (uint256 disbursementId, bool created) = SettlementPlanLib.prepareContributorPayout(
                plans,
                _disbursements(run.context),
                _accounts(run.context),
                run.preparation,
                run.context.nextDisbursementId,
                payoutPlanId,
                contributor
            );
            if (created) run.context.nextDisbursementId = disbursementId + 1;
            _keepIfQueued(run, disbursementId);
        }
    }

    function _keepIfQueued(Run memory run, uint256 disbursementId) private view {
        ISettlementModule.Disbursement storage disbursement = _disbursements(run.context)[disbursementId];
        if (disbursement.state != ISettlementModule.DisbursementState.Queued || disbursement.batchId != 0) return;
        run.queued[run.queuedCount++] = disbursementId;
    }

    /// @dev Send the queued payouts in order, grouping neighbours into one CCIP batch while they share the
    ///      batch's executor garden, source, token, kind and funding route, name a recipient the batch does not
    ///      hold yet, and fit `batchSizeLimit`. A group of one is dispatched alone. With a limit below two every
    ///      payout is its own message, as the step-by-step path sends it.
    function _dispatchQueued(Run memory run) private {
        if (run.queuedCount == 0) return;
        uint256 limit = run.lifecycle.batchSizeLimit < 2 ? 1 : run.lifecycle.batchSizeLimit;
        uint256[] memory group = new uint256[](limit);
        uint256 size;
        for (uint256 index; index < run.queuedCount; ++index) {
            uint256 disbursementId = run.queued[index];
            if (size != 0 && (size == limit || !_joinsGroup(run, group, size, disbursementId))) {
                _sendGroup(run, group, size);
                size = 0;
            }
            group[size++] = disbursementId;
        }
        _sendGroup(run, group, size);
    }

    function _joinsGroup(
        Run memory run,
        uint256[] memory group,
        uint256 size,
        uint256 disbursementId
    )
        private
        view
        returns (bool)
    {
        mapping(uint256 => ISettlementModule.Disbursement) storage disbursements = _disbursements(run.context);
        ISettlementModule.Disbursement storage first = disbursements[group[0]];
        ISettlementModule.Disbursement storage entry = disbursements[disbursementId];
        if (
            entry.executorGarden != first.executorGarden || entry.source != first.source || entry.token != first.token
                || entry.kind != first.kind || entry.fundingRoute != first.fundingRoute
        ) return false;
        for (uint256 index; index < size; ++index) {
            if (disbursements[group[index]].recipient == entry.recipient) return false;
        }
        return true;
    }

    /// @dev The authority the batch entrypoint demands: the executor garden's steward or owner. The dispatcher
    ///      role is not enough here, because this call also creates plans and batches.
    function _sendGroup(Run memory run, uint256[] memory group, uint256 size) private {
        mapping(uint256 => ISettlementModule.Disbursement) storage disbursements = _disbursements(run.context);
        _requireSteward(run.plan.hatsModule, disbursements[group[0]].executorGarden);
        if (size == 1) {
            SettlementLifecycleLib.dispatchDisbursement(
                disbursements,
                _records(run.context),
                _payloads(run.context),
                _executionKeys(run.context),
                _accounts(run.context),
                _plans(run.context),
                run.lifecycle,
                group[0]
            );
            return;
        }
        uint256[] memory disbursementIds = new uint256[](size);
        for (uint256 index; index < size; ++index) {
            disbursementIds[index] = group[index];
        }
        uint256 batchId = SettlementLifecycleLib.createBatch(
            disbursements,
            _batches(run.context),
            _accounts(run.context),
            _plans(run.context),
            run.lifecycle,
            run.context.nextBatchId,
            disbursementIds
        );
        run.context.nextBatchId = batchId + 1;
        SettlementLifecycleLib.dispatchBatch(
            disbursements,
            _batches(run.context),
            _records(run.context),
            _payloads(run.context),
            _executionKeys(run.context),
            _accounts(run.context),
            _plans(run.context),
            run.lifecycle,
            batchId
        );
    }

    function _requireSteward(address hatsModule, address garden) private view {
        if (
            !IHatsModule(hatsModule).isStewardOf(garden, msg.sender)
                && !IHatsModule(hatsModule).isOwnerOf(garden, msg.sender)
        ) revert ISettlementModule.NotSettlementSteward(msg.sender, garden);
    }

    // ---------------------------------------------------------------------
    // The module's storage, from the slots it handed over
    // ---------------------------------------------------------------------

    function _plans(Context memory context) private pure returns (SettlementPlanLib.State storage plans) {
        uint256 slot = context.planStateSlot;
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") { plans.slot := slot }
    }

    function _disbursements(Context memory context)
        private
        pure
        returns (mapping(uint256 => ISettlementModule.Disbursement) storage disbursements)
    {
        uint256 slot = context.disbursementsSlot;
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") { disbursements.slot := slot }
    }

    function _batches(Context memory context)
        private
        pure
        returns (mapping(uint256 => ISettlementModule.Batch) storage batches)
    {
        uint256 slot = context.batchesSlot;
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") { batches.slot := slot }
    }

    function _accounts(Context memory context)
        private
        pure
        returns (mapping(address => ISettlementModule.SettlementAccount) storage accounts)
    {
        uint256 slot = context.accountsSlot;
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") { accounts.slot := slot }
    }

    function _records(Context memory context)
        private
        pure
        returns (mapping(bytes32 => ISettlementModule.CommandRecord) storage records)
    {
        uint256 slot = context.recordsSlot;
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") { records.slot := slot }
    }

    function _payloads(Context memory context) private pure returns (mapping(bytes32 => bytes) storage payloads) {
        uint256 slot = context.payloadsSlot;
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") { payloads.slot := slot }
    }

    function _executionKeys(Context memory context)
        private
        pure
        returns (mapping(bytes32 => bytes32) storage executionKeys)
    {
        uint256 slot = context.executionKeysSlot;
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") { executionKeys.slot := slot }
    }
}
