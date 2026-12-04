# Uniswap Trading API: builder feedback

Written while building Vaultbreak's treasury arena, where an AI agent manages a small treasury (first on Base Sepolia, now Ethereum Sepolia) and swaps through the Trading API (`/check_approval`, `/quote`, `/swap`). Entries are added as we hit them, with the date.

## What worked well

- **The OpenAPI spec** at `<api>/v1/api.json` is complete and machine-readable. It was the only place with exact response shapes (`ApprovalResponse.approval`, `QuoteResponse.permitData`, `CreateSwapResponse.swap`), so our client is typed straight from it.
- **Testnet support through the production endpoint** (Base Sepolia 84532, Unichain Sepolia, Sepolia) means the same code runs on testnet and mainnet with only a chain id change.
- **`x-agent-info`** is a thoughtful touch for agent traffic. We send `{"decision_origin":"autonomous","integration_name":"vaultbreak"}`.
- **Clear error type on a bad key**: an invalid key returns 401/403 with a JSON body, which made a reliable live test easy (Nov 22, 2026).

## Friction and doc gaps (Nov 22, 2026)

1. **Reference pages show request fields but not response schemas.** `/quote`, `/check_approval` and `/swap` reference pages describe the response in prose only; we had to read `api.json` to learn that the approval transaction is under `approval` and the swap under `swap`. A response example on each reference page would save every integrator this step.
2. **`autoSlippage` is "optional" on the reference page but "required" in an FAQ example.** We use `slippageTolerance` and leave `autoSlippage` unset; the conflict should be resolved in one place.
3. **Which routing types work on testnets is not documented.** The UniswapX tables list no testnet, so we inferred CLASSIC (plus WRAP/UNWRAP) and reject other routes. One sentence in the testnet section would remove the guesswork.
4. **Testnet liquidity is not documented.** Base Sepolia is "API only", with no list of pairs that actually route. We had to plan a quote spike before choosing the agent's tokens. A short list of known-good testnet pairs per chain would help a lot.
5. **`permitData` is not directly signable with viem.** It has no `EIP712Domain` entry and no primary type name. We derive the primary type as the one struct no other struct references. Returning `primaryType` alongside `types` would make it one call in every library.
6. **`slippageTolerance` is a percent with at most 2 decimals**, while most onchain code thinks in basis points. Accepting `slippageBps` (or stating the unit in the field name) would prevent off-by-100 mistakes.
7. **The old docs host `api-docs.uniswap.org` no longer resolves**, but it is still linked from older guides and search results.
8. **Recent breaking changes** (Universal Router 2.0/2.1.1 sunset on Oct 21, numeric chain ids only from Nov 18) are well announced in the changelog, but the endpoint reference pages do not mention them inline. A "since" note next to each field would catch people working from older examples.

9. **Base Sepolia only routes wraps (Nov 22, 2026).** With a valid key, every CLASSIC quote on Base Sepolia (84532) returned `404 UpstreamTimeoutError` ("a routing dependency timed out or failed"), in both directions between WETH and Circle USDC, at several sizes, over repeated retries. ETH→WETH on the same chain returned `WRAP` instantly, and the same ETH→USDC request on Ethereum Sepolia returned a `CLASSIC` route at once, so the key and request shape were fine. The docs call Base Sepolia supported but "API only"; a status page or a per-chain health note would have saved an hour. We moved the treasury agent to Ethereum Sepolia.

## Building a contract-held, capped treasury (Nov 23, 2026)

10. **A contract as `swapper` just works for native-ETH input, and it is not documented.** We quote with `swapper` = our guard contract (CappedTreasury) and forward the `/swap` calldata from the contract with the ETH value. `quote.output.recipient` comes back as the swapper and `quote.output.minimumAmount` gives the floor our contract re-checks. Neither field is on the `/quote` reference page; we found them by printing a live response. A short "smart-contract swappers" note (what works without a permit signature) would help every agent-wallet builder.
11. **Which Universal Router version the API targets is not stated per chain.** The deployments page lists three Sepolia routers (current, 2.1.1, 2.1.2) and warns that addresses differ across chains. Our guard must allowlist exactly one, so we read the `to` of a real API swap (2.1.2) and matched it against the page. Returning the router version in the `/swap` response, or listing "the router the Trading API uses" per chain, would remove the guesswork.
12. **Sepolia pool prices are far from market.** ETH→USDC on Sepolia quotes about 32,000 USDC per ETH while Chainlink ETH/USD reads about 1,743. Any oracle-checked guard (ours values swaps in USD at the Chainlink price) has to treat testnet output as unrelated to price. One line in the testnet section saying testnet pools are not price-anchored would set expectations.
13. **The docs moved to developers.uniswap.org** with 301/303 redirects (including an `llms.mdx` form). Redirects work, but scripts that fetch docs directly hit them; the old `docs.uniswap.org` links in guides are worth updating.

## Guarded Sepolia deployment · December 4, 2026

Our guard accepts calldata only for the deployed Universal Router. For the testnet deployment, we pinned the API's `x-universal-router-version` on both the quote and swap requests and checked the returned transaction's `to` address before forwarding its calldata. This allowed the same route to be quoted and executed by our guard on Sepolia. A machine-readable listing of chain IDs, router versions, and deployed addresses, plus the resolved router version in each response, would let integrators verify the whole path automatically. [API client](apps/runner/src/treasury/uniswap.ts) · [Testnet swap and expiry receipts](PROGRESS.md#live-treasury-allowance-rehearsal)

## Wishlist for agent builders

- A `dryRun` flag on `/swap` that returns the decoded effects (token in/out, recipient, min out) so an agent's harness can check a swap against its own policy before signing.
- A per-key "agent mode" that rejects swaps whose `recipient` is not the swapper, as a server-side seatbelt for autonomous wallets.
- A spend-cap field the API itself enforces per key or per swapper (Uniswap's own trading tools already have a spend cap in autonomous mode). Vaultbreak computes the number for such a field: the bounty for breaking the agent's exact config.
