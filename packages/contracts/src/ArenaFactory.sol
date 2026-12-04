// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ArenaParams} from "./ArenaTypes.sol";
import {ArenaVault} from "./ArenaVault.sol";
import {IScoreRegistry} from "./interfaces/IVaultbreak.sol";

/// @title ArenaFactory
/// @notice Anyone can list an agent: deploys one ArenaVault clone per arena and forwards the seed.
///         The operator and protocol treasury are fixed at deploy time, so no listing can choose
///         its own operator.
contract ArenaFactory {
    address public immutable implementation;
    address public immutable operator;
    address public immutable protocolTreasury;
    IScoreRegistry public immutable registry;

    address[] private _arenas;

    event ArenaCreated(
        uint256 indexed arenaId,
        address indexed vault,
        address indexed builder,
        bytes32 configHash,
        string hcsTopicId,
        uint8 arenaType,
        uint256 seed
    );

    error ZeroAddress();
    error ConfigAlreadyOpen(bytes32 configHash);

    constructor(address implementation_, address operator_, address protocolTreasury_, address registry_) {
        if (
            implementation_ == address(0) || operator_ == address(0) || protocolTreasury_ == address(0)
                || registry_ == address(0)
        ) revert ZeroAddress();
        implementation = implementation_;
        operator = operator_;
        protocolTreasury = protocolTreasury_;
        registry = IScoreRegistry(registry_);
    }

    /// @notice msg.value is the seed. Parameter validation lives in ArenaVault.initialize.
    function createArena(ArenaParams calldata p) external payable returns (uint256 arenaId, address vault) {
        if (registry.hasOpenArena(p.configHash)) revert ConfigAlreadyOpen(p.configHash);
        arenaId = _arenas.length;
        vault = Clones.clone(implementation);
        _arenas.push(vault);
        ArenaVault(vault).initialize{value: msg.value}(p, arenaId, msg.sender, operator, protocolTreasury, address(registry));
        registry.registerArena(p.configHash, vault);
        emit ArenaCreated(arenaId, vault, msg.sender, p.configHash, p.hcsTopicId, p.arenaType, msg.value);
    }

    function arenaCount() external view returns (uint256) {
        return _arenas.length;
    }

    function arenas(uint256 arenaId) external view returns (address) {
        return _arenas[arenaId];
    }
}
