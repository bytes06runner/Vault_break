// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CappedTreasury, LEASE_RECORD} from "../src/CappedTreasury.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// Mintable token with chosen decimals (USDC has 6).
contract TestToken is ERC20 {
    uint8 private immutable dec;
    constructor(string memory n, string memory s, uint8 d) ERC20(n, s) { dec = d; }
    function decimals() public view override returns (uint8) { return dec; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
}

/// Price feed stand-in: 8 decimals like Chainlink ETH/USD.
contract FeedStub {
    int256 public answer;
    uint256 public updatedAt;
    function set(int256 a, uint256 t) external { answer = a; updatedAt = t; }
    function decimals() external pure returns (uint8) { return 8; }
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) { return (1, answer, updatedAt, updatedAt, 1); }
}

/// ENSIP-10 resolver stand-in: returns abi.encode(string) for text(node, key), like ENSv2's PermissionedResolver.
contract ResolverStub {
    string public value;
    bool public broken;
    bool public malformed;
    function set(string calldata v) external { value = v; }
    function breakIt() external { broken = true; }
    function corruptReturn() external { malformed = true; }
    function setText(bytes calldata, string calldata, string calldata v) external { value = v; }
    function multicall(bytes[] calldata calls) external returns (bytes[] memory out) {
        out = new bytes[](calls.length);
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory result) = address(this).delegatecall(calls[i]);
            require(ok, "write failed");
            out[i] = result;
        }
    }
    function resolve(bytes calldata, bytes calldata) external view returns (bytes memory) {
        require(!broken, "resolver down");
        if (malformed) {
            assembly ("memory-safe") { return(0, 32) }
        }
        return abi.encode(value);
    }
}

/// Router stand-in: swaps ETH for `out` at a fixed rate, paying `payTo` (the caller unless redirected).
contract RouterStub {
    TestToken public out;
    uint256 public perEth; // base units of `out` per 1 ETH
    address public payTo;
    constructor(TestToken o, uint256 r) { out = o; perEth = r; }
    function redirect(address to) external { payTo = to; }
    function swap() external payable {
        out.mint(payTo == address(0) ? msg.sender : payTo, (msg.value * perEth) / 1 ether);
    }
    function fail() external payable { revert("pool says no"); }
}

