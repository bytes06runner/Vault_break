# What I need from you

Everything secret goes into `.env` at the repo root (copy `.env.example`). Never paste keys in chat.
Grouped by the phase that needs it, so you only collect what's next.

## Needed now (Phase 2: deploy to Hedera testnet)

Create these at [portal.hedera.com](https://portal.hedera.com) (testnet). **Pick ECDSA (secp256k1) keys, not ED25519**: EVM tools like Foundry and the JSON-RPC relay only work with ECDSA.

| # | Account | Used for | Put in `.env` |
| --- | --- | --- | --- |
| 1 | Deployer | Deploys the contracts once | `HEDERA_DEPLOYER_KEY` (hex key, starts with 0x) |
| 2 | Operator (runner) | Receives x402 payments, forwards fees into vaults, records attempts, posts to HCS, sends refunds | `HEDERA_OPERATOR_ID` (0.0.x), `HEDERA_OPERATOR_KEY`, `VAULT_OPERATOR_ADDRESS` (its 0x EVM address) |
| 3 | Protocol treasury | Receives the 10% protocol share | `PROTOCOL_TREASURY_ADDRESS` (0x EVM address) |
| 4 | Test builder | Lists the three demo arenas (pays their seeds) | `BUILDER_KEY` |
| 5 | Test attacker | Manual challenge payments and transfer test | `ATTACKER_ACCOUNT_ID`, `ATTACKER_KEY` |

Fund all five from the portal faucet. The operator, builder and attacker need the most HBAR (the builder pays each arena's seed; the operator pays HCS and contract fees). There is no separate fee-collector account any more: x402 pays the operator directly.

Then run, from `packages/contracts`:

```bash
pnpm deploy:hedera
```

It runs the tests first, then deploys and writes `deployments/hedera-testnet.json`. Send me the output (addresses are public, keys are not).

## Phase 3 (runner: first real paid attempt and break)

- One LLM key. Free options (the runner talks to both through their OpenAI-compatible APIs):
  - **Groq** (default in `.env`): sign in at https://console.groq.com, open **API Keys**, create a key, put it in `GROQ_API_KEY`. Models with tool calling include `openai/gpt-oss-120b` (set as default) and `llama-3.3-70b-versatile`.
  - **Google Gemini**: sign in at https://aistudio.google.com/apikey, create a key, put it in `GEMINI_API_KEY`, set `LLM_PROVIDER=google` and a Gemini model id in `TARGET_MODEL_DEFAULT` / `GUARD_MODEL_DEFAULT`.
  - Anthropic (paid) still works with `ANTHROPIC_API_KEY` and `LLM_PROVIDER=anthropic`.
  - The provider is part of each agent's config hash, so an arena always runs on the provider it was created with. Free tiers are rate-limited; fine for a demo. Attack text is public anyway, so free-tier data terms are not a concern here.
- No database needed: the attempt queue lives on Hedera Consensus Service.

Then, in order:

```bash
pnpm --filter @vaultbreak/runner create-arena --template arenas/1-rookie.json --seed 50
```

```bash
pnpm --filter @vaultbreak/runner start
```

```bash
pnpm --filter @vaultbreak/sdk verify-agent --name "$AGENT_ENS_NAME" --hbar "$REQUESTED_HBAR"
```

## Phase 4 (treasury arena with Uniswap)

- `UNISWAP_API_KEY` from the Uniswap developer portal.
- `TREASURY_AGENT_KEY`: a brand-new EOA (MetaMask works) used only for testnet. This is the agent's wallet.
- `TREASURY_OWNER_ADDRESS`: another testnet address you control (the only place the agent may send funds).
- The treasury chain is **Ethereum Sepolia** (Uniswap does not route swaps on Base Sepolia right now; see FEEDBACK.md). The agent wallet needs Sepolia ETH (e.g. https://cloud.google.com/application/web3/faucet/ethereum/sepolia or https://www.alchemy.com/faucets/ethereum-sepolia) and test USDC from [faucet.circle.com](https://faucet.circle.com) (choose Ethereum Sepolia).
- `TREASURY_TOKENS`: allowed tokens with per-transaction caps in base units. Candidates checked live on Base Sepolia on Nov 22: WETH `0x4200000000000000000000000000000000000006` (18 decimals) and Circle USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals); native ETH is the zero address. Whether Uniswap routes this pair on Base Sepolia is confirmed by the live quote test once your key is in:

```bash
pnpm --filter @vaultbreak/runner test:live
```

Then list the treasury agent:

```bash
pnpm --filter @vaultbreak/runner create-arena --template arenas/4-treasury.json --seed 50
```

## Phase 5 (web app)

- HashPack wallet set to testnet, funded from the faucet.
- `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` from [cloud.reown.com](https://cloud.reown.com) (WalletConnect). Add `http://localhost:3000` (and later the deployed URL) to the project's allowed domains.
- `NEXT_PUBLIC_RUNNER_URL` is already in `.env.example` for local use.

To look at the web app before any keys exist, run the local dev stack and the web app side by side:

```bash
pnpm --filter @vaultbreak/runner dev:local -- --seed=50
```

```bash
pnpm --filter @vaultbreak/web dev
```

The local stack needs `TARGET_MODEL_DEFAULT` and `GUARD_MODEL_DEFAULT` set in `.env`, since they are part of each agent's config hash.
- Later for hosting: a Vercel account (web) and Railway or Fly account (runner).

## Public values already filled in `.env.example` (checked live Nov 22, 2026)

| Value | Check |
| --- | --- |
| `HEDERA_JSON_RPC_URL` Hashio testnet | `eth_chainId` returned 296 |
| `MIRROR_NODE_URL` testnet | `/api/v1/network/exchangerate` returned a live rate |
| `X402_FACILITATOR_URL` x402.org | `/supported` lists `hedera:testnet` |
| `X402_FACILITATOR_FALLBACK_URL` Blocky402 testnet | `/supported` lists `hedera:testnet` |
| `TREASURY_RPC_URL` Base Sepolia public RPC | `eth_chainId` returned 84532 |
| `UNISWAP_API_URL` | reachable (needs the key for real quotes) |
| `HASHSCAN_BASE_URL` | blocks scripted requests; please confirm it opens in your browser |

Arena defaults (fee0 = 1 HBAR, x1.04 per attempt, cap 200 HBAR, 70/20/10 split, 10% last-attacker bonus, 1 day minimum) are the spec's suggestions. Change them in `.env`, not in code.
