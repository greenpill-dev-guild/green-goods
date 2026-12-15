// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { Test } from "forge-std/Test.sol";
import { IHatsSignerGateV2, IModuleProxyFactory, IStewardSafe } from "../../src/interfaces/IHatsSignerGateV2.sol";

interface IRewardSafeGate {
    function safe() external view returns (address);
    function ownerHat() external view returns (uint256);
    function locked() external view returns (bool);
    function claimableFor() external view returns (bool);
    function isValidSignerHat(uint256 hat) external view returns (bool);
    function enabledDelegatecallTargets(address target) external view returns (bool);
    function claimSigner(uint256 hat) external;
    function removeSigner(address signer) external;
}

interface IRewardSafe {
    function getOwners() external view returns (address[] memory);
    function getThreshold() external view returns (uint256);
    function nonce() external view returns (uint256);
    function approveHash(bytes32 hash) external;
    function getTransactionHash(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address refundReceiver,
        uint256 nonce
    )
        external
        view
        returns (bytes32);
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

interface IGardenHats {
    function getGardenHatIds(address garden)
        external
        view
        returns (uint256, uint256, uint256, uint256, uint256, uint256, uint256, bool);
}

interface IRewardPayerLive {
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

interface IStewardHats {
    function mintHat(uint256 hatId, address wearer) external returns (bool);
    function renounceHat(uint256 hatId) external;
    function isWearerOfHat(address wearer, uint256 hatId) external view returns (bool);
}

interface IFiatTokenMinting {
    function masterMinter() external view returns (address);
    function configureMinter(address minter, uint256 minterAllowedAmount) external returns (bool);
    function mint(address to, uint256 amount) external returns (bool);
}

interface IUsdc {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function approve(address spender, uint256 amount) external returns (bool);
}

/// @dev Rehearses a garden's reward Safe on Arbitrum One with the published Hats, Hats Signer Gate
///      v2, Safe and RewardPayer binaries: one factory call creates a locked gate and its Safe for
///      Tech and Sun's real steward hat, and the Safe pays shares through the deployed payer the way
///      the Hub builds the payment (MultiSendCallOnly 1.4.1: approve the exact total, then payAll).
///      Every payment needs exactly one steward, however many hold seats. It also rehearses moving
///      The Dignity Project's USDC from its live Safe, whose gate needs two once two hold seats, to
///      the Safe the release plans for it. Stewards are fictional accounts mocked as wearers of the
///      steward hat; nothing live is sent.
contract ArbitrumRewardSafeForkTest is Test {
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
    /// @dev Where `release reward-safes` predicts Tech and Sun's gate: the factory's CREATE2 over this setup.
    address private constant PLANNED_GATE = 0xcf302D11027445826c04bde5f98D15294e81a63B;
    /// @dev The Dignity Project, and the Safe and gate its stewards move USDC out of (threshold 0/1/2).
    address private constant DIGNITY = 0x9422A799e04D70E23335730f8c61Dc4Cf682f84E;
    address private constant DIGNITY_OLD_SAFE = 0xc7F6896E9459AE0131CD2b32bEbbBaBd2aA65F17;
    address private constant DIGNITY_OLD_GATE = 0x5Eca6A49B5C7829Ea3262Fe468fBB9C0B8676434;
    address private constant DELEGATING_MULTISEND = 0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526;

    IRewardSafeGate private gate;
    IRewardSafe private safe;
    uint256 private ownerHat;
    uint256 private stewardHat;
    address private immutable stewardA = vm.addr(0xA11CE);
    address private immutable stewardB = vm.addr(0xB0B);
    address private constant RECIPIENT_ONE = address(0x7001);
    address private constant RECIPIENT_TWO = address(0x7002);
    /// @dev The scenarios deploy under their own salt, so they keep working once the planned gate is live.
    uint256 private constant REHEARSAL_SALT = uint256(keccak256("GG_GARDEN_REWARD_SAFE_REHEARSAL"));
    bytes private initializer;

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
        (ownerHat, stewardHat,,,,,,) = IGardenHats(HATS_MODULE).getGardenHatIds(TECH_AND_SUN);
        initializer = _initializer(ownerHat, stewardHat);
        vm.prank(DEPLOYER);
        gate = IRewardSafeGate(
            IModuleProxyFactory(MODULE_FACTORY).deployModule(HSG_IMPLEMENTATION, initializer, REHEARSAL_SALT)
        );
        assertEq(address(gate), _create2Gate(REHEARSAL_SALT), "the factory deploys where CREATE2 says");
        safe = IRewardSafe(gate.safe());
    }

