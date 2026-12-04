// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {ArenaFactory} from "../src/ArenaFactory.sol";
import {ArenaVault} from "../src/ArenaVault.sol";
import {ScoreRegistry} from "../src/ScoreRegistry.sol";

/// @notice Deploys ScoreRegistry, the ArenaVault implementation and ArenaFactory, wires them, and
///         writes deployments/hedera-<HEDERA_NETWORK>.json. Every input comes from the environment:
///           HEDERA_DEPLOYER_KEY        deployer's ECDSA private key (hex, 0x-prefixed)
///           VAULT_OPERATOR_ADDRESS     the runner's EVM address (records attempts, releases)
///           PROTOCOL_TREASURY_ADDRESS  receives the protocol share of fees
///           HEDERA_NETWORK             testnet | mainnet | previewnet (names the output file)
///         Run from the contracts package: pnpm deploy:hedera-testnet
contract Deploy is Script {
    function run() external {
        require(block.chainid == vm.envUint("DEPLOY_CHAIN_ID"), "wrong deployment chain");
        uint256 deployerKey = vm.envUint("HEDERA_DEPLOYER_KEY");
        address operator = vm.envAddress("VAULT_OPERATOR_ADDRESS");
        address treasury = vm.envAddress("PROTOCOL_TREASURY_ADDRESS");
        string memory network = string.concat("hedera-", vm.envString("HEDERA_NETWORK"));
        address deployer = vm.addr(deployerKey);

        vm.startBroadcast(deployerKey);
        ScoreRegistry registry = new ScoreRegistry();
        ArenaVault implementation = new ArenaVault();
        ArenaFactory factory = new ArenaFactory(address(implementation), operator, treasury, address(registry));
        registry.setFactory(address(factory));
        vm.stopBroadcast();

        string memory c = "contracts";
        vm.serializeAddress(c, "ScoreRegistry", address(registry));
        vm.serializeAddress(c, "ArenaVaultImplementation", address(implementation));
        string memory contractsJson = vm.serializeAddress(c, "ArenaFactory", address(factory));

        string memory d = "deployment";
        vm.serializeString(d, "network", network);
        vm.serializeUint(d, "chainId", block.chainid);
        vm.serializeAddress(d, "deployer", deployer);
        vm.serializeAddress(d, "operator", operator);
        vm.serializeAddress(d, "protocolTreasury", treasury);
        vm.serializeUint(d, "blockNumber", block.number);
        string memory json = vm.serializeString(d, "contracts", contractsJson);

        string memory path = string.concat(vm.projectRoot(), "/../../deployments/", network, ".json");
        vm.writeJson(json, path);
        console2.log("Wrote", path);
    }
}
