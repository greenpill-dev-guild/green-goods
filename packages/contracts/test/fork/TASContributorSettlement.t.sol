// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { Test } from "forge-std/Test.sol";
import { Client } from "@chainlink/contracts-ccip/contracts/libraries/Client.sol";
import { IRouterClient } from "@chainlink/contracts-ccip/contracts/interfaces/IRouterClient.sol";
import { IAny2EVMMessageReceiver } from "@chainlink/contracts-ccip/contracts/interfaces/IAny2EVMMessageReceiver.sol";

import { ISettlementModule as Settlement } from "../../src/interfaces/ISettlementModule.sol";
import { ICeloSettlementExecutor as Executor } from "../../src/interfaces/ICeloSettlementExecutor.sol";
import { IGoodDollarToken } from "../../src/interfaces/IZodiacRoles.sol";
import { SettlementMessageCodec as Codec } from "../../src/libraries/SettlementMessageCodec.sol";
import { CeloSettlementExecutor } from "../../src/modules/CeloSettlementExecutor.sol";

/// @notice Recorded TAS failures on both production chains, after all three negative acknowledgments.
///         Only CCIP transport between the independent forks is relayed by the harness.
contract TASContributorSettlementForkTest is Test {
    Settlement internal constant SOURCE = Settlement(0x15c8F6CF25abA2161cc04719b4C4a93c4146935D);
    CeloSettlementExecutor internal constant EXECUTOR =
        CeloSettlementExecutor(payable(0xB8a7F3c3DfA407c45e05b7B2381233101938a84F));
    address internal constant TAS = 0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3;
    address internal constant STEWARD = 0x2aa64E6d80390F5C017F0313cB908051BE2FD35e;
    uint256 internal constant REWARD = 160_830.533_069_195_621_068_055 ether;
    uint256 internal arbFork;
    uint256 internal celoFork;

    function setUp() public {
        // A pruned RPC can use a later pinned block while all three historical failures still stand.
        uint256 arbBlock = 529_621_866;
        try vm.envUint("TAS_SETTLEMENT_ARBITRUM_FORK_BLOCK") returns (uint256 overrideBlock) {
            arbBlock = overrideBlock;
        } catch { }
        arbFork = vm.createSelectFork(_rpc("ARBITRUM_RPC_URL", "https://arb1.arbitrum.io/rpc"), arbBlock);
        assertEq(block.chainid, 42_161);
        celoFork = vm.createSelectFork(_rpc("CELO_RPC_URL", "https://forno.celo.org"), 84_358_592);
        assertEq(block.chainid, 42_220);
        bytes32 implSlot = bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1);
        assertEq(
            address(uint160(uint256(vm.load(address(EXECUTOR), implSlot)))), 0x3F581Edcec59d617dfb4D934ABF96d4925FDf1ab
        );
    }

    function testFork_allThreeEarnedTASPayoutsSettleExactlyOnceWithoutPayeeApprovals() public {
        CeloSettlementExecutor next = new CeloSettlementExecutor(
            EXECUTOR.CCIP_ROUTER(),
            EXECUTOR.G_DOLLAR_TOKEN(),
            EXECUTOR.LOCAL_CHAIN_SELECTOR(),
            EXECUTOR.SOURCE_EVM_CHAIN_ID()
        );
        vm.startPrank(EXECUTOR.owner());
        EXECUTOR.setPaused(true);
        EXECUTOR.upgradeTo(address(next));
        EXECUTOR.setPaused(false);
        vm.stopPrank();

        _recover(4, 42);
        _recover(5, 41);
        _recover(6, 40);
    }

    function _recover(uint256 id, uint256 commitmentId) private {
        vm.selectFork(arbFork);
        Settlement.Disbursement memory d = SOURCE.getDisbursement(id);
        assertEq(d.commitmentId, commitmentId);
        assertEq(d.executorGarden, TAS);
        assertEq(uint8(d.kind), uint8(Settlement.DisbursementKind.ContributorConsideration));
        assertEq(d.amount, REWARD);
        assertEq(d.recipient, d.contributor);
        assertEq(d.attempt, 0);
        assertEq(uint8(d.state), uint8(Settlement.DisbursementState.Failed));
        assertEq(d.failureCode, uint8(Executor.FailureCode.InvalidRecipient));
        assertTrue(SOURCE.commandRecord(d.executionKey).acknowledged);
        Settlement.CcipRoute memory route = SOURCE.ccipRoute();
        assertEq(route.destinationExecutor, address(EXECUTOR));
        uint64 sourceSelector = SOURCE.SOURCE_CHAIN_SELECTOR();

        vm.selectFork(celoFork);
        IGoodDollarToken token = IGoodDollarToken(EXECUTOR.G_DOLLAR_TOKEN());
        address router = EXECUTOR.CCIP_ROUTER();
        uint256 beforeCredit = token.balanceOf(d.recipient);
        uint256 beforeDebit = token.balanceOf(d.source);
        (uint256 fee, bool senderPays) = token.getFees(REWARD, d.source, d.recipient);
        assertTrue(fee == 0 || senderPays);
        assertFalse(EXECUTOR.approvedPayees(TAS, d.recipient));
        assertEq(EXECUTOR.payeeLimits(TAS, d.recipient), 0);
        // The upgrade preserves the failed execution key. An old delivery still cannot spend.
        _relay(
            router,
            address(EXECUTOR),
            sourceSelector,
            address(SOURCE),
            d.commandMessageId,
            _payload(id, d),
            route.destinationGasLimit
        );
        assertEq(token.balanceOf(d.recipient), beforeCredit);
        assertEq(uint8(EXECUTOR.executionResultOf(d.executionKey).status), uint8(Executor.ResultStatus.Failed));

        vm.selectFork(arbFork);
        vm.startPrank(STEWARD);
        SOURCE.requeue(id);
        bytes32 messageId = SOURCE.dispatchDisbursement(id);
        vm.stopPrank();
        d = SOURCE.getDisbursement(id);
        assertEq(d.commandMessageId, messageId);
        assertEq(d.attempt, 1);
        bytes memory payload = _payload(id, d);
        assertEq(keccak256(payload), SOURCE.commandRecord(d.executionKey).commandPayloadHash);

        vm.selectFork(celoFork);
        bytes memory acknowledgment = Codec.encodeAcknowledgment(1, d.executionKey, messageId, true, 0);
        _expectAcknowledgment(router, sourceSelector, acknowledgment);
        _relay(router, address(EXECUTOR), sourceSelector, address(SOURCE), messageId, payload, route.destinationGasLimit);
        Executor.ExecutionResult memory result = EXECUTOR.executionResultOf(d.executionKey);
        assertEq(uint8(result.status), uint8(Executor.ResultStatus.Success));
        assertTrue(result.acknowledgmentSent);
        assertTrue(result.acknowledgmentMessageId != bytes32(0));
        _relay(router, address(EXECUTOR), sourceSelector, address(SOURCE), messageId, payload, route.destinationGasLimit);
        assertEq(token.balanceOf(d.recipient) - beforeCredit, REWARD);
        assertEq(beforeDebit - token.balanceOf(d.source), REWARD + fee);
        assertFalse(EXECUTOR.approvedPayees(TAS, d.recipient));
        assertEq(EXECUTOR.payeeLimits(TAS, d.recipient), 0);

        vm.selectFork(arbFork);
        for (uint256 delivery; delivery < 2; ++delivery) {
            _relay(
                SOURCE.CCIP_ROUTER(),
                address(SOURCE),
                route.destinationChainSelector,
                address(EXECUTOR),
                result.acknowledgmentMessageId,
                acknowledgment,
                300_000
            );
        }
        Settlement.Disbursement memory confirmed = SOURCE.getDisbursement(id);
        assertEq(uint8(confirmed.state), uint8(Settlement.DisbursementState.Confirmed));
        assertEq(confirmed.acknowledgmentMessageId, result.acknowledgmentMessageId);
        assertEq(SOURCE.getPayoutPlan(d.payoutPlanId).confirmedPayoutCount, 1);
    }

    function _payload(uint256 id, Settlement.Disbursement memory d) private pure returns (bytes memory) {
        address[] memory recipients = new address[](1);
        recipients[0] = d.recipient;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = d.amount;
        return Codec.encodeCommand(1, id, false, d.attempt, d.executorGarden, uint8(d.kind), recipients, amounts);
    }

    function _expectAcknowledgment(address router, uint64 selector, bytes memory data) private {
        Client.EVM2AnyMessage memory message = Client.EVM2AnyMessage({
            receiver: abi.encode(address(SOURCE)),
            data: data,
            tokenAmounts: new Client.EVMTokenAmount[](0),
            feeToken: address(0),
            extraArgs: Client._argsToBytes(Client.EVMExtraArgsV1({ gasLimit: 300_000 }))
        });
        vm.expectCall(router, abi.encodeCall(IRouterClient.ccipSend, (selector, message)));
    }

    function _relay(
        address router,
        address receiver,
        uint64 selector,
        address sender,
        bytes32 id,
        bytes memory data,
        uint256 gasLimit
    )
        private
    {
        Client.Any2EVMMessage memory message = Client.Any2EVMMessage({
            messageId: id,
            sourceChainSelector: selector,
            sender: abi.encode(sender),
            data: data,
            destTokenAmounts: new Client.EVMTokenAmount[](0)
        });
        vm.prank(router);
        IAny2EVMMessageReceiver(receiver).ccipReceive{ gas: gasLimit }(message);
    }

    function _rpc(string memory key, string memory publicRpc) private view returns (string memory) {
        try vm.envString(key) returns (string memory url) {
            if (bytes(url).length != 0) return url;
        } catch { }
        return publicRpc;
    }
}
