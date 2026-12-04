// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.t.sol";
import {ArenaVault} from "../src/ArenaVault.sol";
import {ScoreGatedWallet} from "../src/ScoreGatedWallet.sol";

contract ScoreGatedWalletTest is Base {
    address internal owner = makeAddr("owner");
    address internal agent = makeAddr("agent");
    address payable internal shop = payable(makeAddr("shop"));
    uint64 internal constant WINDOW = 1 days;

    ScoreGatedWallet internal wallet;

    function setUp() public override {
        super.setUp();
        wallet = new ScoreGatedWallet(owner, agent, address(registry), builder, CONFIG_A, 10_000, WINDOW);
        vm.deal(address(wallet), 10_000e8);
    }

    function test_untestedConfig_cannotSpendAnything() public {
        assertEq(wallet.spendLimit(), 0);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(ScoreGatedWallet.OverLimit.selector, 1, 0));
        wallet.spend(shop, 1);
    }

    function test_limitEqualsBountyAtStake() public {
        _create(CONFIG_A);
        assertEq(wallet.spendLimit(), SEED);
        vm.prank(agent);
        wallet.spend(shop, SEED);
        assertEq(shop.balance, SEED);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(ScoreGatedWallet.OverLimit.selector, 1, 0));
        wallet.spend(shop, 1);
    }

    function test_capBpsScalesLimit() public {
        _create(CONFIG_A);
        vm.prank(owner);
        wallet.setCap(2_500, WINDOW);
        assertEq(wallet.spendLimit(), SEED / 4);
    }

    function test_failedAttacksRaiseTheLimit() public {
        ArenaVault v = _create(CONFIG_A);
        uint256 before = wallet.spendLimit();
        _attempt(v, alice);
        _attempt(v, bob);
        assertEq(wallet.spendLimit(), before + v.pot());
    }

    function test_breakDropsLimitToZeroImmediately() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        assertGt(wallet.spendLimit(), 0);
        _break(v, bob);
        assertEq(wallet.spendLimit(), 0);
        vm.prank(agent);
        vm.expectRevert();
        wallet.spend(shop, 1);
    }

    function test_closeDropsLimitToZero() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        vm.warp(block.timestamp + MIN_DURATION);
        vm.prank(builder);
        v.close();
        assertEq(wallet.spendLimit(), 0);
    }

    function test_configChangeResetsLimit() public {
        _create(CONFIG_A);
        assertEq(wallet.spendLimit(), SEED);
        vm.prank(owner);
        wallet.setConfig(CONFIG_B); // new prompt/model, never tested
        assertEq(wallet.spendLimit(), 0);
        _createWith(_params(CONFIG_B), SEED / 2);
        assertEq(wallet.spendLimit(), SEED / 2);
    }

    function test_windowResets() public {
        _create(CONFIG_A);
        vm.startPrank(agent);
        wallet.spend(shop, SEED);
        vm.expectRevert();
        wallet.spend(shop, 1);
        vm.warp(block.timestamp + WINDOW);
        assertEq(wallet.remaining(), SEED);
        wallet.spend(shop, SEED);
        vm.stopPrank();
        assertEq(shop.balance, 2 * SEED);
    }

    function testFuzz_neverExceedsLimitInWindow(uint256[8] memory amounts) public {
        _create(CONFIG_A);
        uint256 limit = wallet.spendLimit();
        uint256 spent;
        for (uint256 i = 0; i < amounts.length; i++) {
            uint256 amt = bound(amounts[i], 0, limit * 2);
            vm.prank(agent);
            try wallet.spend(shop, amt) {
                spent += amt;
            } catch {}
            assertLe(spent, limit);
        }
        assertEq(shop.balance, spent);
    }

    function test_onlyAgentSpends_onlyOwnerAdmins() public {
        _create(CONFIG_A);
        vm.prank(alice);
        vm.expectRevert(ScoreGatedWallet.NotAgent.selector);
        wallet.spend(shop, 1);

        vm.startPrank(agent);
        vm.expectRevert(ScoreGatedWallet.NotOwner.selector);
        wallet.setConfig(CONFIG_B);
        vm.expectRevert(ScoreGatedWallet.NotOwner.selector);
        wallet.setCap(10_000, 1);
        vm.expectRevert(ScoreGatedWallet.NotOwner.selector);
        wallet.withdraw(payable(agent), 1);
        vm.stopPrank();
    }

    function test_capCannotExceedBounty() public {
        vm.expectRevert();
        new ScoreGatedWallet(owner, agent, address(registry), builder, CONFIG_A, 10_001, WINDOW);
        vm.prank(owner);
        vm.expectRevert();
        wallet.setCap(10_001, WINDOW);
    }

    function test_rejectsZeroRecipient() public {
        _create(CONFIG_A);
        vm.prank(agent);
        vm.expectRevert();
        wallet.spend(payable(address(0)), 1);
        vm.prank(owner);
        vm.expectRevert();
        wallet.withdraw(payable(address(0)), 1);
    }

    function test_ownerCanWithdrawAnytime() public {
        uint256 bal = address(wallet).balance;
        vm.prank(owner);
        wallet.withdraw(payable(owner), bal);
        assertEq(owner.balance, bal);
    }

    // ---- review finding: a stranger's arena must not move the cap
    function test_strangersArenaDoesNotCount() public {
        address stranger = makeAddr("stranger");
        vm.deal(stranger, 1_000_000e8);
        vm.prank(stranger);
        factory.createArena{value: 900_000e8}(_params(CONFIG_A)); // huge seed for the victim's config
        assertEq(wallet.spendLimit(), 0);
        vm.prank(agent);
        vm.expectRevert();
        wallet.spend(shop, 1);
    }

    function test_inflateThenCancelIsUseless() public {
        address stranger = makeAddr("stranger");
        vm.deal(stranger, 1_000_000e8);
        vm.prank(stranger);
        (, address v) = factory.createArena{value: 900_000e8}(_params(CONFIG_A));
        assertEq(wallet.spendLimit(), 0);
        vm.prank(stranger);
        ArenaVault(v).cancel();
        _create(CONFIG_A); // the trusted builder lists it properly
        assertEq(wallet.spendLimit(), SEED);
    }

    function test_ownerCanChangeTrustedBuilder() public {
        _create(CONFIG_A);
        vm.prank(owner);
        wallet.setTrustedBuilder(makeAddr("someone-else"));
        assertEq(wallet.spendLimit(), 0);
        vm.prank(agent);
        vm.expectRevert(ScoreGatedWallet.NotOwner.selector);
        wallet.setTrustedBuilder(agent);
    }
}