    function testArbitrumRewardSafe_thePlannedGateIsWhereTheFactoryPutsTechAndSunsSetup() public {
        uint256 releaseSalt = uint256(keccak256(abi.encode("GG_GARDEN_REWARD_SAFE_V1", uint256(42_161), TECH_AND_SUN)));
        assertEq(_create2Gate(releaseSalt), PLANNED_GATE, "the release plan's predicted gate");
    }

    function testArbitrumRewardSafe_createsALockedHatGatedSafeThatBatchesOnlyThroughCallOnlyMultisend() public {
        address[] memory owners = safe.getOwners();
        assertEq(owners.length, 1);
        assertEq(owners[0], address(gate), "the gate holds the only seat until a steward claims one");
        assertEq(safe.getThreshold(), 1);
        assertTrue(gate.locked());
        assertTrue(gate.claimableFor());
        assertEq(gate.ownerHat(), ownerHat);
        assertTrue(gate.isValidSignerHat(stewardHat));
        assertTrue(gate.enabledDelegatecallTargets(CALL_ONLY_MULTISEND));
        assertFalse(gate.enabledDelegatecallTargets(DELEGATING_MULTISEND));
        assertTrue(IStewardSafe(address(safe)).isOwner(address(gate)));
    }

    function testArbitrumRewardSafe_aLoneStewardPaysEveryShareExactlyAndLeavesNothingApproved() public {
        _wearStewardHat(stewardA);
        vm.prank(stewardA);
        gate.claimSigner(stewardHat);
        assertEq(safe.getOwners()[0], stewardA);
        assertEq(safe.getThreshold(), 1);
        _fundSafe(20e6);

        (bytes memory data, IRewardPayerLive.Share[] memory shares) = _payment(12e6, 8e6);
        vm.prank(stewardA);
        assertTrue(_exec(data, _signatures(stewardA, address(0))));

        assertEq(IUsdc(USDC).balanceOf(RECIPIENT_ONE), 12e6);
        assertEq(IUsdc(USDC).balanceOf(RECIPIENT_TWO), 8e6);
        assertEq(IUsdc(USDC).balanceOf(address(safe)), 0);
        assertEq(IUsdc(USDC).allowance(address(safe), PAYER), 0);
        for (uint256 i; i < shares.length; ++i) {
            assertEq(IRewardPayerLive(PAYER).paidBy(IRewardPayerLive(PAYER).shareIdOf(shares[i])), address(safe));
        }
    }

    /// @dev The Hub sets safeTxGas and gasPrice to 0, so Safe 1.4.1 requires the batch to succeed:
    ///      a payment the Safe can't cover reverts whole (GS013), never confirming as paid.
    function testArbitrumRewardSafe_aBatchThatFailsInsideTheSafeRevertsTheWholePayment() public {
        _seat(stewardA);
        _fundSafe(10e6);
        (bytes memory data, IRewardPayerLive.Share[] memory shares) = _payment(12e6, 8e6);
        uint256 nonce = safe.nonce();
        vm.prank(stewardA);
        vm.expectRevert(bytes("GS013"));
        _exec(data, _signatures(stewardA, address(0)));
        assertEq(safe.nonce(), nonce);
        assertEq(IUsdc(USDC).balanceOf(address(safe)), 10e6);
        for (uint256 i; i < shares.length; ++i) {
            assertEq(IRewardPayerLive(PAYER).paidBy(IRewardPayerLive(PAYER).shareIdOf(shares[i])), address(0));
        }
    }

