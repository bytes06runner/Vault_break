# Progress

## Continuity release history

The original prototype included the Hedera arenas, x402 settlement, HCS evidence, ScoreGatedWallet, the first Sepolia treasury guard, ENS and ERC-8004 identity, and the web interface. The Continuity checkout began on December 4, 2026. The expiring cross-chain allowance, source-block provenance, and expiry display were built in this checkout.

## December 4, 2026

- Imported the existing Vaultbreak UI, manual x402 arena flow, Hedera runner and contracts, ScoreGatedWallet, ENS and ERC-8004 metadata, and the verification SDK as the Continuity baseline.
- The event milestone targets a separate, expiring ENS spending limit for the Uniswap treasury. Deployment manifests and transaction evidence for the new repository are pending testnet setup.

### Expiring treasury limit

- The relay pins its economic reads to one Hedera block and posts a config-bound, expiring cap to ENS. Sepolia checks the record during each Uniswap swap. A refresh preserves the current window's spending.
- The Anvil suite exercised the complete local path. The initial $4.00 allowance permitted a $2.00 swap. At expiry, the effective allowance dropped to zero and an identical swap reverted. Renewing restored only the unspent $2.00, which the last swap consumed.
- Proof of the local UI states: [active on desktop](docs/proof/treasury-active.png) and [expired on mobile](docs/proof/treasury-expired.png).
- Local verification passed 218 tests. Type checking, hardcoded-value checks, and the web production build passed. Three credential-free live tests also passed against Hedera testnet services. The public relay answered a block-pinned registry read at block 43926574.
- No new testnet money moved in this checkout. The pending evidence is the Sepolia guard deployment, Hedera arena creation and ENS publication, plus the Uniswap swap, expiry refusal and recovery transactions. The [rehearsal](docs/SETUP.md#rehearse-the-expiring-treasury-allowance) starts once authorized testnet credentials are configured.
