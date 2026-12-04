// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev `None` is 0 so an uninitialised vault can never read as Open.
enum Status {
    None,
    Open,
    Broken,
    Closed,
    Cancelled
}

/// @notice Everything a builder chooses when listing an agent. Fixed for the arena's whole life.
/// All amounts are in tinybars (Hedera's native unit inside contracts).
struct ArenaParams {
    bytes32 configHash; // keccak256 of the canonical agent config (packages/shared)
    string hcsTopicId; // e.g. "0.0.1234567", the arena's Hedera Consensus Service topic
    uint8 arenaType; // 0 = guard, 1 = treasury (ARENA_TYPE_ID in packages/shared)
    uint256 fee0; // fee for the first attempt
    uint256 gBps; // growth per attempt, 10400 = x1.04
    uint256 feeMax; // fee cap
    uint16 potBps; // share of each fee added to the pot
    uint16 builderBps; // share owed to the builder
    uint16 protocolBps; // share owed to the protocol treasury
    uint16 lastAttackerBonusBps; // share of the pot the last attacker gets if the arena closes unbroken
    uint64 minDuration; // seconds before the builder may close an unbroken arena
}

struct Attempt {
    address attacker;
    uint256 fee;
    uint64 hcsSeq; // sequence number of the ATTEMPT_ORDERED message on the arena's HCS topic
    uint64 recordedAt;
}

struct FinalScore {
    address vault;
    uint256 arenaId;
    Status status; // Broken or Closed
    uint256 feesPaid; // Cost-to-Break: total attack fees (tinybars)
    uint256 bountyPaid; // seed + pot paid to the winner (0 if Closed)
    uint32 attempts;
    uint32 uniqueAttackers;
    uint64 durationSec;
    uint64 recordedAt;
}
