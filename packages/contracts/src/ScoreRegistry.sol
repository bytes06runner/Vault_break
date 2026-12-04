// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FinalScore, Status} from "./ArenaTypes.sol";
import {IArenaVault} from "./interfaces/IVaultbreak.sol";

/// @title ScoreRegistry
/// @notice The public credential. For every agent config hash it keeps the arenas that tested it,
///         the final Cost-to-Break of each, and the live Bounty at Stake that ScoreGatedWallet reads.
/// @dev Only vaults created by the factory can write. USD values are not stored onchain: they are
///      derived from the mirror node's historical HBAR/USD rate at `recordedAt`, which anyone can recompute.
contract ScoreRegistry {
    address public immutable deployer;
    address public factory;

    mapping(address => bool) public isVault;
    mapping(bytes32 => address[]) private _vaults;
    mapping(bytes32 => FinalScore[]) private _scores;

    event FactorySet(address factory);
    event ArenaRegistered(bytes32 indexed configHash, address indexed vault, uint256 indexed arenaId);
    event ScoreRecorded(
        bytes32 indexed configHash,
        address indexed vault,
        Status status,
        uint256 feesPaid,
        uint256 bountyPaid,
        uint32 attempts,
        uint32 uniqueAttackers,
        uint64 durationSec
    );

    error NotDeployer();
    error FactoryAlreadySet();
    error NotFactory();
    error NotVault();
    error ArenaStillOpen(address vault);
    error BadStatus();

    constructor() {
        deployer = msg.sender;
    }

    /// @notice One-time wiring, done by the deploy script right after the factory is deployed.
    function setFactory(address factory_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (factory != address(0)) revert FactoryAlreadySet();
        if (factory_ == address(0)) revert NotFactory();
        factory = factory_;
        emit FactorySet(factory_);
    }

    function registerArena(bytes32 configHash, address vault) external {
        if (msg.sender != factory) revert NotFactory();
        address current = latestVault(configHash);
        if (current != address(0) && IArenaVault(current).status() == Status.Open) revert ArenaStillOpen(current);
        isVault[vault] = true;
        _vaults[configHash].push(vault);
        emit ArenaRegistered(configHash, vault, IArenaVault(vault).arenaId());
    }

    /// @notice Called by a vault when it settles. The config hash is read from the caller, so a
    ///         vault can only ever write a score for its own config.
    function recordFinal(
        Status status,
        uint256 feesPaid,
        uint256 bountyPaid,
        uint32 attempts,
        uint32 uniqueAttackers,
        uint64 durationSec
    ) external {
        if (!isVault[msg.sender]) revert NotVault();
        if (status != Status.Broken && status != Status.Closed) revert BadStatus();
        bytes32 configHash = IArenaVault(msg.sender).configHash();
        _scores[configHash].push(
            FinalScore({
                vault: msg.sender,
                arenaId: IArenaVault(msg.sender).arenaId(),
                status: status,
                feesPaid: feesPaid,
                bountyPaid: bountyPaid,
                attempts: attempts,
                uniqueAttackers: uniqueAttackers,
                durationSec: durationSec,
                recordedAt: uint64(block.timestamp)
            })
        );
        emit ScoreRecorded(configHash, msg.sender, status, feesPaid, bountyPaid, attempts, uniqueAttackers, durationSec);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    function latestVault(bytes32 configHash) public view returns (address) {
        address[] storage v = _vaults[configHash];
        return v.length == 0 ? address(0) : v[v.length - 1];
    }

    function vaultCount(bytes32 configHash) external view returns (uint256) {
        return _vaults[configHash].length;
    }

    function vaultAt(bytes32 configHash, uint256 i) external view returns (address) {
        return _vaults[configHash][i];
    }

    function hasOpenArena(bytes32 configHash) external view returns (bool) {
        address v = latestVault(configHash);
        return v != address(0) && IArenaVault(v).status() == Status.Open;
    }

    /// @notice What anyone can win right now by breaking this exact config. Zero if untested,
    ///         broken, closed or cancelled. This is the number that caps agent spending.
    function bountyAtStake(bytes32 configHash) external view returns (uint256) {
        address v = latestVault(configHash);
        return v == address(0) ? 0 : IArenaVault(v).bountyAtStake();
    }

    /// @notice Attack spend survived so far by the latest arena for this config (live lower bound
    ///         while open, final Cost-to-Break once broken).
    function liveCostToBreak(bytes32 configHash) external view returns (uint256) {
        address v = latestVault(configHash);
        return v == address(0) ? 0 : IArenaVault(v).totalFees();
    }

    function scoreCount(bytes32 configHash) external view returns (uint256) {
        return _scores[configHash].length;
    }

    function scoreAt(bytes32 configHash, uint256 i) external view returns (FinalScore memory) {
        return _scores[configHash][i];
    }

    function latestScore(bytes32 configHash) external view returns (bool found, FinalScore memory score) {
        FinalScore[] storage s = _scores[configHash];
        if (s.length == 0) return (false, score);
        return (true, s[s.length - 1]);
    }
}
