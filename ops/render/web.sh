#!/bin/sh
set -eu

export RUNNER_URL="http://${VAULTBREAK_RUNNER_HOSTPORT:?Set the private runner host:port}"
case "${1:-}" in
  build)
    corepack pnpm install --frozen-lockfile
    exec corepack pnpm --filter @vaultbreak/web build
    ;;
  start)
    exec corepack pnpm --filter @vaultbreak/web start --hostname 0.0.0.0 --port "${PORT:?}"
    ;;
  *)
    printf '%s\n' 'Use build or start.' >&2
    exit 2
    ;;
esac
