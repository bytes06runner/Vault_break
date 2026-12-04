# Vaultbreak: research notes (Nov 22, 2026)

Prepared before the event. This file goes into the submission repo as-is, under "Prepared before the event".

## 1. The rules decide the plan

Read from the event pages on Nov 22, 2026 ([details](https://ethglobal.com/events/agenticmarkets/info/details), [prizes](https://ethglobal.com/events/agenticmarkets/prizes), [general rules](https://ethglobal.com/rules)).

| Rule | What it says (short quote or paraphrase) | What it means for us |
| --- | --- | --- |
| Classic track | "all work on your project must begin after the hackathon officially starts" | No product code, designs or assets before kickoff |
| Pre-built projects | "may still participate but won't qualify for partner prizes or the Finalist category" | Building now forfeits Hedera $15,000, Uniswap $5,000 and Finalist: every prize currently listed |
| Undisclosed prior work | Can lead to disqualification, revoked prizes and a ban from future events | Never hide prep. Disclose everything in the README |
| Commit history | Large single commits or missing history may be disqualified | Small, honest commits from Dec 3 onward |
| AI tools | Allowed, must be documented. Spec files, prompts and planning artifacts must be in the repo | This file and SPEC.md go in the repo |
| Libraries / starter kits | Allowed if public and disclosed | Open-source packages are fine |
| Video | 2 to 4 minutes, 720p+, no speed-up, no AI voiceover, intro about 20 s, max 4 bullets per slide | Script must fit 2:00 to 4:00, own voice |
| Judging | Technicality, Originality, Practicality, Usability, WOW. Top ~20% go to live judging (4 min demo, 3 min Q&A) | Originality is now our weakest score (see Siege below) |
| Partner prizes | Up to 3. Listed so far: Hedera $15,000, Uniswap Foundation $5,000, both "details coming soon" | Build for both |

**Deadline conflict to resolve first:** the details page gave the submission deadline as **Sunday, Dec 6, 2026, 12:00 pm EST**, not Dec 10. The event's main page returned an error when read. Confirm the real deadline on the dashboard before planning event week. If it is Dec 6, the build window is about 3.5 days, not 7.

## 2. ETHGlobal Mumbai (Nov 6 to 8, 2026)

- 1,402 hackers, 622 projects. ETHGlobal named 8 finalists: Bramble, Tap2ETH, Quantum Smart Wallet, RupeeRail, Air Agents, Aven, kalash, CopeyBara ([ETHGlobal on X](https://x.com/ETHGlobal)).
- Only Aven's page was readable: a Uniswap v4 hook that prices swaps from Hyperliquid's in-block oracle so LPs stop losing to arbitrage ([showcase](https://ethglobal.com/showcase/aven-fi9ff)). It also carries a Uniswap prize badge.
- Mumbai sponsor pools included Hedera $14,250 and Uniswap Foundation $15,000 ([prizes](https://ethglobal.com/events/mumbai/prizes)). The same two sponsors back Agentic Markets, so their judges saw Mumbai's projects four weeks ago.

## 3. The project that changes everything: Siege (Mumbai)

[Siege](https://ethglobal.com/showcase/siege-5fq0v) ("Battle-test your AI agent with a bounty") already built most of the v1 Vaultbreak loop, on the same stack:

| Feature | Siege | Vaultbreak v1 spec |
| --- | --- | --- |
| Any builder lists an agent guarding a pot | Yes ("the Grid", no-code or npm package) | Yes |
| x402 per-attempt fee on Hedera testnet | Yes, fixed fee, x402.org facilitator | Yes, rising fee |
| Break = agent calls its protected tool | Yes, verified via 0G proxy record, EIP-712 release | Yes, operator releases |
| Fee split to owner / pot / arena | 80 / 15 / 5 | 20 / 70 / 10 |
| HCS topic per vault | Yes, audit log of hashes only | Yes, ordering and full transcripts |
| AI attacker agents | Yes, hosted attacker units with spend caps | Yes, via SDK and MCP |
| Security score | **No** | Cost-to-Break |
| Real DeFi actions (swaps) | **No** | Uniswap treasury arena |

Roughly 70 to 80% of v1 overlaps. Shipping v1 as written would look like a Siege copy to the exact Hedera judges who saw Siege. Related Mumbai projects: [Proxima](https://ethglobal.com/showcase/proxima-rqxrd) (agent wallet that blocks transactions breaking ENS-stored rules, with simulation) and [FightClub.hack](https://ethglobal.com/showcase/fightclub-hack-np7cc) (AI-judged project battles with betting).

**What nobody built:** a number that tells you how much money an agent can safely hold, produced by an adversarial market, and enforced onchain. Siege ends at "it broke" or "it didn't". Proxima enforces fixed rules but never measures how hard they are to get around. That gap is the v2 pivot (see SPEC.md).

## 4. Verified tech facts (Nov 22, 2026)

Checked live, not from memory. Re-check on Dec 3.

- npm: `@x402/core`, `@x402/hedera`, `@x402/fetch`, `@x402/next`, `@x402/express` all at 2.32.0 (published Nov 20, 2026). Hedera SDK is `@hiero-ledger/sdk` 2.91.0. Hedera docs say to use it, not `@hashgraph/sdk`. Wallet: `@hashgraph/hedera-wallet-connect` 2.1.3.
- Imports from Hedera docs: server `x402ResourceServer` from `@x402/core/server`, `ExactHederaScheme` from `@x402/hedera/exact/server`. Client `x402Client` from `@x402/core/client`, `createClientHederaSigner` from `@x402/hedera`, `ExactHederaScheme` from `@x402/hedera/exact/client` ([pay with x402](https://docs.hedera.com/solutions/ai/x402/pay-with-x402.md), [merchant integration](https://docs.hedera.com/solutions/ai/x402/merchant-integration.md)).
- Payment shape: the client signs a partially signed `TransferTransaction` to `payTo`; the facilitator is fee payer and submits it. HBAR is asset `0.0.0`, amounts in tinybars ([exact scheme](https://docs.hedera.com/solutions/ai/x402/exact-scheme.md)).
- `GET https://x402.org/facilitator/supported` lists `hedera:testnet` (scheme exact, x402Version 2) with a fee payer account. Read the fee payer from `/supported` at runtime, never copy it.
- Other testnet facilitators: Blocky402 `https://api.testnet.blocky402.com`, Launa `https://testnet.facilitator.launa.dev` ([facilitators](https://docs.hedera.com/solutions/ai/x402/facilitators.md)). Use one as the fallback.

**Still unknown, to settle on Dec 3 (spikes):**
1. Can `payTo` be a contract account (the vault)? Not stated in the docs. If yes, drop the fee-collector hop.
2. Can HashPack via WalletConnect sign the partially signed transfer the x402 client builds? If not, use a browser burner account.
3. Does the Uniswap Trading API return quotes on Base Sepolia (or Unichain Sepolia) for a usable pair?
4. Exact `facilitatorClient` constructor and Next.js route wiring in `@x402/next` (read the package's README and types).

## Update, Nov 23, 2026: sponsors and winners re-researched

See `reports/Agentic Markets winning strategy.md` (sources inline) and SPEC.md section 2d. Short version: Hedera $15,000, Uniswap $5,000 and ENS $5,000 are listed; ENS was added. Recent finalists are mechanism-first agent infrastructure with measured numbers (Cordon, Novi Corpus, OnchainRouter, TARE); jailbreak/red-team projects won no prizes; 41 guardrail projects at ETHOnline 2026 produced one finalist. No project sets an agent's spending limit from a surviving paid-attack bounty, so that is the claim to lead with. ENS ranked winners (ACL, Aegis) use live ENS records that gate a real decision (ENSIP-25/26, ERC-8004). Uniswap rewards real use of its stack with FEEDBACK.md, the feedback form and exact README pointers. Hedera's 2026 agent track names the Blocky402 facilitator, with bonus points for ERC-8004 identity and HCS audit trails.

## Agentic Markets Continuity · December 4, 2026

| Project | What its public demo or submission made easy to verify |
| --- | --- |
| Bramble | A registered peer loses network access when its authorization is revoked. The closing ceremony shows a clear state change and the underlying ENS/Hedera roles. [Mumbai closing ceremony](https://streameth.org/ethglobal/ethglobal-mumbai?tab=livestream&v=yt-jlnFE41UPQ4) |
| Aven | Compared dynamic fees with fixed-fee and delayed-price controls on the same replay. ETHGlobal lists a Uniswap prize placement. [Aven](https://ethglobal.com/showcase/aven-fi9ff) |
| CashETH | Showed a complete working-capital lifecycle ending in paid agent API calls and loan repayment. ETHGlobal lists first place in Hedera's x402 track. [CashETH](https://ethglobal.com/showcase/casheth-1qy5a) |
| SupaBrain | Demonstrated scoped ENS policies and signed Arkiv handoffs. For Vaultbreak, put one successful financial action, one refusal and their evidence at the start, then explain the supporting identity and settlement layers. This is a demo design inference. [SupaBrain](https://ethglobal.com/showcase/supabrain-k41wx) |

Siege already demonstrated a paid agent guard arena. Indenture demonstrated Uniswap enforcement of a treasury mandate. Vaultbreak's Continuity feature makes the amount of test capital at stake for an exact agent configuration determine a short-lived spending allowance on another chain. A judge can compare the same positive ENS record before and after expiry and see the contract change its decision without a revocation transaction. [Siege](https://ethglobal.com/showcase/siege-5fq0v), [Indenture](https://ethglobal.com/showcase/indenture-h92cw)

The submission targets **Build with Uniswap (Continuity)** and **Built on Hedera (Continuity)**. The Uniswap listing requires an open-source repository, `FEEDBACK.md`, and the developer feedback form. Hedera requests clear pre-event disclosure, substantive event work, and a demo under five minutes. ENS and Finalist eligibility warrant written confirmation. [Agentic Markets prizes](https://ethglobal.com/events/agenticmarkets/prizes)
