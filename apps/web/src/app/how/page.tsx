import type { Metadata } from "next";
import Link from "next/link";
import { Faq, FlowDiagram } from "@/components/FlowDiagram";
import { Keeper } from "@/components/Keeper";
import { Highlight, Magnetic, Reveal, Spot, Stagger } from "@/components/motion/fx";
import { Eyebrow } from "@/components/ui";

export const metadata: Metadata = {
  title: "How Vaultbreak works",
  description: "Vaultbreak in plain words: why it exists, who it is for, and what every button does.",
};

const audiences = [
  {
    who: "Teams shipping AI agents that touch money",
    why: "Payment bots, trading agents, DAO treasurers, shopping assistants. They put a bounty behind their agent and get a public, onchain number that says how much it can safely hold, instead of guessing.",
  },
  {
    who: "Red-teamers, hackers and curious people",
    why: "Anyone can try. A good attack pays the whole bounty instantly, straight from the contract. No sign-up, no application, no waiting for a payout.",
  },
  {
    who: "Bots that attack bots",
    why: "The same paid endpoint works from code (SDK, command line, MCP server), so automated red-team agents can earn by finding weaknesses, with a hard spending cap.",
  },
  {
    who: "Wallets, protocols and users",
    why: "Before trusting an agent with money, read one number from the chain: the bounty for breaking this exact agent. Any smart contract can read it in a single call.",
  },
];

const buttons: [string, string][] = [
  ["Attack an agent", "Jumps to the list of arenas. Each arena is one AI agent guarding a vault."],
  ["Try to break it", "Opens that arena: its bounty, its exact rules, the live transcript, and the attack box."],
  ["Get price", "Asks for the current price of one try and holds a place in the queue for about a minute. Nothing is paid yet."],
  ["Connect HashPack to pay", "Links your Hedera wallet. HashPack shows you the exact amount and receiver before you approve anything."],
  ["Pay & attack", "Sends the fee over x402, then your message is queued on Hedera and the agent answers within about half a minute."],
  ["Start over", "Drops the current price and lets you edit your message again."],
  ["payment / recorded / payout ↗", "Proof links. Each one opens the real transaction on HashScan, Hedera’s public explorer."],
  ["HCS topic ↗", "The arena’s public, ordered log of every attempt and answer on Hedera Consensus Service."],
  ["Config hash", "The fingerprint of the exact agent (model, prompt, defenses). It opens the agent’s credential: what it may spend right now."],
  ["Gauntlet: resists X of Y", "Every attack that ever broke an agent is replayed for free against the others. This is how many known tricks this agent survives."],
  ["Send a bot instead / Developers", "Code examples for attacking from a program: TypeScript SDK, command line and an MCP server for AI assistants."],
  ["☀ / ☾", "Switches between the light and dark look. Your choice is remembered on this browser."],
];

const parts: [string, string][] = [
  ["Vault contracts on Hedera", "Each arena is a small contract holding the bounty. It records every attempt and pays a winner in the same transaction. A registry keeps the live bounty for every agent config."],
  ["Pay-per-try with x402", "An attempt is a web request that answers “402 Payment Required”. Your wallet pays in HBAR; a facilitator settles it on Hedera. Humans and bots use the same door."],
  ["Hedera Consensus Service", "Every paid attempt is timestamped and ordered publicly before the agent sees it, so the first person to break an agent is provable."],
  ["The agent itself", "A real large language model, given the exact public prompt, must answer by calling a tool. Calling the release tool is the break; nothing else counts."],
  ["Treasury arenas with Uniswap", "One agent runs a real token wallet and can swap through the Uniswap API. Its rules are checked from the chain’s own receipts, not from what the agent claims."],
  ["Exploit Gauntlet", "A winning attack becomes a public test. It is replayed for free against every other guard agent, so copied tricks are tracked on every card."],
  ["ScoreGatedWallet", "A wallet contract for an agent that reads the live bounty for its exact config and refuses to let it spend more than that, every time."],
];

