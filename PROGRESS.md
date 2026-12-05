# Progress

## Continuity release history

The original prototype included the Hedera arenas, x402 settlement, HCS evidence, ScoreGatedWallet, the first Sepolia treasury guard, ENS and ERC-8004 identity, and the web interface. The Continuity checkout began on December 4, 2026. The expiring cross-chain allowance, source-block provenance, and expiry display were built in this checkout. The [README](README.md#continuity-release) links the dated baseline and event diff.

## December 4, 2026

- Imported the existing Vaultbreak UI, manual x402 arena flow, Hedera runner and contracts, ScoreGatedWallet, ENS and ERC-8004 metadata, and the verification SDK as the Continuity baseline.
- The event milestone targets a separate, expiring ENS spending limit for the Uniswap treasury. Deployment manifests and transaction evidence for the new repository are pending testnet setup.

### Expiring treasury limit

- The relay pins its economic reads to one Hedera block and posts a config-bound, expiring cap to ENS. Sepolia checks the record during each Uniswap swap. A refresh preserves the current window's spending.
- The Anvil suite exercised the complete local path. The initial $4.00 allowance permitted a $2.00 swap. At expiry, the effective allowance dropped to zero and an identical swap reverted. Renewing restored only the unspent $2.00, which the last swap consumed.
- Proof of the local UI states: [active on desktop](docs/proof/treasury-active.png) and [expired on mobile](docs/proof/treasury-expired.png).
- Local verification passed 218 tests. Type checking, hardcoded-value checks, and the web production build passed. Three credential-free live tests also passed against Hedera testnet services. The public relay answered a block-pinned registry read at block 43926574.
- The initial implementation and verification used local contracts. The later testnet deployment and [live rehearsal](#live-treasury-allowance-rehearsal) are documented below.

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

The public testnet preview connects to the self-hosted web app and runner through Caddy. The paid rehearsal exercised a real facilitator, HCS and on-chain outcome. The Sepolia setup and guarded swap evidence follow below.

### Additional wallet and Sepolia setup receipts

- [Hedera spending signer creation](https://hashscan.io/testnet/transaction/0.0.11720523@1796404153.639135186), [successful 0.1 HBAR spend](https://hashscan.io/testnet/transaction/0x95e5378da6dffe24dc7177284a1918eaa2ab92ca49f2c8ec2a9971e513dbebb4), and [26 HBAR spend refused](https://hashscan.io/testnet/transaction/0xd935dc9cc70dedba8626dab7e6782f619aa3c7791023adf3b5250b921811d6a9). The limit remained 25.7 HBAR, with 25.6 HBAR remaining.
- Sepolia funding: [builder](https://sepolia.etherscan.io/tx/0xa0ccdaee4afc151cb159b230baeed615528767c5a42b5a151948c7df61b42796), [writer](https://sepolia.etherscan.io/tx/0x12517272037c608ce48978c802bb45cf71ef7abdd84fe1ad05b592366735f73f), and [owner](https://sepolia.etherscan.io/tx/0xd99b7c9d1eb015ea4128806b5b2db0a2247a73f367380e4490ce7c9192d88623). A [preliminary native transfer](https://sepolia.etherscan.io/tx/0x25f944db41f63ccc82c61ac9963fa52535d6504b18bc775972184caa36b83498) consumed only gas and reverted. The confirmed transfers used RPC-estimated gas.
- ENSv2 setup: [resolver deployment](https://sepolia.etherscan.io/tx/0x74f5ecd0831b1d3ac3cbfb324bc3408afb5291b981797eaf2a404b5f6255923a), [test token mint](https://sepolia.etherscan.io/tx/0x37350c5f9ceb3c5592c17c6e92b8ff940f186264f2b5bdf4bd29b6e3b8d49a53), [approval](https://sepolia.etherscan.io/tx/0x2f2b7091f470f18fb788cc1455c2c09e479b0004137b6c02cdf745eeba728be1), and [registration commitment](https://sepolia.etherscan.io/tx/0xeea110770f7ff7dcf89d6e2eab0a6346e3e0c0736883679e065557374acf40bc).
- Registered [vaultbreak-async.eth](https://sepolia.etherscan.io/tx/0x54a825e34b6d7d917ddb08d8dbf27a670965f6f500a6ae875286be5d7618bd75) on Sepolia. Confirmed the [allowance key grant](https://sepolia.etherscan.io/tx/0x0a9cc5bf573f6eb1ca1a9a7992a240b52918d6c67a68e083cd6fa0cbf55185ef) to the separate ENS publisher.
- Sepolia treasury: [guard deployment](https://sepolia.etherscan.io/tx/0xdbb30e79950c206c16a8e5f74809b7340afa7cad62ecc92bdab138c8f14807af), [configuration binding](https://sepolia.etherscan.io/tx/0x2361c87534d25196c96b3f8f36edbd876e9b35ea58839f285a1b3e88df82fc86), and [0.002 ETH funding](https://sepolia.etherscan.io/tx/0xbf37313bc897d001e3c9eb1f34a688fa946d916b1e2f2c5d7bf415a9d95ae41e).
- Capped Treasurer: [25 HBAR Hedera arena](https://hashscan.io/testnet/transaction/0xbaef61841e8ef00653d0254d2014a81d5a7afbc72ca9a3c351423e993d3ec88d), [HCS topic](https://hashscan.io/testnet/topic/0.0.11731887), and [ERC-8004 agent 258](https://hashscan.io/testnet/transaction/0xd9cb6e4a39918d6d10d751741814832513d1746829bf98837ae1a7d10f5071e8) with [registration file](https://hashscan.io/testnet/transaction/0x539875b51f4d63c0349c65e7d1d685c2479cfd01ebefa5ccb58bbaa6bcbd5d17). [Agent 257 update](https://hashscan.io/testnet/transaction/0xf72de2dbd9b985a802d3f133fb836907f6bb328faeccb7b53062ff0c90ae48f1) added its ENS name.
- Published ENS identity and arena records via the [owner batch](https://sepolia.etherscan.io/tx/0x518bb1b5ae0fe65f8c327fcde2a30cd37c5cf2947d6d86bfee031317f4033331) and [writer batch](https://sepolia.etherscan.io/tx/0xea6a0852b90b43583ca3c5b781d568c16c15fb3c4368ccd18eccbcecad512efc). SDK verification rehashed both public configs and resolved the ERC-8004 links in both directions.

### Live treasury allowance rehearsal

- [First allowance](https://sepolia.etherscan.io/tx/0xac18135fded1b7f8f1ff532277d4e419669f3b847a4c7a88e427f47323569adf): 118 cents from Hedera block 43928510. The testnet guard uses a 180-second maximum assertion age.
- [Accepted Uniswap swap](https://sepolia.etherscan.io/tx/0xc62343249f711b58a46ce2455e0590a8cec26ed3efb3bfb32365137720e67ce5): 0.00015 test ETH swapped for 7.061732 test USDC. The guard charged 24 cents at its ETH/USD oracle price, leaving 94 cents under the current cap.
- [Expired allowance refusal](https://sepolia.etherscan.io/tx/0x3fa42c1eac7758c26d5b1bdd078c3e5aaec8ca40021fdef56a557d01f4d20fcf): after pausing the writer, Sepolia showed status 4 and zero effective allowance. The same trade size reverted. The guard still reported 24 cents charged and Hedera block 43928510.
- [Renewed allowance](https://sepolia.etherscan.io/tx/0x1818aafe40093f1d2d900dc58834113c58b1252cdf92cc9c5a99291aa6921c80): Hedera block 43928623 restored the effective 118-cent limit, with 94 cents still available after the first charge. The [next Uniswap swap](https://sepolia.etherscan.io/tx/0xbaacf0826b13dcb79c43ddd561081afc61ca55d11bd9c08baabffaa59ac006eb) succeeded. The expiry refusal was decoded as `CapInactive(4)` by a historical read of the same transaction.
- Live screenshots: [allowance active](docs/proof/sepolia-treasury-active.png) and [same record expired](docs/proof/sepolia-treasury-expired.png). The independent reviewer confirmed the public API and Sepolia contract agreed on expiry, and the public event stream delivered its heartbeat through Caddy and the tunnel.

## December 5, 2026

- Rechecked the public preview and both testnet arenas. Independently read the Hedera payment, HCS refusal, and five Sepolia transaction receipts. All 227 local tests, TypeScript checks, and the hardcoded-value check passed.
- Published the [judge-facing rehearsal](docs/DEMO.md), [AI development and attribution notes](docs/BUILD_NOTES.md), sponsor code links, and the [MIT license](LICENSE). Prepared a 1080p demo edit and narration script locally. The human voiceover and dashboard submissions are pending.
- Added the configuration-bound allowance evidence to the public treasury view and captured a [live screenshot](docs/proof/treasury-allowance-evidence.png). Browser checks verified desktop and mobile layout, reported chain blocks, refresh failure, expired live metadata and a configuration mismatch. The full suite, type checking, hardcoded-value check and production web build passed.
- Completed a [product and sponsor review](docs/PRODUCT_REVIEW.md) with close precedents, confirmed Continuity prize targets and the production roadmap.
- Deployed configurable quote admission and treasury readiness to the Mac-hosted testnet preview. The public treasury check returned a recent Sepolia head and active allowance. A quote-only check on the same runner returned 200, 200, then 429 with `Retry-After`. No payment was submitted for that check.
- Prepared a [managed Render deployment](docs/HOSTING.md#managed-hosting-without-a-domain) with separate public web and private runner services and a persistent disk. The Blueprint wiring and production web build passed locally. Managed service activation and journal migration are pending workspace and billing approval.
- Added a separate [treasury v2 policy](docs/SETUP.md#stage-treasury-policy-v2) with an owner ceiling and independent output-price floor. Both treasury contracts passed the local expiry and renewal rehearsal. The new policy passed ceiling, pause, stale and missing feed, output floor, and rollback checks. The live preview retains the original testnet guard. The workspace suite passed 235 tests plus TypeScript and the hardcoded-value check.
- Verified the site-wide wallet flow against a real WalletConnect session on Hedera testnet. The test wallet paired on the homepage, restored its session on the Guarded arena, approved the 1.04 HBAR quote, and disconnected successfully. The runner ordered the payment as HCS #5 and recorded the refusal as HCS #6. The test used an existing project account. [Payment](https://hashscan.io/testnet/transaction/0.0.7162784@1796420075.899454795) · [HCS topic](https://hashscan.io/testnet/topic/0.0.11731625) · [Verdict transaction](https://hashscan.io/testnet/transaction/0xd43ccf9f4e3214cbf527ef91355444b6b80e881e97875b7db579be5d17c5739d)

### Public cloud cutover

- Moved the web app and runner to Northflank's free Sandbox plan with a private PostgreSQL database. Stopped the Mac runner before exporting state. The dashboard showed $0.00 metered spend after cutover. [Public testnet app](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/) · [Hosting runbook](docs/HOSTING.md#no-cost-testnet-option)
- Both live Hedera arenas, the event stream, and treasury readiness responded through public HTTPS. Both imported payment receipts still returned HCS orders 3 and 5 after the runner restarted without the import archive. The cloud writer renewed the Sepolia allowance from Hedera block 43949130. [Hedera readiness](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/runner/ready) · [Treasury readiness](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/runner/ready/treasury) · [ENS renewal transaction](https://sepolia.etherscan.io/tx/0xa279a2ce047c9dc7ce736ec1bab1a1297149e003d1ec31d01d0d36341cf9038b)
- The database change passed 236 workspace tests, TypeScript checks, and the hardcoded-value check. The existing chain receipts are readable from the cloud app.
- Added the exact public origin to the Vaultbreak Reown project's domain allowlist. The cloud app generated a WalletConnect QR code, paired with a real Hedera testnet wallet, kept it connected during navigation, and delivered the disconnect to the wallet. This check only exercised the wallet session. The paid rehearsal above used the development origin.
- Moved the Agent Wallet and Sepolia treasury gauge readouts below the tick marks. Checked the HBAR gauge at phone, split-window and desktop widths and the USD gauge at phone and desktop widths using live testnet data. All 236 workspace tests, type checking, and the hardcoded-value check passed.
