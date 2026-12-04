import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { findRepoRoot, loadEnsDeployment, loadEnv, loadErc8004Identities, VB_KEYS, WRITER_KEYS } from "@vaultbreak/shared";
import { assertEnsParent } from "./parent.js";
import { planCapWrite, type TreasuryCapSource } from "./capRelay.js";
import { collectDesired } from "./collect.js";
import { applyWrites, pendingWrites } from "./sync.js";

/**
 * Keeps agent ENS names current while the runner runs: after each real result (debounced) and on a
 * slow interval. Off unless the ENS settings and deployments/ens-<network>.names.json (from
 * `ens setup`) exist, so a runner without ENS still starts.
 */
export function startEnsSync(opts: {
  capSource?: TreasuryCapSource;
  subscribe: (fn: () => void) => () => void;
  log: (msg: string, extra?: Record<string, unknown>) => void;
}): { stop: () => Promise<void> | null } | null {
  let env;
  try {
    env = loadEnv(["ENS_NETWORK", "ENS_RPC_URL", "ENS_PARENT_LABEL", "ENS_WRITER_KEY", "RUNNER_URL", "PUBLIC_SITE_URL", "ENS_SYNC_MS", "ENS_SYNC_DEBOUNCE_MS", "HEDERA_NETWORK"]);
  } catch (e) {
    opts.log("ENS sync off: settings missing", { error: String(e).split("\n")[0] });
    return null;
  }
  const stateFile = join(findRepoRoot(), "deployments", `ens-${env.ENS_NETWORK}.names.json`);
  if (!existsSync(stateFile)) {
    opts.log("ENS sync off: run `pnpm --filter @vaultbreak/runner ens setup` first");
    return null;
  }
  const state = JSON.parse(readFileSync(stateFile, "utf8")) as { resolver: Address; owner: Address; writer: Address; parent: string; chainId: number };
  const d = loadEnsDeployment(env.ENS_NETWORK);
  const chain = defineChain({
    id: d.chainId,
    name: `chain-${d.chainId}`,
    nativeCurrency: { name: "native", symbol: "NATIVE", decimals: 18 },
    rpcUrls: { default: { http: [env.ENS_RPC_URL] } },
  });
  const pub = createPublicClient({ chain, transport: http(env.ENS_RPC_URL) }) as PublicClient;
  const writer = createWalletClient({ chain, account: privateKeyToAccount(env.ENS_WRITER_KEY as Hex), transport: http(env.ENS_RPC_URL) });

  if (state.parent !== `${env.ENS_PARENT_LABEL}.eth` || state.chainId !== d.chainId
    || state.writer.toLowerCase() !== writer.account.address.toLowerCase()
    || state.owner.toLowerCase() === writer.account.address.toLowerCase()) {
    opts.log("ENS sync off: expected the configured parent and a separate writer");
    return null;
  }

  let running: Promise<void> | null = null;
  let again = false;
  let stopped = false;
  const run = async () => {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = (async () => {
      try {
        if (await pub.getChainId() !== state.chainId) throw new Error("ENS RPC chain mismatch");
        await assertEnsParent(pub, d.contracts.ETHRegistry as Address, env.ENS_PARENT_LABEL, state);
      } catch {
        opts.log("ENS sync deferred: unable to verify the parent");
        return;
      }

      if (opts.capSource) {
        try {
          const cap = await planCapWrite(opts.capSource, pub, state.resolver as Address, state.owner, state.parent);
          if (cap && !stopped) {
            const done = await applyWrites({ pub, resolver: state.resolver as Address, writer, writes: [cap.write] });
            opts.log("ENS treasury allowance updated", { ...cap.evidence, name: cap.write.name, tx: done[0]?.tx });
          }
        } catch (e) {
          opts.log("ENS treasury allowance refresh failed", { error: String(e).split("\n")[0] });
        }
      }
      try {
        const want = await collectDesired({
          runnerUrl: env.RUNNER_URL,
          siteUrl: env.PUBLIC_SITE_URL,
          parent: state.parent,
          erc8004: loadErc8004Identities(`hedera-${env.HEDERA_NETWORK}`),
        });
        const live = want.map(({ name, text }) => ({
          name, addrs: {},
          text: Object.fromEntries(Object.entries(text).filter(([key]) => WRITER_KEYS.includes(key) && key !== VB_KEYS.updated)),
        }));
        const changed = await pendingWrites(pub, state.resolver, live);
        if (stopped || changed.length === 0) return;
        const touched = new Set(changed.map((w) => w.name));
        const stamps = want.filter((n) => touched.has(n.name) && n.text[VB_KEYS.updated]).map((n) => ({ name: n.name, kind: "text" as const, key: VB_KEYS.updated, value: n.text[VB_KEYS.updated]!, byWriter: true }));
        const done = await applyWrites({ pub, resolver: state.resolver as Address, writer, writes: [...changed, ...stamps] });
        opts.log("ENS records updated", { names: [...touched], txs: done.map((t) => t.tx) });
      } catch (e) {
        opts.log("ENS sync failed, will retry", { error: String(e).split("\n")[0] });
      }
    })().finally(() => {
      running = null;
      if (again) {
        again = false;
        void run();
      }
    });
  };

  let debounce: ReturnType<typeof setTimeout> | null = null;
  const off = opts.subscribe(() => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => void run(), Number(env.ENS_SYNC_DEBOUNCE_MS));
  });
  const timer = setInterval(() => void run(), Number(env.ENS_SYNC_MS));
  if (opts.capSource?.guard.maxCapAgeSec && Number(env.ENS_SYNC_MS) * 2 >= opts.capSource.guard.maxCapAgeSec * 1000) {
    opts.log("ENS sync interval leaves little time to renew the treasury allowance");
  }
  void run();
  opts.log("ENS sync on", { parent: state.parent, resolver: state.resolver });
  return {
    stop: () => {
      stopped = true;
      off();
      clearInterval(timer);
      if (debounce) clearTimeout(debounce);
      return running;
    },
  };
}
