#!/usr/bin/env node
// Runs a command with the repo-root .env loaded. Tokens like {HEDERA_JSON_RPC_URL} in the arguments
// are replaced with that variable's value, and a missing variable stops the run before anything is sent.
// Usage: node scripts/with-env.mjs <command> [args...]
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const scopedEnv = process.env.VAULTBREAK_ENV_FILE;
const envFile = scopedEnv ? resolve(scopedEnv) : join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
else if (scopedEnv) {
  console.error("with-env: VAULTBREAK_ENV_FILE does not exist");
  process.exit(1);
} else console.warn(`with-env: no .env at ${envFile}; using the current environment only`);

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

const child = spawn(cmd, args, { stdio: "inherit", env: process.env });
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.once("error", () => {
  console.error(`with-env: could not launch ${cmd}`);
  process.exitCode = 1;
});
child.once("exit", (code, signal) => {
  process.exitCode = code ?? (signal === "SIGINT" ? 130 : signal === "SIGTERM" ? 143 : 1);
});
