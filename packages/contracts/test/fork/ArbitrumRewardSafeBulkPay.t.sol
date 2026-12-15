// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { Test } from "forge-std/Test.sol";
import { IHatsSignerGateV2, IModuleProxyFactory } from "../../src/interfaces/IHatsSignerGateV2.sol";

interface IBulkPayGate {
    function safe() external view returns (address);
    function claimSigner(uint256 hat) external;
}

interface IBulkPaySafe {
    function getThreshold() external view returns (uint256);
    function nonce() external view returns (uint256);
    function execTransaction(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address payable refundReceiver,
        bytes calldata signatures
    )
        external
        payable
        returns (bool);
}

interface IBulkPayGardenHats {
    function getGardenHatIds(address garden)
        external
        view
        returns (uint256, uint256, uint256, uint256, uint256, uint256, uint256, bool);
}

interface IBulkPayPayer {
    struct Share {
        uint256 promiseChainId;
        address promiseModule;
        uint256 commitmentId;
        address token;
        address recipient;
        uint256 amount;
    }

    function payAll(Share[] calldata shares) external returns (bytes32[] memory);
    function paidBy(bytes32 shareId) external view returns (address);
    function shareIdOf(Share calldata share) external pure returns (bytes32);
}

interface IBulkPayHats {
    function mintHat(uint256 hatId, address wearer) external returns (bool);
}

