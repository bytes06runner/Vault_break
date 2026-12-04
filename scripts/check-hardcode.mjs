#!/usr/bin/env node
// Fails if app or package source contains mock data or literal chain ids, addresses or URLs.
// Allowed: the config loader (packages/shared/src/env.ts) and tests. Solidity is not scanned (no TS/JS there).
// A line may opt out with a trailing comment "hardcode-ok: <reason>" (e.g. the SVG xmlns URL), so every
// exception is visible in review.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const scanRoots = ["apps", "packages"].map((d) => join(root, d));
const allowFiles = new Set(["packages/shared/src/env.ts"]);
const skipDirs = new Set(["node_modules", "dist", ".next", "out", "cache", "test", "tests", "__tests__"]);
// Skipped by exact path only, so a folder named "contracts" inside an app is still scanned.
const skipPaths = new Set(["packages/contracts/node_modules", "packages/contracts/out", "packages/contracts/cache"]);
const exts = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

const rules = [
  { name: "mock/fake/lorem marker", re: /(mock|fake|lorem|TODO_HARDCODE)/i },
  { name: "Hedera entity id literal", re: /["'`]0\.0\.\d+["'`]/ },
  { name: "EVM address literal", re: /0x[0-9a-fA-F]{40}\b/ },
  { name: "URL literal", re: /["'`]https?:\/\/[^"'`]+["'`]/ },
];

function* walk(dir) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    if (skipDirs.has(name)) continue;
    const p = join(dir, name);
    if (skipPaths.has(relative(root, p))) continue;
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (exts.test(name)) yield p;
  }
}

const problems = [];
for (const base of scanRoots) {
  for (const file of walk(base)) {
    const rel = relative(root, file);
    if (allowFiles.has(rel) || /\.(test|spec)\.[jt]sx?$/.test(rel)) continue;
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      if (/hardcode-ok:\s*\S/.test(line)) return;
      for (const r of rules) if (r.re.test(line)) problems.push(`${rel}:${i + 1}  ${r.name}: ${line.trim()}`);
    });
  }
}

if (problems.length) {
  console.error(`Hardcoded values found (move them to env or deployments/*.json):\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("check-hardcode: clean");
