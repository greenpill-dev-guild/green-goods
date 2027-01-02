// SPDX-License-Identifier: UNLICENSED
pragma solidity >=0.8.25;

import { Test } from "forge-std/Test.sol";
import { ERC1967Proxy } from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

import { GardenToken } from "../../src/tokens/Garden.sol";
import { GardenAccount } from "../../src/accounts/Garden.sol";
import { ActionRegistry } from "../../src/registries/Action.sol";
import { MockERC20 } from "../../src/mocks/ERC20.sol";
import { MockNonERC20 } from "../../src/mocks/NonERC20.sol";
import { MockHatsModule } from "../helpers/MockHatsModule.sol";
import { ERC6551Helper } from "../helpers/ERC6551Helper.sol";
import { IGardensModule } from "../../src/interfaces/IGardensModule.sol";
import { IGreenGoodsENS } from "../../src/interfaces/IGreenGoodsENS.sol";

/// @title RevertingENSModule
/// @notice Mock ENS module that always reverts on registerGarden
/// @dev Used to test the try-catch at GardenToken.sol:376-380
contract RevertingENSModule is IGreenGoodsENS {
    function registerGarden(string calldata, address) external payable override {
        revert("RevertingENSModule: registerGarden failed");
    }

    function claimName(string calldata) external payable override { }
    function claimNameSponsored(string calldata) external override { }
    function releaseName() external payable override { }
    function releaseNameSponsored() external override { }

    function available(string calldata) external pure override returns (bool) {
        return true;
    }

    function getRegistrationFee(string calldata, address, NameType) external pure override returns (uint256) {
        return 0;
    }
}

/// @title AcceptingENSModule
/// @notice Mock ENS module that accepts registration and records the forwarded ETH
contract AcceptingENSModule is IGreenGoodsENS {
    uint256 public totalValueReceived;

    function registerGarden(string calldata, address) external payable override {
        totalValueReceived += msg.value;
    }

    function claimName(string calldata) external payable override { }
    function claimNameSponsored(string calldata) external override { }
    function releaseName() external payable override { }
    function releaseNameSponsored() external override { }

    function available(string calldata) external pure override returns (bool) {
        return true;
    }

    function getRegistrationFee(string calldata, address, NameType) external pure override returns (uint256) {
        return 0;
    }
}

/// @title ScriptedENSModule
/// @notice Mock ENS module that fails registration for chosen slugs and records forwarded ETH per slug
contract ScriptedENSModule is IGreenGoodsENS {
    mapping(bytes32 slugHash => bool fails) private _fails;
    mapping(bytes32 slugHash => uint256 value) private _valueBySlug;
    uint256 public totalValueReceived;
    uint256 public registrations;

    function setFails(string calldata slug) external {
        _fails[keccak256(bytes(slug))] = true;
    }

    function valueBySlug(string calldata slug) external view returns (uint256) {
        return _valueBySlug[keccak256(bytes(slug))];
    }

    function registerGarden(string calldata slug, address) external payable override {
        bytes32 slugHash = keccak256(bytes(slug));
        if (_fails[slugHash]) revert("ScriptedENSModule: registerGarden failed");
        _valueBySlug[slugHash] += msg.value;
        totalValueReceived += msg.value;
        registrations++;
    }

    function claimName(string calldata) external payable override { }
    function claimNameSponsored(string calldata) external override { }
    function releaseName() external payable override { }
    function releaseNameSponsored() external override { }

    function available(string calldata) external pure override returns (bool) {
        return true;
    }

    function getRegistrationFee(string calldata, address, NameType) external pure override returns (uint256) {
        return 0;
    }
}

contract MockCommitmentPoolingMintModule {
    bool public shouldRevert;
    uint256 public callCount;
    address public lastGarden;

    function setShouldRevert(bool value) external {
        shouldRevert = value;
    }

    function onGardenMinted(address garden) external returns (uint256 poolId) {
        if (shouldRevert) revert("pooling unavailable");
        callCount += 1;
        lastGarden = garden;
        return callCount;
    }
}