    function testArbitrumRewardSafe_twoSeatedStewardsEachPayAlone() public {
        _seat(stewardA);
        _seat(stewardB);
        assertEq(safe.getOwners().length, 2);
        assertEq(safe.getThreshold(), 1, "a second seat never raises the threshold");
        _fundSafe(30e6);

        (bytes memory first,) = _payment(12e6, 8e6);
        vm.prank(stewardA);
        assertTrue(_exec(first, _signatures(stewardA, address(0))));
        (bytes memory second,) = _payment(6e6, 4e6);
        vm.prank(stewardB);
        assertTrue(_exec(second, _signatures(stewardB, address(0))));

        assertEq(IUsdc(USDC).balanceOf(RECIPIENT_ONE), 18e6);
        assertEq(IUsdc(USDC).balanceOf(RECIPIENT_TWO), 12e6);
        assertEq(IUsdc(USDC).balanceOf(address(safe)), 0);
    }

    function testArbitrumRewardSafe_aFormerStewardCantPayButTheStewardsLeftStillPayAlone() public {
        _seat(stewardA);
        _seat(stewardB);
        _fundSafe(20e6);
        (bytes memory data,) = _payment(12e6, 8e6);
        _leaveStewardHat(stewardB);

        // The former steward still holds a seat, but their signature no longer counts.
        vm.prank(stewardB);
        vm.expectRevert(abi.encodeWithSignature("InsufficientValidSignatures()"));
        _exec(data, _signatures(stewardB, address(0)));

        // The steward left pays alone before anyone removes the stale seat.
        vm.prank(stewardA);
        assertTrue(_exec(data, _signatures(stewardA, address(0))));
        assertEq(IUsdc(USDC).balanceOf(RECIPIENT_ONE), 12e6);

        // Anyone removes the stale seat, and the threshold stays one.
        vm.prank(address(0xBEEF));
        gate.removeSigner(stewardB);
        assertEq(safe.getOwners().length, 1);
        assertEq(safe.getThreshold(), 1);
    }

    /// @dev The Hub's move: a steward claims a seat on the garden's earlier Safe, then runs one Safe
    ///      call of USDC.transfer(current Safe, whole balance) with their pre-approved signature.
    function testArbitrumRewardSafe_aDignityStewardMovesTheOldSafesUsdcToThePlannedOneSignerSafe() public {
        address[] memory owners = IRewardSafe(DIGNITY_OLD_SAFE).getOwners();
        // Rehearses the state before any steward claimed a seat on the old Safe; once one has, the
        // move has happened or is theirs to finish. The earlier-rule test below still proves the move.
        if (owners.length != 1 || owners[0] != DIGNITY_OLD_GATE) {
            emit log("Dignity's old Safe already has a steward seat: nothing left to rehearse live");
            return;
        }
        (uint256 dignityOwnerHat, uint256 dignityStewardHat,,,,,,) = IGardenHats(HATS_MODULE).getGardenHatIds(DIGNITY);
        IRewardSafeGate oldGate = IRewardSafeGate(DIGNITY_OLD_GATE);
        assertEq(oldGate.safe(), DIGNITY_OLD_SAFE);
        assertTrue(oldGate.isValidSignerHat(dignityStewardHat), "the old gate counts Dignity's steward hat");

        // The release's planned gate and Safe for Dignity, created here unless the broadcast already did.
        bytes memory dignitySetup = _initializer(dignityOwnerHat, dignityStewardHat);
        uint256 releaseSalt = uint256(keccak256(abi.encode("GG_GARDEN_REWARD_SAFE_V1", uint256(42_161), DIGNITY)));
        address plannedGate = _create2(dignitySetup, releaseSalt);
        if (plannedGate.code.length == 0) {
            vm.prank(DEPLOYER);
            IModuleProxyFactory(MODULE_FACTORY).deployModule(HSG_IMPLEMENTATION, dignitySetup, releaseSalt);
        }
        address newSafe = IRewardSafeGate(plannedGate).safe();

        uint256 held = IUsdc(USDC).balanceOf(DIGNITY_OLD_SAFE);
        if (held == 0) {
            _mintUsdc(DIGNITY_OLD_SAFE, 5e6);
            held = 5e6;
        }
        uint256 before = IUsdc(USDC).balanceOf(newSafe);
        address steward = vm.addr(0xD16);
        _wear(dignityStewardHat, steward);
        vm.prank(steward);
        oldGate.claimSigner(dignityStewardHat);
        assertEq(IRewardSafe(DIGNITY_OLD_SAFE).getThreshold(), 1, "one seat signs alone on the old rule too");

        bytes memory transfer = abi.encodeCall(IUsdc.transfer, (newSafe, held));
        vm.prank(steward);
        assertTrue(
            IRewardSafe(DIGNITY_OLD_SAFE)
                .execTransaction(USDC, 0, transfer, 0, 0, 0, 0, address(0), payable(address(0)), _approved(steward))
        );
        assertEq(IUsdc(USDC).balanceOf(DIGNITY_OLD_SAFE), 0);
        assertEq(IUsdc(USDC).balanceOf(newSafe), before + held);
    }

