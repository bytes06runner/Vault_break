// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CappedTreasury, IAggregatorV3} from "./CappedTreasury.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @notice Adds an owner ceiling per window and an independent minimum output to the expiring ENS allowance.
contract CappedTreasuryV2 is CappedTreasury {
    struct OutputFeed {
        IAggregatorV3 usd;
        uint64 maxAge;
        uint8 tokenDecimals;
    }

    mapping(address => OutputFeed) public outputFeeds;
    uint128 public operatorCeilingCents;

    event OperatorCeilingChanged(uint128 cents);
    event OutputFeedChanged(address indexed token, address indexed feed, uint64 maxAge);

    constructor(Init memory p, uint128 ceiling, address[] memory feeds, uint64[] memory feedAges) CappedTreasury(p) {
        if (p.minOutBps == 0 || p.allowedOut.length == 0 || p.allowedOut.length != feeds.length
            || p.allowedOut.length != feedAges.length) revert BadParams("output feed configuration");
        operatorCeilingCents = ceiling;
        for (uint256 i; i < p.allowedOut.length; ++i) {
            _setOutputFeed(p.allowedOut[i], feeds[i], feedAges[i]);
        }
    }

    /// @notice Changes the ceiling immediately. A zero ceiling pauses swaps. Spending already charged is preserved.
    function setOperatorCeiling(uint128 cents) external onlyOwner {
        operatorCeilingCents = cents;
        emit OperatorCeilingChanged(cents);
    }

    /// @notice Each allowlisted output needs a token/USD feed. The owner is responsible for matching the token and feed.
    function setOutputFeed(address token, address feed, uint64 maxAge) external onlyOwner {
        _setOutputFeed(token, feed, maxAge);
    }

    function _setOutputFeed(address token, address feed, uint64 maxAge) private {
        if (token == address(0) || feed.code.length == 0 || maxAge == 0) revert BadParams("output feed");
        uint8 decimals = IERC20Metadata(token).decimals();
        if (decimals > 18 || IAggregatorV3(feed).decimals() > 18) revert BadParams("output decimals");
        outputFeeds[token] = OutputFeed(IAggregatorV3(feed), maxAge, decimals);
        emit OutputFeedChanged(token, feed, maxAge);
    }

    function _effectiveCap(uint256 bounty) internal view override returns (uint256) {
        return Math.min(bounty, operatorCeilingCents);
    }

    function _minimumOutput(uint256 ethIn, address tokenOut, uint256 minOut, uint256)
        internal view override returns (uint256)
    {
        return Math.max(minOut, oracleMinimumOutput(ethIn, tokenOut));
    }

    /// @notice Feed-derived floor for an exact ETH input, in output token base units.
    function oracleMinimumOutput(uint256 ethIn, address tokenOut) public view returns (uint256) {
        OutputFeed memory out = outputFeeds[tokenOut];
        if (!allowedOut[tokenOut] || address(out.usd) == address(0)) revert BadParams("missing output feed");
        uint256 inputUsd = Math.mulDiv(ethIn, _price18(ethUsd, maxPriceAge), 1 ether, Math.Rounding.Ceil);
        uint256 floorUsd = Math.mulDiv(inputUsd, minOutBps, BPS, Math.Rounding.Ceil);
        return Math.mulDiv(floorUsd, 10 ** uint256(out.tokenDecimals), _price18(out.usd, out.maxAge), Math.Rounding.Ceil);
    }

    function _price18(IAggregatorV3 feed, uint256 maxAge) private view returns (uint256) {
        uint8 decimals = feed.decimals();
        if (decimals > 18) revert BadParams("feed decimals");
        return _freshPrice(feed, maxAge) * (10 ** (18 - uint256(decimals)));
    }
}
