// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CappedTreasury, LEASE_RECORD} from "../src/CappedTreasury.sol";
import {CappedTreasuryV2} from "../src/CappedTreasuryV2.sol";
import {FeedStub, ResolverStub, RouterStub, TestToken} from "./CappedTreasury.t.sol";

contract CappedTreasuryV2Test is Test {
    address internal owner = makeAddr("owner");
    address internal agent = makeAddr("agent");
    bytes32 internal constant CONFIG = keccak256("treasury v2 policy");
    TestToken internal token;
    FeedStub internal tokenUsd;
    ResolverStub internal resolver;
    RouterStub internal router;
    CappedTreasuryV2 internal treasury;

    function setUp() public {
        vm.warp(1 days);
        token = new TestToken("USD Coin", "USDC", 6);
        FeedStub ethUsd = new FeedStub();
        ethUsd.set(2_000e8, block.timestamp);
        tokenUsd = new FeedStub();
        tokenUsd.set(1e8, block.timestamp);
        resolver = new ResolverStub();
        router = new RouterStub(token, 1_850e6);
        address[] memory tokens = new address[](1);
        tokens[0] = address(token);
        address[] memory feeds = new address[](1);
        feeds[0] = address(tokenUsd);
        uint64[] memory ages = new uint64[](1);
        ages[0] = 10 minutes;
        treasury = new CappedTreasuryV2(CappedTreasury.Init({
            owner: owner, agent: agent, router: address(router), ethUsd: address(ethUsd), maxPriceAge: 1 hours,
            capResolver: address(resolver), capName: hex"00", capNode: keccak256("test"), capKey: LEASE_RECORD,
            allowedOut: tokens, minOutBps: 9_000, window: 1 days, maxCapAge: 20 minutes
        }), 1_000, feeds, ages);
        vm.prank(owner);
        treasury.bindConfig(CONFIG);
        vm.deal(address(treasury), 1 ether);
        _publish(2_000);
    }

    function _publish(uint128 cents) internal {
        resolver.set(vm.toString(abi.encodePacked(CONFIG, uint64(block.timestamp), uint64(block.timestamp + 20 minutes), cents, uint64(1))));
    }

    function _swap(uint256 min) internal returns (uint256) {
        vm.prank(agent);
        return treasury.swapExactETH(0.001 ether, abi.encodeCall(RouterStub.swap, ()), address(token), min, 0);
    }

    function test_ceilingClipsBountyAndPreservesSpendingAcrossChanges() public {
        (, uint256 sourceBounty,,,) = treasury.capLease();
        assertEq(sourceBounty, 2_000);
        assertEq(treasury.capCents(), 1_000);
        assertEq(_swap(1), 1_850_000);
        assertEq(treasury.spentCentsInWindow(), 200);

        vm.prank(owner);
        treasury.setOperatorCeiling(100);
        assertEq(treasury.remainingCents(), 0);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.OverCap.selector, 200, 0));
        _swap(1);

        vm.prank(owner);
        treasury.setOperatorCeiling(5_000);
        _publish(500);
        assertEq(treasury.capCents(), 500);
        assertEq(treasury.remainingCents(), 300);
    }

    function test_ownerCanPauseAndAgentCannotRaiseCeilingOrReplaceFeed() public {
        vm.prank(agent);
        vm.expectRevert(CappedTreasury.NotOwner.selector);
        treasury.setOperatorCeiling(5_000);
        vm.prank(agent);
        vm.expectRevert(CappedTreasury.NotOwner.selector);
        treasury.setOutputFeed(address(token), address(tokenUsd), 1 days);
        vm.prank(owner);
        treasury.setOperatorCeiling(0);
        assertEq(treasury.capCents(), 0);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.OverCap.selector, 200, 0));
        _swap(1);
    }

    function test_swapRequiresActualOracleOutputEvenWithLowAgentMinimum() public {
        tokenUsd.set(2e8, block.timestamp);
        assertEq(_swap(0), 1_850_000);
        tokenUsd.set(0.5e8, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.BadOutput.selector, 1_850_000, 3_600_000));
        _swap(1);
        assertEq(treasury.spentCentsInWindow(), 200);
        assertEq(token.balanceOf(address(treasury)), 1_850_000);
    }

    function test_rejectsStaleAndMissingOutputPrice() public {
        tokenUsd.set(1e8, block.timestamp - 10 minutes - 1);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.StalePrice.selector, block.timestamp - 10 minutes - 1));
        _swap(1);
        TestToken other = new TestToken("Other", "OTHER", 18);
        vm.prank(owner);
        treasury.setAllowedOut(address(other), true);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.BadParams.selector, "missing output feed"));
        treasury.swapExactETH(0.001 ether, abi.encodeCall(RouterStub.swap, ()), address(other), 1, 1);
        assertEq(treasury.spentCentsInWindow(), 0);
    }
}
