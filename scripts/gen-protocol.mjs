#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "packages/core/src/protocol/generated");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const result = spawnSync(
  process.env.CODEX_NERD_CODEX_BIN ?? "codex",
  ["app-server", "generate-ts", "--out", out],
  { cwd: root, stdio: "inherit" },
);

if (result.error) {
  console.error(`Could not run Codex: ${result.error.message}`);
  process.exit(2);
}
if (result.status !== 0) {
  console.error("codex app-server generate-ts failed.");
  process.exit(result.status ?? 1);
}
console.log(`Regenerated ${out}`);
