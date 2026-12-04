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

## No-cost testnet option

Northflank Sandbox includes two always-on services and one database. The dashboard asks for card verification. Use the standard private PostgreSQL addon included in the plan for the runner journal. The standalone volume form shows a monthly storage rate. Render's free services spin down and lose local changes on shutdown. [Northflank Sandbox](https://northflank.com/pricing) · [Render free limits](https://render.com/docs/free)

Use the repository root as the Docker build context and [ops/Dockerfile](../ops/Dockerfile) for both services. The `runner` target needs the runner-scoped runtime settings, one replica and a project-private HTTP port matching `RUNNER_PORT`. Link the addon's standard internal `POSTGRES_URI` as `RUNNER_DATABASE_URL` in a runtime secret group restricted to the runner. The `web` target needs the internal runner URL and public Reown project ID at build time. Publish only its HTTP port. [Docker build stages](https://northflank.com/docs/v1/application/build/build-with-a-dockerfile) · [Private ports and managed HTTPS](https://northflank.com/docs/v1/application/network/configure-ports) · [Linked database secrets](https://northflank.com/docs/v1/application/databases-and-persistence/connect-database-secrets-to-workloads)

Drain and stop the old runner before exporting `node scripts/export-runner-state.mjs --from <data directory> --output <private archive file>`. Set `RUNNER_STATE_BOOTSTRAP` to the archive's contents through the runner's secret editor for the first start. The runner imports the archive transactionally and uses a PostgreSQL session lock to prevent concurrent cloud runners in the same deployment scope. Remove the temporary bootstrap variable after confirming the database accepted the archive. Keep a private backup of the original directory and do not start both environments with signing enabled.

Confirm the Reown domain allowlist, public readiness, browser wallet pairing and journal retention across a restart before replacing the existing preview URL. If you roll back after accepting new payments on the cloud service, stop it and export the current database journals first.

## Managed hosting without a domain

[render.yaml](../render.yaml) provisions a public Next.js service and a private runner in the same Render workspace. The web service gets an HTTPS address from Render and forwards `/runner/*` through its private connection. The runner has its own persistent disk at the configured data directory. The laptop and Cloudflare Tunnel are outside this request path. The Blueprint uses two paid Starter instances and a 1 GB disk. Review the live cost estimate before provisioning. [Blueprint reference](https://render.com/docs/blueprint-spec) · [Persistent disks](https://render.com/docs/disks) · [Pricing](https://render.com/pricing)

1. Connect the GitHub repository in the Render workspace and review the Blueprint. Keep automated deploys off while cutting over. Provide runner settings through the platform's environment UI or authenticated API using the ignored runner scope as the source. The web service receives its public Reown project identifier, the private runner location and the read-only RPC endpoints needed to verify ENS identities. Keep signing and model credentials out of the web service.
2. Before starting a managed runner with the same keys and registry, stop the current runner. Back up its full data directory, transfer it over a private authenticated connection, and restore it to the managed mount before starting the cutover runner. Use the existing deployment scope marker and reconcile any pending or uncertain payments. A second active writer against the same ledger is unsafe.
3. Set the exact generated web origin in `WEB_ORIGINS`, `PUBLIC_SITE_URL`, and the Reown domain allowlist. Set `RUNNER_PUBLIC_URL` to that origin plus `/runner`. Set the runner's `RUNNER_URL` to its local listener for its own ENS sync reads. Provision the ENS parent and timing settings and copy the treasury agent and Uniswap settings from the runner scope. After the state restore and reads pass, enable the delegated ENS writer and cap relay with `ENS_AUTO_SYNC=1` and `TREASURY_CAP_RELAY_ENABLED=1`. Keep owner, deployer and builder keys outside the service.
4. Check the public site, a real arena, `/runner/ready`, `/runner/ready/treasury`, the SSE heartbeat and the wallet origin. Restart the runner once and recheck the journal and allowance. Use a short testnet rehearsal on the final origin before sending the link to judges. Roll back by stopping the managed runner, restoring the latest journal to the previous host, and starting only that runner.

The managed proxy is one source from the private runner's perspective. The Blueprint sets its client quota equal to the arena quota. A direct Caddy deployment can enable per-client limits with `RUNNER_TRUST_LOCAL_PROXY=1` when Caddy is the only path to a loopback runner and controls the forwarded addresses. Never enable it for a publicly bound runner.

## Release checks

- `GET /runner/health` confirms the HTTP process is responding. `GET /runner/ready` checks factory access and the Hedera exchange rate.
- `GET /runner/info` identifies the configured Hedera deployment. Open an actual arena from `GET /runner/arenas` and confirm its transcript is readable.
- Monitor `GET /runner/ready/treasury` separately when a guard is configured. It checks the RPC read, target block age, and the active allowance when automated renewal is enabled. Check `GET /runner/treasury-guard` for the actual snapshot. Its read path needs the chain ID, RPC endpoint, explorer URL and deployment manifest. The treasury signer is required for agent execution only.
- `curl --no-buffer "$PUBLIC_SITE_URL/runner/events"` should receive the opening comment immediately and regular heartbeat comments.
- Complete one small testnet payment from the site's configured origin. Confirm settlement, HCS order and chain verdict. Rehearse the treasury flow separately using [testnet setup](SETUP.md).

## Reconcile interrupted payments

The runner records the payment transaction ID and terms before settlement. Its maintenance loop checks the Hedera mirror and adopts matching HCS orders after a lost acknowledgment. The quote receipt endpoint exposes a pending reference to the payer. It preserves uncertain HCS writes for operator investigation. Treat `ordering` without a matching HCS record and an unresolved vault or refund transaction as exceptions for reconciliation. Compare the stored IDs, signed transfer results and complete HCS topic before authorizing a correction. The runner reuses a recorded refund transaction ID. An expired unresolved refund requires operator review.

Outstanding quotes are bounded per source, per arena and across the runner. A rejected quote returns HTTP 429 with `Retry-After`. The caller receives no payment request for a rejected reservation, and a quote already being paid retains its slot until the payment path releases it or takes durable ownership.

References: [Next.js self-hosting](https://nextjs.org/docs/app/guides/self-hosting), [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).