    /// @dev A Safe on the earlier rule (0/1/2) moves its USDC the way the Hub does: one seat signs
    ///      alone; with two seats one steward approves the move's hash and the other runs it.
    function testArbitrumRewardSafe_anEarlierRuleSafeMovesItsUsdcOnOneSeatOrTwoApprovals() public {
        bytes memory earlierRule = _setup(ownerHat, stewardHat, 2);
        uint256 salt = uint256(keccak256("GG_GARDEN_REWARD_SAFE_EARLIER_RULE_REHEARSAL"));
        vm.prank(DEPLOYER);
        IRewardSafeGate oldGate =
            IRewardSafeGate(IModuleProxyFactory(MODULE_FACTORY).deployModule(HSG_IMPLEMENTATION, earlierRule, salt));
        IRewardSafe oldSafe = IRewardSafe(oldGate.safe());

        // One seat: the steward moves the whole balance alone.
        _mintUsdc(address(oldSafe), 7e6);
        _wearStewardHat(stewardA);
        vm.prank(stewardA);
        oldGate.claimSigner(stewardHat);
        assertEq(oldSafe.getThreshold(), 1);
        bytes memory first = abi.encodeCall(IUsdc.transfer, (address(safe), 7e6));
        vm.prank(stewardA);
        assertTrue(
            oldSafe.execTransaction(USDC, 0, first, 0, 0, 0, 0, address(0), payable(address(0)), _approved(stewardA))
        );
        assertEq(IUsdc(USDC).balanceOf(address(safe)), 7e6);

        // Two seats on the earlier rule: one steward approves the hash, the other runs it with both.
        _mintUsdc(address(oldSafe), 5e6);
        _wearStewardHat(stewardB);
        vm.prank(stewardB);
        oldGate.claimSigner(stewardHat);
        assertEq(oldSafe.getThreshold(), 2);
        bytes memory second = abi.encodeCall(IUsdc.transfer, (address(safe), 5e6));
        bytes32 hash = oldSafe.getTransactionHash(USDC, 0, second, 0, 0, 0, 0, address(0), address(0), oldSafe.nonce());
        vm.prank(stewardA);
        oldSafe.approveHash(hash);
        vm.prank(stewardB);
        assertTrue(
            oldSafe.execTransaction(
                USDC, 0, second, 0, 0, 0, 0, address(0), payable(address(0)), _signatures(stewardA, stewardB)
            )
        );
        assertEq(IUsdc(USDC).balanceOf(address(oldSafe)), 0);
        assertEq(IUsdc(USDC).balanceOf(address(safe)), 12e6);
    }

    /// @dev The release's gate setup: locked, claimable for others, ABSOLUTE threshold of one.
    function _initializer(uint256 owner, uint256 steward) private pure returns (bytes memory) {
        return _setup(owner, steward, 1);
    }

    /// @dev A gate setup reaching `target` signatures once that many stewards hold seats.
    function _setup(uint256 owner, uint256 steward, uint120 target) private pure returns (bytes memory) {
        uint256[] memory signerHats = new uint256[](1);
        signerHats[0] = steward;
        IHatsSignerGateV2.SetupParams memory params = IHatsSignerGateV2.SetupParams({
            ownerHat: owner,
            signerHats: signerHats,
            safe: address(0),
            thresholdConfig: IHatsSignerGateV2.ThresholdConfig(0, 1, target),
            locked: true,
            claimableFor: true,
            implementation: HSG_IMPLEMENTATION,
            hsgGuard: address(0),
            hsgModules: new address[](0)
        });
        return abi.encodeWithSignature("setUp(bytes)", abi.encode(params));
    }

