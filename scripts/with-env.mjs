#!/usr/bin/env node
// Runs a command with the repo-root .env loaded. Tokens like {HEDERA_JSON_RPC_URL} in the arguments
// are replaced with that variable's value, and a missing variable stops the run before anything is sent.
// Usage: node scripts/with-env.mjs <command> [args...]
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
else console.warn(`with-env: no .env at ${envFile}; using the current environment only`);

const [cmd, ...rawArgs] = process.argv.slice(2);
if (!cmd) {
  console.error("with-env: no command given");
  process.exit(2);
}

const missing = new Set();
const args = rawArgs.map((a) =>
  a.replace(/\{([A-Z0-9_]+)\}/g, (_, name) => {
    const v = process.env[name];
    if (!v) missing.add(name);
    return v ?? "";
  }),
);
if (missing.size) {
  console.error(`with-env: missing environment variables: ${[...missing].join(", ")}`);
  process.exit(2);
}

const r = spawnSync(cmd, args, { stdio: "inherit", env: process.env });
process.exit(r.status ?? 1);
