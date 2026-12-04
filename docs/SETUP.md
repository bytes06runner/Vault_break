# Testnet setup and rehearsal

Use root `.env.example` as the configuration template. Store credentials in the root `.env` or your deployment secret store. Ask the maintainer before funding any new account. This runbook uses Hedera testnet and Ethereum Sepolia.

## Install and verify

Use standard Node 24, pnpm and Foundry.

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm check:hardcode
```

Run `pnpm --filter @vaultbreak/runner deployment-check` to check the configured accounts, chain IDs, exchange rate and facilitator without broadcasting. Use `--public` to check the public services without account keys.

For the read-only Hedera smoke test, set the public mirror and facilitator values from `.env.example` and run `pnpm --filter @vaultbreak/runner exec vitest run test/hedera.live.test.ts`. This checks HCS reads, exchange rates, and the unpaid x402 quote path.

## Configure accounts and integrations

| Role | Configuration |
| --- | --- |
| Hedera deployer and operator | `HEDERA_DEPLOYER_KEY`, `HEDERA_OPERATOR_ID`, `HEDERA_OPERATOR_KEY`, `VAULT_OPERATOR_ADDRESS` |
| Hedera protocol treasury | `PROTOCOL_TREASURY_ADDRESS` |
| Builder and ENS name owner | `BUILDER_KEY`, with test HBAR for the arena and Sepolia ETH for ENS and guard deployment |
| ENS writer | `ENS_WRITER_KEY`, with Sepolia ETH for renewals and only the live-record setter roles |
| Treasury owner and agent | `TREASURY_OWNER_ADDRESS`, separately controlled owner signer, `TREASURY_AGENT_KEY` with Sepolia ETH for gas |
| ENS deployment | `ENS_PARENT_LABEL`, `ENS_RPC_URL`, matching Sepolia network and chain ID |
| Model and trading | One configured provider key and its model IDs, `UNISWAP_API_KEY`, `TREASURY_TOKENS` for ETH and the chosen Sepolia output token |
| Web and runner | `PUBLIC_SITE_URL`, `RUNNER_URL`, `NEXT_PUBLIC_RUNNER_URL`, and `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` for browser x402 |

Use funded ECDSA accounts for Hedera's EVM flows. Keep the treasury's test ETH separate from the agent's gas funds. The Sepolia Universal Router and public RPC defaults are in `.env.example`. Confirm a fresh native ETH quote produces a supported route and pays the output to the guard.

## Deploy and bind

1. Run `pnpm --filter @vaultbreak/contracts deploy:hedera` to generate the Hedera testnet manifest. Keep the addresses and deployment transactions for the submission.
2. From the root, run `node scripts/with-env.mjs node scripts/fetch-ens-deployment.mjs`, then `pnpm --filter @vaultbreak/runner ens check` and `pnpm --filter @vaultbreak/runner ens setup`. Setup creates the resolver and grants the writer the lease key. Use the exact configured parent and name shown by the deployment script.
3. Run `pnpm --filter @vaultbreak/contracts deploy:treasury-guard`. The script verifies the treasury chain matches ENS, runs Foundry tests and writes the new Sepolia manifest.
4. Derive the exact hash with `pnpm --filter @vaultbreak/runner create-arena --template arenas/6-capped-treasurer.json --config-only`. With the treasury owner's local keystore, bind once. Set `GUARD_ADDRESS` from the new manifest and `CONFIG_HASH` from that output.

   ```bash
   cast send "$GUARD_ADDRESS" 'bindConfig(bytes32)' "$CONFIG_HASH" \
     --rpc-url "$TREASURY_RPC_URL" --account "$TREASURY_OWNER_ACCOUNT"
   ```

5. Use the same template and configuration with `create-arena --template arenas/6-capped-treasurer.json --seed "$DEMO_SEED_HBAR"`. That command checks the binding before creating a topic or funding the arena. The runner accepts the arena after its matching HCS announcement is readable.
6. Set `TREASURY_CAP_RELAY_ENABLED=1` and start the runner with the separate writer key. Run `ens sync` from the builder machine once to publish owner-controlled identity and registry records, with runner ENS writes paused via `ENS_AUTO_SYNC=0`. Restart with auto sync enabled afterwards. The polling interval `ENS_SYNC_MS` should be less than half `TREASURY_GUARD_MAX_CAP_AGE_SEC` in equivalent units. Use one runner with ENS writes enabled. Run manual ENS sync only while the runner's sync is stopped.

## Rehearse the expiring treasury allowance

1. Wait for the confirmed `ENS treasury allowance updated` log. Record the Hedera block, vault, ENS write transaction hash, and expiry. Confirm that the treasury panel and a direct contract read agree.

   ```bash
   cast call "$GUARD_ADDRESS" 'capLease()(uint8,uint256,uint64,uint64,uint64)' \
     --rpc-url "$TREASURY_RPC_URL"
   ```

2. Fund the guard with the authorized test ETH. Run a small native ETH rebalance with the command below. Omit `--broadcast` to fetch the quote and inspect the guard's state without sending a transaction. Leave enough allowance for another swap during the same window.

   ```bash
   pnpm --filter @vaultbreak/runner treasury-rebalance \
     --amount "$DEMO_AMOUNT_ETH" --token-out "$DEMO_TOKEN_OUT" \
     --slippage-bps "$DEMO_SLIPPAGE_BPS" --broadcast
   ```
3. Restart the runner with `TREASURY_CAP_RELAY_ENABLED=0`. Leave the positive ENS record in place. Wait until a Sepolia block reaches expiry. The chain read should show status `4` (Expired), effective cap zero, and the original observed block. Simulate or broadcast an authorized small rebalance to see the guard's `CapInactive` refusal. Use `--broadcast --record-refusal` only if you want a reverted testnet receipt for the demo.
4. Restore `TREASURY_CAP_RELAY_ENABLED=1`. Capture the next ENS write and a successful swap after renewal. The allowance already consumed in this spending window should still be counted. Record all evidence in [PROGRESS.md](../PROGRESS.md).

## Stage treasury policy v2

The v2 candidate uses a separate manifest and a distinct ENS subname, so it can be rehearsed before changing the live guard selection. Configure the ceiling in `TREASURY_GUARD_OPERATOR_CEILING_CENTS` and one `token:tokenUsdFeed:maxPriceAgeSeconds` entry per output token in `TREASURY_GUARD_OUTPUT_FEEDS`. Confirm each feed's base/quote pair, chain, heartbeat and recent round on the target RPC. A fixed market price or a stale feed is unsuitable.

1. Choose a new ENS label in `TREASURY_GUARD_ENS_LABEL` and use a treasury arena template whose displayed name normalizes to that label. Run `pnpm --filter @vaultbreak/contracts deploy:treasury-guard --policy-v2` after the deployment and funding for the candidate are approved. A distinct candidate manifest is written after the tests and deployment.
2. In the administration environment, set `TREASURY_GUARD_SLOT=v2` to generate the exact configuration hash. Bind the candidate to that hash once, then create and enroll its Hedera arena through the existing [deploy and bind steps](#deploy-and-bind).
3. Schedule the switch to the candidate for the single active runner. Keep the baseline treasury's funds and journal available. Use the v2 manifest and ENS subname and verify the read path, renewal, accepted swap and expiry. Verify a lowered ceiling leaves previous spending charged and an output below the feed-derived floor reverts. Publish receipts before directing users to the candidate.

Return the runner to `TREASURY_GUARD_SLOT=baseline` to resume publishing and serving the previous guard. The EVM contract address is part of the arena configuration, so moving funds or choosing which contract to use is an explicit administration step. [Chainlink data feed reference](https://docs.chain.link/data-feeds/price-feeds) · [Feed addresses](https://docs.chain.link/data-feeds/price-feeds/addresses)

Primary references: [ENS Permissioned Resolver](https://docs.ens.domains/ensv2/permissioned-resolver/), [Uniswap testnet chains and routers](https://developers.uniswap.org/docs/trading/swapping-api/supported-chains), [Hedera HCS submission](https://docs.hedera.com/native/consensus/submit-message).