    function _create2Gate(uint256 saltNonce) private view returns (address) {
        return _create2(initializer, saltNonce);
    }

    /// @dev The Zodiac factory's CREATE2: its minimal proxy to the gate, salted by the setup and the nonce.
    function _create2(bytes memory setup, uint256 saltNonce) private pure returns (address) {
        bytes32 salt = keccak256(abi.encodePacked(keccak256(setup), saltNonce));
        bytes memory proxy = abi.encodePacked(
            hex"602d8060093d393df3363d3d373d3d3d363d73", HSG_IMPLEMENTATION, hex"5af43d82803e903d91602b57fd5bf3"
        );
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), MODULE_FACTORY, salt, keccak256(proxy))))));
    }

    function _seat(address steward) private {
        _wearStewardHat(steward);
        vm.prank(steward);
        gate.claimSigner(stewardHat);
    }

    function _wearStewardHat(address account) private {
        _wear(stewardHat, account);
    }

    /// @dev HatsModule administers the garden's hat tree, as when the Hub grants the steward role.
    function _wear(uint256 hat, address account) private {
        vm.prank(HATS_MODULE);
        IStewardHats(HATS).mintHat(hat, account);
        assertTrue(IStewardHats(HATS).isWearerOfHat(account, hat), "steward hat minted");
    }

    function _leaveStewardHat(address account) private {
        vm.prank(account);
        IStewardHats(HATS).renounceHat(stewardHat);
        assertFalse(IStewardHats(HATS).isWearerOfHat(account, stewardHat), "steward hat renounced");
    }

    /// @dev USDC minted to the Safe through FiatToken's own minter role, as Circle mints it.
    function _fundSafe(uint256 amount) private {
        _mintUsdc(address(safe), amount);
        assertEq(IUsdc(USDC).balanceOf(address(safe)), amount);
    }

    function _mintUsdc(address to, uint256 amount) private {
        address minter = address(0x5AFE0001);
        vm.prank(IFiatTokenMinting(USDC).masterMinter());
        IFiatTokenMinting(USDC).configureMinter(minter, amount);
        vm.prank(minter);
        IFiatTokenMinting(USDC).mint(to, amount);
    }

    /// @dev The Hub's payment: MultiSendCallOnly runs approve(payer, total), then payAll(shares).
    function _payment(
        uint256 first,
        uint256 second
    )
        private
        pure
        returns (bytes memory data, IRewardPayerLive.Share[] memory shares)
    {
        shares = new IRewardPayerLive.Share[](2);
        shares[0] = IRewardPayerLive.Share(42_161, POOLING, 19, USDC, RECIPIENT_ONE, first);
        shares[1] = IRewardPayerLive.Share(42_161, POOLING, 19, USDC, RECIPIENT_TWO, second);
        bytes memory approve = abi.encodeCall(IUsdc.approve, (PAYER, first + second));
        bytes memory payAll = abi.encodeCall(IRewardPayerLive.payAll, (shares));
        bytes memory packed = abi.encodePacked(
            uint8(0), USDC, uint256(0), approve.length, approve, uint8(0), PAYER, uint256(0), payAll.length, payAll
        );
        data = abi.encodeWithSignature("multiSend(bytes)", packed);
    }

    function _exec(bytes memory data, bytes memory signatures) private returns (bool) {
        return safe.execTransaction(CALL_ONLY_MULTISEND, 0, data, 1, 0, 0, 0, address(0), payable(address(0)), signatures);
    }

    /// @dev Pre-validated signatures in ascending owner order: the owner as r, no s, v of 1.
    function _signatures(address first, address second) private pure returns (bytes memory) {
        if (second == address(0)) return _approved(first);
        return uint160(first) < uint160(second)
            ? bytes.concat(_approved(first), _approved(second))
            : bytes.concat(_approved(second), _approved(first));
    }

    function _approved(address owner) private pure returns (bytes memory) {
        return abi.encodePacked(bytes32(uint256(uint160(owner))), bytes32(0), uint8(1));
    }
}