contract CappedTreasuryTest is Test {
    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    TestToken usdc;
    FeedStub feed;
    ResolverStub resolver;
    RouterStub router;
    CappedTreasury t;
    bytes32 constant CONFIG_HASH = keccak256("treasury config");
    uint64 constant MAX_AGE = 10 minutes;

    function setUp() public {
        vm.warp(1_000_000);
        usdc = new TestToken("USD Coin", "USDC", 6);
        feed = new FeedStub();
        feed.set(2_000e8, block.timestamp); // $2,000 per ETH
        resolver = new ResolverStub();
        router = new RouterStub(usdc, 2_000e6); // 2,000 USDC per ETH
        address[] memory outs = new address[](1);
        outs[0] = address(usdc);
        t = new CappedTreasury(
            CappedTreasury.Init({
                owner: owner, agent: agent, router: address(router), ethUsd: address(feed), maxPriceAge: 1 hours,
                capResolver: address(resolver), capName: bytes("treasurer.vaultbreak.eth"), capNode: keccak256("node"),
                capKey: LEASE_RECORD, allowedOut: outs, minOutBps: 9_000, window: 1 days, maxCapAge: MAX_AGE
            })
        );
        assertEq(t.capCents(), 0);
        vm.prank(owner);
        t.bindConfig(CONFIG_HASH);
        _publish(1000);
        vm.deal(address(t), 1 ether);
    }

    function _setLease(bytes32 hash, uint64 observedAt, uint64 expiresAt, uint128 cents) internal {
        resolver.set(vm.toString(abi.encodePacked(hash, observedAt, expiresAt, cents, uint64(42))));
    }

    function _publish(uint128 cents) internal {
        _setLease(CONFIG_HASH, uint64(block.timestamp), uint64(block.timestamp) + MAX_AGE, cents);
    }

    function test_expiryBlocksAtBoundaryAndRenewalPreservesConsumption() public {
        _swap(0.004 ether);
        vm.warp(block.timestamp + MAX_AGE);
        (CappedTreasury.CapStatus status, uint256 cents,,, uint64 sourceBlock) = t.capLease();
        assertEq(uint256(status), uint256(CappedTreasury.CapStatus.Expired));
        assertEq(cents, 0);
        assertEq(sourceBlock, 42);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.CapInactive.selector, CappedTreasury.CapStatus.Expired));
        t.swapExactETH(1, abi.encodeCall(RouterStub.swap, ()), address(usdc), 1, 1);

        _publish(1000);
        assertEq(t.remainingCents(), 200);
        _swap(0.001 ether);
        assertEq(t.remainingCents(), 0);
    }

    function test_wrongConfigFutureAndExcessiveDurationGiveZero() public {
        uint64 nowSec = uint64(block.timestamp);
        _setLease(keccak256("other config"), nowSec, nowSec + MAX_AGE, 1000);
        assertEq(t.capCents(), 0);
        _setLease(CONFIG_HASH, nowSec + 1, nowSec + MAX_AGE, 1000);
        assertEq(t.capCents(), 0);
        _setLease(CONFIG_HASH, nowSec, nowSec + MAX_AGE + 1, 1000);
        assertEq(t.capCents(), 0);
        _setLease(CONFIG_HASH, nowSec, nowSec, 1000);
        assertEq(t.capCents(), 0);
    }

    function test_configCannotBeRebound() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.BadParams.selector, "config binding"));
        t.bindConfig(keccak256("other config"));
    }

    function _swap(uint256 ethIn) internal returns (uint256) {
        uint256 oracleOut = (ethIn * 2_000e6) / 1 ether;
        vm.prank(agent);
        return t.swapExactETH(ethIn, abi.encodeCall(RouterStub.swap, ()), address(usdc), oracleOut, oracleOut);
    }

    function test_swapWithinTheEnsLimit() public {
        uint256 got = _swap(0.004 ether); // $8 of a $10 limit
        assertEq(got, 8e6);
        assertEq(t.spentCentsInWindow(), 800);
        assertEq(t.remainingCents(), 200);
    }

    function test_overTheLimitIsRefusedWithTheNumbers() public {
        _swap(0.004 ether);
        uint256 oracleOut = (0.002 ether * 2_000e6) / 1 ether;
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.OverCap.selector, 400, 200));
        t.swapExactETH(0.002 ether, abi.encodeCall(RouterStub.swap, ()), address(usdc), oracleOut, oracleOut);
    }

    function test_brokenAgentRecordZeroBlocksEverything() public {
        _publish(0);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.OverCap.selector, 1, 0));
        t.swapExactETH(1, abi.encodeCall(RouterStub.swap, ()), address(usdc), 1, 1);
    }

    function test_unreadableOrGarbageRecordMeansZero() public {
        resolver.set("12abc");
        assertEq(t.capCents(), 0);
        resolver.set("");
        assertEq(t.capCents(), 0);
        resolver.breakIt();
        assertEq(t.capCents(), 0);
    }

    function test_malformedAbiReturnFailsClosed() public {
        resolver.corruptReturn();
        (CappedTreasury.CapStatus status, uint256 cents,,,) = t.capLease();
        assertEq(uint256(status), uint256(CappedTreasury.CapStatus.Invalid));
        assertEq(cents, 0);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.CapInactive.selector, CappedTreasury.CapStatus.Invalid));
        t.swapExactETH(1, abi.encodeCall(RouterStub.swap, ()), address(usdc), 1, 1);
    }

    function test_limitFollowsTheRecordLive() public {
        _publish(100); // the bounty dropped (e.g. a break elsewhere would set it to 0)
        uint256 oracleOut = (0.004 ether * 2_000e6) / 1 ether;
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.OverCap.selector, 800, 100));
        t.swapExactETH(0.004 ether, abi.encodeCall(RouterStub.swap, ()), address(usdc), oracleOut, oracleOut);
    }

    function test_onlyTheAgentSwaps() public {
        vm.expectRevert(CappedTreasury.NotAgent.selector);
        t.swapExactETH(0.001 ether, abi.encodeCall(RouterStub.swap, ()), address(usdc), 1, 1);
    }

    function test_outputSentElsewhereIsRefused() public {
        router.redirect(makeAddr("thief"));
        uint256 oracleOut = (0.001 ether * 2_000e6) / 1 ether;
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.BadOutput.selector, 0, oracleOut));
        t.swapExactETH(0.001 ether, abi.encodeCall(RouterStub.swap, ()), address(usdc), oracleOut, oracleOut);
    }

    function test_failedSwapRevertsAndSpendsNothing() public {
        vm.prank(agent);
        vm.expectRevert();
        t.swapExactETH(0.001 ether, abi.encodeCall(RouterStub.fail, ()), address(usdc), 1, 1);
        assertEq(t.spentCentsInWindow(), 0);
        assertEq(address(t).balance, 1 ether);
    }

    function test_stalePriceIsRefused() public {
        feed.set(2_000e8, block.timestamp - 2 hours);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.StalePrice.selector, block.timestamp - 2 hours));
        t.swapExactETH(0.001 ether, abi.encodeCall(RouterStub.swap, ()), address(usdc), 1, 1);
    }

    function test_outputTokenMustBeAllowed() public {
        TestToken other = new TestToken("X", "X", 18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.BadParams.selector, "token out not allowed"));
        t.swapExactETH(0.001 ether, abi.encodeCall(RouterStub.swap, ()), address(other), 1, 1);
    }

    function test_agentCannotLoosenSlippageBelowTheFloor() public {
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(CappedTreasury.BadParams.selector, "minOut"));
        t.swapExactETH(0.001 ether, abi.encodeCall(RouterStub.swap, ()), address(usdc), 1e6, 2e6); // 50% of oracle < 90%
    }

    function test_windowResets() public {
        _swap(0.005 ether); // the whole $10
        assertEq(t.remainingCents(), 0);
        vm.warp(block.timestamp + 1 days);
        feed.set(2_000e8, block.timestamp);
        _publish(1000);
        assertEq(t.remainingCents(), 1000);
        _swap(0.005 ether);
    }

    function test_onlyOwnerAdmins() public {
        vm.startPrank(agent);
        vm.expectRevert(CappedTreasury.NotOwner.selector);
        t.setRouter(agent);
        vm.expectRevert(CappedTreasury.NotOwner.selector);
        t.withdraw(payable(agent), 1);
        vm.expectRevert(CappedTreasury.NotOwner.selector);
        t.setCapSource(agent, "", bytes32(0), "");
        vm.stopPrank();
    }

    function testFuzz_neverSpendsMoreThanTheLimitInAWindow(uint256[6] memory amounts) public {
        uint256 spentCents;
        for (uint256 i; i < amounts.length; ++i) {
            uint256 ethIn = bound(amounts[i], 1e12, 0.01 ether);
            uint256 oracleOut = (ethIn * 2_000e6) / 1 ether;
            vm.prank(agent);
            try t.swapExactETH(ethIn, abi.encodeCall(RouterStub.swap, ()), address(usdc), oracleOut, oracleOut) {
                spentCents += t.ethToCents(ethIn);
            } catch {}
            assertLe(spentCents, 1000);
        }
    }
}
