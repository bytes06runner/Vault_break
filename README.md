# Vaultbreak

Vaultbreak turns the live bounty on an exact AI agent configuration into a spending limit enforced by the agent's wallet. The prototype uses Hedera testnet and Ethereum Sepolia.

## ETHGlobal Agentic Markets

Work in this Continuity repository started on **December 4, 2026**. The maintainer reports written confirmation from ETHGlobal organizer Pascal to continue in a new folder and repository and track changes in ordinary commits.

**Pre-event prototype.** Hedera arena contracts, the x402 payment flow, HCS evidence, ScoreGatedWallet, the original Sepolia treasury guard, ENS records, ERC-8004 identity, and the existing frontend.

**New during Agentic Markets.** A pinned Hedera observation becomes an expiring allowance in ENS. The updated treasury checks the exact configuration and allowance expiry on every swap through Uniswap. When the relay stops, the treasury rejects swaps at expiry even while the previous positive value remains written. Renewal preserves spending already charged in the window. The original treasury panel now displays expiry and the source block.

## Verify the integration

- [Hedera source and ENS publisher](apps/runner/src/ens/capRelay.ts)
- [On-chain Uniswap guard](packages/contracts/src/CappedTreasury.sol) and [Trading API client](apps/runner/src/treasury/uniswap.ts)
- [Local end-to-end test](apps/runner/test/pipeline.anvil.test.ts) and [active](docs/proof/treasury-active.png) / [expired](docs/proof/treasury-expired.png) UI screenshots
- [Test results and testnet evidence status](PROGRESS.md)
- [Uniswap developer feedback](FEEDBACK.md)

## Run the workspace

Use Node 24, pnpm and Foundry. Install with `pnpm install --frozen-lockfile` and run `pnpm test`, `pnpm typecheck`, and `pnpm check:hardcode`. See the [handoff](docs/HANDOFF.md) for the current state and [testnet setup](docs/SETUP.md) for the rehearsal.
