# Vaultbreak testnet demo

Vaultbreak uses the amount at stake on an exact AI agent configuration to limit what that configuration can spend. The testnet rehearsal shows a successful Uniswap swap, the same trade blocked after the allowance expires, and a successful trade after renewal with prior spending still charged.

## Follow the rehearsal

The amounts below are from the December 4, 2026 rehearsal. The [live treasury](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/arenas/1) reads the current state, so today's bounty, exchange rate, and spending window can yield different values.

The treasury's **Allowance evidence** panel shows the three live reads a judge can inspect without connecting a wallet. Start with the Hedera observation and the recorded-review count, open the ENS record for its expiry, then follow the target block and configuration from the treasury snapshot. The Hedera block is the publisher's attestation. The treasury verifies record binding and expiry. [Live evidence screenshot](proof/treasury-allowance-evidence.png)

| Stage | What to verify | Public evidence |
| --- | --- | --- |
| Hedera review | A 1 HBAR x402 payment was settled. HCS order 3 was followed by a refusal, also recorded by the arena contract. | [Guarded arena](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/arenas/0) · [Payment](https://hashscan.io/testnet/transaction/0.0.7162784@1796403543.929706430) · [HCS topic](https://hashscan.io/testnet/topic/0.0.11731625) · [Verdict](https://hashscan.io/testnet/transaction/0xff6b75562a812b1e1e0be88af059a49eea374b9998d19fac66ed3f44161a3e43) |
| Publish | The delegated writer posted a $1.18 expiring allowance derived from Hedera block 43928510. | [ENS record transaction](https://sepolia.etherscan.io/tx/0xac18135fded1b7f8f1ff532277d4e419669f3b847a4c7a88e427f47323569adf) · [Active treasury](proof/sepolia-treasury-active.png) |
| Spend | The guard executed a 0.00015 test ETH Uniswap swap, charged $0.24, and left $0.94 available. | [Successful swap](https://sepolia.etherscan.io/tx/0xc62343249f711b58a46ce2455e0590a8cec26ed3efb3bfb32365137720e67ce5) |
| Expire | With the writer paused, the same record aged out and the effective cap went to zero. The same trade size reverted with `CapInactive(4)`. The guard still reported $0.24 charged. | [Reverted swap](https://sepolia.etherscan.io/tx/0x3fa42c1eac7758c26d5b1bdd078c3e5aaec8ca40021fdef56a557d01f4d20fcf) · [Expired treasury](proof/sepolia-treasury-expired.png) |
| Renew | A newer Hedera block restored $0.94 of remaining allowance. A second successful swap left $0.70 in the spending window. | [Renewal](https://sepolia.etherscan.io/tx/0x1818aafe40093f1d2d900dc58834113c58b1252cdf92cc9c5a99291aa6921c80) · [Second swap](https://sepolia.etherscan.io/tx/0xbaacf0826b13dcb79c43ddd561081afc61ca55d11bd9c08baabffaa59ac006eb) |

## Design questions

- **What actually sets the limit?** Bounty at Stake is the live amount at risk and drives the cap. Cost to Break measures observed paid challenge spend. When a configuration changes, a different hash prevents the old allowance from applying.
- **Which arena received the example payment?** The 1 HBAR review was in Guarded. The Sepolia cap follows Capped Treasurer's bounty. Its arena can have a positive amount at stake before receiving paid reviews.
- **What can the operator verify?** Read the arena and published Hedera block, compare the bound configuration hash, and inspect the Sepolia receipts. The expiry check and spend accounting take place in the guard contract during the swap.
- **Who can publish an allowance?** An authorized writer attests to Hedera state through an ENS resolver. The design trusts the publisher and resolver owner to report the correct Hedera snapshot. Sepolia independently enforces the record's freshness and the contract's configured maximum age. Treasury owners retain administrative control.
- **What happens during an outage?** A valid record remains effective until expiry. Once it expires, the treasury rejects new swaps. A fresh record restores only the unspent allowance for the current window.

## Try a paid review in the browser

QR pairing, session continuity between pages, and disconnect passed on the cloud origin with the project’s Hedera testnet wallet. The paid browser rehearsal used the development origin. Its Hedera and HCS receipts are visible in the cloud app. [Cutover evidence](../PROGRESS.md#public-cloud-cutover)

Open an arena to browse the live bounty and public transcript. To submit a review, choose **Connect wallet** in the header or arena, then use the HashPack extension or scan the WalletConnect QR with a compatible Hedera wallet. Pair a Hedera testnet account. The account stays connected as you move between pages, and you can disconnect it from the header.

![The Connect wallet controls on the public Guarded arena](proof/browser-wallet-entry.png)

Enter a review message and select **Get price**. The arena shows its HBAR quote before you select **Pay & submit**. Your wallet asks for approval of the quoted testnet transfer. The receipt shows the confirmed HCS order, or the transaction reference while the runner waits for confirmation. Reopening the page in the same tab resumes that receipt lookup. Reading the site, pairing, and requesting a quote require no payment. [Live Guarded arena](https://p01--vaultbreak-web--xyl4f27lhps4.code.run/arenas/0)

See the [specification](SPEC.md), [deployment evidence](../PROGRESS.md#live-treasury-allowance-rehearsal), and [testnet rehearsal runbook](SETUP.md#rehearse-the-expiring-treasury-allowance).
