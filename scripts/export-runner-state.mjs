#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { "from": { type: "string" }, "output": { type: "string" } } });
if (!values.from || !values.output) throw new Error("usage: export-runner-state --from <runner data directory> --output <private archive file>");

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const scope = read(join(values.from, "deployment.json"));
const records = [];
for (const collection of ["payments", "refunds", "configs"]) {
  const dir = join(values.from, collection);
  if (!existsSync(dir)) continue;
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith(".json")) continue;
    records.push({ collection, key: file.name.slice(0, -5), value: read(join(dir, file.name)) });
  }
}

writeFileSync(values.output, Buffer.from(JSON.stringify({ scope, records })).toString("base64") + "\n", { flag: "wx", mode: 0o600 });
console.log(`Exported ${records.length} runner records to the private archive.`);
