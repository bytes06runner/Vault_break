#!/usr/bin/env node
// Sets KEY=value lines in the repo-root .env (creating keys that are missing) without printing values.
// Usage: node scripts/env-set.mjs KEY=value [KEY=value ...]
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const file = join(dirname(fileURLToPath(import.meta.url)), "..", ".env");
let text = readFileSync(file, "utf8");
for (const arg of process.argv.slice(2)) {
  const i = arg.indexOf("=");
  if (i <= 0) throw new Error(`bad argument (expected KEY=value)`);
  const key = arg.slice(0, i);
  const value = arg.slice(i + 1);
  const re = new RegExp(`^${key}=.*$`, "m");
  text = re.test(text) ? text.replace(re, `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`;
  console.log(`env-set: ${key} updated`);
}
writeFileSync(file, text);
chmodSync(file, 0o600);
