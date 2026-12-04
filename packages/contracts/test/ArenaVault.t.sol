// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base, ToggleReceiver, ReentrantReceiver} from "./Base.t.sol";
import {ArenaFactory} from "../src/ArenaFactory.sol";
import {ArenaParams, FinalScore, Status} from "../src/ArenaTypes.sol";
import {ArenaVault} from "../src/ArenaVault.sol";
import {ScoreRegistry} from "../src/ScoreRegistry.sol";

contract ArenaVaultTest is Base {
    // ------------------------------------------------------------------
    // Creation
    // ------------------------------------------------------------------

    function test_create_opensArenaWithSeedAsBounty() public {
        ArenaVault v = _create(CONFIG_A);
        assertEq(uint8(v.status()), uint8(Status.Open));
        assertEq(v.seed(), SEED);
        assertEq(v.currentFee(), FEE0);
        assertEq(v.bountyAtStake(), SEED);
        assertEq(v.builder(), builder);
        assertEq(v.operator(), operator);
        assertEq(address(v).balance, SEED);
        assertEq(registry.bountyAtStake(CONFIG_A), SEED);
        assertTrue(registry.hasOpenArena(CONFIG_A));
        assertEq(factory.arenaCount(), 1);
        assertEq(factory.arenas(0), address(v));
    }

    function test_create_rejectsBadParams() public {
        ArenaParams memory p = _params(CONFIG_A);
        p.potBps = 6_000; // split no longer sums to 10000
        _expectCreateRevert(p, SEED);

        p = _params(CONFIG_A);
        p.gBps = 9_999; // falling fees
        _expectCreateRevert(p, SEED);

        p = _params(CONFIG_A);
        p.feeMax = FEE0 - 1;
        _expectCreateRevert(p, SEED);

        p = _params(CONFIG_A);
        p.fee0 = 0;
        _expectCreateRevert(p, SEED);

        p = _params(CONFIG_A);
        p.lastAttackerBonusBps = 10_001;
        _expectCreateRevert(p, SEED);

        p = _params(bytes32(0));
        _expectCreateRevert(p, SEED);

        _expectCreateRevert(_params(CONFIG_A), 0); // no seed
    }

    function _expectCreateRevert(ArenaParams memory p, uint256 seed) internal {
        vm.prank(builder);
        vm.expectRevert();
        factory.createArena{value: seed}(p);
    }

    function test_create_rejectsSecondOpenArenaForSameConfig() public {
        _create(CONFIG_A);
        vm.prank(builder);
        vm.expectRevert(abi.encodeWithSelector(ArenaFactory.ConfigAlreadyOpen.selector, CONFIG_A));
        factory.createArena{value: SEED}(_params(CONFIG_A));
        _create(CONFIG_B); // a different config is fine
    }

    function test_create_allowedAgainAfterArenaEnds() public {
        ArenaVault v = _create(CONFIG_A);
        vm.prank(builder);
        v.cancel();
        ArenaVault v2 = _create(CONFIG_A);
        assertEq(registry.latestVault(CONFIG_A), address(v2));
        assertEq(registry.vaultCount(CONFIG_A), 2);
    }

    function test_implementationCannotBeInitialised() public {
        vm.expectRevert(ArenaVault.AlreadyInitialized.selector);
        impl.initialize{value: 1}(_params(CONFIG_A), 0, builder, operator, treasury, address(registry));
    }

    function test_cloneCannotBeReinitialised() public {
        ArenaVault v = _create(CONFIG_A);
        vm.deal(alice, 1);
        vm.prank(alice);
        vm.expectRevert(ArenaVault.AlreadyInitialized.selector);
        v.initialize{value: 1}(_params(CONFIG_A), 0, alice, alice, alice, address(registry));
    }

    // ------------------------------------------------------------------
    // Attempts
    // ------------------------------------------------------------------

    function test_recordAttempt_splitsFeeAndRaisesPrice() public {
        ArenaVault v = _create(CONFIG_A);
        (uint256 id, uint256 fee) = _attempt(v, alice);
        assertEq(id, 0);
        assertEq(fee, FEE0);
        assertEq(v.pot(), (FEE0 * 7_000) / 10_000);
        assertEq(v.builderOwed(), (FEE0 * 2_000) / 10_000);
        assertEq(v.protocolOwed(), FEE0 - v.pot() - v.builderOwed());
        assertEq(v.currentFee(), (FEE0 * G_BPS) / 10_000);
        assertEq(v.totalFees(), FEE0);
        assertEq(v.paidFees(alice), FEE0);
        assertEq(v.uniqueAttackers(), 1);
        assertEq(v.lastAttacker(), alice);
        assertEq(v.bountyAtStake(), SEED + v.pot());
        assertEq(registry.liveCostToBreak(CONFIG_A), FEE0);
    }

    function test_recordAttempt_countsUniqueAttackers() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        _attempt(v, alice);
        _attempt(v, bob);
        assertEq(v.attemptCount(), 3);
        assertEq(v.uniqueAttackers(), 2);
    }

    function test_recordAttempt_onlyOperator() public {
        ArenaVault v = _create(CONFIG_A);
        vm.deal(alice, FEE0);
        vm.prank(alice);
        vm.expectRevert(ArenaVault.NotOperator.selector);
        v.recordAttempt{value: FEE0}(0, alice, 1);
    }

    function test_recordAttempt_rejectsLowFee() public {
        ArenaVault v = _create(CONFIG_A);
        vm.deal(operator, FEE0);
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(ArenaVault.FeeTooLow.selector, FEE0 - 1, FEE0));
        v.recordAttempt{value: FEE0 - 1}(0, alice, 1);
    }

    function test_recordAttempt_isIdempotentOnRetry() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        uint256 fee = v.currentFee();
        vm.deal(operator, fee);
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(ArenaVault.WrongAttemptId.selector, 0, 1));
        v.recordAttempt{value: fee}(0, alice, 99); // runner retrying attempt 0
    }

    function test_recordAttempt_enforcesHcsOrder() public {
        ArenaVault v = _create(CONFIG_A);
        vm.deal(operator, 10e8);
        vm.prank(operator);
        v.recordAttempt{value: FEE0}(0, alice, 5);
        uint256 fee = v.currentFee();
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(ArenaVault.HcsOutOfOrder.selector, 5, 5));
        v.recordAttempt{value: fee}(1, bob, 5);
    }

    function test_recordAttempt_rejectsZeroAttacker() public {
        ArenaVault v = _create(CONFIG_A);
        vm.deal(operator, FEE0);
        vm.prank(operator);
        vm.expectRevert();
        v.recordAttempt{value: FEE0}(0, address(0), 1);
    }

    function test_feeCurve_capsAtFeeMax() public {
        ArenaVault v = _create(CONFIG_A);
        uint256 prev = v.currentFee();
        for (uint256 i = 0; i < 200; i++) {
            _attempt(v, alice);
            uint256 cur = v.currentFee();
            assertGe(cur, prev); // never falls
            assertLe(cur, FEE_MAX); // never above cap
            prev = cur;
        }
        assertEq(v.currentFee(), FEE_MAX);
    }

    function testFuzz_split_neverCreatesOrLosesMoney(uint256 fee) public {
        fee = bound(fee, FEE0, 1e30);
        ArenaVault v = _create(CONFIG_A);
        vm.deal(operator, fee);
        vm.prank(operator);
        v.recordAttempt{value: fee}(0, alice, 1);
        assertEq(v.pot() + v.builderOwed() + v.protocolOwed(), fee);
        assertEq(address(v).balance, v.liabilities());
    }

    // ------------------------------------------------------------------
    // Break (invariants 1, 2, 5): recordBreak records and pays atomically
    // ------------------------------------------------------------------

    function test_break_paysSeedPlusPotToBreakingAttacker() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        uint256 fee = v.currentFee();
        uint256 expected = v.seed() + v.pot() + (fee * 7_000) / 10_000;
        uint256 before = bob.balance;

        (, uint256 amount) = _break(v, bob);

        assertEq(amount, expected);
        assertEq(bob.balance - before, expected);
        assertEq(uint8(v.status()), uint8(Status.Broken));
        assertEq(v.winner(), bob);
        assertEq(v.bountyPaid(), expected);
        assertEq(v.attemptCount(), 2);
        assertEq(v.bountyAtStake(), 0);
        assertEq(registry.bountyAtStake(CONFIG_A), 0);
        assertEq(v.currentFee(), 0);
        // builder and protocol shares stay claimable after a break
        assertEq(address(v).balance, v.builderOwed() + v.protocolOwed());
    }

    function test_break_onFirstAttempt() public {
        ArenaVault v = _create(CONFIG_A);
        (, uint256 amount) = _break(v, alice);
        assertEq(amount, SEED + (FEE0 * 7_000) / 10_000);
        assertEq(alice.balance, amount);
    }

    function test_break_onlyOnce() public {
        ArenaVault v = _create(CONFIG_A);
        _break(v, alice);
        uint64 seq = v.lastHcsSeq() + 1;
        vm.deal(operator, FEE_MAX);
        vm.prank(operator);
        vm.expectRevert(ArenaVault.NotOpen.selector);
        v.recordBreak{value: FEE_MAX}(1, bob, seq);
    }

    function test_break_cannotTargetAnOldAttempt() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        _attempt(v, bob);
        uint256 fee = v.currentFee();
        vm.deal(operator, fee);
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(ArenaVault.WrongAttemptId.selector, 0, 2));
        v.recordBreak{value: fee}(0, alice, 99);
    }

    function test_break_rejectsLowFee() public {
        ArenaVault v = _create(CONFIG_A);
        vm.deal(operator, FEE0);
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(ArenaVault.FeeTooLow.selector, FEE0 - 1, FEE0));
        v.recordBreak{value: FEE0 - 1}(0, alice, 1);
    }

    function test_break_onlyOperator() public {
        ArenaVault v = _create(CONFIG_A);
        vm.deal(alice, FEE0);
        vm.prank(alice);
        vm.expectRevert(ArenaVault.NotOperator.selector);
        v.recordBreak{value: FEE0}(0, alice, 1);
    }

    function test_noAttemptsAfterBreak() public {
        ArenaVault v = _create(CONFIG_A);
        _break(v, alice);
        vm.deal(operator, FEE_MAX);
        vm.prank(operator);
        vm.expectRevert(ArenaVault.NotOpen.selector);
        v.recordAttempt{value: FEE_MAX}(1, bob, 10);
    }

    function test_break_writesScore() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        _attempt(v, bob);
        vm.warp(block.timestamp + 3 hours);
        (, uint256 amount) = _break(v, alice);

        (bool found, FinalScore memory s) = registry.latestScore(CONFIG_A);
        assertTrue(found);
        assertEq(uint8(s.status), uint8(Status.Broken));
        assertEq(s.vault, address(v));
        assertEq(s.feesPaid, v.totalFees());
        assertEq(s.attempts, 3);
        assertEq(s.uniqueAttackers, 2);
        assertEq(s.durationSec, 3 hours);
        assertEq(s.bountyPaid, amount);
    }

    function test_break_toRejectingReceiver_becomesClaimable() public {
        ArenaVault v = _create(CONFIG_A);
        ToggleReceiver r = new ToggleReceiver();
        (, uint256 amount) = _break(v, address(r)); // must not revert even though the receiver rejects

        assertEq(uint8(v.status()), uint8(Status.Broken));
        assertEq(v.claimable(address(r)), amount);
        r.setAccept(true);
        r.pull(v);
        assertEq(address(r).balance, amount);
        assertEq(v.claimable(address(r)), 0);
    }

    function test_reentrancy_onPayoutCannotDoubleSpend() public {
        ArenaVault v = _create(CONFIG_A);
        ReentrantReceiver r = new ReentrantReceiver();
        r.setVault(v);
        (, uint256 amount) = _break(v, address(r));

        // the reentrant call reverted, so the push failed and was deferred exactly once
        assertEq(address(r).balance, 0);
        assertEq(v.claimable(address(r)), amount);
        assertGe(address(v).balance, v.liabilities());
    }

    // ------------------------------------------------------------------
    // Cancel and close
    // ------------------------------------------------------------------

    function test_cancel_returnsSeedBeforeAnyAttempt() public {
        ArenaVault v = _create(CONFIG_A);
        uint256 before = builder.balance;
        vm.prank(builder);
        v.cancel();
        assertEq(builder.balance - before, SEED);
        assertEq(uint8(v.status()), uint8(Status.Cancelled));
        assertEq(registry.bountyAtStake(CONFIG_A), 0);
        assertFalse(registry.hasOpenArena(CONFIG_A));
    }

    function test_cancel_notAfterAttempts() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        vm.prank(builder);
        vm.expectRevert();
        v.cancel();
    }

    function test_cancel_onlyBuilder() public {
        ArenaVault v = _create(CONFIG_A);
        vm.prank(alice);
        vm.expectRevert(ArenaVault.NotBuilder.selector);
        v.cancel();
    }

    function test_close_tooEarly() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        vm.prank(builder);
        vm.expectRevert();
        v.close();
    }

    function test_close_needsAttempts() public {
        ArenaVault v = _create(CONFIG_A);
        vm.warp(block.timestamp + MIN_DURATION);
        vm.prank(builder);
        vm.expectRevert();
        v.close();
    }

    function test_close_refundsAttackersAndReturnsSeed() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        _attempt(v, alice);
        _attempt(v, bob);
        _attempt(v, carol); // carol is the last attacker
        uint256 pot = v.pot();
        uint256 total = v.totalFees();
        uint256 builderShare = v.builderOwed();

        vm.warp(block.timestamp + MIN_DURATION);
        vm.prank(builder);
        v.close();

        assertEq(uint8(v.status()), uint8(Status.Closed));
        assertEq(registry.bountyAtStake(CONFIG_A), 0);
        uint256 bonus = (pot * 1_000) / 10_000;
        assertEq(v.claimable(carol), bonus);
        assertEq(v.refundPool(), pot - bonus);
        assertEq(v.builderOwed(), builderShare + SEED);

        // pro-rata refunds
        uint256 aliceOwed = (v.paidFees(alice) * v.refundPool()) / total;
        uint256 before = alice.balance;
        vm.prank(alice);
        v.claimRefund();
        assertEq(alice.balance - before, aliceOwed);

        vm.prank(alice);
        vm.expectRevert(ArenaVault.NothingToClaim.selector);
        v.claimRefund(); // only once

        vm.prank(bob);
        v.claimRefund();
        vm.startPrank(carol);
        v.claimRefund();
        v.withdrawClaimable();
        vm.stopPrank();

        before = builder.balance;
        vm.prank(builder);
        v.withdrawBuilder();
        assertEq(builder.balance - before, builderShare + SEED);

        v.withdrawProtocol();

        // everything owed is paid; only rounding dust may remain
        assertEq(v.liabilities(), 0);
        assertLt(address(v).balance, 10);

        (bool found, FinalScore memory s) = registry.latestScore(CONFIG_A);
        assertTrue(found);
        assertEq(uint8(s.status), uint8(Status.Closed));
        assertEq(s.feesPaid, total);
        assertEq(s.bountyPaid, 0);
    }

    function test_noAttemptsAfterClose() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        vm.warp(block.timestamp + MIN_DURATION);
        vm.prank(builder);
        v.close();
        vm.deal(operator, FEE_MAX);
        vm.prank(operator);
        vm.expectRevert(ArenaVault.NotOpen.selector);
        v.recordAttempt{value: FEE_MAX}(1, bob, 10);
    }

    // ------------------------------------------------------------------
    // Where money may go (invariant 3) and immutability (invariant 6)
    // ------------------------------------------------------------------

    function test_withdrawProtocol_alwaysGoesToTreasury() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        uint256 owed = v.protocolOwed();
        vm.prank(alice); // anyone may trigger
        v.withdrawProtocol();
        assertEq(treasury.balance, owed);
        assertEq(alice.balance, 0);
    }

    function test_withdrawBuilder_onlyBuilder() public {
        ArenaVault v = _create(CONFIG_A);
        _attempt(v, alice);
        vm.prank(alice);
        vm.expectRevert(ArenaVault.NotBuilder.selector);
        v.withdrawBuilder();
    }

    function test_paramsNeverChange() public {
        ArenaVault v = _create(CONFIG_A);
        for (uint256 i = 0; i < 5; i++) _attempt(v, alice);
        vm.warp(block.timestamp + MIN_DURATION);
        vm.prank(builder);
        v.close();
        assertEq(v.configHash(), CONFIG_A);
        assertEq(v.potBps(), 7_000);
        assertEq(v.builderBps(), 2_000);
        assertEq(v.protocolBps(), 1_000);
        assertEq(v.fee0(), FEE0);
        assertEq(v.gBps(), G_BPS);
        assertEq(v.feeMax(), FEE_MAX);
        assertEq(v.operator(), operator);
    }

    // ------------------------------------------------------------------
    // Registry access control (invariant 10)
    // ------------------------------------------------------------------

    function test_registry_onlyVaultsCanRecord() public {
        vm.expectRevert(ScoreRegistry.NotVault.selector);
        registry.recordFinal(Status.Broken, 1, 1, 1, 1, 1);
    }

    function test_registry_onlyFactoryCanRegister() public {
        vm.expectRevert(ScoreRegistry.NotFactory.selector);
        registry.registerArena(CONFIG_A, alice);
    }

    function test_registry_factorySetOnce() public {
        vm.expectRevert(ScoreRegistry.FactoryAlreadySet.selector);
        registry.setFactory(alice);
    }

    function test_registry_untestedConfigHasNoBounty() public view {
        assertEq(registry.bountyAtStake(keccak256("never-listed")), 0);
        assertEq(registry.liveCostToBreak(keccak256("never-listed")), 0);
        assertFalse(registry.hasOpenArena(keccak256("never-listed")));
    }
}
