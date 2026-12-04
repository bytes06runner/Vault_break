// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {CappedTreasury, LEASE_RECORD} from "../src/CappedTreasury.sol";
import {CappedTreasuryV2} from "../src/CappedTreasuryV2.sol";

/// @notice Deploys the CappedTreasury for the treasury agent on the treasury chain and writes
///         deployments/evm-<chainId>.treasury-guard.json. Inputs come from the environment, most of them
///         prepared by scripts/deploy-treasury-guard.mjs from .env and the deployments files:
///           GUARD_DEPLOYER_KEY      pays for the deployment (any funded key on the treasury chain)
///           TREASURY_OWNER_ADDRESS  may withdraw and change settings
///           TREASURY_AGENT_KEY      the agent; only its address is used
///           UNISWAP_UNIVERSAL_ROUTER, CHAINLINK_ETH_USD_FEED, TREASURY_GUARD_MAX_PRICE_AGE_SEC
///           GUARD_CAP_RESOLVER, GUARD_CAP_NAME (dotted), GUARD_CAP_NAME_DNS (DNS wire format)
///           GUARD_ALLOWED_OUT (comma-separated), TREASURY_GUARD_MIN_OUT_BPS, TREASURY_GUARD_WINDOW_SEC
contract DeployTreasuryGuard is Script {
    function run() external {
        require(block.chainid == vm.envUint("DEPLOY_CHAIN_ID"), "wrong deployment chain");
        uint256 deployerKey = vm.envUint("GUARD_DEPLOYER_KEY");
        string memory capName = vm.envString("GUARD_CAP_NAME");
        uint256 capAge = vm.envUint("TREASURY_GUARD_MAX_CAP_AGE_SEC");
        require(capAge > 0 && capAge <= type(uint64).max, "invalid cap age");
        uint256 minOutBps = vm.envUint("TREASURY_GUARD_MIN_OUT_BPS");
        uint256 window = vm.envUint("TREASURY_GUARD_WINDOW_SEC");
        bool policyV2 = vm.envOr("GUARD_POLICY_V2", false);
        require(minOutBps <= 10_000 && window > 0 && window <= type(uint64).max, "invalid treasury limits");
        CappedTreasury.Init memory p = CappedTreasury.Init({
            owner: vm.envAddress("TREASURY_OWNER_ADDRESS"),
            agent: vm.addr(vm.envUint("TREASURY_AGENT_KEY")),
            router: vm.envAddress("UNISWAP_UNIVERSAL_ROUTER"),
            ethUsd: vm.envAddress("CHAINLINK_ETH_USD_FEED"),
            maxPriceAge: vm.envUint("TREASURY_GUARD_MAX_PRICE_AGE_SEC"),
            capResolver: vm.envAddress("GUARD_CAP_RESOLVER"),
            capName: vm.envBytes("GUARD_CAP_NAME_DNS"),
            capNode: vm.ensNamehash(capName),
            capKey: LEASE_RECORD,
            allowedOut: vm.envAddress("GUARD_ALLOWED_OUT", ","),
            minOutBps: uint16(minOutBps),
            window: uint64(window),
            maxCapAge: uint64(capAge)
        });

        vm.startBroadcast(deployerKey);
        CappedTreasury t = policyV2 ? _deployV2(p) : new CappedTreasury(p);
        vm.stopBroadcast();

        string memory d = "guard";
        vm.serializeUint(d, "chainId", block.chainid);
        vm.serializeAddress(d, "address", address(t));
        vm.serializeAddress(d, "owner", p.owner);
        vm.serializeAddress(d, "agent", p.agent);
        vm.serializeAddress(d, "router", p.router);
        vm.serializeAddress(d, "ethUsd", p.ethUsd);
        vm.serializeAddress(d, "capResolver", p.capResolver);
        vm.serializeString(d, "capName", capName);
        vm.serializeString(d, "capKey", p.capKey);
        vm.serializeAddress(d, "allowedOut", p.allowedOut);
        vm.serializeUint(d, "minOutBps", p.minOutBps);
        vm.serializeUint(d, "windowSec", p.window);
        vm.serializeUint(d, "maxCapAgeSec", p.maxCapAge);
        vm.serializeUint(d, "policyVersion", policyV2 ? 2 : 1);
        string memory json = vm.serializeUint(d, "blockNumber", block.number);
        string memory suffix = policyV2 ? ".treasury-guard-v2.json" : ".treasury-guard.json";
        string memory path = string.concat(vm.projectRoot(), "/../../deployments/evm-", vm.toString(block.chainid), suffix);
        vm.writeJson(json, path);
        console2.log("CappedTreasury", address(t));
        console2.log("Wrote", path);
    }

    function _deployV2(CappedTreasury.Init memory p) private returns (CappedTreasuryV2) {
        uint256 ceiling = vm.envUint("TREASURY_GUARD_OPERATOR_CEILING_CENTS");
        require(ceiling <= type(uint128).max, "invalid operator ceiling");
        uint256[] memory rawAges = vm.envUint("GUARD_OUTPUT_PRICE_AGES", ",");
        uint64[] memory ages = new uint64[](rawAges.length);
        for (uint256 i; i < ages.length; ++i) {
            require(rawAges[i] > 0 && rawAges[i] <= type(uint64).max, "invalid output price age");
            ages[i] = uint64(rawAges[i]);
        }
        return new CappedTreasuryV2(p, uint128(ceiling), vm.envAddress("GUARD_OUTPUT_USD_FEEDS", ","), ages);
    }
}
