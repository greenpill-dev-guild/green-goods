// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { IEAS } from "@eas/IEAS.sol";

import { ICommitmentRegistry } from "../../interfaces/ICommitmentRegistry.sol";
import { IHatsModule } from "../../interfaces/IHatsModule.sol";
import { ActionRegistry } from "../../registries/Action.sol";

/// @title CommitmentPoolingCommonLib
/// @notice The shared value-typed context and frozen protocol bounds of the pooling control
///         plane: the `Env` snapshot every deployed behavior-library call receives, and the
///         constants both the module facets and the libraries denominate in.
/// @dev Storage mappings cannot ride in a struct, so they are threaded as explicit storage
///      parameters; everything value-typed (dependency addresses, schema UIDs, scalars) travels
///      in `Env`, built once per call by `CommitmentPoolingBase._env()`.
///      `CommitmentPoolingStorage` aliases the constants so the module ABI (`MAX_CONFIRMERS()`
///      and friends) keeps compiling unchanged. Internal-only: inlined, never deployed.
library CommitmentPoolingCommonLib {
    struct Env {
        IHatsModule hats;
        ICommitmentRegistry registry;
        ActionRegistry actionRegistry;
        address workApprovalResolver;
        IEAS eas;
        bytes32 workSchemaUID;
        bytes32 workApprovalSchemaUID;
        bytes32 legacyAssessmentSchemaUID;
        bytes32 assessmentV3SchemaUID;
        uint256 protocolPoolId;
        address owner;
    }

    // Frozen by the PRD-721 8/16/24/32/40 production-path benchmark on 2026-08-05.
    uint256 internal constant MAX_CONFIRMERS = 40;
    uint256 internal constant MAX_REQUIREMENTS = 40;
    uint256 internal constant MAX_EVIDENCE_CONTRIBUTORS_PER_ATTACHMENT = 40;
    uint256 internal constant MAX_CONTRIBUTORS_PER_COMMITMENT = 40;
    /// @dev Raised from 40 to 500 for 2.1.0 (PRD-1608) so a goal like 120 waste pickups fits one
    ///      commitment. It bounds both the total `requiredCount` at creation and the active links.
    ///      The bound protects `CommitmentPoolingCreditLib.assertWorkDecisionsFresh`, the only
    ///      state-changing loop over a commitment's full list that every commitment passes: when the
    ///      commitment freezes for confirmation (marked ready, by hand or automatically) and on the
    ///      dispute-resolution confirm path, it makes one resolver read and one storage read per
    ///      linked Work, a few million gas at worst on Arbitrum at 500 (`LinkedWorkFreeze500Test`
    ///      measured 4.85M gas cold on 7 Dec 2026, under the 10M per-transaction ceiling those cases
    ///      hold). `syncWorkDecisions` checks only the decisions it is given.
    ///      Unlinking scans the list once to swap-and-pop, and `getLinkedWorkUIDs` returns it whole;
    ///      both stay linear in the same bound.
    uint256 internal constant MAX_LINKED_WORKS_PER_COMMITMENT = 500;
    /// @dev Decisions one `syncWorkDecisions` call may replay. Kept at the PRD-721 frozen 40 when
    ///      the linked-works total moved, so a catch-up transaction keeps its benchmarked size.
    uint256 internal constant MAX_WORK_DECISIONS_PER_SYNC = 40;

    /// @dev Every allocation and recognition vector is denominated in these basis points, and the
    ///      cycle-less preset is the immutable protocol policy for a commitment with no cycle.
    uint256 internal constant TOTAL_ALLOCATION_BPS = 10_000;
    uint16 internal constant CYCLELESS_EQUAL_PARTICIPATION_BPS = 2000;
    uint16 internal constant CYCLELESS_VERIFIED_CONTRIBUTION_BPS = 8000;
}
