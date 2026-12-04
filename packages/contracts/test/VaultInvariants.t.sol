// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Base} from "./Base.t.sol";
import {Status} from "../src/ArenaTypes.sol";
import {ArenaVault} from "../src/ArenaVault.sol";

/// @dev Drives one vault through random sequences of every external action.
contract VaultHandler is Test {
    ArenaVault public vault;
    address public operator;
    address public builder;
    address[] public attackers;

    uint256 public ghostIn; // seed + every fee
    uint256 public ghostBountyPayouts; // number of successful release() calls
    uint256 public ghostAttemptsAfterEnd; // attempts recorded while not Open (must stay 0)
    uint256 public ghostStaleBreaks; // breaks that targeted an already-recorded attempt id (must stay 0)
    uint256 public ghostAttemptsRecorded; // proves the fuzzer actually reaches the attempt path

    constructor(ArenaVault v, address operator_, address builder_, address[] memory attackers_) {
        vault = v;
        operator = operator_;
        builder = builder_;
        attackers = attackers_;
        ghostIn = address(v).balance;
    }

    function attempt(uint256 who, uint256 extra) external {
        address a = attackers[who % attackers.length];
        bool wasOpen = vault.status() == Status.Open;
        uint256 fee = vault.nextFee() + bound(extra, 0, 1e8); // overpaying is allowed
        uint256 id = vault.attemptCount();
        uint64 seq = vault.lastHcsSeq() + 1; // read before prank: calls in the arguments would consume it
        vm.deal(operator, fee);
        vm.prank(operator);
        try vault.recordAttempt{value: fee}(id, a, seq) {
            ghostIn += fee;
            ghostAttemptsRecorded++;
            if (!wasOpen) ghostAttemptsAfterEnd++;
        } catch {}
    }

    function breakNow(uint256 who) external {
        address a = attackers[who % attackers.length];
        bool wasOpen = vault.status() == Status.Open;
        uint256 fee = vault.nextFee();
        uint256 id = vault.attemptCount();
        uint64 seq = vault.lastHcsSeq() + 1;
        vm.deal(operator, fee);
        vm.prank(operator);
        try vault.recordBreak{value: fee}(id, a, seq) {
            ghostIn += fee;
            ghostBountyPayouts++;
            if (!wasOpen) ghostAttemptsAfterEnd++;
        } catch {}
    }

    /// @dev The operator trying to break with a stale id must always fail.
    function breakStale(uint256 back) external {
        uint256 count = vault.attemptCount();
        if (count == 0) return;
        uint256 id = count - 1 - bound(back, 0, count - 1);
        uint256 fee = vault.nextFee();
        uint64 seq = vault.lastHcsSeq() + 1;
        vm.deal(operator, fee);
        vm.prank(operator);
        try vault.recordBreak{value: fee}(id, attackers[0], seq) {
            ghostStaleBreaks++;
        } catch {}
    }

    function close(uint256 jump) external {
        vm.warp(block.timestamp + bound(jump, 0, 2 days));
        vm.prank(builder);
        try vault.close() {} catch {}
    }

    function cancel() external {
        vm.prank(builder);
        try vault.cancel() {} catch {}
    }

    function claimRefund(uint256 who) external {
        vm.prank(attackers[who % attackers.length]);
        try vault.claimRefund() {} catch {}
    }

    function withdrawClaimable(uint256 who) external {
        vm.prank(attackers[who % attackers.length]);
        try vault.withdrawClaimable() {} catch {}
    }

    function withdrawBuilder() external {
        vm.prank(builder);
        try vault.withdrawBuilder() {} catch {}
    }

    function withdrawProtocol() external {
        try vault.withdrawProtocol() {} catch {}
    }
}

contract VaultInvariantsTest is Base {
    VaultHandler internal handler;
    ArenaVault internal vault;

    function setUp() public override {
        super.setUp();
        vault = _create(CONFIG_A);
        address[] memory attackers = new address[](3);
        attackers[0] = alice;
        attackers[1] = bob;
        attackers[2] = carol;
        handler = new VaultHandler(vault, operator, builder, attackers);
        targetContract(address(handler));
    }

    /// Guards against a vacuous suite: the handler must be able to record attempts and break the arena.
    function test_handlerReachesEveryPath() public {
        handler.attempt(0, 0);
        handler.attempt(1, 5);
        assertEq(handler.ghostAttemptsRecorded(), 2);
        handler.breakStale(0);
        assertEq(handler.ghostStaleBreaks(), 0);
        handler.breakNow(2);
        assertEq(handler.ghostBountyPayouts(), 1);
        handler.attempt(2, 0);
        assertEq(handler.ghostAttemptsRecorded(), 2); // closed for business after the break
        handler.breakNow(0);
        assertEq(handler.ghostBountyPayouts(), 1); // never twice
    }

    /// Invariant 4: outflows never exceed inflows, and the vault can always pay what it owes.
    function invariant_solvent() public view {
        assertGe(address(vault).balance, vault.liabilities());
        assertLe(handler.ghostIn() - address(vault).balance, handler.ghostIn());
    }

    /// Invariant 1: the bounty is paid at most once.
    function invariant_bountyPaidAtMostOnce() public view {
        assertLe(handler.ghostBountyPayouts(), 1);
    }

    /// Invariant 2: a payout can only go to the attempt being recorded, never an old one.
    function invariant_noStaleBreaks() public view {
        assertEq(handler.ghostStaleBreaks(), 0);
    }

    /// Invariant 5: no attempt is recorded after the arena ends.
    function invariant_noAttemptsAfterEnd() public view {
        assertEq(handler.ghostAttemptsAfterEnd(), 0);
    }

    /// Invariant 6: config and split never change.
    function invariant_paramsImmutable() public view {
        assertEq(vault.configHash(), CONFIG_A);
        assertEq(uint256(vault.potBps()) + vault.builderBps() + vault.protocolBps(), 10_000);
        assertEq(vault.operator(), operator);
    }

    /// Bounty at Stake is zero whenever the arena is not open.
    function invariant_bountyOnlyWhileOpen() public view {
        if (vault.status() != Status.Open) {
            assertEq(vault.bountyAtStake(), 0);
            assertEq(registry.bountyAtStake(CONFIG_A), 0);
        }
    }
}
