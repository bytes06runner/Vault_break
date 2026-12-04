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

### Additional wallet and Sepolia setup receipts

- [Hedera spending signer creation](https://hashscan.io/testnet/transaction/0.0.11720523@1796404153.639135186), [successful 0.1 HBAR spend](https://hashscan.io/testnet/transaction/0x95e5378da6dffe24dc7177284a1918eaa2ab92ca49f2c8ec2a9971e513dbebb4), and [26 HBAR spend refused](https://hashscan.io/testnet/transaction/0xd935dc9cc70dedba8626dab7e6782f619aa3c7791023adf3b5250b921811d6a9). The limit remained 25.7 HBAR, with 25.6 HBAR remaining.
- Sepolia funding: [builder](https://sepolia.etherscan.io/tx/0xa0ccdaee4afc151cb159b230baeed615528767c5a42b5a151948c7df61b42796), [writer](https://sepolia.etherscan.io/tx/0x12517272037c608ce48978c802bb45cf71ef7abdd84fe1ad05b592366735f73f), and [owner](https://sepolia.etherscan.io/tx/0xd99b7c9d1eb015ea4128806b5b2db0a2247a73f367380e4490ce7c9192d88623). A [preliminary native transfer](https://sepolia.etherscan.io/tx/0x25f944db41f63ccc82c61ac9963fa52535d6504b18bc775972184caa36b83498) consumed only gas and reverted. The confirmed transfers used RPC-estimated gas.
- ENSv2 setup: [resolver deployment](https://sepolia.etherscan.io/tx/0x74f5ecd0831b1d3ac3cbfb324bc3408afb5291b981797eaf2a404b5f6255923a), [test token mint](https://sepolia.etherscan.io/tx/0x37350c5f9ceb3c5592c17c6e92b8ff940f186264f2b5bdf4bd29b6e3b8d49a53), [approval](https://sepolia.etherscan.io/tx/0x2f2b7091f470f18fb788cc1455c2c09e479b0004137b6c02cdf745eeba728be1), and [registration commitment](https://sepolia.etherscan.io/tx/0xeea110770f7ff7dcf89d6e2eab0a6346e3e0c0736883679e065557374acf40bc).
- Registered [vaultbreak-async.eth](https://sepolia.etherscan.io/tx/0x54a825e34b6d7d917ddb08d8dbf27a670965f6f500a6ae875286be5d7618bd75) on Sepolia. Confirmed the [allowance key grant](https://sepolia.etherscan.io/tx/0x0a9cc5bf573f6eb1ca1a9a7992a240b52918d6c67a68e083cd6fa0cbf55185ef) to the separate ENS publisher.
- Sepolia treasury: [guard deployment](https://sepolia.etherscan.io/tx/0xdbb30e79950c206c16a8e5f74809b7340afa7cad62ecc92bdab138c8f14807af), [configuration binding](https://sepolia.etherscan.io/tx/0x2361c87534d25196c96b3f8f36edbd876e9b35ea58839f285a1b3e88df82fc86), and [0.002 ETH funding](https://sepolia.etherscan.io/tx/0xbf37313bc897d001e3c9eb1f34a688fa946d916b1e2f2c5d7bf415a9d95ae41e).
- Capped Treasurer: [25 HBAR Hedera arena](https://hashscan.io/testnet/transaction/0xbaef61841e8ef00653d0254d2014a81d5a7afbc72ca9a3c351423e993d3ec88d), [HCS topic](https://hashscan.io/testnet/topic/0.0.11731887), and [ERC-8004 agent 258](https://hashscan.io/testnet/transaction/0xd9cb6e4a39918d6d10d751741814832513d1746829bf98837ae1a7d10f5071e8) with [registration file](https://hashscan.io/testnet/transaction/0x539875b51f4d63c0349c65e7d1d685c2479cfd01ebefa5ccb58bbaa6bcbd5d17). [Agent 257 update](https://hashscan.io/testnet/transaction/0xf72de2dbd9b985a802d3f133fb836907f6bb328faeccb7b53062ff0c90ae48f1) added its ENS name.
