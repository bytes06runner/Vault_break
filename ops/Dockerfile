FROM node:24.13.0-bookworm-slim AS workspace
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git && rm -rf /var/lib/apt/lists/* \
    && corepack enable
WORKDIR /workspace
RUN chown node:node /workspace
COPY --chown=node:node . .
USER node
RUN pnpm --filter @vaultbreak/web... --filter @vaultbreak/runner... install --frozen-lockfile

FROM workspace AS runner
ENV NODE_ENV=production
# Mount a private volume that the container's node user can write.
CMD ["pnpm", "--filter", "@vaultbreak/runner", "start"]

FROM workspace AS web
ARG NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID
ARG RUNNER_URL
ENV NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=${NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID} \
    NEXT_PUBLIC_RUNNER_URL=/runner \
    WEB_RUNNER_PROXY_PATH=/runner \
    RUNNER_URL=${RUNNER_URL} \
    PORT=3000
RUN test -n "$RUNNER_URL" && test -n "$NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID" && pnpm --filter @vaultbreak/web build
ENV NODE_ENV=production
CMD ["sh", "-c", "exec pnpm --filter @vaultbreak/web start --hostname 0.0.0.0 --port \"$PORT\""]
