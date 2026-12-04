// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Status} from "../ArenaTypes.sol";

interface IArenaVault {
    function configHash() external view returns (bytes32);
    function status() external view returns (Status);
    function bountyAtStake() external view returns (uint256);
    function totalFees() external view returns (uint256);
    function arenaId() external view returns (uint256);
    function builder() external view returns (address);
}

interface IScoreRegistry {
    function registerArena(bytes32 configHash, address vault) external;
    function recordFinal(
        Status status,
        uint256 feesPaid,
        uint256 bountyPaid,
        uint32 attempts,
        uint32 uniqueAttackers,
        uint64 durationSec
    ) external;
    function hasOpenArena(bytes32 configHash) external view returns (bool);
    function bountyAtStake(bytes32 configHash) external view returns (uint256);
    function latestVault(bytes32 configHash) external view returns (address);
}
