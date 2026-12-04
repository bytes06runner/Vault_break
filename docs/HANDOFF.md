# Vaultbreak handoff · December 4, 2026

Work in `Desktop/ETHGLOBAL_ASYNC` on `main` at [bytes06runner/Vault_break](https://github.com/bytes06runner/Vault_break). Start with [the spec](SPEC.md), [the testnet runbook](SETUP.md), and [progress](../PROGRESS.md). The old folder holds the pre-event prototype and its deployments.

## Implemented

- [Cap relay](../apps/runner/src/ens/capRelay.ts) reads a pinned Hedera block and confirms the vault, builder, enrolled configuration, and open bounty before calculating USD cents. The ENS writer posts one versioned record. The shorter lifetime of the guard policy and Hedera rate sets expiry.
- [CappedTreasury](../packages/contracts/src/CappedTreasury.sol) checks that record on every native-ETH swap. It starts locked, binds a canonical configuration once, and refuses missing, unusable and expired allowances. Renewing the record leaves spending in the current window intact.
- [GuardPanel](../apps/web/src/components/GuardPanel.tsx) shows the effective limit, lease status, time and Hedera block in the existing treasury panel. [Desktop active](proof/treasury-active.png) and [mobile expired](proof/treasury-expired.png) show the actual local guard state.
- The provenance tuple and confirmed ENS transaction hash appear in the runner log entry `ENS treasury allowance updated`. The packed text schema lives in [the spec](SPEC.md).

## First task for the next session

Run the testnet rehearsal in [Setup](SETUP.md#rehearse-the-expiring-treasury-allowance). The Hedera deployment and payment rehearsal are live, with receipts in PROGRESS.md. The local checkout has authorized Hedera testnet credentials and a generated Sepolia key set. After Sepolia funding, deploy the guard, bind and enroll its configuration, and capture the confirmed ENS write, a real Uniswap swap using `treasury-rebalance`, the expired refusal, and a smaller swap after renewal. Put links and the result in [progress](../PROGRESS.md). The existing non-upgradeable guard predates the expiry feature and needs a new deployment for this demo.

## Hosting and reliability

- [HOSTING.md](HOSTING.md) has the self-hosted layout, service settings and verification checklist. The public preview uses the developer Mac and the allowlisted tunnel domain.
- Arena discovery retries missing HCS announcements and keeps polls serialized. The payment journal records the signed transfer identity before settlement. The runner can reconcile a confirmed payment or HCS order when acknowledgments are lost. Unresolved HCS submissions and vault writes require operator review.
- The public runner uses only a delegated ENS writer. The builder publishes the owner-controlled identity records manually after registering or changing an arena.

## Review notes

- Use a standard Node 24 installation on macOS. The ChatGPT-bundled Node runtime rejected a native Rolldown dependency because of library signature validation. Ordinary Node 24 ran the suite.
- The Anvil integration test runs the actual ScoreRegistry, vault and CappedTreasury. It supplies local resolver, price and router fixtures. It exercises the production publisher, ABI and guard read path, including a reverted transaction and a successful retry after renewal.
- The publisher and resolver owner are trusted to attest a correct Hedera snapshot. ENS writer permissions apply to the approved key across all names on that resolver. The owner can change administrative settings and withdraw treasury funds. Keep treasury signer, owner and writer keys isolated operationally.
- The guard enforces a per-window USD cap. A stale positive cap can remain effective only until expiry. The contract's legacy output floor uses the quote supplied to the transaction, while the cap is independently oracle-priced.
- The remaining submission work is the testnet proof and the short demo video. Uniswap Continuity also requires the developer feedback form. Ask the organizer to confirm ENS and Finalist eligibility beyond the explicitly named Continuity prizes.

Start verification with `pnpm test`, `pnpm typecheck` and `pnpm check:hardcode`. The quickest integrated rehearsal is `pnpm --filter @vaultbreak/runner exec vitest run test/pipeline.anvil.test.ts -t 'publishes, expires'` after compiling the contracts.
