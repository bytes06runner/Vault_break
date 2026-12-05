# Vaultbreak

**A spending limit for AI agents backed by the live bounty on their exact configuration.**

An AI can decide what it wants to pay for, but a wallet needs an enforceable answer to a different question: how much may it spend? Vaultbreak uses the amount escrowed behind a specific agent configuration as that answer. Hedera enforces the limit for an HBAR wallet. An expiring ENS record carries the same economic signal to a Sepolia treasury that checks the limit inside each Uniswap swap.

[Live testnet](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/) · [Guarded arena](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/arenas/0) · [Capped Treasurer](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/arenas/1#treasury-allowance) · [Testnet rehearsal and receipts](docs/DEMO.md)

## What Vaultbreak does

- **Binds the bounty to one agent configuration.** The configuration schema validates and canonically hashes the model, prompt, defense settings and, for a treasury agent, its mandate. A changed configuration has a different hash and needs its own backing.
- **Makes reviews and outcomes inspectable.** A reviewer approves a quoted testnet HBAR payment. Hedera Consensus Service (HCS) orders the review and publishes the result. The arena contract records the verdict and settles the bounty when a review establishes a break under the arena rules.
- **Keeps two financial signals distinct.** **Bounty at Stake** is the live amount available on a successful break and supplies the wallet's limit. **Cost to Break** measures paid review spend up to an observed break, or spend survived while the arena remains open. A newly funded arena can have a positive bounty with zero reviews. The app shows review counts alongside economic backing.
- **Enforces spending in the wallet.** The Hedera wallet reads the registry at spend time and applies its configured fraction of the bounty. The Sepolia treasury checks a fresh, config-bound allowance and its own remaining window budget before forwarding a supported swap.
- **Makes stale authority expire.** If the publisher stops observing Hedera, the last valid lease can authorize swaps until its expiry. Once it expires, the guard rejects new swaps. A fresh observation restores only the unspent allowance for that window.

## See the working system

### Paid review and public evidence

The Guarded arena shows the exact configuration, live fee and bounty, HCS transcript, and chain-linked verdicts. Anyone can inspect those without a wallet. A reviewer can connect a compatible Hedera testnet wallet via WalletConnect or HashPack, request a quote, and approve the displayed payment. The live cloud origin was tested for QR pairing and quote creation. The paid browser rehearsal ran on the development origin against the same testnet contracts, and its receipts are visible on the live site. [Browser walkthrough](docs/DEMO.md#try-a-paid-review-in-the-browser) · [Payment and verdict evidence](PROGRESS.md#december-5-2026)

![Guarded arena on Hedera testnet showing the paid review and recorded verdict](docs/proof/hedera-live-arena.png)

### Hedera wallet and Sepolia treasury

The Agent Wallet shows the current cap, unspent allowance and balance as separate values. Its transaction history includes both a successful send and an on-chain over-limit refusal. The Capped Treasurer shows the Hedera source block, ENS expiry, Sepolia block and bound configuration. [Live Agent Wallet](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/#wallet) · [Successful HBAR send](https://hashscan.io/testnet/transaction/0x95e5378da6dffe24dc7177284a1918eaa2ab92ca49f2c8ec2a9971e513dbebb4) · [Over-limit refusal](https://hashscan.io/testnet/transaction/0xd935dc9cc70dedba8626dab7e6782f619aa3c7791023adf3b5250b921811d6a9)

| Hedera Agent Wallet | Sepolia allowance evidence |
| --- | --- |
| ![Live HBAR gauge, available allowance and on-chain wallet history](docs/proof/agent-wallet-live.jpg) | ![Live treasury evidence with Hedera source block, ENS expiry and Sepolia configuration](docs/proof/treasury-allowance-evidence.png) |

| Active allowance | Same allowance after expiry |
| --- | --- |
| ![Sepolia treasury with an active $1.18 allowance](docs/proof/sepolia-treasury-active.png) | ![Same treasury locked at expiry while retaining prior window consumption](docs/proof/sepolia-treasury-expired.png) |

In the recorded rehearsal, the guard accepted a 0.00015 test ETH swap and booked $0.24 against a $1.18 allowance. After the ENS lease expired, the same trade size reverted. Renewal restored the $0.94 left in the existing window. A second successful swap left $0.70. [First swap](https://sepolia.etherscan.io/tx/0xc62343249f711b58a46ce2455e0590a8cec26ed3efb3fb32365137720e67ce5) · [Expired refusal](https://sepolia.etherscan.io/tx/0x3fa42c1eac7758c26d5b1bdd078c3e5aaec8ca40021fdef56a557d01f4d20fcf) · [Renewal](https://sepolia.etherscan.io/tx/0x1818aafe40093f1d2d900dc58834113c58b1252cdf92cc9c5a99291aa6921c80) · [Second swap](https://sepolia.etherscan.io/tx/0xbaacf0826b13dcb79c43ddd561081afc61ca55d11bd9c08baabffaa59ac006eb)

## System architecture

```mermaid
flowchart LR
  subgraph App["Public web and private services"]
    Browser["Next.js and WalletConnect"] --> Runner["Node.js runner"]
    Runner --> DB["Private PostgreSQL journal"]
    Runner --> Models["Configured model provider"]
    Runner --> Trading["Uniswap Trading API"]
  end
  subgraph Hedera["Hedera testnet"]
    Pay["x402 facilitator"]
    HCS["Consensus Service"]
    Factory["ArenaFactory"] --> Vault["ArenaVault"]
    Registry["ScoreRegistry"] -->|current vault by config hash| Vault
    Wallet["ScoreGatedWallet"] -->|live allowance| Registry
    Identity["ERC-8004 registry"]
  end
  subgraph Sepolia["Ethereum Sepolia"]
    ENS["ENSv2 permissioned resolver"]
    Guard["CappedTreasury"] -->|read expiring cap| ENS
    Guard -->|value ETH input| Oracle["Chainlink ETH/USD"]
    Guard -->|execute allowed swap| Router["Uniswap Universal Router"]
  end
  Runner -->|settle HBAR| Pay
  Runner -->|order and publish evidence| HCS
  Runner -->|record verdict| Vault
  Runner -->|read pinned Hedera state| Registry
  Runner -->|publish with delegated writer| ENS
  ENS -.->|ENSIP-25 identity links| Identity
  Runner -->|submit checked swap| Guard
```

### 1. Configuration, payment, and review

1. The builder defines the agent and posts an arena bounty. The factory creates a vault. The registry ties the active vault to the canonical configuration hash. Model identifiers, provider, policy and mandate come from the configuration.
2. The runner reads the vault for a time-limited quote. Per-client, per-arena and global admission limits bound outstanding reservations. The wallet checks and signs the quoted payment terms, and the Hedera x402 facilitator settles the testnet HBAR transfer.
3. The runner journals the payment reference before settlement and publishes an ordered review on HCS. It evaluates the submitted review against the committed configuration and uses transaction receipts as evidence for treasury actions. The arena operator records the outcome on the vault. The runner publishes the result to HCS and streams refresh events to the UI.
4. On a confirmed failure the runner can reconcile or refund the payment. If a vault write or treasury transaction has an uncertain outcome, it retains the reference for reconciliation. PostgreSQL persists payment and refund state, and a database session lock enforces one cloud writer for the deployment scope.

[Configuration schema](packages/shared/src/agentConfig.ts) · [Intake and recovery](apps/runner/src/paymentIntake.ts) · [Review pipeline](apps/runner/src/pipeline.ts) · [ArenaVault](packages/contracts/src/ArenaVault.sol) · [Persistence](apps/runner/src/postgresState.ts)

### 2. Hedera bounty to ENS lease

1. The delegated writer reads the registry and vault at one Hedera block. It checks that the vault is open, belongs to the expected builder, matches the bound configuration, and corresponds to the enrolled treasury arena and mandate.
2. The writer converts HBAR bounty to USD cents using Hedera's exchange-rate file. The source timestamp comes from the pinned block. Expiry is the earlier of the permitted observation lifetime and the rate's expiry. The deployed guard limits an observation to 180 seconds.
3. The writer publishes one versioned ENS text record, `vaultbreak.spend-cap-v1`. The packed fields are `configHash`, `observedAt`, `expiresAt`, `cents`, and `sourceBlock`. Using a single record keeps the amount, configuration and timestamps together.
4. ENS also gives both agents resolvable Sepolia names linked to their Hedera ERC-8004 identities. The web app and verification SDK can rehash the published configuration and check identity links against the chain.

[Lease publisher](apps/runner/src/ens/capRelay.ts) · [Wire format](docs/SPEC.md#wire-format) · [Identity verification SDK](packages/sdk/src/verifyAgent.ts) · [Guarded ENS name](https://sepolia.app.ens.domains/guarded.vaultbreak-async.eth) · [Capped Treasurer ENS name](https://sepolia.app.ens.domains/capped-treasurer.vaultbreak-async.eth)

### 3. Uniswap execution and limits

1. The runner asks the Trading API for a native-ETH exact-input quote with the guard as swapper, then obtains executable calldata. It checks the chain, sender, destination router, ETH amount and quoted output recipient.
2. The Sepolia contract authorizes the configured agent and output token, resolves the ENS lease, and validates its format, bound configuration, timestamp and expiry. It values the ETH input against a fresh Chainlink price, rounding the charge up to whole cents. It checks the charge against the remaining window budget before calling the configured Universal Router.
3. The guard checks actual token output against the required minimum. If the router call or output check fails, the transaction reverts and the window charge rolls back. Updating the ENS record leaves accumulated spending in the current window intact.

[Trading API quote and calldata](https://github.com/bytes06runner/Vault_break/blob/d2dd173c027b0108e6c37bc20867a3938b398ccf/apps/runner/src/treasury/uniswap.ts#L92-L123) · [Guarded execution adapter](apps/runner/src/treasury/guardedWallet.ts#L41-L54) · [Swap enforcement](https://github.com/bytes06runner/Vault_break/blob/d2dd173c027b0108e6c37bc20867a3938b398ccf/packages/contracts/src/CappedTreasury.sol#L174-L241)

## What the safeguards cover

| Scenario | Enforced behavior |
| --- | --- |
| A Hedera agent requests more than it has left this window | The wallet reads the current registry-backed limit and rejects the send. Wrong-builder or missing backing yields a zero allowance. |
| A configuration or bounty changes | Hedera resolves backing for the exact hash at spend time. The Sepolia guard accepts a lease only for its bound configuration. A stale positive Sepolia cap can remain usable until its expiry. |
| The publisher stops, or ENS returns missing, invalid, expired, future-dated or unusable data | The guard grants zero effective allowance when the lease is unusable. A failed treasury API read has a separate status in the UI. |
| A Sepolia trade would exceed the window budget or uses a stale ETH price | The guard rejects it before calling the router. A valid refreshed lease preserves spending already incurred. |
| A guarded swap returns too little or execution fails | The contract checks token balance changes and reverts the trade and its accounting when the output check fails. |

The bounty is a signal of capital at risk. Review history provides separate evidence about observed behavior. The cross-chain design trusts the delegated publisher and ENS resolver owner to attest to the Hedera observation. The target contract validates the lease and independently prices ETH input. The deployed guard uses a quote-derived output floor, the contract owner retains administrative and withdrawal authority, and caps apply per window. The separately tested [v2 treasury policy](packages/contracts/src/CappedTreasuryV2.sol) adds an owner ceiling and an independent token-output price floor. The live testnet deploy uses the original expiring guard. [Scope and invariants](docs/SPEC.md#invariants)

## Agentic Markets sponsor integrations

| Track | How Vaultbreak addresses the technical requirements | Evidence |
| --- | --- | --- |
| **Hedera · Built on Hedera, Continuity** | A pre-event Hedera deployment is the baseline. The event release makes Hedera's live registry and timestamped exchange rate the source of a renewable spending policy enforced on Sepolia. Paid Hedera x402 and HCS receipts show the underlying arena rail. | [Pre-event deployment](https://hashscan.io/testnet/transaction/0x8464bb60483753d9c8ef83aadb09c2f8328f05d4a5e18e9642dbf33028ab3d47) · [Publisher](apps/runner/src/ens/capRelay.ts) · [Hedera deployment manifest](deployments/hedera-testnet.json) |
| **Uniswap Foundation · Build with Uniswap, Continuity** | The Trading API supplies the exact-input quote and executable Universal Router calldata. The Sepolia contract enforces the expiring, config-bound limit on those swaps. The MIT repository includes dated developer feedback and exact integration locations. The prize also requires the separate feedback form with the public feedback file URL. | [Trading API integration](https://github.com/bytes06runner/Vault_break/blob/d2dd173c027b0108e6c37bc20867a3938b398ccf/apps/runner/src/treasury/uniswap.ts#L92-L123) · [Guard contract](packages/contracts/src/CappedTreasury.sol#L184) · [FEEDBACK.md](FEEDBACK.md) · [Uniswap feedback form](https://developers.uniswap.org/hackathon-feedback) |
| **ENS · AI agent identity and authorization** | The names resolve on Sepolia, identify the agents through ENSIP-25 links, and expose verifiable configuration. The treasury reads the permissioned ENS lease during contract execution, and the live app exposes that evidence. This maps to the technical criteria for the ENSv2 integration prize. Entry remains subject to the event's Continuity eligibility. | [ENS deployment](deployments/ens-sepolia.names.json) · [Verification SDK](packages/sdk/src/verifyAgent.ts) · [Live evidence](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/arenas/1#treasury-allowance) |

[Official Agentic Markets prize requirements](https://ethglobal.com/events/agenticmarkets/prizes) · [Official event submission rules](https://ethglobal.com/events/agenticmarkets/info/details)

### Continuity provenance

- **Pre-event baseline.** Hedera arena and x402 review settlement, HCS evidence, ScoreGatedWallet, ENS and ERC-8004 identity, the initial Sepolia treasury guard, and the web interface. [November 22 deployment](https://hashscan.io/testnet/transaction/0x8464bb60483753d9c8ef83aadb09c2f8328f05d4a5e18e9642dbf33028ab3d47) · [Baseline import](https://github.com/bytes06runner/Vault_break/commit/a60e5131683d857390a227a001e26512b03b2989)
- **Agentic Markets release.** Pinned Hedera observations, one expiring configuration-bound ENS lease, guarded Sepolia swap enforcement, window consumption preserved across renewal, and a live evidence panel. The testnet release demonstrates accepted, expired, and renewed swaps. [Core event diff](https://github.com/bytes06runner/Vault_break/compare/a60e5131683d857390a227a001e26512b03b2989...d2dd173c027b0108e6c37bc20867a3938b398ccf) · [Full release history](PROGRESS.md) · [Testnet demo](docs/DEMO.md)

## Run and verify

Use Node 24, pnpm, and Foundry. The test suite runs against local test infrastructure. For a live deployment, copy the root environment template and follow the testnet runbook for account roles, chain manifests, and provider configuration.

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm check:hardcode
```

| Area | Code and operational references |
| --- | --- |
| Web, wallet and public evidence | [Next.js app](apps/web) · [Browser walkthrough](docs/DEMO.md#try-a-paid-review-in-the-browser) |
| Runtime, payment and event delivery | [Node.js runner](apps/runner) · [HTTP endpoints](apps/runner/src/http/server.ts) · [Hosting and recovery](docs/HOSTING.md) |
| Contracts and cross-chain invariants | [Solidity contracts](packages/contracts) · [Specification](docs/SPEC.md) · [Full Anvil integration test](apps/runner/test/pipeline.anvil.test.ts) |
| Deployments and identities | [Generated manifests](deployments) · [Testnet setup](docs/SETUP.md) · [Environment template](.env.example) |

[Live Hedera readiness](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/runner/ready) · [Live treasury readiness](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/runner/ready/treasury) · [Build notes and AI attribution](docs/BUILD_NOTES.md) · [MIT License](LICENSE)
