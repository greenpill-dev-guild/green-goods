// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { ICLCGiftableToken } from "../../interfaces/ICLCGiftableToken.sol";
import { VoucherServiceCodec as Codec } from "../../libraries/VoucherServiceCodec.sol";
import { VoucherServiceEscrowStorage as Store } from "../../libraries/VoucherServiceEscrowStorage.sol";
import { VoucherRedemptionTransfers as Transfers } from "../../libraries/VoucherRedemptionTransfers.sol";
import { VoucherFinalAllocationLib as FinalAllocation } from "./VoucherFinalAllocationLib.sol";

/// @notice Linked Gnosis escrow behavior: the issuer's standing approval per offer template, the escrow's
///         all-or-nothing deposit and abort-refund actions, and the final allocation's freeze and legs.
/// @dev Runs by delegatecall in the escrow, so `msg.sender`, storage and emitted events are the escrow's.
///      A deposit within a live approval counts as issuer-approved and takes one booking of capacity in the
///      same transaction; only an abort refund gives it back. Capacity and the per-buyer limit count bookings,
///      not voucher units: the template fixes each booking's units.
library VoucherEscrowLib {
    bytes32 private constant TEMPLATE_DOMAIN = keccak256("GREEN_GOODS_VOUCHER_OFFER_TEMPLATE_V1");

    /// @dev Fields that define the service; booking fields (commitment, claim, buyer, deadline) are left out,
    ///      so one approval covers every hub day published with the same terms. Never stored: it is only
    ///      hashed and passed in calldata, so its order follows SetupAuthorization instead of packing.
    // solhint-disable-next-line gas-struct-packing
    struct OfferTemplate {
        uint256 sourceChainId;
        address sourceModule;
        address coreModule;
        address providerGarden;
        address issuer;
        address token;
        uint256 voucherUnits;
        uint256 serviceUnits;
        bytes32 unitLabelHash;
        bytes32 serviceTermsRef;
        bytes32 remedyTermsRef;
        uint8 remedyPolicy;
    }

    error IssuerOnly();
    error WrongVoucherIssuer();
    error InvalidStandingApproval();
    error StandingApprovalUnavailable(bytes32 templateId);
    error SetupAlreadyDecided();
    error NoRetryableAction();

    event VoucherPresented(bytes32 indexed redemptionId, address indexed holder, address indexed token, uint256 units);

    event StandingApprovalSet(
        bytes32 indexed templateId,
        address indexed issuer,
        address indexed token,
        uint64 capacity,
        uint64 perBuyerLimit,
        uint64 expiresAt,
        OfferTemplate template
    );
    event StandingApprovalRevoked(bytes32 indexed templateId, address indexed issuer);
    event StandingApprovalUsed(
        bytes32 indexed templateId, bytes32 indexed setupId, address indexed buyer, uint64 used, uint64 buyerUsed
    );
    event StandingApprovalReturned(
        bytes32 indexed templateId, bytes32 indexed setupId, address indexed buyer, uint64 used, uint64 buyerUsed
    );

    /// @notice Issuer-only. Setting again replaces capacity, limit and expiry and lifts a revocation; bookings
    ///         already counted stay counted, so a capacity below `used` leaves no room.
    function set(
        OfferTemplate calldata t,
        uint64 capacity,
        uint64 perBuyerLimit,
        uint64 expiresAt,
        uint256 sourceChainId,
        address sourceModule
    )
        public
        returns (bytes32 id)
    {
        if (msg.sender != t.issuer) revert IssuerOnly();
        if (
            t.sourceChainId != sourceChainId || t.sourceModule != sourceModule || t.coreModule == address(0)
                || t.providerGarden == address(0) || t.token.code.length == 0 || t.voucherUnits == 0
                || t.voucherUnits == type(uint256).max || t.serviceUnits == 0 || t.unitLabelHash == bytes32(0)
                || t.serviceTermsRef == bytes32(0) || t.remedyTermsRef == bytes32(0)
                || t.remedyPolicy != Codec.MUTUAL_CONSENT || capacity == 0 || perBuyerLimit == 0 || perBuyerLimit > capacity
                || expiresAt <= block.timestamp
        ) revert InvalidStandingApproval();
        _requireIssuer(t.token, t.issuer);
        id = templateId(t);
        Store.StandingApproval storage s = Store.state().standingApprovals[id];
        s.issuer = t.issuer;
        s.capacity = capacity;
        s.perBuyerLimit = perBuyerLimit;
        s.expiresAt = expiresAt;
        s.revoked = false;
        emit StandingApprovalSet(id, t.issuer, t.token, capacity, perBuyerLimit, expiresAt, t);
    }

    /// @notice Issuer-only. Stops new bookings at once; bookings already deposited are unaffected.
    function revoke(bytes32 id) public {
        Store.StandingApproval storage s = Store.state().standingApprovals[id];
        if (s.issuer == address(0) || msg.sender != s.issuer) revert IssuerOnly();
        if (s.revoked) return;
        s.revoked = true;
        emit StandingApprovalRevoked(id, msg.sender);
    }

    /// @notice Whether the setup's deposit would be issuer-approved by a live approval with room left.
    function usable(bytes32 setupId) public view returns (bool) {
        (bool live,) = _live(_authorization(setupId));
        return live;
    }

    /// @notice The setup's pending deposit or abort refund. Exact transfer, custody and capacity change revert
    ///         together, so the escrow's caller can store a failure and retry the same action.
    function executeSetupAction(bytes32 setupId) public {
        Store.State storage st = Store.state();
        Store.Execution storage e = st.executions[setupId];
        Codec.SetupAuthorization memory a = Codec.decodeAuthorization(e.authorization);
        if (e.pendingAction == Codec.SetupAction.Deposit) {
            if (e.result.decision != Codec.SetupDecision.None || e.result.depositedUnits != 0) {
                revert SetupAlreadyDecided();
            }
            Transfers.requireIssuer(a.token, a.issuer);
            if (!e.result.issuerApproved) {
                _consume(st, setupId, a);
                e.result.issuerApproved = true;
            }
            st.liabilities[a.token] += a.voucherUnits;
            Transfers.present(a.token, a.holder, a.voucherUnits);
            e.result.depositedUnits = a.voucherUnits;
            e.result.depositReceiptHash = Codec.depositReceiptHash(a);
            e.result.phase = Codec.SetupPhase.Deposited;
            emit VoucherPresented(setupId, a.holder, a.token, a.voucherUnits);
        } else if (e.pendingAction == Codec.SetupAction.AbortRefund) {
            if (e.result.decision != Codec.SetupDecision.Abort || e.result.setupRefundedUnits != 0) {
                revert SetupAlreadyDecided();
            }
            FinalAllocation.consumeLiability(a.token, e.result.depositedUnits);
            _giveBack(st, setupId, a.buyer);
            e.result.setupRefundedUnits = e.result.depositedUnits;
            e.result.phase = Codec.SetupPhase.Aborted;
            Transfers.release(a.token, a.holder, e.result.depositedUnits);
        } else {
            revert NoRetryableAction();
        }
    }

    /// @notice Linked entry for the final allocation freeze; rules stay in VoucherFinalAllocationLib.
    function freezeFinal(
        bytes32 setupId,
        Codec.FinalAllocation calldata allocation,
        bool paused
    )
        public
        returns (bytes32 decisionId, bool changed)
    {
        Store.Execution storage e = Store.state().executions[setupId];
        return FinalAllocation.freeze(e, Codec.decodeAuthorization(e.authorization), allocation, paused);
    }

    /// @notice Linked entry for one final leg; rules stay in VoucherFinalAllocationLib.
    function executeFinalLeg(bytes32 setupId, Codec.FinalLeg leg) public {
        FinalAllocation.executeLeg(setupId, leg);
    }

    /// @dev Inside the deposit only, before the transfer.
    function _consume(Store.State storage st, bytes32 setupId, Codec.SetupAuthorization memory a) private {
        (bool live, bytes32 id) = _live(a);
        if (!live) revert StandingApprovalUnavailable(id);
        uint64 used = ++st.standingApprovals[id].used;
        uint64 buyerUsed = ++st.standingBuyerUsed[id][a.buyer];
        st.standingUse[setupId] = id;
        emit StandingApprovalUsed(id, setupId, a.buyer, used, buyerUsed);
    }

    /// @dev Inside the abort refund only; a booking approved one at a time has nothing to give back.
    function _giveBack(Store.State storage st, bytes32 setupId, address buyer) private {
        bytes32 id = st.standingUse[setupId];
        if (id == bytes32(0)) return;
        delete st.standingUse[setupId];
        uint64 used = --st.standingApprovals[id].used;
        uint64 buyerUsed = --st.standingBuyerUsed[id][buyer];
        emit StandingApprovalReturned(id, setupId, buyer, used, buyerUsed);
    }

    function templateOf(Codec.SetupAuthorization memory a) internal pure returns (OfferTemplate memory) {
        return OfferTemplate(
            a.sourceChainId,
            a.sourceModule,
            a.coreModule,
            a.providerGarden,
            a.issuer,
            a.token,
            a.voucherUnits,
            a.serviceUnits,
            a.unitLabelHash,
            a.serviceTermsRef,
            a.remedyTermsRef,
            a.remedyPolicy
        );
    }

    function templateId(OfferTemplate memory t) internal pure returns (bytes32) {
        return keccak256(abi.encode(TEMPLATE_DOMAIN, t));
    }

    function _live(Codec.SetupAuthorization memory a) private view returns (bool live, bytes32 id) {
        id = templateId(templateOf(a));
        Store.State storage st = Store.state();
        Store.StandingApproval storage s = st.standingApprovals[id];
        live = s.issuer == a.issuer && !s.revoked && block.timestamp < s.expiresAt && s.used < s.capacity
            && st.standingBuyerUsed[id][a.buyer] < s.perBuyerLimit;
    }

    function _authorization(bytes32 setupId) private view returns (Codec.SetupAuthorization memory) {
        return Codec.decodeAuthorization(Store.state().executions[setupId].authorization);
    }

    function _requireIssuer(address token, address issuer) private view {
        try ICLCGiftableToken(token).owner() returns (address actualOwner) {
            if (actualOwner != issuer) revert WrongVoucherIssuer();
        } catch {
            revert WrongVoucherIssuer();
        }
    }
}
