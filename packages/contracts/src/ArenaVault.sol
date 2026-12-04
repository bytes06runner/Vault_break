// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ArenaParams, Attempt, Status} from "./ArenaTypes.sol";
import {IScoreRegistry} from "./interfaces/IVaultbreak.sol";

/// @title ArenaVault
/// @notice Holds one arena's money: the builder's seed, the fee-funded pot, and the owed shares.
///         Money can only leave to the breaking attacker, the builder, the protocol treasury,
///         or attackers claiming refunds / the last-attacker bonus after an unbroken close.
/// @dev Deployed as an EIP-1167 clone by ArenaFactory. All amounts are tinybars.
contract ArenaVault is ReentrancyGuard {
    uint256 private constant BPS = 10_000;

    // --- identity (set once in initialize) ---
    bool private _initialized;
    address public factory;
    uint256 public arenaId;
    address public builder;
    address public operator;
    address public protocolTreasury;
    IScoreRegistry public registry;
    bytes32 public configHash;
    string public hcsTopicId;
    uint8 public arenaType;

    // --- fee curve and split (immutable after initialize) ---
    uint256 public fee0;
    uint256 public gBps;
    uint256 public feeMax;
    uint16 public potBps;
    uint16 public builderBps;
    uint16 public protocolBps;
    uint16 public lastAttackerBonusBps;
    uint64 public minDuration;

    // --- live state ---
    Status public status;
    uint64 public openedAt;
    uint64 public endedAt;
    uint256 public nextFee;
    uint256 public seed;
    uint256 public pot;
    uint256 public builderOwed;
    uint256 public protocolOwed;
    uint256 public totalFees;
    uint256 public attemptCount;
    uint32 public uniqueAttackers;
    uint64 public lastHcsSeq;
    address public lastAttacker;
    address public winner;
    uint256 public bountyPaid;

    // --- after an unbroken close ---
    uint256 public refundPool;
    uint256 public refundsPaid;
    uint256 public claimableTotal;

    mapping(uint256 => Attempt) public attempts;
    mapping(address => uint256) public paidFees;
    mapping(address => bool) public refundClaimed;
    /// @notice Money owed to an address whose push payment failed, or the last-attacker bonus.
    mapping(address => uint256) public claimable;

    event ArenaOpened(uint256 indexed arenaId, address indexed builder, bytes32 indexed configHash, uint256 seed);
    event AttemptRecorded(
        uint256 indexed id, address indexed attacker, uint256 fee, uint64 hcsSeq, uint256 pot, uint256 nextFee
    );
    event Broken(uint256 indexed id, address indexed attacker, uint256 amount, uint256 totalFees);
    event Closed(address indexed lastAttacker, uint256 bonus, uint256 refundPool, uint256 totalFees);
    event Cancelled(uint256 seedReturned);
    event Paid(address indexed to, uint256 amount, bytes32 indexed reason);
    event PaymentDeferred(address indexed to, uint256 amount, bytes32 indexed reason);

    error AlreadyInitialized();
    error NotOperator();
    error NotBuilder();
    error NotOpen();
    error BadParams(string why);
    error FeeTooLow(uint256 sent, uint256 required);
    error WrongAttemptId(uint256 given, uint256 expected);
    error HcsOutOfOrder(uint64 given, uint64 last);
    error TooEarly(uint64 allowedAt);
    error NothingToClaim();
    error TransferFailed();

    modifier onlyOperator() {
        if (msg.sender != operator) revert NotOperator();
        _;
    }

    modifier onlyBuilder() {
        if (msg.sender != builder) revert NotBuilder();
        _;
    }

    modifier whenOpen() {
        if (status != Status.Open) revert NotOpen();
        _;
    }

    /// @dev Locks the implementation contract so only clones can be initialised.
    constructor() {
        _initialized = true;
    }

    function initialize(
        ArenaParams calldata p,
        uint256 arenaId_,
        address builder_,
        address operator_,
        address protocolTreasury_,
        address registry_
    ) external payable {
        if (_initialized) revert AlreadyInitialized();
        _initialized = true;

        if (msg.value == 0) revert BadParams("seed");
        if (builder_ == address(0) || operator_ == address(0) || protocolTreasury_ == address(0)) {
            revert BadParams("zero address");
        }
        if (registry_ == address(0)) revert BadParams("registry");
        if (p.configHash == bytes32(0)) revert BadParams("configHash");
        if (uint256(p.potBps) + p.builderBps + p.protocolBps != BPS) revert BadParams("split");
        if (p.fee0 == 0 || p.gBps < BPS || p.feeMax < p.fee0) revert BadParams("fee curve");
        if (p.lastAttackerBonusBps > BPS) revert BadParams("bonus");

        factory = msg.sender;
        arenaId = arenaId_;
        builder = builder_;
        operator = operator_;
        protocolTreasury = protocolTreasury_;
        registry = IScoreRegistry(registry_);
        configHash = p.configHash;
        hcsTopicId = p.hcsTopicId;
        arenaType = p.arenaType;
        fee0 = p.fee0;
        gBps = p.gBps;
        feeMax = p.feeMax;
        potBps = p.potBps;
        builderBps = p.builderBps;
        protocolBps = p.protocolBps;
        lastAttackerBonusBps = p.lastAttackerBonusBps;
        minDuration = p.minDuration;

        status = Status.Open;
        openedAt = uint64(block.timestamp);
        nextFee = p.fee0;
        seed = msg.value;

        emit ArenaOpened(arenaId_, builder_, p.configHash, msg.value);
    }

    // ------------------------------------------------------------------
    // Operator: record paid attempts in HCS order, release on a break
    // ------------------------------------------------------------------

    /// @notice Records one paid attempt the agent survived. The runner calls this only after the
    ///         attempt has been judged, so every recorded attempt is final.
    /// @dev `id` must equal attemptCount (makes runner retries idempotent) and `hcsSeq` must be higher
    ///      than the last one (onchain order == HCS consensus order). The whole msg.value is the fee:
    ///      the runner forwards exactly the x402 amount the attacker paid, which may exceed nextFee
    ///      when an earlier queued attempt was refunded; the excess is split like any fee.
    function recordAttempt(uint256 id, address attacker, uint64 hcsSeq) external payable onlyOperator whenOpen {
        _record(id, attacker, hcsSeq);
    }

    /// @notice Records the attempt that broke the agent and pays seed + pot to its attacker in the
    ///         same transaction. Recording and paying atomically means there is no window in which
    ///         another attempt could be recorded first, and no "release an old attempt later" path.
    function recordBreak(uint256 id, address attacker, uint64 hcsSeq)
        external
        payable
        nonReentrant
        onlyOperator
        whenOpen
    {
        _record(id, attacker, hcsSeq);

        uint256 amount = seed + pot;
        status = Status.Broken;
        endedAt = uint64(block.timestamp);
        winner = attacker;
        bountyPaid = amount;
        seed = 0;
        pot = 0;

        registry.recordFinal(Status.Broken, totalFees, amount, uint32(attemptCount), uniqueAttackers, endedAt - openedAt);
        emit Broken(id, attacker, amount, totalFees);
        _pushOrDefer(attacker, amount, "bounty");
    }

    function _record(uint256 id, address attacker, uint64 hcsSeq) private {
        if (id != attemptCount) revert WrongAttemptId(id, attemptCount);
        if (attacker == address(0)) revert BadParams("attacker");
        if (hcsSeq <= lastHcsSeq) revert HcsOutOfOrder(hcsSeq, lastHcsSeq);
        if (msg.value < nextFee) revert FeeTooLow(msg.value, nextFee);

        uint256 fee = msg.value;
        uint256 toPot = (fee * potBps) / BPS;
        uint256 toBuilder = (fee * builderBps) / BPS;
        uint256 toProtocol = fee - toPot - toBuilder; // protocol takes rounding dust

        pot += toPot;
        builderOwed += toBuilder;
        protocolOwed += toProtocol;
        totalFees += fee;

        if (paidFees[attacker] == 0) uniqueAttackers += 1;
        paidFees[attacker] += fee;

        attempts[id] = Attempt({attacker: attacker, fee: fee, hcsSeq: hcsSeq, recordedAt: uint64(block.timestamp)});
        attemptCount = id + 1;
        lastAttacker = attacker;
        lastHcsSeq = hcsSeq;

        uint256 n = (nextFee * gBps) / BPS;
        nextFee = n > feeMax ? feeMax : n;

        emit AttemptRecorded(id, attacker, fee, hcsSeq, pot, nextFee);
    }

    // ------------------------------------------------------------------
    // Builder: cancel before any attempt, or close after minDuration
    // ------------------------------------------------------------------

    function cancel() external nonReentrant onlyBuilder whenOpen {
        if (attemptCount != 0) revert BadParams("attempts exist");
        uint256 amount = seed;
        seed = 0;
        status = Status.Cancelled;
        endedAt = uint64(block.timestamp);
        emit Cancelled(amount);
        _pushOrDefer(builder, amount, "seed");
    }

    /// @notice Ends an unbroken arena. The seed returns to the builder; the fee-funded pot goes
    ///         `lastAttackerBonusBps` to the last attacker and the rest back to attackers pro rata.
    function close() external nonReentrant onlyBuilder whenOpen {
        if (attemptCount == 0) revert BadParams("no attempts, use cancel");
        uint64 allowedAt = openedAt + minDuration;
        if (block.timestamp < allowedAt) revert TooEarly(allowedAt);

        uint256 bonus = (pot * lastAttackerBonusBps) / BPS;
        status = Status.Closed;
        endedAt = uint64(block.timestamp);
        refundPool = pot - bonus;
        claimable[lastAttacker] += bonus;
        claimableTotal += bonus;
        builderOwed += seed;
        seed = 0;
        pot = 0;

        registry.recordFinal(Status.Closed, totalFees, 0, uint32(attemptCount), uniqueAttackers, endedAt - openedAt);
        emit Closed(lastAttacker, bonus, refundPool, totalFees);
    }

    // ------------------------------------------------------------------
    // Pull payments
    // ------------------------------------------------------------------

    function refundOwed(address attacker) public view returns (uint256) {
        if (status != Status.Closed || refundClaimed[attacker] || totalFees == 0) return 0;
        return (paidFees[attacker] * refundPool) / totalFees;
    }

    function claimRefund() external nonReentrant {
        uint256 amount = refundOwed(msg.sender);
        if (amount == 0) revert NothingToClaim();
        refundClaimed[msg.sender] = true;
        refundsPaid += amount;
        _send(msg.sender, amount, "refund");
    }

    function withdrawClaimable() external nonReentrant {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        claimableTotal -= amount;
        _send(msg.sender, amount, "claimable");
    }

    function withdrawBuilder() external nonReentrant onlyBuilder {
        uint256 amount = builderOwed;
        if (amount == 0) revert NothingToClaim();
        builderOwed = 0;
        _send(builder, amount, "builder");
    }

    /// @notice Anyone may trigger; the money can only go to the protocol treasury.
    function withdrawProtocol() external nonReentrant {
        uint256 amount = protocolOwed;
        if (amount == 0) revert NothingToClaim();
        protocolOwed = 0;
        _send(protocolTreasury, amount, "protocol");
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// @notice The price of the next attempt; this is what the x402 402-response quotes.
    function currentFee() external view returns (uint256) {
        return status == Status.Open ? nextFee : 0;
    }

    /// @notice Money anyone can win right now by breaking this exact config. Zero unless Open.
    function bountyAtStake() external view returns (uint256) {
        return status == Status.Open ? seed + pot : 0;
    }

    /// @notice Everything the vault still owes. Its balance must never drop below this.
    function liabilities() external view returns (uint256) {
        return seed + pot + builderOwed + protocolOwed + claimableTotal + (refundPool - refundsPaid);
    }

    // ------------------------------------------------------------------
    // Internal
    // ------------------------------------------------------------------

    /// @dev A failed push (e.g. receiver rejects HBAR) becomes a claimable balance instead of
    ///      reverting, so one bad receiver can never block a settlement.
    function _pushOrDefer(address to, uint256 amount, bytes32 reason) private {
        if (amount == 0) return;
        (bool ok,) = payable(to).call{value: amount}("");
        if (ok) {
            emit Paid(to, amount, reason);
        } else {
            claimable[to] += amount;
            claimableTotal += amount;
            emit PaymentDeferred(to, amount, reason);
        }
    }

    function _send(address to, uint256 amount, bytes32 reason) private {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Paid(to, amount, reason);
    }
}
