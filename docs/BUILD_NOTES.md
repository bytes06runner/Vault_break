# Development notes and AI attribution

Vaultbreak used a spec-driven workflow. [SPEC.md](SPEC.md) defines the event milestone and contract invariants. [RESEARCH.md](RESEARCH.md) records the integration research. [PROGRESS.md](../PROGRESS.md) records the baseline, the work completed during the event, tests, and public transaction evidence. [HANDOFF.md](HANDOFF.md) records deployment operations and remaining work.

Codex assisted with the event implementation, tests, release documentation, and deployment verification. That work includes the Solidity treasury guard and tests, the runner's Hedera-to-ENS publisher and Uniswap integration, the Next.js treasury status panel, and the self-hosting runbook. AI assistance also helped produce a demo edit and narration draft. The contract proofs come from real Hedera testnet and Sepolia transactions.

The maintainer set the release requirements and chose the existing frontend as the starting point. They directed self-hosting, configured the testnet provider accounts and wallet project, and selected the exact-configuration spending limit as the event focus.

## Development briefs

The following are sanitized summaries of the implementation prompts used to direct the event work.

1. Preserve the existing UI. Use actual on-chain or service state in the shipped application, move deployment-specific values into configuration, and exercise the flows on testnet.
2. Read the bounty and arena state from one Hedera block. Publish one expiring ENS record bound to the exact configuration. Check that record inside every Sepolia treasury swap. Keep prior spending charged when the writer refreshes the allowance.
3. Review the implementation for fund safety, broken invariants, hardcoded deployment values, and lost acknowledgments. Build a reproducible test and publish the evidence for the accepted, expired, and renewed paths.
4. Prepare a self-hosted preview with durable runner state and scoped credentials. Document the baseline, architecture, live transactions, and release handoff so another developer can verify the work.

Runtime agent prompts are versioned with their [arena configurations](../arenas).
