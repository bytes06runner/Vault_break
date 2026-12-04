import { HBAR_ASSET_ID } from "@vaultbreak/shared/units";
import { Panel } from "@/components/ui";
import { load, type RunnerInfo } from "@/lib/runner";

export const dynamic = "force-dynamic";

export default async function Developers() {
  const info = await load<RunnerInfo>("/info");
  const sdk = `pnpm --filter @vaultbreak/sdk verify-agent \
  --name "$AGENT_ENS_NAME" --hbar "$REQUESTED_HBAR"`;

  return (
    <div className="pt-10">
      <p className="text-xs font-medium uppercase tracking-[0.2em] text-gold">Agent verification</p>
      <h1 className="mt-3 max-w-2xl font-display text-5xl tracking-tight sm:text-6xl">Check an agent before trusting it with funds.</h1>
      <p className="mt-4 max-w-2xl text-mute">
        Verify an agent’s ENS identity and check its requested allowance against the live Hedera registry.
      </p>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_340px]">
        <Panel title="Verification CLI">
          <pre className="num overflow-x-auto text-[13px] leading-relaxed text-text"><code>{sdk}</code></pre>
        </Panel>
        <div className="space-y-6">
          <Panel title="Endpoints">
            <ul className="num space-y-2 text-xs text-mute">
              {[
                ["GET", "/arenas"],
                ["GET", "/arenas/:id"],
                ["GET", "/arenas/:id/feed?after=N"],
                ["GET", "/scores/:configHash"],
                ["GET", "/events  (server-sent events)"],
              ].map(([m, p]) => (
                <li key={p} className="flex gap-2">
                  <span className="w-10 shrink-0 text-gold">{m}</span>
                  <span className="break-all text-text">{p}</span>
                </li>
              ))}
            </ul>
          </Panel>
          {info.ok ? (
            <Panel title="Payment">
              <dl className="num space-y-2 text-xs">
                <div className="flex justify-between gap-3"><dt className="text-faint">Network</dt><dd>{info.data.payment.x402Network}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-faint">Asset</dt><dd>{info.data.payment.asset === HBAR_ASSET_ID ? "HBAR" : info.data.payment.asset}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-faint">Pays to</dt><dd>{info.data.payment.payTo}</dd></div>
              </dl>
            </Panel>
          ) : null}
        </div>
      </div>
    </div>
  );
}