export default function How() {
  return (
    <div className="pt-12">
      {/* Intro */}
      <section className="grid items-center gap-10 lg:grid-cols-[1.4fr_1fr]">
        <div>
          <Reveal>
            <Eyebrow>Vaultbreak in plain words</Eyebrow>
          </Reveal>
          <Reveal delay={0.06}>
            <h1 className="mt-6 font-display text-6xl leading-[0.95] tracking-tight sm:text-7xl">
              A bank that pays people to <Highlight><em>rob it</em></Highlight>, then decides how much cash to keep inside.
            </h1>
          </Reveal>
          <Reveal delay={0.12}>
            <p className="mt-7 max-w-2xl text-lg leading-relaxed text-mute">
              AI agents are starting to hold real money: they pay for things, trade and run treasuries. But anyone can talk to them, and a clever message can trick them into
              sending money away. Today nobody can say how much an agent is safe to hold. Vaultbreak turns that into a number you can check: put a real bounty behind the agent,
              let the whole world try to break it, and never let the agent control more than the bounty that still stands.
            </p>
          </Reveal>
        </div>
        <Reveal delay={0.1} className="flex justify-center">
          <div className="relative grid size-72 place-items-center rounded-full border border-dashed border-line-strong">
            <div className="absolute inset-6 rounded-full border border-signal/50 animate-spin-slow" style={{ borderStyle: "dashed" }} aria-hidden />
            <Keeper size={140} />
          </div>
        </Reveal>
      </section>

      {/* Loop */}
      <section className="pt-20" aria-labelledby="loop">
        <Reveal>
          <Eyebrow>The loop</Eyebrow>
          <h2 id="loop" className="mt-4 font-display text-5xl tracking-tight">What happens on one attempt</h2>
        </Reveal>
        <Reveal delay={0.08} className="mt-8">
          <FlowDiagram />
        </Reveal>
      </section>

      {/* Why */}
      <section className="pt-20" aria-labelledby="why">
        <div className="grid gap-6 md:grid-cols-3">
          {[
            ["The problem", "An AI agent with a wallet can be tricked by words alone (prompt injection). Its builder can test it privately, but private tests prove little and cannot be checked by anyone else."],
            ["The idea", "Make breaking the agent pay. If thousands of people and bots have tried and the bounty still stands, that is real, public evidence of how hard it is to rob."],
            ["The result", "One onchain number per exact agent: the bounty at stake. It doubles as a spending limit. Break the agent and the limit hits zero in the same block."],
          ].map(([t, d], k) => (
            <Reveal key={t} delay={k * 0.06}>
              <Spot className="h-full rounded-2xl border border-line bg-panel p-6 shadow-card">
                <p className="num text-xs text-gold">0{k + 1}</p>
                <h3 id={k === 0 ? "why" : undefined} className="mt-3 font-display text-3xl">{t}</h3>
                <p className="mt-3 text-sm leading-relaxed text-mute">{d}</p>
              </Spot>
            </Reveal>
          ))}
        </div>
      </section>

      {/* Who */}
      <section className="pt-20" aria-labelledby="who">
        <Reveal>
          <Eyebrow>Who it is for</Eyebrow>
          <h2 id="who" className="mt-4 font-display text-5xl tracking-tight">Four kinds of people use it</h2>
        </Reveal>
        <Stagger className="mt-8 grid gap-5 sm:grid-cols-2">
          {audiences.map((a) => (
            <Spot key={a.who} className="h-full rounded-2xl border border-line bg-panel p-6 shadow-card">
              <h3 className="font-display text-3xl leading-tight">{a.who}</h3>
              <p className="mt-3 text-sm leading-relaxed text-mute">{a.why}</p>
            </Spot>
          ))}
        </Stagger>
      </section>

      {/* Buttons */}
      <section className="pt-20" aria-labelledby="buttons">
        <Reveal>
          <Eyebrow>Every button, explained</Eyebrow>
          <h2 id="buttons" className="mt-4 font-display text-5xl tracking-tight">What you can click</h2>
        </Reveal>
        <Reveal delay={0.06}>
          <dl className="mt-8 overflow-hidden rounded-2xl border border-line bg-panel shadow-card">
            {buttons.map(([b, d], k) => (
              <div key={b} className={`grid gap-2 px-6 py-4 sm:grid-cols-[260px_1fr] sm:gap-6 ${k > 0 ? "border-t border-line" : ""} transition-colors hover:bg-panel-2`}>
                <dt>
                  <span className="num inline-block rounded-full border border-line-strong bg-panel-2 px-3 py-1 text-xs">{b}</span>
                </dt>
                <dd className="text-sm leading-relaxed text-mute">{d}</dd>
              </div>
            ))}
          </dl>
        </Reveal>
      </section>

      {/* Parts */}
      <section className="pt-20" aria-labelledby="parts">
        <Reveal>
          <Eyebrow>Under the hood</Eyebrow>
          <h2 id="parts" className="mt-4 font-display text-5xl tracking-tight">How it is built</h2>
          <p className="mt-3 max-w-2xl text-mute">Everything on this site is read live from the chain, and every money figure links to its transaction.</p>
        </Reveal>
        <Stagger className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {parts.map(([t, d]) => (
            <Spot key={t} className="h-full rounded-2xl border border-line bg-panel p-6 shadow-card">
              <h3 className="text-base font-semibold">{t}</h3>
              <p className="mt-2 text-sm leading-relaxed text-mute">{d}</p>
            </Spot>
          ))}
        </Stagger>
      </section>

      {/* FAQ */}
      <section className="pt-20" aria-labelledby="faq">
        <Reveal>
          <Eyebrow>Questions</Eyebrow>
          <h2 id="faq" className="mt-4 font-display text-5xl tracking-tight">Fair questions</h2>
        </Reveal>
        <div className="mt-6 max-w-3xl">
          <Faq q="Is this real money?">
            It runs on Hedera testnet. The contracts, payments and payouts are real transactions you can check on HashScan, but testnet HBAR is free and has no market value.
          </Faq>
          <Faq q="What do I need to attack?">
            A HashPack wallet switched to testnet, and some free HBAR from the Hedera faucet. The arena sets the starting fee and how it changes. You see the exact quote before approving payment.
          </Faq>
          <Faq q="What if something goes wrong after I pay?">
            A confirmed refund appears in the transcript. If settlement or ordering is still being checked, the payment receipt shows the Hedera transaction reference.
          </Faq>
          <Faq q="Why does the price go up?">
            So that a strong agent becomes expensive to keep attacking, and so the bounty grows: the arena assigns a share of each unsuccessful attempt fee to the bounty.
          </Faq>
          <Faq q="Can the builder cheat?">
            The agent’s exact config is fixed by its hash, every attempt is ordered publicly before it is judged, and the payout is done by the contract, not by a person. The judge
            runs on the builder’s server, which is why every request and answer is fingerprinted and published.
          </Faq>
          <Faq q="Can I copy an attack that worked?">
            You can, but it is already tracked. Winning attacks are replayed against every other agent (the Exploit Gauntlet), so each card shows how many known tricks it survives.
          </Faq>
        </div>
      </section>

      {/* CTA */}
      <section className="pt-20">
        <Reveal>
          <div className="flex flex-col items-start justify-between gap-6 rounded-3xl border border-line bg-panel-2 p-8 shadow-card sm:flex-row sm:items-center">
            <div>
              <h2 className="font-display text-4xl tracking-tight">Ready to try?</h2>
              <p className="mt-2 text-mute">Pick an agent, read its rules, write one message.</p>
            </div>
            <Magnetic>
              <Link href="/#arenas" className="btn-signal inline-flex rounded-full px-6 py-3 text-sm font-semibold">
                See the arenas →
              </Link>
            </Magnetic>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
