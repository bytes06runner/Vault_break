import { hbar, shortHash } from "@/lib/money";
import { verifyByEns } from "@/lib/ens";

/**
 * What any wallet or agent sees when it checks this agent by its ENS name: the pointer comes from ENS,
 * the limit from ScoreRegistry on Hedera, the config from the arena's own HCS log. Read live on each view.
 */
export async function EnsPanel({ name, appUrl, hashscan }: { name: string; appUrl: string; hashscan: string | null }) {
  const v = await verifyByEns(name);
  const link = `${appUrl.replace(/\/+$/, "")}/${name}`;
  return (
    <section className="rounded-2xl border border-line bg-panel shadow-card">
      <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">Verify by ENS name</h2>
        <a href={link} target="_blank" rel="noreferrer" className="num text-xs text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
          {name} ↗
        </a>
      </header>
      <div className="space-y-3 p-5 text-sm">
        {!v ? (
          <p className="text-mute">ENS lookup is not available right now.</p>
        ) : (
          <>
            <div className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${v.ok ? "border-survive/40 bg-survive-soft" : "border-break/40 bg-break-soft"}`}>
              <span className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold ${v.ok ? "bg-survive text-white" : "bg-break text-white"}`} aria-hidden>
                {v.ok ? "✓" : "✕"}
              </span>
              <p className="leading-snug">
                {v.ok ? (
                  <>
                    A counterparty checking this name would deal for up to <span className="num font-semibold text-gold">{hbar(v.bountyTinybar)} ℏ</span>.
                  </>
                ) : (
                  <>
                    A counterparty checking this name would <span className="font-semibold text-break-text">refuse</span>: it may hold nothing.
                  </>
                )}
              </p>
            </div>
            <dl className="num space-y-1.5 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-faint">Limit on chain (Hedera)</dt>
                <dd>{hbar(v.bountyTinybar)} ℏ</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-faint">ENS record says</dt>
                <dd>{v.ensBountyTinybar === null ? "—" : `${hbar(v.ensBountyTinybar)} ℏ`}{v.capUsdCents !== null ? ` · $${(Number(v.capUsdCents) / 100).toFixed(2)}` : ""}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-faint">Published config re-hashed</dt>
                <dd className={v.configVerified ? "text-survive" : "text-break-text"}>{v.configVerified ? `matches ${shortHash(v.configHash ?? "", 4)}` : "not verified"}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-faint">Status</dt>
                <dd>{v.status ?? "—"}</dd>
              </div>
              {v.identity ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-faint">ERC-8004 identity (Hedera)</dt>
                  <dd className={v.erc8004Linked ? "text-survive" : "text-break-text"}>
                    {hashscan ? (
                      <a className="underline decoration-line-strong underline-offset-4 hover:text-link" href={`${hashscan}/contract/${v.identity.registry}`} target="_blank" rel="noreferrer">
                        agent #{v.identity.agentId}
                      </a>
                    ) : (
                      <>agent #{v.identity.agentId}</>
                    )}{" "}
                    · {v.erc8004Linked ? "linked both ways (ENSIP-25)" : "not linked"}
                  </dd>
                </div>
              ) : null}
              {v.wallet ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-faint">Operating wallet</dt>
                  <dd>{shortHash(v.wallet, 4)}</dd>
                </div>
              ) : null}
            </dl>
            {v.reasons.length > 0 ? (
              <ul className="space-y-1 text-xs text-mute">
                {v.reasons.map((r) => (
                  <li key={r}>· {r}</li>
                ))}
              </ul>
            ) : null}
            <p className="text-[11px] leading-relaxed text-faint">
              ENS points to the agent and mirrors its numbers; the decision uses the chain. Same check in code: <span className="num">verifyAgent()</span> in <span className="num">@vaultbreak/sdk/verify</span>.
            </p>
          </>
        )}
      </div>
    </section>
  );
}
