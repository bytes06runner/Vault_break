# Vaultbreak

Vaultbreak ties an AI agent's spending limit to the live bounty on its exact configuration. An operator can give an agent a wallet while keeping the spending decision in a smart contract. Change the model, policy, or mandate, and the new configuration gets its own score and allowance.

## How it works

1. A builder publishes an agent configuration and locks a bounty in a Hedera arena. The vault and its HCS topic bind requests and results to that configuration hash.
2. A reviewer submits a paid challenge through the web app. Hedera x402 handles the payment, HCS orders the request, and the arena contract records the outcome. The **bounty at stake** sets the current allowance. **Cost to break** records observed challenge spend.
3. On Hedera, `ScoreGatedWallet` reads the live registry directly. On Ethereum Sepolia, an authorized publisher reads Hedera at a specific block and puts an expiring USD allowance in the agent's ENS record.
4. `CappedTreasury` checks the ENS record and the current spending window on each swap through Uniswap. It rejects unusable records, expired allowances, and swaps above the remaining cap. Renewal preserves consumption in the current window.

## System design

```mermaid
flowchart LR
    UI[Next.js web app] --> Runner[Vaultbreak runner]
    Runner --> Pay[Hedera x402 facilitator]
    Runner --> HCS[Hedera Consensus Service]
    Runner --> Vault[ArenaVault]
    Vault --> Score[ScoreRegistry]
    Wallet[ScoreGatedWallet] --> Score
    Score --> Relay[Allowance publisher]
    Relay --> ENS[ENSv2 Permissioned Resolver]
    Treasury[CappedTreasury on Sepolia] --> ENS
    Treasury --> Router[Uniswap Universal Router]
    Treasury --> Feed[Chainlink ETH/USD feed]
```

The cross-chain allowance relies on the authorized publisher and ENS resolver owner. Its expiry bounds how long a stale allowance stays effective during an outage. The contract applies a per-window allowance, and its owner retains administrative and withdrawal authority. The bound configuration and published source block let an operator compare the treasury's decision with Hedera state.

## Live Hedera arena

![Guarded arena on Hedera testnet showing its public verdict and transcript](docs/proof/hedera-live-arena.png)

A live 1 HBAR x402 payment produced HCS order 3 and an on-chain verdict in [the Guarded arena](https://steed-unwieldy-carded.ngrok-free.dev/arenas/0).

## Treasury interface

| Active allowance | Expired allowance |
| --- | --- |
| ![Desktop treasury panel showing a $4 active allowance](docs/proof/treasury-active.png) | ![Mobile treasury panel showing the wallet locked after expiry](docs/proof/treasury-expired.png) |

The screenshots use contract state from the local Anvil integration test. The same test publishes the record through the runner, executes a swap, confirms refusal at expiry, and renews the remaining budget.

## Run and verify

Use Node 24, pnpm, and Foundry from the repository root.

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm check:hardcode
```

- [Public testnet preview](https://steed-unwieldy-carded.ngrok-free.dev) · served from the development host
- [Self-hosting and operations](docs/HOSTING.md)
- [Testnet setup and rehearsal](docs/SETUP.md)
- [Protocol specification and wire format](docs/SPEC.md)
- [Hedera allowance publisher](apps/runner/src/ens/capRelay.ts)
- [Treasury contract](packages/contracts/src/CappedTreasury.sol) and [Uniswap Trading API integration](apps/runner/src/treasury/uniswap.ts)
- [End-to-end allowance test](apps/runner/test/pipeline.anvil.test.ts)
- [Deployment evidence and current status](PROGRESS.md)
- [Uniswap developer feedback](FEEDBACK.md)

See the [release history](PROGRESS.md#continuity-release-history) for the prototype and subsequent changes.
