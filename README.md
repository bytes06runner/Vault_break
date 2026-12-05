# Vaultbreak

Vaultbreak ties an AI agent's spending limit to the live bounty on its exact configuration. An operator can give an agent a wallet while keeping the spending decision in a smart contract. Change the model, policy, or mandate, and the new configuration gets its own score and allowance.

[Open the public testnet app](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/)

## How it works

1. A builder publishes an agent configuration and locks a bounty in a Hedera arena. The vault and its HCS topic bind requests and results to that configuration hash.
2. A reviewer submits a paid challenge through the web app. Hedera x402 handles the payment, HCS orders the request, and the arena contract records the outcome. The **bounty at stake** sets the current allowance. **Cost to break** records observed challenge spend.
3. On Hedera, `ScoreGatedWallet` reads the live registry directly. On Ethereum Sepolia, an authorized publisher reads Hedera at a specific block and puts an expiring USD allowance in the agent's ENS record.
4. `CappedTreasury` checks the ENS record and the current spending window on each swap through Uniswap. It rejects unusable records, expired allowances, and swaps above the remaining cap. Renewal preserves consumption in the current window.

## System design

```mermaid
flowchart LR
    UI[Next.js web app] --> Runner[Vaultbreak runner]
    Runner --> State[Private PostgreSQL payment journal]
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

A live 1 HBAR x402 payment produced HCS order 3 and an on-chain verdict in [the Guarded arena](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/arenas/0).

The wallet button is available on the homepage and inside each open arena. The browser walkthrough documents the verified testnet payment and the status of pairing on the cloud domain. [Browser walkthrough](docs/DEMO.md#try-a-paid-review-in-the-browser)

## Treasury interface

| Active allowance | Expired allowance |
| --- | --- |
| ![Sepolia treasury with an active $1.18 allowance](docs/proof/sepolia-treasury-active.png) | ![Same Sepolia treasury locked at expiry](docs/proof/sepolia-treasury-expired.png) |

The screenshots show the live Sepolia contract reading the same ENS record. At expiry the effective allowance dropped to zero while the treasury held its assets and retained the 24 cents already charged. See the [Capped Treasurer arena](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/arenas/1) and [testnet receipts](PROGRESS.md#live-treasury-allowance-rehearsal).

## Continuity release

- **Pre-event prototype.** Hedera arenas, paid x402 challenges, HCS evidence, ScoreGatedWallet, ENS and ERC-8004 identity, the initial Sepolia treasury guard, and the web interface. [November 22 Hedera deployment](https://hashscan.io/testnet/transaction/0x8464bb60483753d9c8ef83aadb09c2f8328f05d4a5e18e9642dbf33028ab3d47) · [Baseline import](https://github.com/bytes06runner/Vault_break/commit/a60e5131683d857390a227a001e26512b03b2989)
- **Built during Agentic Markets.** The expiring cross-chain allowance, pinned Hedera provenance, delegated ENS publication, Sepolia swap enforcement with spending preserved across renewal, and treasury freshness in the existing UI. The release deployed and exercised the full path on testnet. [In-event changes](https://github.com/bytes06runner/Vault_break/compare/a60e5131683d857390a227a001e26512b03b2989...d2dd173c027b0108e6c37bc20867a3938b398ccf) · [Testnet demo and receipts](docs/DEMO.md)

## Run and verify

Use Node 24, pnpm, and Foundry from the repository root.

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm check:hardcode
```

- [Live Hedera readiness](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/runner/ready) and [Sepolia treasury readiness](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/runner/ready/treasury)
- [Self-hosting and operations](docs/HOSTING.md)
- [Testnet setup and rehearsal](docs/SETUP.md)
- [Protocol specification and wire format](docs/SPEC.md)
- [Hedera allowance publisher](apps/runner/src/ens/capRelay.ts)
- [Treasury allowance and swap enforcement](https://github.com/bytes06runner/Vault_break/blob/d2dd173c027b0108e6c37bc20867a3938b398ccf/packages/contracts/src/CappedTreasury.sol#L174-L219) and [Uniswap Trading API integration](https://github.com/bytes06runner/Vault_break/blob/d2dd173c027b0108e6c37bc20867a3938b398ccf/apps/runner/src/treasury/uniswap.ts#L92-L124)
- [End-to-end allowance test](apps/runner/test/pipeline.anvil.test.ts)
- [Deployment evidence and current status](PROGRESS.md)
- [Uniswap developer feedback](FEEDBACK.md)

See the [technical release history](PROGRESS.md#continuity-release-history) and [AI-assisted development notes](docs/BUILD_NOTES.md).

See [the product review](docs/PRODUCT_REVIEW.md) for related projects, sponsor fit, and the roadmap.

Vaultbreak is released under the [MIT License](LICENSE).
