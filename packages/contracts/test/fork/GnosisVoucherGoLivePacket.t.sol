// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import { Test } from "forge-std/Test.sol";
import { console2 } from "forge-std/console2.sol";
import { GnosisVoucherAdapter } from "../../src/modules/GnosisVoucherAdapter.sol";
import { GnosisVoucherEscrow } from "../../src/modules/GnosisVoucherEscrow.sol";
import { VoucherEndpoint } from "../../src/modules/VoucherEndpoint.sol";

/// @dev Typed JSON cheatcodes the vendored forge-std `Vm` interface predates; the Forge binary provides them.
interface IGoLiveJsonCheats {
    function parseJsonAddress(string calldata json, string calldata key) external pure returns (address);
    function parseJsonString(string calldata json, string calldata key) external pure returns (string memory);
    function parseJsonBytes(string calldata json, string calldata key) external pure returns (bytes memory);
    function parseJsonBytes32(string calldata json, string calldata key) external pure returns (bytes32);
    function parseJsonUint(string calldata json, string calldata key) external pure returns (uint256);
    function parseJsonBool(string calldata json, string calldata key) external pure returns (bool);
    function keyExistsJson(string calldata json, string calldata key) external view returns (bool);
}

interface IGoLiveSafe {
    function nonce() external view returns (uint256);
    function getThreshold() external view returns (uint256);
    function getOwners() external view returns (address[] memory);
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
        bytes memory signatures
    )
        external
        payable
        returns (bool);
}

interface IGoLiveAccessManager {
    function hasRole(uint64 roleId, address account) external view returns (bool, uint32);
    function getTargetFunctionRole(address target, bytes4 selector) external view returns (uint64);
    function hashOperation(address caller, address target, bytes calldata data) external view returns (bytes32);
    function execute(address target, bytes calldata data) external payable returns (uint32);
}

/// @dev OpenZeppelin 5 AccessManager errors, as the live Green Goods AccessManager raises them.
error AccessManagerNotReady(bytes32 operationId);
error AccessManagerExpired(bytes32 operationId);

interface IGoLiveToken {
    function totalSupply() external view returns (uint256);
    function balanceOf(address) external view returns (uint256);
    function allowance(address, address) external view returns (uint256);
    function owner() external view returns (address);
}

interface IGoLivePool {
    function owner() external view returns (address);
    function isSealed(uint8) external view returns (bool);
    function fees(address) external view returns (uint256);
}

interface IGoLiveIndex {
    function have(address) external view returns (bool);
}

interface IGoLiveLimiter {
    function limitOf(address, address) external view returns (uint256);
}

interface IGoLiveQuoter {
    function priceIndex(address) external view returns (uint256);
}

