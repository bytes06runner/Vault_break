# Self-host Vaultbreak

The web app and the single runner are separate Node services. Caddy serves the site and forwards the browser's `/runner/*` requests. The runner's event stream stays on the same origin as the app. Keep both Node listeners on loopback. Use a host with persistent storage for the runner.

## Prepare the host

1. Install Node 24, pnpm, and Caddy. From the repo root run `pnpm install --frozen-lockfile` and the verification commands in the README.
2. Copy the generated, public deployment manifests into `deployments/`. Provision the runner credentials in a file readable only by its service user. Set `RUNNER_HOST=127.0.0.1`, use an absolute persistent `RUNNER_DATA_DIR`, and set `PUBLIC_SITE_URL`, `RUNNER_PUBLIC_URL` and `WEB_ORIGINS` to the public site and API locations. Provision the operator, model credentials, treasury signer and delegated ENS writer only. Keep builder and treasury owner credentials on the administration machine.
3. Copy `ops/web.env.example` to a separate web configuration file and set the Reown project ID and internal runner URL. The browser API path is a build setting. Include the final public origin in the Reown domain allowlist.
4. Copy `ops/caddy.env.example` and set the domain and upstreams. Point DNS at the host and open HTTP/HTTPS to Caddy. Use your service manager to run these commands from the same checkout.

```bash
VAULTBREAK_ENV_FILE="$VAULTBREAK_RUNNER_ENV" pnpm --filter @vaultbreak/runner start
VAULTBREAK_ENV_FILE="$VAULTBREAK_WEB_ENV" pnpm --filter @vaultbreak/web build
VAULTBREAK_ENV_FILE="$VAULTBREAK_WEB_ENV" pnpm --filter @vaultbreak/web start --hostname 127.0.0.1 --port "$VAULTBREAK_WEB_PORT"
caddy run --config ops/Caddyfile --envfile "$VAULTBREAK_CADDY_ENV"
```

Keep exactly one runner active for an operator and registry. Quotes and queue locks are process-local. Back up the payment journal, refund transaction journal and private configs under `RUNNER_DATA_DIR`. Preserve them across restarts and upgrades of the same deployment. Use a separate directory for a new chain, factory, registry, or operator.

## Release checks

- `GET /runner/health` confirms the HTTP process is responding. `GET /runner/ready` checks factory access and the Hedera exchange rate.
- `GET /runner/info` identifies the configured Hedera deployment. Open an actual arena from `GET /runner/arenas` and confirm its transcript is readable.
- If a treasury deployment is configured, check `GET /runner/treasury-guard` separately. The read path needs the treasury chain ID, RPC endpoint, explorer URL and deployment manifest. The public endpoint compares the configured ENS source with the contract at the returned target block. The treasury signer is required for agent execution only.
- `curl --no-buffer "$PUBLIC_SITE_URL/runner/events"` should receive the opening comment immediately and regular heartbeat comments.
- Complete one small testnet payment from the site's configured origin. Confirm settlement, HCS order and chain verdict. Rehearse the treasury flow separately using [testnet setup](SETUP.md).

## Reconcile interrupted payments

The runner records the payment transaction ID and terms before settlement. Its maintenance loop checks the Hedera mirror and adopts matching HCS orders after a lost acknowledgment. The quote receipt endpoint exposes a pending reference to the payer. It preserves uncertain HCS writes for operator investigation. Treat `ordering` without a matching HCS record and an unresolved vault or refund transaction as exceptions for reconciliation. Compare the stored IDs, signed transfer results and complete HCS topic before authorizing a correction. The runner reuses a recorded refund transaction ID. An expired unresolved refund requires operator review.

References: [Next.js self-hosting](https://nextjs.org/docs/app/guides/self-hosting), [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).
