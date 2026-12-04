// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {ScoreGatedWallet} from "../src/ScoreGatedWallet.sol";

/// @notice Deploys one ScoreGatedWallet for one production agent and writes
///         deployments/hedera-<HEDERA_NETWORK>.wallet-<WALLET_NAME>.json. Every input comes from the environment:
///           HEDERA_DEPLOYER_KEY   pays for the deployment
///           BUILDER_KEY           the wallet owner; its address is also the trusted builder
///                                 (only arenas this builder opened can raise the cap)
///           WALLET_AGENT_KEY      the agent's signing key; only its address is used here
///           WALLET_CONFIG_HASH    the exact agent config whose live bounty sets the cap
///           WALLET_CAP_BPS        share of the bounty the agent may spend per window (<= 10000)
///           WALLET_WINDOW_SEC     window length in seconds
///           WALLET_NAME           names the output file
///           SCORE_REGISTRY        read from the main deployment by the wrapper command
contract DeployWallet is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("HEDERA_DEPLOYER_KEY");
        address owner = vm.addr(vm.envUint("BUILDER_KEY"));
        address agent = vm.addr(vm.envUint("WALLET_AGENT_KEY"));
        address registry = vm.envAddress("SCORE_REGISTRY");
        bytes32 configHash = vm.envBytes32("WALLET_CONFIG_HASH");
        uint16 capBps = uint16(vm.envUint("WALLET_CAP_BPS"));
        uint64 window = uint64(vm.envUint("WALLET_WINDOW_SEC"));
        string memory name = vm.envString("WALLET_NAME");
        string memory network = string.concat("hedera-", vm.envString("HEDERA_NETWORK"));

        vm.startBroadcast(deployerKey);
        ScoreGatedWallet wallet = new ScoreGatedWallet(owner, agent, registry, owner, configHash, capBps, window);
        vm.stopBroadcast();

        string memory d = "wallet";
        vm.serializeString(d, "network", network);
        vm.serializeString(d, "name", name);
        vm.serializeUint(d, "chainId", block.chainid);
        vm.serializeAddress(d, "address", address(wallet));
        vm.serializeAddress(d, "owner", owner);
        vm.serializeAddress(d, "agent", agent);
        vm.serializeAddress(d, "trustedBuilder", owner);
        vm.serializeAddress(d, "registry", registry);
        vm.serializeBytes32(d, "configHash", configHash);
        vm.serializeUint(d, "capBps", capBps);
        vm.serializeUint(d, "windowSec", window);
        string memory json = vm.serializeUint(d, "blockNumber", block.number);

        string memory path = string.concat(vm.projectRoot(), "/../../deployments/", network, ".wallet-", name, ".json");
        vm.writeJson(json, path);
        console2.log("ScoreGatedWallet", address(wallet));
        console2.log("Wrote", path);
    }
}