interface IBulkPayUsdc {
    function masterMinter() external view returns (address);
    function configureMinter(address minter, uint256 minterAllowedAmount) external returns (bool);
    function mint(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
    function approve(address spender, uint256 amount) external returns (bool);
}

/// @dev Foundry's cheatcode that marks an account and its storage cold, so a measured call pays
///      the first-touch costs it pays live.
interface IBulkPayCheats {
    function cool(address target) external;
    function snapshotState() external returns (uint256);
    function revertToState(uint256 snapshotId) external returns (bool);
}

/// @dev One Safe transaction that pays several kept promises' USDC shares, as the Hub builds it
///      from the Pool tab: MultiSendCallOnly 1.4.1 approves the payer for the exact total, then
///      `payAll` pays every share of every listed promise. It runs on Arbitrum One's published
///      Hats, Hats Signer Gate v2, Safe, USDC and RewardPayer binaries, with the one-steward gate
///      (threshold config 0/1/1) the reward Safes are moving to, so every payout needs exactly one
///      steward. A Safe still on 0/1/2 with two seated stewards adds one more pre-approved signature
///      and the gate's check of it, which this file does not measure. The measurements size how many
///      shares the Hub puts in one transaction (`REWARD_SHARES_PER_SAFE_TRANSACTION` in Shared's
///      `reward-pay-bulk`). Stewards and gardeners are fictional; nothing live is sent.
contract ArbitrumRewardSafeBulkPayForkTest is Test {
    address private constant HATS = 0x3bc1A0Ad72417f2d411118085256fC53CBdDd137;
    address private constant HSG_IMPLEMENTATION = 0x148057884AC910Bdd93693F230C5c35a8c47CA3b;
    address private constant MODULE_FACTORY = 0x000000000000aDdB49795b0f9bA5BC298cDda236;
    address private constant CALL_ONLY_MULTISEND = 0x9641d764fc13c8B624c04430C7356C1C7C8102e2;
    address private constant USDC = 0xaf88d065e77c8cC2239327C5EDb3A432268e5831;
    address private constant PAYER = 0xEd1244F2c65f5Ddd052912Dd3F6E52A7f22F2829;
    address private constant HATS_MODULE = 0x5b943088ecdDBF8E4ae387348A88A654aC5F7266;
    address private constant POOLING = 0x6BB5b0fd70b6771B0E955Fef37f8Bd2ce911470a;
    address private constant DEPLOYER = 0xFBAf2A9734eAe75497e1695706CC45ddfA346ad6;
    address private constant TECH_AND_SUN = 0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3;
    /// @dev Its own salt, so it never meets a live gate or the other rehearsals' gates.
    uint256 private constant SALT = uint256(keccak256("GG_GARDEN_REWARD_SAFE_BULK_PAY_REHEARSAL"));
    /// @dev The Hub's cap on shares in one Safe transaction (`REWARD_SHARES_PER_SAFE_TRANSACTION`).
    uint256 private constant SHARES_PER_TRANSACTION = 40;
    /// @dev What one capped payment may use inside the Safe: a passkey's UserOperation adds about
    ///      730k of validation and must stay under the bundler's 16M, with room for Arbitrum's L1 data
    ///      and price swings, as the G$ payouts' 12M passkey budget does.
    uint256 private constant CAPPED_PAYMENT_GAS_CEILING = 6_000_000;
    /// @dev The payment's calldata, well inside the bundler's 90 KB and the G$ payouts' 24 KB budget.
    uint256 private constant CAPPED_PAYMENT_CALLDATA_CEILING = 12_288;

    IBulkPayGate private gate;
    IBulkPaySafe private safe;
    uint256 private stewardHat;
    address private immutable steward = vm.addr(0xA11CE);

    function setUp() public {
        string memory rpc = "https://arb1.arbitrum.io/rpc";
        try vm.envString("ARBITRUM_RPC_URL") returns (string memory configured) {
            rpc = configured;
        } catch { }
        // The public RPC keeps no archive state, so fork at the head unless a block is pinned.
        uint256 forkBlock;
        try vm.envUint("ARBITRUM_FORK_BLOCK") returns (uint256 pinned) {
            forkBlock = pinned;
        } catch { }
        if (forkBlock == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, forkBlock);
        assertEq(block.chainid, 42_161);
        assertGt(PAYER.code.length, 0, "fork from after the payer's deploy block 526958954");
        uint256 ownerHat;
        (ownerHat, stewardHat,,,,,,) = IBulkPayGardenHats(HATS_MODULE).getGardenHatIds(TECH_AND_SUN);
        uint256[] memory signerHats = new uint256[](1);
        signerHats[0] = stewardHat;
        IHatsSignerGateV2.SetupParams memory params = IHatsSignerGateV2.SetupParams({
            ownerHat: ownerHat,
            signerHats: signerHats,
            safe: address(0),
            thresholdConfig: IHatsSignerGateV2.ThresholdConfig(0, 1, 1),
            locked: true,
            claimableFor: true,
            implementation: HSG_IMPLEMENTATION,
            hsgGuard: address(0),
            hsgModules: new address[](0)
        });
        vm.prank(DEPLOYER);
        gate = IBulkPayGate(
            IModuleProxyFactory(MODULE_FACTORY)
                .deployModule(HSG_IMPLEMENTATION, abi.encodeWithSignature("setUp(bytes)", abi.encode(params)), SALT)
        );
        safe = IBulkPaySafe(gate.safe());
        vm.prank(HATS_MODULE);
        IBulkPayHats(HATS).mintHat(stewardHat, steward);
        vm.prank(steward);
        gate.claimSigner(stewardHat);
        assertEq(safe.getThreshold(), 1, "one steward pays");
    }

    function testRewardSafeBulkPay_paysSeveralPromisesInOneTransactionAndLeavesNothingApproved() public {
        // Three kept promises: two pay one gardener each, the third splits between two.
        IBulkPayPayer.Share[] memory shares = new IBulkPayPayer.Share[](4);
        shares[0] = _share(31, address(0x7101), 5e6);
        shares[1] = _share(32, address(0x7102), 5e6);
        shares[2] = _share(33, address(0x7103), 3e6);
        shares[3] = _share(33, address(0x7104), 2e6);
        _fundSafe(15e6);

        vm.prank(steward);
        assertTrue(_exec(_payment(shares)));

        assertEq(IBulkPayUsdc(USDC).balanceOf(address(0x7101)), 5e6);
        assertEq(IBulkPayUsdc(USDC).balanceOf(address(0x7102)), 5e6);
        assertEq(IBulkPayUsdc(USDC).balanceOf(address(0x7103)), 3e6);
        assertEq(IBulkPayUsdc(USDC).balanceOf(address(0x7104)), 2e6);
        assertEq(IBulkPayUsdc(USDC).balanceOf(address(safe)), 0);
        assertEq(IBulkPayUsdc(USDC).allowance(address(safe), PAYER), 0, "nothing is left approved");
        for (uint256 i; i < shares.length; ++i) {
            assertEq(IBulkPayPayer(PAYER).paidBy(IBulkPayPayer(PAYER).shareIdOf(shares[i])), address(safe));
        }
    }

    /// @dev A single promise's payment and a multi-promise one compete for the same shares. Whichever
    ///      runs second finds a share already paid, and the payer's refusal reverts its whole batch
    ///      (GS013, since the Hub sets safeTxGas and gasPrice to 0): no share is paid twice and no
    ///      USDC moves.
    function testRewardSafeBulkPay_aShareAlreadyPaidRevertsTheWholeBatch() public {
        IBulkPayPayer.Share[] memory single = new IBulkPayPayer.Share[](1);
        single[0] = _share(41, address(0x7201), 4e6);
        IBulkPayPayer.Share[] memory bulk = new IBulkPayPayer.Share[](2);
        bulk[0] = single[0];
        bulk[1] = _share(42, address(0x7202), 6e6);
        _fundSafe(14e6);

        vm.prank(steward);
        assertTrue(_exec(_payment(single)));
        uint256 nonce = safe.nonce();

        vm.prank(steward);
        vm.expectRevert(bytes("GS013"));
        _exec(_payment(bulk));
        assertEq(safe.nonce(), nonce);
        assertEq(IBulkPayUsdc(USDC).balanceOf(address(0x7202)), 0);
        assertEq(IBulkPayUsdc(USDC).balanceOf(address(safe)), 10e6);
        assertEq(IBulkPayPayer(PAYER).paidBy(IBulkPayPayer(PAYER).shareIdOf(bulk[1])), address(0));
    }

    /// @dev The worst case for gas: every share pays a gardener who has never held USDC, under a
    ///      promise of its own, with the Safe, the gate, the payer and USDC all cold.
    function testRewardSafeBulkPay_aCappedPaymentFitsAPasskeyUserOperation() public {
        uint256[6] memory counts = [uint256(1), 10, 20, SHARES_PER_TRANSACTION, 60, 80];
        uint256 capped;
        for (uint256 c; c < counts.length; ++c) {
            uint256 snapshot = IBulkPayCheats(address(vm)).snapshotState();
            (uint256 gas, uint256 calldataBytes) = _measure(counts[c]);
            emit log_named_uint(string.concat("shares ", vm.toString(counts[c]), ", execTransaction gas"), gas);
            emit log_named_uint(string.concat("shares ", vm.toString(counts[c]), ", calldata bytes"), calldataBytes);
            if (counts[c] == SHARES_PER_TRANSACTION) {
                capped = gas;
                assertLe(calldataBytes, CAPPED_PAYMENT_CALLDATA_CEILING, "capped payment calldata");
            }
            IBulkPayCheats(address(vm)).revertToState(snapshot);
        }
        assertLe(capped, CAPPED_PAYMENT_GAS_CEILING, "capped payment gas");
    }

    function _measure(uint256 count) private returns (uint256 gas, uint256 calldataBytes) {
        IBulkPayPayer.Share[] memory shares = new IBulkPayPayer.Share[](count);
        uint256 total;
        for (uint256 i; i < count; ++i) {
            shares[i] = _share(1000 + i, address(uint160(0x8000 + i)), 5e6);
            total += 5e6;
        }
        _fundSafe(total);
        bytes memory data = _payment(shares);
        calldataBytes =
        abi.encodeCall(
            IBulkPaySafe.execTransaction,
            (CALL_ONLY_MULTISEND, 0, data, 1, 0, 0, 0, address(0), payable(address(0)), _signature())
        )
        .length;
        IBulkPayCheats(address(vm)).cool(USDC);
        IBulkPayCheats(address(vm)).cool(PAYER);
        IBulkPayCheats(address(vm)).cool(address(safe));
        IBulkPayCheats(address(vm)).cool(address(gate));
        IBulkPayCheats(address(vm)).cool(HATS);
        IBulkPayCheats(address(vm)).cool(CALL_ONLY_MULTISEND);
        uint256 before = gasleft();
        vm.prank(steward);
        assertTrue(_exec(data));
        gas = before - gasleft();
        assertEq(IBulkPayUsdc(USDC).balanceOf(address(safe)), 0);
    }

    function _share(
        uint256 commitmentId,
        address recipient,
        uint256 amount
    )
        private
        pure
        returns (IBulkPayPayer.Share memory)
    {
        return IBulkPayPayer.Share(42_161, POOLING, commitmentId, USDC, recipient, amount);
    }

    /// @dev USDC minted to the Safe through FiatToken's own minter role, as Circle mints it.
    function _fundSafe(uint256 amount) private {
        address minter = address(0x5AFE0002);
        vm.prank(IBulkPayUsdc(USDC).masterMinter());
        IBulkPayUsdc(USDC).configureMinter(minter, amount);
        vm.prank(minter);
        IBulkPayUsdc(USDC).mint(address(safe), amount);
    }

    /// @dev The Hub's payment: MultiSendCallOnly runs approve(payer, total), then payAll(shares).
    function _payment(IBulkPayPayer.Share[] memory shares) private pure returns (bytes memory) {
        uint256 total;
        for (uint256 i; i < shares.length; ++i) {
            total += shares[i].amount;
        }
        bytes memory approve = abi.encodeCall(IBulkPayUsdc.approve, (PAYER, total));
        bytes memory payAll = abi.encodeCall(IBulkPayPayer.payAll, (shares));
        bytes memory packed = abi.encodePacked(
            uint8(0), USDC, uint256(0), approve.length, approve, uint8(0), PAYER, uint256(0), payAll.length, payAll
        );
        return abi.encodeWithSignature("multiSend(bytes)", packed);
    }

    function _exec(bytes memory data) private returns (bool) {
        return safe.execTransaction(CALL_ONLY_MULTISEND, 0, data, 1, 0, 0, 0, address(0), payable(address(0)), _signature());
    }

    /// @dev The running steward's own call stands in for their approval: the owner as r, no s, v of 1.
    function _signature() private view returns (bytes memory) {
        return abi.encodePacked(bytes32(uint256(uint160(steward))), bytes32(0), uint8(1));
    }
}
