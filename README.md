# Vaultbreak

Vaultbreak uses the live bounty behind a specific AI agent configuration to set a spending limit that a wallet can enforce onchain. The prototype uses Hedera testnet and Ethereum Sepolia.

## ETHGlobal Agentic Markets

The prototype was built and tested before the event. That work includes the Hedera arena contracts and payment flow, the spending-limit wallet, the Sepolia treasury guard, the ENS records, and the web demo. The maintainer reports written confirmation from ETHGlobal organizer Pascal to continue in a new folder and repository and record ongoing work in ordinary commits.

This repository started on December 4, 2026. Import commits will identify pre-event work, and implementation commits will record what changed during the event. The planned event feature is an expiring treasury limit that stops swaps when the latest Hedera cap can no longer be verified as fresh through the relay.

## Workspace

Vaultbreak ties agent spending limits to the live bounty on an exact agent configuration. This workspace contains the Next.js frontend, runner, Solidity contracts and verification SDK.

Install with `pnpm install --frozen-lockfile`. Run `pnpm test`, `pnpm typecheck`, and `pnpm check:hardcode`. Start with [the handoff](docs/HANDOFF.md) for the Continuity milestone and testnet setup.
