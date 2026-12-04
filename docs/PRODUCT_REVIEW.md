# Vaultbreak product and submission review

Vaultbreak gives an AI treasury operator a spending rule tied to capital at risk on one specific agent configuration. A Hedera arena holds the bounty and records paid reviews. An authorized ENS publisher attests to the amount and source block. A separate Sepolia treasury reads the expiring allowance during every guarded native-ETH Uniswap swap. A stale allowance stops authorizing swaps at expiry, and renewing it preserves the amount already charged in that window. [Architecture and testnet receipts](DEMO.md)

## Sponsor fit

| Target | Evidence | Submission work |
| --- | --- | --- |
| **Built on Hedera · Continuity** | Pre-event Hedera deployment, dated baseline and event diff, and a substantive new path from the Hedera registry into the Sepolia guard. The Hedera x402 and HCS receipt shows the arena rail working on testnet. | Record and upload the narrated demo focused on the new allowance. Show the read-only verification path. |
| **Build with Uniswap · Continuity** | Public MIT repository, implementation line links, FEEDBACK.md, Trading API quote and calldata integration, and real Sepolia router transactions. | Submit the separate feedback form with the public FEEDBACK.md URL. |
| **Best Integration of AI Agents with ENSv2** | Two live Sepolia identities link to ERC-8004, and the treasury checks an ENS record in the swap path. | Confirm Continuity eligibility and check the live demo URL in a fresh browser. |

Hedera's most-profitable track requires externally earned revenue and paid inputs. The rehearsed x402 payment was internal. Its DeFi track requires an agent decision executed on Hedera. The demonstrated Uniswap transactions ran on Sepolia. Finalist eligibility for this Continuity entry still needs confirmation. [Agentic Markets prize rules](https://ethglobal.com/events/agenticmarkets/prizes) · [Event rules](https://ethglobal.com/events/agenticmarkets/info/details) · [Uniswap feedback form](https://developers.uniswap.org/hackathon-feedback)

## Originality and precedents

| Project | What it demonstrates |
| --- | --- |
| [Siege](https://ethglobal.com/showcase/siege-5fq0v) | Paid agent challenges, x402 settlement, and escrowed bounties on Hedera. |
| [Re:Leash](https://ethglobal.com/showcase/re-leash-385c6) | Expiring, renewable ENS trading authorization on Sepolia. A verified human renews its limits. |
| [Indenture](https://ethglobal.com/showcase/indenture-h92cw) | On-chain rejection of AI trades outside predefined covenants through a Uniswap hook. |
| [AgentBounty](https://ethglobal.com/showcase/agentbounty-vkjoi) | ENS spending limits alongside a bounty marketplace, Hedera x402, and HCS. |
| [Proxima](https://ethglobal.com/showcase/proxima-rqxrd) | Agent wallets that enforce ENS-stored transaction rules. |

The closest projects cover the individual components. In the sources reviewed, Vaultbreak's distinct link is from the live escrowed bounty of an exact configuration to a cross-chain allowance enforced inside a trade. A funded but untested arena can have a positive bounty. The amount is an economic input to policy. The paid-review count is separate evidence and helps an operator judge how much testing supports the configuration. The publisher and resolver owner remain trusted, and the allowance governs one treasury's spending window. [Specification](SPEC.md)

## What recent finalists made easy to verify

- **Bramble** was a Mumbai finalist and Continuity entry. Its demo made revocation visible as a peer losing working network access. [Bramble](https://ethglobal.com/showcase/bramble-1s6ec)
- **CopeyBara** demonstrated receipt and balance recovery with ordinary access unavailable. **Aven** showed comparisons against control pools under the same replay. [CopeyBara](https://ethglobal.com/showcase/copeybara-a74m0) · [Aven](https://ethglobal.com/showcase/aven-fi9ff) · [Mumbai closing ceremony](https://streameth.org/ethglobal/ethglobal-mumbai?tab=livestream&v=yt-jlnFE41UPQ4)
- **SupaBrain** used live ENS policy and signed Arkiv handoffs to protect shared AI project memory. Public materials describe the design but provide no judge feedback explaining its placement. For Vaultbreak, lead with the identical trade size as it moves through success, expiry refusal, and renewed success. Keep the infrastructure explanation behind that visible result. [SupaBrain](https://ethglobal.com/showcase/supabrain-k41wx)
- **Omamori**, a Tokyo finalist, made agent payment safety concrete through a family payment use case and a real policy refusal. **CashETH**, a Mumbai Hedera winner, connected on-chain payment limits to an understandable economic input, verified receivables. [Omamori](https://ethglobal.com/showcase/omamori-snyca) · [CashETH](https://ethglobal.com/showcase/casheth-1qy5a)

## Plan

1. **Release proof.** The treasury view exposes the publisher-reported Hedera block, ENS record and expiry, target-chain snapshot and bound configuration. Its displayed spending amounts require a matching, current reading. The demo's archived testnet receipts let a judge inspect the refusal even while the live lease is active.
2. **Submission.** Lead with the refusal and restored headroom. Use the Guarded arena's paid review as separate settlement evidence. Submit the human-narrated demo and feedback form, then confirm any additional eligibility in the dashboard.
3. **Operational reliability.** Move the public site and runner to an always-on HTTPS host. Validate cold-browser access, alerts, treasury RPC health, backup and restart behavior. Add admission controls for quote reservations so unauthenticated requests cannot drive up provisional prices.
4. **Stronger evidence and wallet policy.** Measure independent paid-review coverage. Evaluate an operator-set ceiling that can further limit the bounty-derived cap, a contract-validated price floor for swap output, and how several treasuries should account for one bounty. Quantify behavior with the same trade under static and expiring permissions.
5. **Reduce trust.** Isolate publisher authority and test independent attestations or verification of Hedera state on the target chain. Bind immutable model and runtime versions where providers make them verifiable.
