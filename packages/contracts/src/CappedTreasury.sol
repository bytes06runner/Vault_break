// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface IAggregatorV3 {
    function decimals() external view returns (uint8);
    function latestRoundData() external view returns (uint80, int256 answer, uint256, uint256 updatedAt, uint80);
}

/// ENSIP-10 extended resolution, as ENSv2's PermissionedResolver implements it.
interface IExtendedResolver {
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory);
}

interface ITextResolver {
    function text(bytes32 node, string calldata key) external view returns (string memory);
}

/// @title CappedTreasury
/// @notice An AI agent's token treasury on a chain without the Vaultbreak registry. The agent may swap
///         through Uniswap's Universal Router, but never more (in USD) than its spending limit, which it
///         reads live from the agent's ENS name: a text record holding the bounty for breaking the
///         agent's exact config, in US cents. The record is relayed from Hedera by the Vaultbreak runner;
///         the source of truth stays ScoreRegistry on Hedera, and the relay is labelled as such.
/// @dev v1 swaps native ETH only, which is what the treasury agent's rebalance does. Every swap:
///      1) values the ETH in at the Chainlink ETH/USD price, 2) checks it against the limit left in the
///      window, 3) forwards the Trading API's calldata only to the allowlisted router, 4) checks that an
///      allowed output token actually arrived here and the ETH spent is exactly what was declared.
contract CappedTreasury is ReentrancyGuard {
    uint256 private constant BPS = 10_000;

    address public owner;
    address public agent;
    address public router;
    IAggregatorV3 public immutable ethUsd;
    /// @notice Oldest price the treasury accepts, in seconds.
    uint256 public immutable maxPriceAge;

    /// @notice Where the limit lives: the agent's ENS name on this chain.
    address public capResolver;
    bytes public capName; // DNS-encoded, e.g. treasurer.vaultbreak.eth
    bytes32 public capNode; // namehash of the same name
    string public capKey; // e.g. vaultbreak.spend-cap-usd-cents

    mapping(address => bool) public allowedOut;
    /// @notice Lowest acceptable output, as a share of the oracle value of the input (slippage guard).
    uint16 public minOutBps;
    uint64 public window;
    uint64 public windowStart;
    uint256 public spentCentsInWindow;

    event Swapped(uint256 ethIn, uint256 usdCents, address indexed tokenOut, uint256 amountOut, uint256 spentCentsInWindow, uint256 capCents);
    event Funded(address indexed from, uint256 amount);
    event SettingsChanged();

    error NotOwner();
    error NotAgent();
    error BadParams(string why);
    error OverCap(uint256 requestedCents, uint256 remainingCents);
    error StalePrice(uint256 updatedAt);
    error SwapFailed(bytes reason);
    error BadOutput(uint256 got, uint256 needed);
    error EthMismatch(uint256 spent, uint256 declared);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    struct Init {
        address owner;
        address agent;
        address router;
        address ethUsd;
        uint256 maxPriceAge;
        address capResolver;
        bytes capName;
        bytes32 capNode;
        string capKey;
        address[] allowedOut;
        uint16 minOutBps;
        uint64 window;
    }

    constructor(Init memory p) {
        if (p.owner == address(0) || p.agent == address(0) || p.router == address(0) || p.ethUsd == address(0) || p.capResolver == address(0)) {
            revert BadParams("zero address");
        }
        if (p.minOutBps > BPS || p.window == 0 || p.maxPriceAge == 0) revert BadParams("bps/window/age");
        owner = p.owner;
        agent = p.agent;
        router = p.router;
        ethUsd = IAggregatorV3(p.ethUsd);
        maxPriceAge = p.maxPriceAge;
        capResolver = p.capResolver;
        capName = p.capName;
        capNode = p.capNode;
        capKey = p.capKey;
        for (uint256 i; i < p.allowedOut.length; ++i) allowedOut[p.allowedOut[i]] = true;
        minOutBps = p.minOutBps;
        window = p.window;
        windowStart = uint64(block.timestamp);
    }

    receive() external payable {
        emit Funded(msg.sender, msg.value);
    }

    /// @notice The limit, in US cents, read from the agent's ENS record right now. Unreadable or empty means 0.
    function capCents() public view returns (uint256) {
        bytes memory data = abi.encodeWithSelector(ITextResolver.text.selector, capNode, capKey);
        try IExtendedResolver(capResolver).resolve(capName, data) returns (bytes memory raw) {
            if (raw.length == 0) return 0;
            return _parseUint(abi.decode(raw, (string)));
        } catch {
            return 0;
        }
    }

    /// @notice What the agent may still swap in this window, in US cents.
    function remainingCents() public view returns (uint256) {
        uint256 cap = capCents();
        uint256 spent = block.timestamp >= uint256(windowStart) + window ? 0 : spentCentsInWindow;
        return spent >= cap ? 0 : cap - spent;
    }

    /// @notice US cents for an amount of ETH (wei), at the Chainlink price. Reverts on a stale price.
    function ethToCents(uint256 weiAmount) public view returns (uint256) {
        (, int256 answer,, uint256 updatedAt,) = ethUsd.latestRoundData();
        if (answer <= 0 || block.timestamp - updatedAt > maxPriceAge) revert StalePrice(updatedAt);
        uint8 dec = ethUsd.decimals();
        // wei * price / 10^(18 + dec) dollars = wei * price * 100 / 10^(18 + dec) cents
        return (weiAmount * uint256(answer) * 100) / (10 ** (18 + uint256(dec)));
    }

    /// @notice Swap `ethIn` wei of the treasury's ETH through the router with Trading API calldata.
    /// @param minOut The least `tokenOut` (base units) the agent accepts; also checked against the oracle.
    /// @param minOutOracle The oracle value of the input in `tokenOut` base units; the treasury requires
    ///        minOut >= minOutOracle * minOutBps / 10000. Passing a low value only loosens the agent's own
    ///        slippage, never the cap, which is checked from the oracle independently.
    function swapExactETH(uint256 ethIn, bytes calldata routerCalldata, address tokenOut, uint256 minOut, uint256 minOutOracle)
        external
        nonReentrant
        returns (uint256 amountOut)
    {
        if (msg.sender != agent) revert NotAgent();
        if (!allowedOut[tokenOut]) revert BadParams("token out not allowed");
        if (ethIn == 0 || ethIn > address(this).balance) revert BadParams("eth in");
        if (minOut == 0 || minOut < (minOutOracle * minOutBps) / BPS) revert BadParams("minOut");

        (uint256 cents, uint256 cap) = _charge(ethIn);
        amountOut = _execute(ethIn, routerCalldata, tokenOut, minOut);
        emit Swapped(ethIn, cents, tokenOut, amountOut, spentCentsInWindow, cap);
    }

    /// @dev Values the swap at the oracle price and books it against the ENS limit for this window.
    function _charge(uint256 ethIn) internal returns (uint256 cents, uint256 cap) {
        if (block.timestamp >= uint256(windowStart) + window) {
            windowStart = uint64(block.timestamp);
            spentCentsInWindow = 0;
        }
        cents = ethToCents(ethIn);
        cap = capCents();
        uint256 left = spentCentsInWindow >= cap ? 0 : cap - spentCentsInWindow;
        if (cents > left) revert OverCap(cents, left);
        spentCentsInWindow += cents;
    }

    /// @dev Forwards the calldata to the allowlisted router and checks what actually moved.
    function _execute(uint256 ethIn, bytes calldata routerCalldata, address tokenOut, uint256 minOut) internal returns (uint256 amountOut) {
        uint256 ethBefore = address(this).balance;
        uint256 outBefore = IERC20(tokenOut).balanceOf(address(this));
        (bool ok, bytes memory ret) = router.call{value: ethIn}(routerCalldata);
        if (!ok) revert SwapFailed(ret);
        // The router may refund unused ETH; it may never take more than declared. The cap already counted all of it.
        uint256 spent = ethBefore - address(this).balance;
        if (spent > ethIn) revert EthMismatch(spent, ethIn);
        amountOut = IERC20(tokenOut).balanceOf(address(this)) - outBefore;
        if (amountOut < minOut) revert BadOutput(amountOut, minOut);
    }

    // ---- owner

    function setRouter(address r) external onlyOwner {
        if (r == address(0)) revert BadParams("zero address");
        router = r;
        emit SettingsChanged();
    }

    function setCapSource(address resolver, bytes calldata name, bytes32 node, string calldata key) external onlyOwner {
        if (resolver == address(0)) revert BadParams("zero address");
        capResolver = resolver;
        capName = name;
        capNode = node;
        capKey = key;
        emit SettingsChanged();
    }

    function setAllowedOut(address token, bool allowed) external onlyOwner {
        allowedOut[token] = allowed;
        emit SettingsChanged();
    }

    function setAgent(address a) external onlyOwner {
        if (a == address(0)) revert BadParams("zero address");
        agent = a;
        emit SettingsChanged();
    }

    function withdraw(address payable to, uint256 amount) external nonReentrant onlyOwner {
        if (to == address(0)) revert BadParams("zero address");
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert BadParams("transfer failed");
    }

    function withdrawToken(address token, address to, uint256 amount) external nonReentrant onlyOwner {
        if (to == address(0)) revert BadParams("zero address");
        if (!IERC20(token).transfer(to, amount)) revert BadParams("transfer failed");
    }

    /// @dev Decimal digits only; anything else (or empty, or overflow) reads as 0, which blocks spending.
    function _parseUint(string memory s) internal pure returns (uint256 v) {
        bytes memory b = bytes(s);
        if (b.length == 0 || b.length > 30) return 0;
        for (uint256 i; i < b.length; ++i) {
            uint8 c = uint8(b[i]);
            if (c < 48 || c > 57) return 0;
            v = v * 10 + (c - 48);
        }
    }
}