/// @notice Rehearses the whole PRD-1100 go-live packet on a Gnosis fork, replaying the committed transaction
///         plan exactly: the deployer's six TAS pool factory calls and three endpoint implementation deployments,
///         the TAS Safe's reserve, pool and reward-allowance batches, and the Green Goods Safe's two AccessManager
///         batches that schedule, then pause, upgrade and resume the voucher escrow and reward adapter.
/// @dev Every Safe batch goes through the Safe's real execution path (two owners' approved hashes, the TAS Safe's
///      locked guard, MultiSendCallOnly). The deployer is impersonated at the planned nonces. Implementation code is
///      this build's, linked to this build's libraries, so the readback proves addresses, sequence and state, not
///      production bytecode identity; the production planner checks bytecode at the approved commit. Nothing here is
///      signed or sent on chain.
contract GnosisVoucherGoLivePacketForkTest is Test {
    IGoLiveJsonCheats internal constant JSON = IGoLiveJsonCheats(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 internal constant GNOSIS_BLOCK = 49_663_000;
    string internal constant PLAN = "deployments/tx-plans/100-voucher-golive-packet.json";
    string internal constant MANIFEST = "config/voucher-golive-packet.json";
    bytes32 internal constant IMPLEMENTATION_SLOT = 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;
    bytes32 internal constant SAFE_GUARD_SLOT = 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8;
    uint256 internal constant LINEAR_SLOTS = 320;

    // Boundary order in the committed plan.
    uint256 internal constant TAS_POOL_DEPLOYMENTS = 0;
    uint256 internal constant ENDPOINT_IMPLEMENTATIONS = 1;
    uint256 internal constant TAS_RESERVE_AND_POOL = 2;
    uint256 internal constant TAS_REWARD_ALLOWANCE = 3;
    uint256 internal constant ENDPOINT_UPGRADE_SCHEDULE = 4;
    uint256 internal constant ENDPOINT_UPGRADE_EXECUTE = 5;

    address internal constant GGV = 0xbaF8c6f7c0cA8310Df725D90023C188FA8f1B590;
    address internal constant GG_POOL = 0x6AFc963B583fBB536F05B2D7ae832880662b98A4;
    address internal constant MULTISEND_CALL_ONLY = 0x9641d764fc13c8B624c04430C7356C1C7C8102e2;

    string internal plan;
    string internal manifest;
    address internal deployer;
    address internal tasSafe;
    address internal ggSafe;
    address internal manager;
    address internal tsv;
    address internal router;
    address internal escrow;
    address internal adapter;

    struct EndpointSnapshot {
        address implementation;
        address owner;
        address guardian;
        uint64 remoteChainSelector;
        uint256 remoteChainId;
        address remotePeer;
        bool paused;
        bytes32 linearStorage;
    }

    function setUp() public {
        string memory rpc = "https://rpc.gnosischain.com";
        try vm.envString("GNOSIS_RPC_URL") returns (string memory configured) {
            rpc = configured;
        } catch { }
        vm.createSelectFork(rpc, GNOSIS_BLOCK);
        assertEq(block.chainid, 100, "expected Gnosis");
        plan = vm.readFile(PLAN);
        manifest = vm.readFile(MANIFEST);

        deployer = JSON.parseJsonAddress(manifest, ".endpointUpgrade.deployer");
        tasSafe = JSON.parseJsonAddress(manifest, ".reserve.issuerSafe");
        tsv = JSON.parseJsonAddress(manifest, ".reserve.token");
        ggSafe = JSON.parseJsonAddress(manifest, ".endpointUpgrade.safe");
        manager = JSON.parseJsonAddress(manifest, ".endpointUpgrade.accessManager");
        router = JSON.parseJsonAddress(manifest, ".endpointUpgrade.router");
        escrow = JSON.parseJsonAddress(manifest, ".endpointUpgrade.endpoints[0].proxy");
        adapter = JSON.parseJsonAddress(manifest, ".endpointUpgrade.endpoints[1].proxy");

        _assertBoundaries();
        _assertLivePreconditions();
    }

    /// @notice The whole packet, in order, ending in the readback recorded on PRD-1100.
    function testGoLivePacket_wholePacketKeepsStorageRolesAndPauses() public {
        EndpointSnapshot memory escrowBefore = _endpoint(escrow);
        EndpointSnapshot memory adapterBefore = _endpoint(adapter);
        uint256 ggvLiability = GnosisVoucherEscrow(payable(escrow)).unspentVoucherLiability(GGV);
        uint256 tsvLiability = GnosisVoucherEscrow(payable(escrow)).unspentVoucherLiability(tsv);
        uint256 ggvCustody = IGoLiveToken(GGV).balanceOf(escrow);
        uint256 ggPoolTsv = IGoLiveToken(tsv).balanceOf(GG_POOL);
        bytes32 rolesBefore = _roles();
        bytes32 tasGuard = vm.load(tasSafe, SAFE_GUARD_SLOT);

        _deployTasPool();
        _deployImplementations();
        _executeSafeBoundary(TAS_RESERVE_AND_POOL);
        _executeSafeBoundary(TAS_REWARD_ALLOWANCE);
        _executeSafeBoundary(ENDPOINT_UPGRADE_SCHEDULE);
        vm.warp(block.timestamp + _notBefore());
        _executeSafeBoundary(ENDPOINT_UPGRADE_EXECUTE);

        // Endpoints: new implementations, the same storage, owner, guardian, peer and pause state.
        _assertUpgraded(escrow, escrowBefore, _planned(1));
        _assertUpgraded(adapter, adapterBefore, _planned(2));
        assertEq(GnosisVoucherEscrow(payable(escrow)).unspentVoucherLiability(GGV), ggvLiability, "GGV liability");
        assertEq(GnosisVoucherEscrow(payable(escrow)).unspentVoucherLiability(tsv), tsvLiability, "TSV liability");
        assertEq(IGoLiveToken(GGV).balanceOf(escrow), ggvCustody, "GGV custody");
        assertEq(_roles(), rolesBefore, "AccessManager roles and Safe delays unchanged");

        // TAS reserve and pool.
        address pool = JSON.parseJsonAddress(plan, ".tasPool.pool");
        uint256 mint = vm.parseUint(JSON.parseJsonString(manifest, ".reserve.mint"));
        uint256 supply = vm.parseUint(JSON.parseJsonString(manifest, ".reserve.supplyBeforeMint"));
        uint256 balance = vm.parseUint(JSON.parseJsonString(manifest, ".reserve.balanceBeforeMint"));
        uint256 stock = vm.parseUint(
            JSON.parseJsonString(vm.readFile("config/clc-garden-exchanges.json"), ".local.listings[0].inventory")
        );
        uint256 allowance = vm.parseUint(JSON.parseJsonString(manifest, ".reserve.rewardAllowance"));
        assertEq(IGoLiveToken(tsv).totalSupply(), supply + mint, "TSV supply after the mint");
        assertEq(IGoLiveToken(tsv).balanceOf(tasSafe), balance + mint - stock, "TAS reserve after funding");
        assertEq(IGoLiveToken(tsv).balanceOf(pool), stock, "TAS pool stock");
        assertEq(IGoLiveToken(tsv).allowance(tasSafe, adapter), allowance, "reward allowance");
        assertEq(IGoLiveToken(tsv).allowance(tasSafe, pool), 0, "pool approval spent");
        assertEq(IGoLiveToken(tsv).balanceOf(GG_POOL), ggPoolTsv, "Green Goods pool stock unchanged");
        assertEq(IGoLivePool(pool).owner(), tasSafe, "TAS pool owner");
        assertTrue(IGoLiveIndex(JSON.parseJsonAddress(plan, ".tasPool.index")).have(tsv), "TSV listed");
        assertEq(IGoLiveLimiter(JSON.parseJsonAddress(plan, ".tasPool.limiter")).limitOf(tsv, pool), 20_000_000);
        assertEq(IGoLiveQuoter(JSON.parseJsonAddress(plan, ".tasPool.quoter")).priceIndex(tsv), 1_000_000);
        assertTrue(IGoLivePool(pool).isSealed(31), "pool sealed");

        // Both Safes keep their signing policy.
        assertEq(IGoLiveSafe(tasSafe).getThreshold(), 2, "TAS Safe threshold");
        assertEq(IGoLiveSafe(ggSafe).getThreshold(), 2, "GG Safe threshold");
        assertTrue(tasGuard != bytes32(0), "TAS Safe runs behind its locked guard");
        assertEq(vm.load(tasSafe, SAFE_GUARD_SLOT), tasGuard, "TAS Safe guard unchanged");

        console2.log("readback block", block.number);
        console2.log("escrow implementation", _implementation(escrow));
        console2.log("adapter implementation", _implementation(adapter));
        console2.log("escrow paused", VoucherEndpoint(payable(escrow)).paused());
        console2.log("adapter paused", VoucherEndpoint(payable(adapter)).paused());
        console2.log("TAS pool", pool);
        console2.log("TSV supply", IGoLiveToken(tsv).totalSupply());
        console2.log("TAS reserve", IGoLiveToken(tsv).balanceOf(tasSafe));
        console2.log("reward allowance", IGoLiveToken(tsv).allowance(tasSafe, adapter));
    }

    /// @notice The endpoints refuse an upgrade while they are running, so the execute batch must pause first.
    function testGoLivePacket_upgradeRefusedWithoutThePause() public {
        _deployImplementations();
        _executeSafeBoundary(ENDPOINT_UPGRADE_SCHEDULE);
        vm.warp(block.timestamp + _notBefore());
        _expectSafeBatchRefused(ggSafe, _batch(ENDPOINT_UPGRADE_EXECUTE, 2)); // without both pauses
        // The guard that fired: the scheduled call runs, then the running endpoint refuses the upgrade itself.
        vm.prank(ggSafe);
        IGoLiveAccessManager(manager).execute(escrow, _upgradeCall("scheduleUpgrade", _planned(1)));
        vm.prank(ggSafe);
        vm.expectRevert(VoucherEndpoint.UpgradeNotReady.selector);
        IGoLiveAccessManager(manager).execute(escrow, _upgradeCall("upgradeTo", _planned(1)));
        assertEq(
            _implementation(escrow),
            JSON.parseJsonAddress(manifest, ".endpointUpgrade.endpoints[0].liveImplementation.address")
        );
    }

    /// @notice The Safe's AccessManager delay holds the upgrade for a day, and the schedule lapses after its expiry.
    function testGoLivePacket_upgradeWaitsForTheSafeDelayAndLapses() public {
        _deployImplementations();
        _executeSafeBoundary(ENDPOINT_UPGRADE_SCHEDULE);
        bytes memory execute = _batch(ENDPOINT_UPGRADE_EXECUTE, 0);
        // The pauses are immediate, so the first delayed call is the one the AccessManager holds back.
        bytes memory held = _upgradeCall("scheduleUpgrade", _planned(1));
        bytes32 operation = IGoLiveAccessManager(manager).hashOperation(ggSafe, escrow, held);
        vm.warp(block.timestamp + _notBefore() - 1);
        _expectSafeBatchRefused(ggSafe, execute);
        vm.prank(ggSafe);
        vm.expectRevert(abi.encodeWithSelector(AccessManagerNotReady.selector, operation));
        IGoLiveAccessManager(manager).execute(escrow, held);
        vm.warp(block.timestamp + 1 + JSON.parseJsonUint(manifest, ".endpointUpgrade.scheduleExpirySeconds"));
        _expectSafeBatchRefused(ggSafe, execute);
        vm.prank(ggSafe);
        vm.expectRevert(abi.encodeWithSelector(AccessManagerExpired.selector, operation));
        IGoLiveAccessManager(manager).execute(escrow, held);
        assertEq(
            _implementation(escrow),
            JSON.parseJsonAddress(manifest, ".endpointUpgrade.endpoints[0].liveImplementation.address")
        );
    }

    /// @notice After the packet, any later endpoint upgrade waits the endpoints' own 24 hours.
    function testGoLivePacket_laterUpgradesWaitADay() public {
        _deployImplementations();
        _executeSafeBoundary(ENDPOINT_UPGRADE_SCHEDULE);
        vm.warp(block.timestamp + _notBefore());
        _executeSafeBoundary(ENDPOINT_UPGRADE_EXECUTE);
        address later = address(new GnosisVoucherAdapter(router));
        vm.startPrank(manager);
        VoucherEndpoint(payable(adapter)).pause();
        VoucherEndpoint(payable(adapter)).scheduleUpgrade(later);
        vm.expectRevert(VoucherEndpoint.UpgradeNotReady.selector);
        VoucherEndpoint(payable(adapter)).upgradeTo(later);
        vm.stopPrank();
    }

    function _assertBoundaries() internal {
        string[6] memory ids = [
            "tas-pool-deployments",
            "endpoint-implementations",
            "tas-reserve-and-pool",
            "tas-reward-allowance",
            "endpoint-upgrade-schedule",
            "endpoint-upgrade-execute"
        ];
        for (uint256 i; i < ids.length; ++i) {
            assertEq(JSON.parseJsonString(plan, string.concat(_boundary(i), ".id")), ids[i], "plan boundary order");
        }
        assertFalse(JSON.parseJsonBool(plan, ".liveBroadcast"));
    }

    /// @dev The live state the packet was planned against; a drift here means replanning, not adapting the test.
    function _assertLivePreconditions() internal {
        assertEq(vm.getNonce(deployer), JSON.parseJsonUint(vm.readFile("config/clc-garden-exchanges.json"), ".nonce"));
        for (uint256 i; i < 2; ++i) {
            string memory key = string.concat(".endpointUpgrade.endpoints[", vm.toString(i), "]");
            address proxy = JSON.parseJsonAddress(manifest, string.concat(key, ".proxy"));
            address live = JSON.parseJsonAddress(manifest, string.concat(key, ".liveImplementation.address"));
            assertEq(_implementation(proxy), live, "pinned live implementation");
            assertEq(
                live.codehash, JSON.parseJsonBytes32(manifest, string.concat(key, ".liveImplementation.runtimeCodeHash"))
            );
            assertEq(VoucherEndpoint(payable(proxy)).UPGRADE_DELAY(), 0, "first upgrade runs under the live zero delay");
            assertEq(VoucherEndpoint(payable(proxy)).owner(), manager, "AccessManager owns the endpoint");
            assertEq(VoucherEndpoint(payable(proxy)).CCIP_ROUTER(), router);
            assertFalse(VoucherEndpoint(payable(proxy)).paused(), "endpoint live before the packet");
        }
        (bool admin, uint32 adminDelay) = IGoLiveAccessManager(manager).hasRole(0, ggSafe);
        assertTrue(admin);
        assertEq(adminDelay, JSON.parseJsonUint(manifest, ".endpointUpgrade.safeExecutionDelaySeconds"));
        address transfers = JSON.parseJsonAddress(manifest, ".endpointUpgrade.libraries.VoucherRedemptionTransfers.address");
        assertEq(
            transfers.codehash,
            JSON.parseJsonBytes32(manifest, ".endpointUpgrade.libraries.VoucherRedemptionTransfers.runtimeCodeHash")
        );
        assertEq(IGoLiveToken(tsv).owner(), tasSafe, "TAS Safe issues TSV");
        assertEq(IGoLiveToken(tsv).totalSupply(), vm.parseUint(JSON.parseJsonString(manifest, ".reserve.supplyBeforeMint")));
        assertEq(
            IGoLiveToken(tsv).balanceOf(tasSafe), vm.parseUint(JSON.parseJsonString(manifest, ".reserve.balanceBeforeMint"))
        );
    }

    function _deployTasPool() internal {
        string memory root = string.concat(_boundary(TAS_POOL_DEPLOYMENTS), ".transactions");
        assertEq(JSON.parseJsonAddress(plan, string.concat(_boundary(TAS_POOL_DEPLOYMENTS), ".from")), deployer);
        for (uint256 i; JSON.keyExistsJson(plan, _at(root, i)); ++i) {
            string memory key = _at(root, i);
            uint64 nonce = uint64(JSON.parseJsonUint(plan, string.concat(key, ".nonce")));
            assertEq(vm.getNonce(deployer), nonce, "deployer nonce");
            address creates = JSON.parseJsonAddress(plan, string.concat(key, ".creates"));
            assertEq(creates.code.length, 0, "unused pool address");
            vm.prank(deployer);
            (bool ok,) = JSON.parseJsonAddress(plan, string.concat(key, ".to"))
                .call(JSON.parseJsonBytes(plan, string.concat(key, ".data")));
            assertTrue(ok, "TAS pool deployment");
            assertGt(creates.code.length, 0, "TAS pool component deployed");
            if (vm.getNonce(deployer) == nonce) vm.setNonce(deployer, nonce + 1);
        }
    }

    function _deployImplementations() internal {
        uint64 start = uint64(JSON.parseJsonUint(manifest, ".endpointUpgrade.nonce"));
        if (vm.getNonce(deployer) < start) vm.setNonce(deployer, start);
        assertEq(vm.getNonce(deployer), start, "deployer nonce for the implementations");
        bytes memory library_ = vm.getCode("VoucherEscrowLib.sol:VoucherEscrowLib");
        address escrowLib;
        vm.prank(deployer);
        assembly {
            escrowLib := create(0, add(library_, 0x20), mload(library_))
        }
        assertEq(escrowLib, _planned(0), "planned VoucherEscrowLib address");
        vm.prank(deployer);
        address nextEscrow = address(new GnosisVoucherEscrow(router));
        assertEq(nextEscrow, _planned(1), "planned escrow implementation address");
        vm.prank(deployer);
        address nextAdapter = address(new GnosisVoucherAdapter(router));
        assertEq(nextAdapter, _planned(2), "planned adapter implementation address");
    }

    function _executeSafeBoundary(uint256 boundary) internal {
        address safe = JSON.parseJsonAddress(plan, string.concat(_boundary(boundary), ".safe"));
        assertEq(JSON.parseJsonAddress(plan, string.concat(_boundary(boundary), ".batch")), MULTISEND_CALL_ONLY);
        assertTrue(
            _execSafe(safe, MULTISEND_CALL_ONLY, abi.encodeWithSignature("multiSend(bytes)", _batch(boundary, 0)), 1),
            "Safe batch"
        );
    }

    function _batch(uint256 boundary, uint256 from) internal returns (bytes memory batch) {
        string memory root = string.concat(_boundary(boundary), ".calls");
        for (uint256 i = from; JSON.keyExistsJson(plan, _at(root, i)); ++i) {
            string memory key = _at(root, i);
            assertEq(JSON.parseJsonString(plan, string.concat(key, ".value")), "0");
            bytes memory data = JSON.parseJsonBytes(plan, string.concat(key, ".data"));
            batch = abi.encodePacked(
                batch, uint8(0), JSON.parseJsonAddress(plan, string.concat(key, ".to")), uint256(0), data.length, data
            );
        }
    }

    function _execSafe(address wallet, address to, bytes memory data, uint8 operation) internal returns (bool) {
        bytes memory signatures = _approve(wallet, to, data, operation);
        return
            IGoLiveSafe(wallet)
                .execTransaction(to, 0, data, operation, 0, 0, 0, address(0), payable(address(0)), signatures);
    }

    /// @dev Two owners approve the exact Safe transaction hash; returns their approved-hash signatures.
    function _approve(address wallet, address to, bytes memory data, uint8 operation) internal returns (bytes memory) {
        IGoLiveSafe safe = IGoLiveSafe(wallet);
        bytes32 hash = safe.getTransactionHash(to, 0, data, operation, 0, 0, 0, address(0), address(0), safe.nonce());
        address[] memory owners = safe.getOwners();
        (address a, address b) = owners[0] < owners[1] ? (owners[0], owners[1]) : (owners[1], owners[0]);
        vm.prank(a);
        safe.approveHash(hash);
        vm.prank(b);
        safe.approveHash(hash);
        return abi.encodePacked(
            bytes32(uint256(uint160(a))), bytes32(0), uint8(1), bytes32(uint256(uint160(b))), bytes32(0), uint8(1)
        );
    }

    /// @dev The Safe transaction runs and its batch reverts, so nothing changes. MultiSendCallOnly reverts with
    ///      no data when any call in the batch fails, and the v1.5.0 Safe passes that empty revert up (v1.4.1 would
    ///      say GS013). Each test then proves which guard fired by sending the failing call on its own.
    function _expectSafeBatchRefused(address wallet, bytes memory batch) internal {
        bytes memory data = abi.encodeWithSignature("multiSend(bytes)", batch);
        bytes memory signatures = _approve(wallet, MULTISEND_CALL_ONLY, data, 1);
        uint256 nonce = IGoLiveSafe(wallet).nonce();
        (bool ok, bytes memory reason) = wallet.call(
            abi.encodeCall(
                IGoLiveSafe.execTransaction,
                (MULTISEND_CALL_ONLY, 0, data, 1, 0, 0, 0, address(0), payable(address(0)), signatures)
            )
        );
        assertFalse(ok, "Safe batch refused");
        assertEq(reason.length, 0, "MultiSendCallOnly's empty revert, passed up by the Safe");
        assertEq(IGoLiveSafe(wallet).nonce(), nonce, "refused batch spends no Safe nonce");
    }

    function _upgradeCall(string memory method, address implementation) internal pure returns (bytes memory) {
        return abi.encodeWithSignature(string.concat(method, "(address)"), implementation);
    }

    function _assertUpgraded(address proxy, EndpointSnapshot memory before, address next) internal {
        EndpointSnapshot memory current = _endpoint(proxy);
        assertEq(current.implementation, next, "upgraded implementation");
        assertTrue(current.implementation != before.implementation);
        assertEq(current.owner, before.owner, "owner");
        assertEq(current.guardian, before.guardian, "guardian");
        assertEq(current.remoteChainSelector, before.remoteChainSelector, "remote selector");
        assertEq(current.remoteChainId, before.remoteChainId, "remote chain");
        assertEq(current.remotePeer, before.remotePeer, "remote peer");
        assertEq(current.paused, before.paused, "pause state resumed");
        assertEq(current.linearStorage, before.linearStorage, "linear storage preserved");
        assertEq(VoucherEndpoint(payable(proxy)).UPGRADE_DELAY(), 24 hours, "later upgrades wait a day");
        assertEq(VoucherEndpoint(payable(proxy)).scheduledImplementation(), address(0));
        assertEq(VoucherEndpoint(payable(proxy)).upgradeAvailableAt(), 0);
    }

    function _endpoint(address proxy) internal view returns (EndpointSnapshot memory s) {
        VoucherEndpoint e = VoucherEndpoint(payable(proxy));
        s.implementation = _implementation(proxy);
        s.owner = e.owner();
        s.guardian = e.guardian();
        s.remoteChainSelector = e.remoteChainSelector();
        s.remoteChainId = e.remoteChainId();
        s.remotePeer = e.remotePeer();
        s.paused = e.paused();
        bytes memory words;
        for (uint256 slot; slot < LINEAR_SLOTS; ++slot) {
            words = abi.encodePacked(words, vm.load(proxy, bytes32(slot)));
        }
        s.linearStorage = keccak256(words);
    }

    function _roles() internal view returns (bytes32) {
        bytes4[6] memory selectors = [
            VoucherEndpoint.pause.selector,
            VoucherEndpoint.unpause.selector,
            VoucherEndpoint.scheduleUpgrade.selector,
            VoucherEndpoint.upgradeTo.selector,
            VoucherEndpoint.upgradeToAndCall.selector,
            VoucherEndpoint.cancelUpgrade.selector
        ];
        IGoLiveAccessManager am = IGoLiveAccessManager(manager);
        bytes memory roles;
        for (uint256 i; i < selectors.length; ++i) {
            roles = abi.encodePacked(
                roles, am.getTargetFunctionRole(escrow, selectors[i]), am.getTargetFunctionRole(adapter, selectors[i])
            );
        }
        for (uint64 role; role < 2; ++role) {
            (bool member, uint32 delay) = am.hasRole(role, ggSafe);
            roles = abi.encodePacked(roles, member, delay);
        }
        return keccak256(roles);
    }

    function _planned(uint256 index) internal view returns (address) {
        return JSON.parseJsonAddress(
            plan, string.concat(_boundary(ENDPOINT_IMPLEMENTATIONS), ".deployments[", vm.toString(index), "].address")
        );
    }

    function _notBefore() internal view returns (uint256) {
        return JSON.parseJsonUint(plan, string.concat(_boundary(ENDPOINT_UPGRADE_EXECUTE), ".timing.notBeforeSeconds"));
    }

    function _implementation(address proxy) internal view returns (address) {
        return address(uint160(uint256(vm.load(proxy, IMPLEMENTATION_SLOT))));
    }

    function _boundary(uint256 index) internal pure returns (string memory) {
        return string.concat(".boundaries[", vm.toString(index), "]");
    }

    function _at(string memory root, uint256 index) internal pure returns (string memory) {
        return string.concat(root, "[", vm.toString(index), "]");
    }
}
