# Vaultbreak Continuity submission

## Existing system

Vaultbreak measures two different quantities for an exact agent configuration. Cost to Break describes observed testing spend. Bounty at Stake is the amount currently at risk and determines the spending limit. Paid, manually submitted challenges go through Hedera x402. HCS anchors the order and result. ScoreRegistry and ScoreGatedWallet enforce the same-chain limit. ENS and ERC-8004 expose public agent identity and source links.

See the release history in PROGRESS.md for the prototype disclosure. The interactive arena, settlement, score, identity and treasury interfaces form the imported baseline.

## Event milestone: expiring cross-chain treasury limit

The existing Sepolia treasury reads a relayed amount from ENS. A stopped relay can leave an obsolete positive limit. The new treasury reads one versioned text record containing the exact config hash, Hedera observation timestamp, expiry, USD cents, and the Hedera block number. The treasury is locked until its owner binds the config hash once, allowing the treasury address to be included in the config. The hash and on-chain source are set under the treasury owner's authority.

The authorized ENS writer obtains the bounty from ScoreRegistry at a specific Hedera block. The publisher accepts positive values only from the runner's enrolled treasury arena for the bound config, with the configured builder and the treasury address in its canonical mandate. It uses Hedera's published exchange rate and clips expiry to the earlier of the maximum observation age and the rate's expiration. The writer refreshes the record on the runner's serialized ENS schedule. A source outage cannot extend the last observation. Changes can take up to the configured lease lifetime to stop spending if the relay is unavailable. ENS is a trusted relay, without a Hedera light-client proof.

## Invariants

- Missing, unreadable, malformed, future-dated, expired, overlong and wrong-config records provide no allowance.
- A zero limit blocks every positive swap. ETH is charged in whole cents rounded up. A refresh never clears window consumption. Swap failure leaves consumption and assets unchanged.
- The observation timestamp comes from the source block, never from the publisher's local clock. A matching zero observation can reduce the allowance before expiration.
- The existing treasury panel shows the on-chain lease state. An unavailable API reading has its own existing error path.
- The contract applies a per-window budget. This does not bound total spend across renewed windows.

## Verification and delivery

1. Import and validate the baseline.
2. Test contract enforcement, expiry and renewal. Wire the Hedera-to-ENS relay. Surface the existing guard's lease state in the treasury panel.
3. Follow the testnet setup and capture accepted swap, expired refusal and restored operation with chain evidence. Record prior and event work separately. Testnet accounts and funding require maintainer coordination.

## Wire format

`vaultbreak.spend-cap-v1` is a lowercase hexadecimal string with a `0x` prefix and 72 packed bytes. The fields are `bytes32 configHash`, `uint64 observedAt`, `uint64 expiresAt`, `uint128 cents`, and `uint64 sourceBlock`. Times are Unix seconds. The outer call uses ENSIP-10 `resolve(bytes,bytes)`, wrapping the ERC-634 text profile response. A future observation relative to the target block becomes eligible only when the target chain reaches that timestamp.

## Production milestone

Public quote reservations have configurable limits per source, arena, and runner. Reservations in the payment path still hold a slot. Requests above capacity return 429 before any payment is requested. Concurrent quote requests for an arena share only their in-flight chain read. Each subsequent quote read gets updated chain state.

Treasury readiness has its own endpoint so that operators can distinguish Hedera availability from a failed treasury snapshot, old Sepolia head, or expired automatically managed allowance. The treasury UI uses bounded, shared snapshot reads and continues to hide amounts when their reading is unavailable or past expiry.

## Treasury policy v2

The new contract preserves the ENS wire format and existing swap entry point. The effective window limit is the lower of the published bounty and the owner-set ceiling. Only the owner can change the ceiling. Changes take effect immediately and retain the amount already charged. Setting the ceiling to zero pauses swaps.

The guard computes a minimum output from the ETH/USD and token/USD prices, applying its configured output floor proportion and rounding conservatively to a whole token base unit. An agent can request stricter execution by supplying a higher minimum. Missing, stale, non-positive and future-dated feeds prevent a trade. The router's actual balance delta is checked before a trade is accepted. A failed trade leaves inventory and consumption unchanged. The owner is responsible for choosing and maintaining the correct token/USD feed.

The ENS record still holds the raw bounty. The relay compares successive observations against that raw value. The UI and spend check use the effective amount after applying the ceiling. A compromised publisher can still misstate the bounty within the owner ceiling. Independent witness attestations would require distinct keys and infrastructure that verify the same pinned source block and an on-chain quorum check. No cross-chain proof is assumed by this release.
