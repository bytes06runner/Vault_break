// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

string constant LEASE_RECORD = "vaultbreak.spend-cap-v1";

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
///         reads from the agent's ENS name: an expiring text record holding the bounty for breaking the
///         agent's exact config, in US cents. The record is relayed from Hedera by the Vaultbreak runner;
///         the source of truth stays ScoreRegistry on Hedera, and the relay is labelled as such.
/// @dev v1 swaps native ETH only, which is what the treasury agent's rebalance does. Every swap:
///      1) values the ETH in at the Chainlink ETH/USD price, 2) checks it against the limit left in the
///      window, 3) forwards the Trading API's calldata only to the allowlisted router, 4) checks that an
///      allowed output token actually arrived here and the ETH spent is exactly what was declared.
contract CappedTreasury is ReentrancyGuard {
    uint256 internal constant BPS = 10_000;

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
    string public capKey;
    uint64 public immutable maxCapAge;
    bytes32 public configHash;

    enum CapStatus { Unbound, Unavailable, Invalid, Future, Expired, Active }

    mapping(address => bool) public allowedOut;
    /// @notice Lowest acceptable output, as a share of the oracle value of the input (slippage guard).
    uint16 public minOutBps;
    uint64 public window;
    uint64 public windowStart;
    uint256 public spentCentsInWindow;

    event Swapped(uint256 ethIn, uint256 usdCents, address indexed tokenOut, uint256 amountOut, uint256 spentCentsInWindow, uint256 capCents);
    event Funded(address indexed from, uint256 amount);
    event SettingsChanged();
    event ConfigBound(bytes32 indexed configHash);

    error NotOwner();
    error NotAgent();
    error BadParams(string why);
    error CapInactive(CapStatus status);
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
        uint64 maxCapAge;
    }

    constructor(Init memory p) {
        if (p.owner == address(0) || p.agent == address(0) || p.router == address(0) || p.ethUsd == address(0) || p.capResolver == address(0)) {
            revert BadParams("zero address");
        }
        if (p.minOutBps > BPS || p.window == 0 || p.maxPriceAge == 0 || p.maxCapAge == 0) revert BadParams("bps/window/age");
        owner = p.owner;
        agent = p.agent;
        router = p.router;
        ethUsd = IAggregatorV3(p.ethUsd);
        maxPriceAge = p.maxPriceAge;
        maxCapAge = p.maxCapAge;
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

    /// @notice Effective allowance in US cents.
    function capCents() public view returns (uint256 cents) {
        (, cents,,,) = capLease();
        return _effectiveCap(cents);
    }

    /// @notice Status, effective allowance, source timestamps and Hedera block number.
    function capLease() public view returns (CapStatus status, uint256 cents, uint64 observedAt, uint64 expiresAt, uint64 sourceBlock) {
        if (configHash == bytes32(0)) return (CapStatus.Unbound, 0, 0, 0, 0);
        bytes memory data = abi.encodeWithSelector(ITextResolver.text.selector, capNode, capKey);
        (bool ok, bytes memory raw) = capResolver.staticcall(abi.encodeCall(IExtendedResolver.resolve, (capName, data)));
        if (!ok || raw.length == 0) return (CapStatus.Unavailable, 0, 0, 0, 0);
        // resolve returns ABI-encoded bytes containing the ABI-encoded 146-character text.
        // Check both dynamic envelopes before reading the fixed-size payload.
        if (raw.length != 288) return (CapStatus.Invalid, 0, 0, 0, 0);
        bool canonical;
        assembly ("memory-safe") {
            canonical := and(and(eq(mload(add(raw, 32)), 32), eq(mload(add(raw, 64)), 224)),
                and(eq(mload(add(raw, 96)), 32), eq(mload(add(raw, 128)), 146)))
        }
        if (!canonical || raw[128] != "0" || raw[129] != "x") return (CapStatus.Invalid, 0, 0, 0, 0);

        (uint256 hash, bool validHash) = _hexField(raw, 130, 64);
        (uint256 fields, bool validFields) = _hexField(raw, 194, 64);
        (uint256 source, bool validSource) = _hexField(raw, 258, 16);
        if (!validHash || !validFields || !validSource || bytes32(hash) != configHash) return (CapStatus.Invalid, 0, 0, 0, 0);
        observedAt = uint64(fields >> 192);
        expiresAt = uint64(fields >> 128);
        if (observedAt == 0 || expiresAt <= observedAt || expiresAt - observedAt > maxCapAge) {
            return (CapStatus.Invalid, 0, 0, 0, 0);
        }
        sourceBlock = uint64(source);
        if (observedAt > block.timestamp) return (CapStatus.Future, 0, observedAt, expiresAt, sourceBlock);
        if (expiresAt <= block.timestamp) return (CapStatus.Expired, 0, observedAt, expiresAt, sourceBlock);
        return (CapStatus.Active, uint128(fields), observedAt, expiresAt, sourceBlock);
    }

    function _effectiveCap(uint256 bounty) internal view virtual returns (uint256) {
        return bounty;
    }

    /// @notice What the agent may still swap in this window, in US cents.
    function remainingCents() public view returns (uint256) {
        uint256 cap = capCents();
        uint256 spent = block.timestamp >= uint256(windowStart) + window ? 0 : spentCentsInWindow;
        return spent >= cap ? 0 : cap - spent;
    }

    /// @notice US cents for an amount of ETH (wei), at the Chainlink price. Reverts on a stale price.
    function ethToCents(uint256 weiAmount) public view returns (uint256) {
        uint256 answer = _freshPrice(ethUsd, maxPriceAge);
        uint8 dec = ethUsd.decimals();
        // Round up so every positive swap consumes at least one cent.
        return Math.mulDiv(weiAmount, answer, 10 ** (16 + uint256(dec)), Math.Rounding.Ceil);
    }

    function _freshPrice(IAggregatorV3 feed, uint256 maxAge) internal view returns (uint256) {
        (, int256 answer,, uint256 updatedAt,) = feed.latestRoundData();
        if (answer <= 0 || updatedAt == 0 || updatedAt > block.timestamp || block.timestamp - updatedAt > maxAge) revert StalePrice(updatedAt);
        return uint256(answer);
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
        uint256 requiredOut = _minimumOutput(ethIn, tokenOut, minOut, minOutOracle);

        (uint256 cents, uint256 cap) = _charge(ethIn);
        amountOut = _execute(ethIn, routerCalldata, tokenOut, requiredOut);
        emit Swapped(ethIn, cents, tokenOut, amountOut, spentCentsInWindow, cap);
    }

    function _minimumOutput(uint256, address, uint256 minOut, uint256 minOutOracle) internal view virtual returns (uint256) {
        if (minOut == 0 || minOut < (minOutOracle * minOutBps) / BPS) revert BadParams("minOut");
        return minOut;
    }

    /// @dev Values the swap at the oracle price and books it against the ENS limit for this window.
    function _charge(uint256 ethIn) internal returns (uint256 cents, uint256 cap) {
        if (block.timestamp >= uint256(windowStart) + window) {
            windowStart = uint64(block.timestamp);
            spentCentsInWindow = 0;
        }
        CapStatus status;
        (status, cap,,,) = capLease();
        if (status != CapStatus.Active) revert CapInactive(status);
        cap = _effectiveCap(cap);
        cents = ethToCents(ethIn);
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

    /// @notice Bind the published configuration after deployment, once its treasury address is known.
    function bindConfig(bytes32 hash) external onlyOwner {
        if (hash == bytes32(0) || configHash != bytes32(0)) revert BadParams("config binding");
        configHash = hash;
        emit ConfigBound(hash);
    }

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

    function _hexField(bytes memory raw, uint256 start, uint256 length) private pure returns (uint256 value, bool valid) {
        for (uint256 i; i < length; ++i) {
            uint8 digit = uint8(raw[start + i]);
            if (digit >= 48 && digit <= 57) digit -= 48;
            else if (digit >= 97 && digit <= 102) digit -= 87;
            else return (0, false);
            value = (value << 4) | digit;
        }
        return (value, true);
    }
}
