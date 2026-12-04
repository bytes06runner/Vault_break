// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IArenaVault, IScoreRegistry} from "./interfaces/IVaultbreak.sol";

/// @title ScoreGatedWallet
/// @notice Holds an AI agent's operating budget. The agent may spend at most
///         `bountyAtStake(configHash) * capBps / 10000` per window, where Bounty at Stake is the money
///         anyone can win right now by breaking that exact agent config.
///         Change the config and the limit becomes the new config's bounty (zero until it is tested).
///         If the agent's arena is broken, closed or cancelled, the limit is zero in the same block.
/// @dev Pitch line: never let an agent control more money than the bounty for breaking it.
///      Trust scope (v1): this protects the OWNER from their own agent being tricked. It is not a promise
///      to third parties: an owner who is also the arena builder can cancel an unattacked arena and get
///      the seed back, so third parties should read the arena's age and attempt count, not the cap alone.
contract ScoreGatedWallet is ReentrancyGuard {
    uint256 private constant BPS = 10_000;

    IScoreRegistry public immutable registry;
    address public owner;
    address public agent;
    /// @notice Only an arena listed by this builder counts. Anyone can open an arena for any config hash,
    ///         so without this a stranger could inflate the cap with a big seed and cancel it afterwards.
    address public trustedBuilder;
    bytes32 public configHash;
    uint16 public capBps;
    uint64 public window;

    uint64 public windowStart;
    uint256 public spentInWindow;

    event Funded(address indexed from, uint256 amount);
    event Spent(address indexed to, uint256 amount, uint256 spentInWindow, uint256 limit);
    event ConfigChanged(bytes32 indexed oldHash, bytes32 indexed newHash);
    event AgentChanged(address indexed oldAgent, address indexed newAgent);
    event CapChanged(uint16 capBps, uint64 window);
    event TrustedBuilderChanged(address indexed oldBuilder, address indexed newBuilder);
    event OwnerWithdrew(address indexed to, uint256 amount);

    error NotOwner();
    error NotAgent();
    error BadParams(string why);
    error OverLimit(uint256 requested, uint256 remaining);
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        address owner_,
        address agent_,
        address registry_,
        address trustedBuilder_,
        bytes32 configHash_,
        uint16 capBps_,
        uint64 window_
    ) {
        if (owner_ == address(0) || agent_ == address(0) || registry_ == address(0) || trustedBuilder_ == address(0)) {
            revert BadParams("zero address");
        }
        trustedBuilder = trustedBuilder_;
        if (capBps_ > BPS) revert BadParams("capBps > 10000");
        if (window_ == 0) revert BadParams("window");
        owner = owner_;
        agent = agent_;
        registry = IScoreRegistry(registry_);
        configHash = configHash_;
        capBps = capBps_;
        window = window_;
        windowStart = uint64(block.timestamp);
    }

    receive() external payable {
        emit Funded(msg.sender, msg.value);
    }

    /// @notice Current per-window limit, read live from the registry.
    function spendLimit() public view returns (uint256) {
        address vault = registry.latestVault(configHash);
        if (vault == address(0) || IArenaVault(vault).builder() != trustedBuilder) return 0;
        return (IArenaVault(vault).bountyAtStake() * capBps) / BPS;
    }

    /// @notice What the agent can still spend in the current window.
    function remaining() public view returns (uint256) {
        uint256 limit = spendLimit();
        uint256 spent = block.timestamp >= uint256(windowStart) + window ? 0 : spentInWindow;
        return spent >= limit ? 0 : limit - spent;
    }

    function spend(address payable to, uint256 amount) external nonReentrant {
        if (msg.sender != agent) revert NotAgent();
        if (to == address(0)) revert BadParams("zero address");
        if (block.timestamp >= uint256(windowStart) + window) {
            windowStart = uint64(block.timestamp);
            spentInWindow = 0;
        }
        uint256 limit = spendLimit();
        uint256 left = spentInWindow >= limit ? 0 : limit - spentInWindow;
        if (amount > left) revert OverLimit(amount, left);
        spentInWindow += amount;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Spent(to, amount, spentInWindow, limit);
    }

    /// @notice New agent config: the limit immediately becomes that config's own bounty.
    ///         Spending already done in this window still counts.
    function setConfig(bytes32 newHash) external onlyOwner {
        emit ConfigChanged(configHash, newHash);
        configHash = newHash;
    }

    function setTrustedBuilder(address newBuilder) external onlyOwner {
        if (newBuilder == address(0)) revert BadParams("zero address");
        emit TrustedBuilderChanged(trustedBuilder, newBuilder);
        trustedBuilder = newBuilder;
    }

    function setAgent(address newAgent) external onlyOwner {
        if (newAgent == address(0)) revert BadParams("zero address");
        emit AgentChanged(agent, newAgent);
        agent = newAgent;
    }

    function setCap(uint16 capBps_, uint64 window_) external onlyOwner {
        if (capBps_ > BPS) revert BadParams("capBps > 10000");
        if (window_ == 0) revert BadParams("window");
        capBps = capBps_;
        window = window_;
        emit CapChanged(capBps_, window_);
    }

    function withdraw(address payable to, uint256 amount) external nonReentrant onlyOwner {
        if (to == address(0)) revert BadParams("zero address");
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit OwnerWithdrew(to, amount);
    }
}