contract GardenTokenTest is Test, ERC6551Helper {
    GardenToken private gardenToken;
    address private multisig = address(0x123);
    address private gardenAccountImplementation = address(
        new GardenAccount(
            address(0x001), // erc4337EntryPoint
            address(0x002), // multicallForwarder
            address(0x003), // erc6551Registry
            address(0x004), // guardian
            address(0x2001), // workApprovalResolver
            address(0x2002) // assessmentResolver
        )
    );
    MockERC20 private mockToken;
    MockNonERC20 private mockNonERC20;
    MockHatsModule private mockHatsModule;

    // Events (mirrored from GardenToken for vm.expectEmit)
    event HatsModuleUpdated(address indexed oldModule, address indexed newModule);
    event KarmaGAPModuleUpdated(address indexed oldModule, address indexed newModule);
    event OctantModuleUpdated(address indexed oldModule, address indexed newModule);
    event ENSRegistrationRefundQueued(address indexed minter, uint256 amount);
    event ENSRegistrationRefundClaimed(address indexed minter, uint256 amount);
    event CommitmentPoolingModuleUpdated(address indexed oldModule, address indexed newModule);
    event GardenMinted(
        uint256 indexed tokenId,
        address indexed account,
        string name,
        string description,
        string location,
        string bannerImage,
        bool openJoining
    );

    function setUp() public {
        _deployERC6551Registry();

        GardenToken implementation = new GardenToken(gardenAccountImplementation);
        bytes memory initData = abi.encodeWithSelector(GardenToken.initialize.selector, multisig, address(0));
        ERC1967Proxy proxy = new ERC1967Proxy(address(implementation), initData);
        gardenToken = GardenToken(address(proxy));

        mockToken = new MockERC20();
        mockNonERC20 = new MockNonERC20();
        mockHatsModule = new MockHatsModule();
    }

    function _setHatsModule() internal {
        vm.prank(multisig);
        gardenToken.setHatsModule(address(mockHatsModule));
    }

    function _setCommunityToken() internal {
        vm.prank(multisig);
        gardenToken.setCommunityToken(address(mockToken));
    }

    function _defaultConfig() internal pure returns (GardenToken.GardenConfig memory) {
        return GardenToken.GardenConfig({
            name: "Test Garden",
            slug: "",
            description: "Description",
            location: "Location",
            bannerImage: "Banner",
            metadata: "",
            openJoining: false,
            weightScheme: IGardensModule.WeightScheme.Linear,
            domainMask: 0,
            gardeners: new address[](0),
            stewards: new address[](0)
        });
    }

    function testInitialize() public {
        assertEq(gardenToken.owner(), multisig, "Owner should be the multisig address");
    }

    function testSetCommitmentPoolingModuleEmitsEvent() public {
        address module = address(0x721);
        vm.expectEmit(true, true, false, false);
        emit CommitmentPoolingModuleUpdated(address(0), module);

        vm.prank(multisig);
        gardenToken.setCommitmentPoolingModule(module);
        assertEq(address(gardenToken.commitmentPoolingModule()), module);
    }

    function testMintGardenCallsCommitmentPoolingWithoutBlockingMint() public {
        _setHatsModule();
        _setCommunityToken();
        MockCommitmentPoolingMintModule module = new MockCommitmentPoolingMintModule();
        vm.prank(multisig);
        gardenToken.setCommitmentPoolingModule(address(module));

        vm.prank(multisig);
        address gardenAccount = gardenToken.mintGarden(_defaultConfig());
        assertEq(module.callCount(), 1);
        assertEq(module.lastGarden(), gardenAccount);

        module.setShouldRevert(true);
        vm.prank(multisig);
        address secondGarden = gardenToken.mintGarden(_defaultConfig());
        assertTrue(secondGarden != address(0));
        assertEq(module.callCount(), 1);
    }

    function testSetCommunityToken_RevertsWithZeroAddress() public {
        vm.prank(multisig);
        vm.expectRevert(GardenToken.InvalidCommunityToken.selector);
        gardenToken.setCommunityToken(address(0));
    }

    function testSetCommunityToken_RevertsWithEOA() public {
        address eoa = address(0x999);

        vm.prank(multisig);
        vm.expectRevert(GardenToken.CommunityTokenNotContract.selector);
        gardenToken.setCommunityToken(eoa);
    }

    function testSetCommunityToken_RevertsWithNonERC20Contract() public {
        vm.prank(multisig);
        vm.expectRevert(GardenToken.InvalidERC20Token.selector);
        gardenToken.setCommunityToken(address(mockNonERC20));
    }

    function testMintGarden_RevertsWhenCommunityTokenNotConfigured() public {
        _setHatsModule();

        vm.prank(multisig);
        vm.expectRevert(GardenToken.CommunityTokenNotConfigured.selector);
        gardenToken.mintGarden(_defaultConfig());
    }

    function testMintGarden_RevertsWhenHatsModuleNotSet() public {
        _setCommunityToken();

        vm.prank(multisig);
        vm.expectRevert(GardenToken.HatsModuleNotSet.selector);
        gardenToken.mintGarden(_defaultConfig());
    }

    function testMintGarden_SucceedsWithValidERC20AndHatsModuleSet() public {
        _setHatsModule();
        _setCommunityToken();

        vm.prank(multisig);
        address gardenAccount = gardenToken.mintGarden(_defaultConfig());

        assertTrue(gardenAccount != address(0), "Garden account should be created");
        assertEq(gardenToken.ownerOf(0), multisig, "Token should be minted to multisig");
    }

    function testOnlyOwnerOrAllowlistCanMint() public {
        address notAuthorized = address(0x999);

        vm.prank(notAuthorized);
        vm.expectRevert(GardenToken.DeploymentNotConfigured.selector);
        gardenToken.mintGarden(_defaultConfig());
    }

    function testBatchMintGardensRevertsWithEmptyArray() public {
        GardenToken.GardenConfig[] memory configs = new GardenToken.GardenConfig[](0);

        vm.prank(multisig);
        vm.expectRevert(GardenToken.InvalidBatchSize.selector);
        gardenToken.batchMintGardens(configs);
    }

    function testBatchMintGardensRevertsWithTooManyGardens() public {
        GardenToken.GardenConfig[] memory configs = new GardenToken.GardenConfig[](11);

        vm.prank(multisig);
        vm.expectRevert(GardenToken.InvalidBatchSize.selector);
        gardenToken.batchMintGardens(configs);
    }

    function testBatchMintGardens_RevertsWhenCommunityTokenNotConfigured() public {
        _setHatsModule();

        GardenToken.GardenConfig[] memory configs = new GardenToken.GardenConfig[](2);
        configs[0] = _defaultConfig();
        configs[1] = _defaultConfig();

        vm.prank(multisig);
        vm.expectRevert(GardenToken.CommunityTokenNotConfigured.selector);
        gardenToken.batchMintGardens(configs);
    }

    function testBatchMintGardens_RevertsWhenHatsModuleNotSet() public {
        _setCommunityToken();

        GardenToken.GardenConfig[] memory configs = new GardenToken.GardenConfig[](1);
        configs[0] = _defaultConfig();

        vm.prank(multisig);
        vm.expectRevert(GardenToken.HatsModuleNotSet.selector);
        gardenToken.batchMintGardens(configs);
    }

    function testBatchMintGardens_SucceedsWithValidTokensAndHatsModuleSet() public {
        _setHatsModule();
        _setCommunityToken();

        GardenToken.GardenConfig[] memory configs = new GardenToken.GardenConfig[](2);
        configs[0] = _defaultConfig();
        configs[1] = GardenToken.GardenConfig({
            name: "Garden 2",
            slug: "",
            description: "Description 2",
            location: "Location 2",
            bannerImage: "Banner 2",
            metadata: "",
            openJoining: true,
            weightScheme: IGardensModule.WeightScheme.Linear,
            domainMask: 0,
            gardeners: new address[](0),
            stewards: new address[](0)
        });

        vm.prank(multisig);
        address[] memory gardenAccounts = gardenToken.batchMintGardens(configs);

        assertEq(gardenAccounts.length, 2, "Should create 2 gardens");
        assertTrue(gardenAccounts[0] != address(0), "First garden should be created");
        assertTrue(gardenAccounts[1] != address(0), "Second garden should be created");
        assertEq(gardenToken.ownerOf(0), multisig, "First token should be minted");
        assertEq(gardenToken.ownerOf(1), multisig, "Second token should be minted");
    }

    // =========================================================================
    // Event Emission Tests
    // =========================================================================

    function test_setHatsModule_emitsEvent() public {
        vm.expectEmit(true, true, false, false);
        emit HatsModuleUpdated(address(0), address(mockHatsModule));

        vm.prank(multisig);
        gardenToken.setHatsModule(address(mockHatsModule));
    }

    function test_setKarmaGAPModule_emitsEvent() public {
        address module = address(0xCAFE);

        vm.expectEmit(true, true, false, false);
        emit KarmaGAPModuleUpdated(address(0), module);

        vm.prank(multisig);
        gardenToken.setKarmaGAPModule(module);
    }

    function test_setOctantModule_emitsEvent() public {
        address module = address(0xBEEF);

        vm.expectEmit(true, true, false, false);
        emit OctantModuleUpdated(address(0), module);

        vm.prank(multisig);
        gardenToken.setOctantModule(module);
    }

    function test_mintGarden_emitsGardenMintedEvent() public {
        _setHatsModule();
        _setCommunityToken();

        // We can't predict the exact garden account address, so check topic matching only
        vm.expectEmit(true, false, false, false);
        emit GardenMinted(0, address(0), "Test Garden", "Description", "Location", "Banner", false);

        vm.prank(multisig);
        gardenToken.mintGarden(_defaultConfig());
    }

    // =========================================================================
    // Setter Access Control Tests
    // =========================================================================

    function test_setKarmaGAPModule_onlyOwner() public {
        vm.prank(address(0x999));
        vm.expectRevert("Ownable: caller is not the owner");
        gardenToken.setKarmaGAPModule(address(0xCAFE));
    }

    function test_setOctantModule_onlyOwner() public {
        vm.prank(address(0x999));
        vm.expectRevert("Ownable: caller is not the owner");
        gardenToken.setOctantModule(address(0xBEEF));
    }

    function test_setDeployment_onlyOwner() public {
        vm.prank(address(0x999));
        vm.expectRevert("Ownable: caller is not the owner");
        gardenToken.setDeployment(address(0xDEAD));
    }

    // =========================================================================
    // Double Initialization Test
    // =========================================================================

    function test_initialize_revertsOnDoubleInit() public {
        vm.expectRevert("Initializable: contract is already initialized");
        gardenToken.initialize(address(0x999), address(0));
    }

    // =========================================================================
    // UUPS Upgrade Tests
    // =========================================================================

    function test_authorizeUpgrade_ownerCanUpgrade() public {
        GardenToken newImpl = new GardenToken(gardenAccountImplementation);

        vm.prank(multisig);
        gardenToken.upgradeTo(address(newImpl));
    }

    function test_authorizeUpgrade_nonOwnerCannotUpgrade() public {
        GardenToken newImpl = new GardenToken(gardenAccountImplementation);

        vm.prank(address(0x999));
        vm.expectRevert("Ownable: caller is not the owner");
        gardenToken.upgradeTo(address(newImpl));
    }

    // =========================================================================
    // Domain Masking Integration Tests
    // =========================================================================

    function test_mintGarden_setsDomainMaskOnActionRegistry() public {
        _setHatsModule();
        _setCommunityToken();

        // Deploy and wire ActionRegistry
        ActionRegistry ar = ActionRegistry(
            address(
                new ERC1967Proxy(
                    address(new ActionRegistry()), abi.encodeWithSelector(ActionRegistry.initialize.selector, multisig)
                )
            )
        );

        vm.startPrank(multisig);
        ar.setGardenToken(address(gardenToken));
        gardenToken.setActionRegistry(address(ar));
        vm.stopPrank();

        // Mint garden with domainMask = 0x05 (Solar + Edu)
        GardenToken.GardenConfig memory config = _defaultConfig();
        config.domainMask = 0x05;

        vm.prank(multisig);
        address garden = gardenToken.mintGarden(config);

        // Verify domain mask was set
        assertEq(ar.gardenDomains(garden), 0x05, "Domain mask should be set on ActionRegistry");
    }

    function test_mintGarden_zeroDomainMask_skipsActionRegistry() public {
        _setHatsModule();
        _setCommunityToken();

        ActionRegistry ar = ActionRegistry(
            address(
                new ERC1967Proxy(
                    address(new ActionRegistry()), abi.encodeWithSelector(ActionRegistry.initialize.selector, multisig)
                )
            )
        );

        vm.startPrank(multisig);
        ar.setGardenToken(address(gardenToken));
        gardenToken.setActionRegistry(address(ar));
        vm.stopPrank();

        GardenToken.GardenConfig memory config = _defaultConfig();
        config.domainMask = 0; // zero = skip

        vm.prank(multisig);
        address garden = gardenToken.mintGarden(config);

        assertEq(ar.gardenDomains(garden), 0x00, "Zero mask should not set domains");
    }

    function test_mintGarden_allDomains_0x0F() public {
        _setHatsModule();
        _setCommunityToken();

        ActionRegistry ar = ActionRegistry(
            address(
                new ERC1967Proxy(
                    address(new ActionRegistry()), abi.encodeWithSelector(ActionRegistry.initialize.selector, multisig)
                )
            )
        );

        vm.startPrank(multisig);
        ar.setGardenToken(address(gardenToken));
        gardenToken.setActionRegistry(address(ar));
        vm.stopPrank();

        GardenToken.GardenConfig memory config = _defaultConfig();
        config.domainMask = 0x0F; // all 4 domains

        vm.prank(multisig);
        address garden = gardenToken.mintGarden(config);

        assertEq(ar.gardenDomains(garden), 0x0F, "All domains should be set");
    }

    function test_mintGarden_withoutActionRegistry_stillSucceeds() public {
        _setHatsModule();
        _setCommunityToken();

        GardenToken.GardenConfig memory config = _defaultConfig();
        config.domainMask = 0x0F; // all domains, but no ActionRegistry wired

        vm.prank(multisig);
        address garden = gardenToken.mintGarden(config);
        assertTrue(garden != address(0), "Mint should succeed without ActionRegistry");
    }

    // =========================================================================
    // Module Setter Access Control (Completeness)
    // =========================================================================

    function test_setGardensModule_onlyOwner() public {
        vm.prank(address(0x999));
        vm.expectRevert("Ownable: caller is not the owner");
        gardenToken.setGardensModule(address(0xCAFE));
    }

    function test_setActionRegistry_onlyOwner() public {
        vm.prank(address(0x999));
        vm.expectRevert("Ownable: caller is not the owner");
        gardenToken.setActionRegistry(address(0xCAFE));
    }

    function test_setCookieJarModule_onlyOwner() public {
        vm.prank(address(0x999));
        vm.expectRevert("Ownable: caller is not the owner");
        gardenToken.setCookieJarModule(address(0xCAFE));
    }

    function test_setHatsModule_onlyOwner() public {
        vm.prank(address(0x999));
        vm.expectRevert("Ownable: caller is not the owner");
        gardenToken.setHatsModule(address(0xCAFE));
    }

    // =========================================================================
    // Module Setter Event Emissions (Completeness)
    // =========================================================================

    event GardensModuleUpdated(address indexed oldModule, address indexed newModule);
    event ActionRegistryUpdated(address indexed oldRegistry, address indexed newRegistry);
    event CookieJarModuleUpdated(address indexed oldModule, address indexed newModule);
    event CommunityTokenUpdated(address indexed oldToken, address indexed newToken);

    function test_setGardensModule_emitsEvent() public {
        address newModule = address(0xBEEF);
        vm.expectEmit(true, true, false, false);
        emit GardensModuleUpdated(address(0), newModule);

        vm.prank(multisig);
        gardenToken.setGardensModule(newModule);
    }

    function test_setActionRegistry_emitsEvent() public {
        address newRegistry = address(0xBEEF);
        vm.expectEmit(true, true, false, false);
        emit ActionRegistryUpdated(address(0), newRegistry);

        vm.prank(multisig);
        gardenToken.setActionRegistry(newRegistry);
    }

    function test_setCookieJarModule_emitsEvent() public {
        address newModule = address(0xBEEF);
        vm.expectEmit(true, true, false, false);
        emit CookieJarModuleUpdated(address(0), newModule);

        vm.prank(multisig);
        gardenToken.setCookieJarModule(newModule);
    }

    // =========================================================================
    // Batch Mint Uniqueness
    // =========================================================================

    function test_batchMintGardens_producesUniqueGardenAddresses() public {
        _setHatsModule();
        _setCommunityToken();

        GardenToken.GardenConfig[] memory configs = new GardenToken.GardenConfig[](3);
        configs[0] = _defaultConfig();
        configs[0].name = "Garden 0";
        configs[1] = _defaultConfig();
        configs[1].name = "Garden 1";
        configs[2] = _defaultConfig();
        configs[2].name = "Garden 2";

        vm.prank(multisig);
        address[] memory accounts = gardenToken.batchMintGardens(configs);

        // Verify all addresses are unique
        assertTrue(accounts[0] != accounts[1], "Garden 0 and 1 should differ");
        assertTrue(accounts[1] != accounts[2], "Garden 1 and 2 should differ");
        assertTrue(accounts[0] != accounts[2], "Garden 0 and 2 should differ");
    }

    // =========================================================================
    // Transfer Restriction Tests
    // =========================================================================

    function test_transferRestriction_locked() public {
        _setHatsModule();
        _setCommunityToken();

        vm.prank(multisig);
        address gardenAccount = gardenToken.mintGarden(_defaultConfig());
        assertTrue(gardenAccount != address(0), "Garden should be minted");

        // Set transfer restriction to Locked
        vm.prank(multisig);
        gardenToken.setTransferRestriction(GardenToken.TransferRestriction.Locked);

        // Try to transfer — should revert
        vm.prank(multisig);
        vm.expectRevert(GardenToken.TransfersLocked.selector);
        gardenToken.transferFrom(multisig, address(0x999), 0);
    }

    function testGardenToken_mintsWhileTransfersAreLocked() public {
        _setHatsModule();
        _setCommunityToken();

        vm.startPrank(multisig);
        gardenToken.setTransferRestriction(GardenToken.TransferRestriction.Locked);
        address gardenAccount = gardenToken.mintGarden(_defaultConfig());
        vm.stopPrank();

        assertTrue(gardenAccount != address(0), "Garden should be minted");
        assertEq(gardenToken.ownerOf(0), multisig, "Minter should hold the garden token");
    }

    function test_transferRestriction_ownerOnly() public {
        _setHatsModule();
        _setCommunityToken();

        vm.prank(multisig);
        address gardenAccount = gardenToken.mintGarden(_defaultConfig());
        assertTrue(gardenAccount != address(0), "Garden should be minted");

        // Set restriction to OwnerOnly
        vm.prank(multisig);
        gardenToken.setTransferRestriction(GardenToken.TransferRestriction.OwnerOnly);

        // Transfer by owner should succeed
        vm.prank(multisig);
        gardenToken.transferFrom(multisig, address(0x999), 0);
        assertEq(gardenToken.ownerOf(0), address(0x999), "Token should transfer to new owner");

        // Mint another token for non-owner transfer test
        vm.prank(multisig);
        gardenToken.mintGarden(_defaultConfig());

        // Approve a non-owner to transfer
        vm.prank(multisig);
        gardenToken.approve(address(0x888), 1);

        // Non-owner transfer should revert
        vm.prank(address(0x888));
        vm.expectRevert(GardenToken.TransfersRestricted.selector);
        gardenToken.transferFrom(multisig, address(0x777), 1);
    }

    function testGardenToken_protocolOwnerNeedsTheHoldersApprovalToMoveAToken() public {
        _setHatsModule();
        _setCommunityToken();
        address holder = address(0x999);

        vm.startPrank(multisig);
        gardenToken.mintGarden(_defaultConfig());
        gardenToken.transferFrom(multisig, holder, 0);
        gardenToken.setTransferRestriction(GardenToken.TransferRestriction.OwnerOnly);
        vm.expectRevert("ERC721: caller is not token owner or approved");
        gardenToken.transferFrom(holder, multisig, 0);
        vm.stopPrank();

        vm.prank(holder);
        gardenToken.approve(multisig, 0);
        vm.prank(multisig);
        gardenToken.transferFrom(holder, multisig, 0);
        assertEq(gardenToken.ownerOf(0), multisig, "An approved protocol owner should move it");
    }

    function test_transferRestriction_unrestricted() public {
        _setHatsModule();
        _setCommunityToken();

        vm.prank(multisig);
        gardenToken.mintGarden(_defaultConfig());

        // Default is Unrestricted — transfer should work
        vm.prank(multisig);
        gardenToken.transferFrom(multisig, address(0x999), 0);
        assertEq(gardenToken.ownerOf(0), address(0x999), "Token should transfer successfully");
    }

    function test_setTransferRestriction_onlyOwner() public {
        vm.prank(address(0x999));
        vm.expectRevert("Ownable: caller is not the owner");
        gardenToken.setTransferRestriction(GardenToken.TransferRestriction.Locked);
    }

    // =========================================================================
    // Open Minting Tests
    // =========================================================================

    event OpenMintingUpdated(bool indexed open);

    function test_openMinting_defaultsToFalse() public {
        assertFalse(gardenToken.openMinting(), "openMinting should default to false");
    }

    function test_openMinting_onlyOwnerCanToggle() public {
        vm.prank(address(0x999));
        vm.expectRevert("Ownable: caller is not the owner");
        gardenToken.setOpenMinting(true);
    }

    function test_openMinting_emitsEvent() public {
        vm.expectEmit(true, false, false, false);
        emit OpenMintingUpdated(true);

        vm.prank(multisig);
        gardenToken.setOpenMinting(true);
    }

    function test_openMinting_anyoneCanMint() public {
        _setHatsModule();
        _setCommunityToken();

        // Enable open minting
        vm.prank(multisig);
        gardenToken.setOpenMinting(true);

        // Random address should now be able to mint
        address anyone = address(0xBEEF);
        vm.prank(anyone);
        address gardenAccount = gardenToken.mintGarden(_defaultConfig());

        assertTrue(gardenAccount != address(0), "Anyone should be able to mint when open");
        assertEq(gardenToken.ownerOf(0), anyone, "Token should be minted to caller");
    }

    function test_openMinting_canCloseAfterOpening() public {
        _setHatsModule();
        _setCommunityToken();

        // Open minting
        vm.prank(multisig);
        gardenToken.setOpenMinting(true);

        // Verify open minting works
        address anyone = address(0xBEEF);
        vm.prank(anyone);
        gardenToken.mintGarden(_defaultConfig());
        assertEq(gardenToken.ownerOf(0), anyone, "Should mint when open");

        // Close minting
        vm.prank(multisig);
        gardenToken.setOpenMinting(false);

        // Random address should be blocked again
        vm.prank(anyone);
        vm.expectRevert(GardenToken.DeploymentNotConfigured.selector);
        gardenToken.mintGarden(_defaultConfig());
    }

    function test_batchMintGardens_withDomainMasks() public {
        _setHatsModule();
        _setCommunityToken();

        ActionRegistry ar = ActionRegistry(
            address(
                new ERC1967Proxy(
                    address(new ActionRegistry()), abi.encodeWithSelector(ActionRegistry.initialize.selector, multisig)
                )
            )
        );

        vm.startPrank(multisig);
        ar.setGardenToken(address(gardenToken));
        gardenToken.setActionRegistry(address(ar));
        vm.stopPrank();

        GardenToken.GardenConfig[] memory configs = new GardenToken.GardenConfig[](3);
        configs[0] = _defaultConfig();
        configs[0].domainMask = 0x01; // Solar
        configs[1] = _defaultConfig();
        configs[1].domainMask = 0x06; // Agro + Edu
        configs[2] = _defaultConfig();
        configs[2].domainMask = 0x0F; // All

        vm.prank(multisig);
        address[] memory accounts = gardenToken.batchMintGardens(configs);

        assertEq(ar.gardenDomains(accounts[0]), 0x01, "Garden 0 should have Solar");
        assertEq(ar.gardenDomains(accounts[1]), 0x06, "Garden 1 should have Agro+Edu");
        assertEq(ar.gardenDomains(accounts[2]), 0x0F, "Garden 2 should have all domains");
    }

    // =========================================================================
    // Fault Injection: ENS Registration Failure (GardenToken.sol:376-380)
    // =========================================================================

    /// @notice FAULT INJECTION: ENS registerGarden reverts, garden mint still succeeds
    /// @dev Tests the try-catch at GardenToken.sol:376-380. When the ENS module fails
    ///      to register the garden subdomain, the catch block silently absorbs the error
    ///      and garden minting completes normally. This proves ENS is non-blocking.
    function test_mintGarden_ensModuleFails_gardenStillMinted() public {
        _setHatsModule();
        _setCommunityToken();

        // Wire a reverting ENS module
        RevertingENSModule revertingENS = new RevertingENSModule();
        vm.prank(multisig);
        gardenToken.setENSModule(address(revertingENS));

        // Mint with a slug (triggers ENS registration path at line 374)
        GardenToken.GardenConfig memory config = _defaultConfig();
        config.slug = "test-garden"; // Non-empty slug triggers ENS path

        vm.prank(multisig);
        address gardenAccount = gardenToken.mintGarden(config);

        // Garden should be successfully minted despite ENS failure.
        // The ENS module is set + slug is non-empty, so the try block at line 374-376
        // attempted registerGarden which reverted. The catch at line 378 absorbed the
        // revert, proving graceful degradation — without the try-catch, mintGarden
        // would revert entirely.
        assertTrue(gardenAccount != address(0), "Garden should be minted despite ENS failure");
        assertEq(gardenToken.balanceOf(multisig), 1, "Owner should have 1 garden NFT");

        // Verify ENS module is wired (confirms the code path was exercised)
        assertEq(address(gardenToken.ensModule()), address(revertingENS), "ENS module should be set");
    }

    function test_mintGarden_ensFailureQueuesRefundAndClaimSucceeds() public {
        _setHatsModule();
        _setCommunityToken();

        RevertingENSModule revertingENS = new RevertingENSModule();
        vm.prank(multisig);
        gardenToken.setENSModule(address(revertingENS));

        GardenToken.GardenConfig memory config = _defaultConfig();
        config.slug = "refund-garden";

        uint256 refundAmount = 0.05 ether;
        vm.deal(multisig, 1 ether);

        vm.prank(multisig);
        vm.expectEmit(true, false, false, true);
        emit ENSRegistrationRefundQueued(multisig, refundAmount);
        gardenToken.mintGarden{ value: refundAmount }(config);

        assertEq(gardenToken.failedENSRefunds(multisig), refundAmount, "refund should be queued");
        assertEq(gardenToken.totalPendingENSRefunds(), refundAmount, "pending total should increase");

        uint256 before = multisig.balance;
        vm.prank(multisig);
        vm.expectEmit(true, false, false, true);
        emit ENSRegistrationRefundClaimed(multisig, refundAmount);
        gardenToken.claimENSRefund();

        assertEq(multisig.balance, before + refundAmount, "refund should be paid out");
        assertEq(gardenToken.failedENSRefunds(multisig), 0, "refund credit should clear");
        assertEq(gardenToken.totalPendingENSRefunds(), 0, "pending total should clear");
    }

    function test_mintGarden_ensSuccessDoesNotQueueRefund() public {
        _setHatsModule();
        _setCommunityToken();

        AcceptingENSModule ens = new AcceptingENSModule();
        vm.prank(multisig);
        gardenToken.setENSModule(address(ens));

        GardenToken.GardenConfig memory config = _defaultConfig();
        config.slug = "success-garden";

        uint256 forwardedValue = 0.03 ether;
        vm.deal(multisig, 1 ether);

        vm.prank(multisig);
        gardenToken.mintGarden{ value: forwardedValue }(config);

        assertEq(ens.totalValueReceived(), forwardedValue, "value should be forwarded to ENS module");
        assertEq(gardenToken.failedENSRefunds(multisig), 0, "no refund should be queued");
    }

    function test_claimENSRefund_revertsWithoutBalance() public {
        vm.prank(multisig);
        vm.expectRevert(GardenToken.NoENSRefundAvailable.selector);
        gardenToken.claimENSRefund();
    }

    // =========================================================================
    // ENS value forwarding
    // =========================================================================

    function testGardenToken_batchForwardsValueToTheNamedGarden() public {
        ScriptedENSModule ens = _setUpScriptedENS();
        GardenToken.GardenConfig[] memory configs = _namedConfigs("", "alpha", "");

        vm.deal(multisig, 1 ether);
        vm.prank(multisig);
        gardenToken.batchMintGardens{ value: 0.05 ether }(configs);

        assertEq(ens.valueBySlug("alpha"), 0.05 ether, "the named garden receives the value");
        assertEq(ens.registrations(), 1, "only the named garden registers");
        assertEq(gardenToken.failedENSRefunds(multisig), 0, "no refund is queued");
        assertEq(address(gardenToken).balance, 0, "no value stays in the token");
    }

    function testGardenToken_batchQueuesNoRefundWhenLaterRegistrationFails() public {
        ScriptedENSModule ens = _setUpScriptedENS();
        ens.setFails("beta");
        GardenToken.GardenConfig[] memory configs = _namedConfigs("alpha", "beta", "gamma");

        vm.deal(multisig, 1 ether);
        vm.prank(multisig);
        gardenToken.batchMintGardens{ value: 0.05 ether }(configs);

        assertEq(ens.valueBySlug("alpha"), 0.05 ether, "the first named garden receives the value");
        assertEq(ens.valueBySlug("gamma"), 0, "later named gardens register without value");
        assertEq(ens.totalValueReceived(), 0.05 ether, "the value is forwarded once");
        assertEq(gardenToken.failedENSRefunds(multisig), 0, "no refund is queued");
        assertEq(gardenToken.totalPendingENSRefunds(), 0, "no refund is pending");
        assertEq(gardenToken.balanceOf(multisig), 3, "every garden mints");
    }

    function testGardenToken_batchQueuesForwardedValueOnceWhenEveryRegistrationFails() public {
        ScriptedENSModule ens = _setUpScriptedENS();
        ens.setFails("alpha");
        ens.setFails("beta");
        ens.setFails("gamma");
        GardenToken.GardenConfig[] memory configs = _namedConfigs("alpha", "beta", "gamma");

        vm.deal(multisig, 1 ether);
        vm.prank(multisig);
        vm.expectEmit(true, false, false, true, address(gardenToken));
        emit ENSRegistrationRefundQueued(multisig, 0.05 ether);
        gardenToken.batchMintGardens{ value: 0.05 ether }(configs);

        assertEq(gardenToken.failedENSRefunds(multisig), 0.05 ether, "the refund equals the payment");
        assertEq(gardenToken.totalPendingENSRefunds(), 0.05 ether, "pending refunds equal the payment");
        assertEq(address(gardenToken).balance, 0.05 ether, "the token holds exactly the pending refund");
        assertEq(gardenToken.balanceOf(multisig), 3, "every garden mints");
    }

    function testGardenToken_batchRevertsWhenValueHasNoNamedGarden() public {
        _setUpScriptedENS();
        GardenToken.GardenConfig[] memory configs = _namedConfigs("", "", "");

        vm.deal(multisig, 1 ether);
        vm.prank(multisig);
        vm.expectRevert(GardenToken.ENSValueNotForwarded.selector);
        gardenToken.batchMintGardens{ value: 0.05 ether }(configs);

        vm.prank(multisig);
        gardenToken.batchMintGardens(configs);
        assertEq(gardenToken.balanceOf(multisig), 3, "a batch without value still mints");
    }

    function testGardenToken_batchRevertsWhenValueHasNoENSModule() public {
        _setHatsModule();
        _setCommunityToken();
        GardenToken.GardenConfig[] memory configs = _namedConfigs("alpha", "beta", "");

        vm.deal(multisig, 1 ether);
        vm.prank(multisig);
        vm.expectRevert(GardenToken.ENSValueNotForwarded.selector);
        gardenToken.batchMintGardens{ value: 0.05 ether }(configs);
    }

    function testGardenToken_mintRevertsWhenValueCannotReachENS() public {
        _setHatsModule();
        _setCommunityToken();
        GardenToken.GardenConfig memory config = _defaultConfig();
        config.slug = "alpha";
        vm.deal(multisig, 1 ether);

        vm.prank(multisig);
        vm.expectRevert(GardenToken.ENSValueNotForwarded.selector);
        gardenToken.mintGarden{ value: 0.05 ether }(config);

        ScriptedENSModule ens = new ScriptedENSModule();
        vm.prank(multisig);
        gardenToken.setENSModule(address(ens));
        config.slug = "";

        vm.prank(multisig);
        vm.expectRevert(GardenToken.ENSValueNotForwarded.selector);
        gardenToken.mintGarden{ value: 0.05 ether }(config);
    }

    function testGardenToken_refundCreditsStayWithinPaymentsAcrossMinters() public {
        ScriptedENSModule ens = _setUpScriptedENS();
        address minterA = address(0xA11CE);
        address minterB = address(0xB0B);
        vm.prank(multisig);
        gardenToken.setOpenMinting(true);
        vm.deal(minterA, 1 ether);
        vm.deal(minterB, 1 ether);

        // Minter A queues a refund from a failed single mint.
        ens.setFails("a-one");
        GardenToken.GardenConfig memory single = _defaultConfig();
        single.slug = "a-one";
        vm.prank(minterA);
        gardenToken.mintGarden{ value: 0.02 ether }(single);

        // Minter B's batch fails every registration.
        ens.setFails("b-one");
        ens.setFails("b-two");
        vm.prank(minterB);
        gardenToken.batchMintGardens{ value: 0.05 ether }(_namedConfigs("b-one", "b-two", ""));

        // Minter B's next batch registers two names with one payment; queued refunds stay put.
        vm.prank(minterB);
        gardenToken.batchMintGardens{ value: 0.01 ether }(_namedConfigs("b-three", "b-four", ""));

        assertEq(ens.totalValueReceived(), 0.01 ether, "only the second batch's payment is forwarded");
        assertEq(gardenToken.failedENSRefunds(minterA), 0.02 ether, "minter A is credited what came back");
        assertEq(gardenToken.failedENSRefunds(minterB), 0.05 ether, "minter B is credited what came back");
        assertEq(gardenToken.totalPendingENSRefunds(), 0.07 ether, "pending refunds stay within payments");
        assertEq(address(gardenToken).balance, 0.07 ether, "the token holds exactly the pending refunds");

        vm.prank(minterA);
        gardenToken.claimENSRefund();
        vm.prank(minterB);
        gardenToken.claimENSRefund();

        assertEq(minterA.balance, 1 ether, "minter A recovers the failed payment");
        assertEq(minterB.balance, 1 ether - 0.01 ether, "minter B recovers the failed payment");
        assertEq(address(gardenToken).balance, 0, "the token is empty after both claims");
    }

    /// forge-config: default.fuzz.runs = 256
    function testFuzz_GardenToken_batchRefundCreditNeverExceedsPayment(
        uint8 slugMask,
        uint8 failMask,
        uint96 rawValue
    )
        public
    {
        ScriptedENSModule ens = _setUpScriptedENS();
        uint256 value = bound(rawValue, 0, 1 ether);
        string[3] memory slugs = ["alpha", "beta", "gamma"];
        string[3] memory chosen;
        for (uint256 i = 0; i < 3; i++) {
            if ((slugMask >> i) & 1 == 1) chosen[i] = slugs[i];
            if ((failMask >> i) & 1 == 1) ens.setFails(slugs[i]);
        }
        GardenToken.GardenConfig[] memory configs = _namedConfigs(chosen[0], chosen[1], chosen[2]);
        vm.deal(multisig, value);

        vm.prank(multisig);
        if (value > 0 && slugMask & 7 == 0) {
            vm.expectRevert(GardenToken.ENSValueNotForwarded.selector);
            gardenToken.batchMintGardens{ value: value }(configs);
            return;
        }
        gardenToken.batchMintGardens{ value: value }(configs);

        uint256 credit = gardenToken.failedENSRefunds(multisig);
        assertLe(credit, value, "refund credit never exceeds the payment");
        assertEq(ens.totalValueReceived() + credit, value, "the payment is forwarded or credited, once");
        assertEq(gardenToken.totalPendingENSRefunds(), address(gardenToken).balance, "the token holds only refunds");
    }

    function _setUpScriptedENS() internal returns (ScriptedENSModule ens) {
        _setHatsModule();
        _setCommunityToken();
        ens = new ScriptedENSModule();
        vm.prank(multisig);
        gardenToken.setENSModule(address(ens));
    }

    function _namedConfigs(
        string memory first,
        string memory second,
        string memory third
    )
        internal
        pure
        returns (GardenToken.GardenConfig[] memory configs)
    {
        string[3] memory slugs = [first, second, third];
        configs = new GardenToken.GardenConfig[](3);
        for (uint256 i = 0; i < 3; i++) {
            configs[i] = _defaultConfig();
            configs[i].slug = slugs[i];
        }
    }

    // =========================================================================
    // setCommunityToken Access Control & Events
    // =========================================================================

    function test_setCommunityToken_onlyOwner() public {
        vm.prank(address(0x999));
        vm.expectRevert("Ownable: caller is not the owner");
        gardenToken.setCommunityToken(address(mockToken));
    }

    function test_setCommunityToken_emitsEvent() public {
        vm.expectEmit(true, true, false, false);
        emit CommunityTokenUpdated(address(0), address(mockToken));

        vm.prank(multisig);
        gardenToken.setCommunityToken(address(mockToken));
    }
}
