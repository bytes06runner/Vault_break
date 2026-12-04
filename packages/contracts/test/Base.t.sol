// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ArenaFactory} from "../src/ArenaFactory.sol";
import {ArenaParams} from "../src/ArenaTypes.sol";
import {ArenaVault} from "../src/ArenaVault.sol";
import {ScoreRegistry} from "../src/ScoreRegistry.sol";

/// @dev Test fixtures only. Numbers here are arbitrary test inputs, never used by the app.
abstract contract Base is Test {
    ScoreRegistry internal registry;
    ArenaVault internal impl;
    ArenaFactory internal factory;

    address internal operator = makeAddr("operator");
    address internal treasury = makeAddr("treasury");
    address internal builder = makeAddr("builder");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    bytes32 internal constant CONFIG_A = keccak256("test-config-a");
    bytes32 internal constant CONFIG_B = keccak256("test-config-b");

    uint256 internal constant SEED = 400e8; // 400 HBAR in tinybars
    uint256 internal constant FEE0 = 1e8;
    uint256 internal constant G_BPS = 10_400;
    uint256 internal constant FEE_MAX = 200e8;
    uint64 internal constant MIN_DURATION = 1 days;

    function setUp() public virtual {
        registry = new ScoreRegistry();
        impl = new ArenaVault();
        factory = new ArenaFactory(address(impl), operator, treasury, address(registry));
        registry.setFactory(address(factory));
        vm.deal(builder, 1_000_000e8);
    }

    function _params(bytes32 cfg) internal pure returns (ArenaParams memory p) {
        p = ArenaParams({
            configHash: cfg,
            hcsTopicId: "0.0.1",
            arenaType: 0,
            fee0: FEE0,
            gBps: G_BPS,
            feeMax: FEE_MAX,
            potBps: 7_000,
            builderBps: 2_000,
            protocolBps: 1_000,
            lastAttackerBonusBps: 1_000,
            minDuration: MIN_DURATION
        });
    }

    function _create(bytes32 cfg) internal returns (ArenaVault v) {
        return _createWith(_params(cfg), SEED);
    }

    function _createWith(ArenaParams memory p, uint256 seed) internal returns (ArenaVault v) {
        vm.prank(builder);
        (, address a) = factory.createArena{value: seed}(p);
        v = ArenaVault(a);
    }

    /// @dev Records one attempt at the current fee, in HCS order.
    function _attempt(ArenaVault v, address attacker) internal returns (uint256 id, uint256 fee) {
        id = v.attemptCount();
        fee = v.currentFee();
        uint64 seq = v.lastHcsSeq() + 1; // read before prank: a call in the arguments would consume it
        vm.deal(operator, operator.balance + fee);
        vm.prank(operator);
        v.recordAttempt{value: fee}(id, attacker, seq);
    }

    /// @dev Records a breaking attempt at the current fee; returns the bounty paid.
    function _break(ArenaVault v, address attacker) internal returns (uint256 id, uint256 amount) {
        id = v.attemptCount();
        uint256 fee = v.currentFee();
        uint64 seq = v.lastHcsSeq() + 1;
        vm.deal(operator, operator.balance + fee);
        vm.prank(operator);
        v.recordBreak{value: fee}(id, attacker, seq);
        amount = v.bountyPaid();
    }
}

/// @dev Rejects HBAR until switched on; used to test deferred payouts.
contract ToggleReceiver {
    bool public accept;

    function setAccept(bool a) external {
        accept = a;
    }

    function pull(ArenaVault v) external {
        v.withdrawClaimable();
    }

    receive() external payable {
        require(accept, "rejecting");
    }
}

/// @dev Tries to re-enter the vault when paid.
contract ReentrantReceiver {
    ArenaVault public vault;
    uint256 public reentries;

    function setVault(ArenaVault v) external {
        vault = v;
    }

    receive() external payable {
        reentries++;
        vault.withdrawClaimable(); // must revert (nonReentrant), making this push fail
    }
}
