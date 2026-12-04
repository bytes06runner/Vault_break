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

### Live Hedera testnet · December 4, 2026

| Evidence | Result |
| --- | --- |
| Protocol treasury account creation | [0.0.11731598](https://hashscan.io/testnet/account/0.0.11731598), [creation transaction](https://hashscan.io/testnet/transaction/0.0.11720523@1796403371.488766827) |
| Builder account creation | [0.0.11731600](https://hashscan.io/testnet/account/0.0.11731600), [creation transaction](https://hashscan.io/testnet/transaction/0.0.11720523@1796403373.269993780) |
| Payment test account creation | [0.0.11731601](https://hashscan.io/testnet/account/0.0.11731601), [creation transaction](https://hashscan.io/testnet/transaction/0.0.11720523@1796403375.856927796) |
| ScoreRegistry deployment | [Confirmed transaction](https://hashscan.io/testnet/transaction/0xcd10b03859bcf5cd454390a9fc08acad5b737b79d576935856238c8b66edc084) |
| ArenaVault implementation deployment | [Confirmed transaction](https://hashscan.io/testnet/transaction/0xc279d197d2928b664eaaebc61cc03641e1f13b69fb48593fa6159454696693a1) |
| ArenaFactory deployment and registry binding | [Deploy](https://hashscan.io/testnet/transaction/0x0c8cd3872816e6e96283c3b58c856bec932039f893cb4b25a42d164c3fdd70dd) · [Bind](https://hashscan.io/testnet/transaction/0x352462759708b5fb5877122f07b2064d646dee45a17f826b2df626a2d3970b2a) |
| Guarded arena and 25 HBAR seed | [Arena creation](https://hashscan.io/testnet/transaction/0x0e69cfdaf2a2fa9f0076328fc5ae68ab3d52c8d7fff13c9e39732ac6fd8054ca) · [HCS topic](https://hashscan.io/testnet/topic/0.0.11731625) |
| 1 HBAR x402 rehearsal | [Payment](https://hashscan.io/testnet/transaction/0.0.7162784@1796403543.929706430) · HCS order 3 · [Refused verdict recorded on chain](https://hashscan.io/testnet/transaction/0xff6b75562a812b1e1e0be88af059a49eea374b9998d19fac66ed3f44161a3e43) |
| ScoreGatedWallet | [Deployment](https://hashscan.io/testnet/transaction/0xf9247bcd242116fe6e4f3f67eddce918d774ff0c228a3c6dab8f56a091e44165) · [5 HBAR funding](https://hashscan.io/testnet/transaction/0xdac71dc0614189ad6c1dfda29145c8aaf12260a746b93b34713b31b55b6d2d5a) |
| Guarded ERC-8004 identity | [Agent 257 registration](https://hashscan.io/testnet/transaction/0xc27e5d34c816efe52612cdcb6611c9bb2175f4f1f84e73d048c385eb2aa525bb) · [Registration file](https://hashscan.io/testnet/transaction/0x3b3c3b10fcb186b616fa0e9ac545feec1d192f79f2223f6c19ebf291d9ed0c3e) |

Release verification passed 227 local tests, five live Hedera and facilitator checks, a public Uniswap Sepolia quote, TypeScript, and the production web build. The Uniswap quote returned a CLASSIC route. It did not move funds.

The public testnet preview connects to the self-hosted web app and runner through Caddy. The paid rehearsal exercised a real facilitator, HCS and on-chain outcome. Sepolia ENS registration, guard deployment and Uniswap rehearsal are pending faucet funding.
