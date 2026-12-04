# Vaultbreak handoff · December 5, 2026

Work in `Desktop/ETHGLOBAL_ASYNC` on `main` at [bytes06runner/Vault_break](https://github.com/bytes06runner/Vault_break). Start with [the spec](SPEC.md), [the testnet runbook](SETUP.md), and [progress](../PROGRESS.md). The old folder holds the pre-event prototype and its deployments.

## Implemented

- [Cap relay](../apps/runner/src/ens/capRelay.ts) reads a pinned Hedera block and confirms the vault, builder, enrolled configuration, and open bounty before calculating USD cents. The ENS writer posts one versioned record. The shorter lifetime of the guard policy and Hedera rate sets expiry.
- [CappedTreasury](../packages/contracts/src/CappedTreasury.sol) checks that record on every native-ETH swap. It starts locked, binds a canonical configuration once, and refuses missing, unusable and expired allowances. Renewing the record leaves spending in the current window intact.
- [GuardPanel](../apps/web/src/components/GuardPanel.tsx) shows the effective limit, lease status, time and Hedera block in the existing treasury panel. [Desktop active](proof/treasury-active.png) and [mobile expired](proof/treasury-expired.png) show the actual local guard state.
- The public evidence panel also shows the reported Hedera observation, recorded reviews for the arena, ENS expiry, and the Sepolia block and bound configuration. The runner reads the guard without a treasury signer and validates its configured source at that same block. The browser hides spending amounts when the read fails, ages past expiry, or belongs to a different configuration. [Live screenshot](proof/treasury-allowance-evidence.png)
- The provenance tuple and confirmed ENS transaction hash appear in the runner log entry `ENS treasury allowance updated`. The packed text schema lives in [the spec](SPEC.md).

## Resume the live testnet services

The Hedera arenas, ScoreGatedWallet, ERC-8004 identities, ENSv2 resolver and Sepolia treasury are deployed. The live rehearsal confirmed an accepted Uniswap swap, a refusal at expiry, and a successful swap after renewal with previous spending preserved. Their public receipts are in [PROGRESS.md](../PROGRESS.md). The [public preview](https://steed-unwieldy-carded.ngrok-free.dev) runs from the developer Mac. The project root contains the ignored administration `.env`. The running public service loads its own ignored `ops/.env.runner`; the service has separate credentials from the builder and treasury owner.

Start with the [production host instructions](HOSTING.md) to move the web app and runner to an always-on server. Preserve the runner data directory for this deployment. To rehearse on the existing testnet deployment again, follow [Setup](SETUP.md#rehearse-the-expiring-treasury-allowance). Check whether the guard and arena still have enough testnet balance first.

## Hosting and reliability

- [HOSTING.md](HOSTING.md) has the self-hosted layout, service settings and verification checklist. The public preview uses the developer Mac and the allowlisted tunnel domain.
- A [Render Blueprint](../render.yaml) is ready for a public HTTPS web service and private runner with a persistent disk. Cloud activation needs a connected Render workspace and billing approval. Restore the existing runner data before cutover and keep one active runner for the deployment.
- The current hosting constraint is zero spend. [Northflank Sandbox packaging](HOSTING.md#no-cost-testnet-option) has separate web and runner image targets. Validate included storage and zero billing in the workspace before moving state.
- Browser wallets use one shared testnet session across the homepage and arenas. Visitors can pair before requesting a quote, disconnect in the header, and restore a pending receipt lookup after reloading in the same tab. [Browser walkthrough](DEMO.md#try-a-paid-review-in-the-browser)
- `/ready/treasury` reports read failures, old target heads and lapsed managed allowances without changing the Hedera readiness contract. Quote admission has configurable client, arena and global limits.
- Arena discovery retries missing HCS announcements and keeps polls serialized. The payment journal records the signed transfer identity before settlement. The runner can reconcile a confirmed payment or HCS order when acknowledgments are lost. Unresolved HCS submissions and vault writes require operator review.
- The public runner uses only a delegated ENS writer. The builder publishes the owner-controlled identity records manually after registering or changing an arena.

## Review notes

- Use a standard Node 24 installation on macOS. The ChatGPT-bundled Node runtime rejected a native Rolldown dependency because of library signature validation. Ordinary Node 24 ran the suite.
- The Anvil integration test runs the actual ScoreRegistry, vault and CappedTreasury. It supplies local resolver, price and router fixtures. It exercises the production publisher, ABI and guard read path, including a reverted transaction and a successful retry after renewal.
- The publisher and resolver owner are trusted to attest a correct Hedera snapshot. ENS writer permissions apply to the approved key across all names on that resolver. The owner can change administrative settings and withdraw treasury funds. Keep treasury signer, owner and writer keys isolated operationally.
- The guard enforces a per-window USD cap. A stale positive cap can remain effective only until expiry. The contract's legacy output floor uses the quote supplied to the transaction, while the cap is independently oracle-priced.
- The separately deployable v2 policy adds an owner ceiling and an independent ETH/USD to token/USD floor. Foundry and the complete local allowance rehearsal verify it. Follow [the v2 staging guide](SETUP.md#stage-treasury-policy-v2) to configure fresh token feeds and deploy an approved testnet candidate. The current testnet demo uses the baseline guard.
- [DEMO.md](DEMO.md) is the judge-facing proof index. [BUILD_NOTES.md](BUILD_NOTES.md) records AI attribution and the sanitized implementation briefs. [PRODUCT_REVIEW.md](PRODUCT_REVIEW.md) covers sponsor fit, prior art, and the roadmap. Add a human narration track to the demo edit before uploading through the ETHGlobal dashboard. Uniswap Continuity also requires the developer feedback form. Confirm eligibility before selecting ENS or Finalist judging.

Start verification with `pnpm test`, `pnpm typecheck` and `pnpm check:hardcode`. The quickest integrated rehearsal is `pnpm --filter @vaultbreak/runner exec vitest run test/pipeline.anvil.test.ts -t 'publishes, expires'` after compiling the contracts.
